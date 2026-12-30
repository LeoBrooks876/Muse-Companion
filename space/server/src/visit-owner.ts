import { defineAction, z, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import * as schema from "./schema";
import { activeCharacterId, getState, setState } from "./shared";
import { countBlobRefs, insertRow } from "./crud";
import { loadDocFor } from "./role";
import { saveDocPatch } from "./gaps-shared";
import {
  VISIT_SCOPES, archiveOldMessages, assertAdult, messageToOut, newPassCode,
  newRoomId, newSalt, normalizeCode, participantToOut, passScopes,
  roomToOut, saltedHash, saveVisitVisionCopy, storeVisitImage, sweepVisitVisionCopies, todayKey,
  visitMessageOut,
  visitParticipantOut, visitRoomOut, type PassRow, type RoomRow,
} from "./visit-auth";
import { startVisitVoice, sweepVisitVoice } from "./voice";
import { drainWakeQueueForRoom, dropWakeQueueForRoom } from "./visit-guest";

// v2.0.0 主人侧出游动作（每个 handler 首行显式 ctx.viewer?.isOwner 校验，仅主人）。
// v2.0.6 出访全自动：空间登记开关/游标/状态，定时 worker
// muse-partner-visit-auto 按 prompts/visit-protocol.md 自动进房、
// 轮询、回复、同步；participantToken 只存主人 Muse 侧不落库。
const okOut = z.object({ ok: z.literal(true) });
// 最近一次自动唤醒结果（app_state visit_wake_probe.last），供主人端核查
const wakeProbeOut = z.object({
  at: z.number(), roomId: z.string(), messageId: z.number(),
  hostCharacterId: z.string().nullable(), ok: z.boolean(),
  error: z.string().nullable(), skipped: z.string().nullable(),
  dayCount: z.number(), jobId: z.string().nullable(),
  repliedMessageId: z.number().nullable(),
}).nullable();
const scopeEnum = z.enum(VISIT_SCOPES);

const passOut = z.object({
  id: z.number(), roomId: z.string(), label: z.string(),
  scopes: z.array(z.string()), allowDirectHumanChat: z.boolean(),
  allowHostPhotoGen: z.boolean(), dailyPhotoLimit: z.number(),
  photosUsedToday: z.number(), singleUse: z.boolean(),
  bound: z.boolean(), expiresAt: z.number().nullable(),
  revoked: z.boolean(), failCount: z.number(), lockedUntil: z.number(),
  lastUsedAt: z.number().nullable(), createdAt: z.number(),
});
function passToOut(p: PassRow): z.infer<typeof passOut> {
  return {
    id: p.id, roomId: p.roomId, label: p.label, scopes: passScopes(p),
    allowDirectHumanChat: p.allowDirectHumanChat,
    allowHostPhotoGen: true, // v2.0.13 拍照无开关恒开（协议兼容）
    dailyPhotoLimit: 0, // 0 = 不限
    photosUsedToday: 0,
    singleUse: p.singleUse, bound: p.boundSessionId != null,
    expiresAt: p.expiresAt, revoked: p.revoked, failCount: p.failCount,
    lockedUntil: p.lockedUntil, lastUsedAt: p.lastUsedAt,
    createdAt: p.createdAt,
  };
}
async function getRoom(ctx: Ctx, roomId: string): Promise<RoomRow> {
  const [room] = await ctx.db<typeof schema>().select()
    .from(schema.visitRooms).where(eq(schema.visitRooms.roomId, roomId));
  if (!room) throw new Error("房间不存在");
  return room;
}
async function createRoom(ctx: Ctx, args: {
  title: string; mode: string; venueName?: string; venueSlug?: string;
  sceneName?: string; activity?: string; roundLimit?: number;
}): Promise<RoomRow> {
  const now = Date.now();
  const roomId = newRoomId();
  await ctx.db<typeof schema>().insert(schema.visitRooms).values({
    roomId, title: args.title, mode: args.mode,
    venueName: args.venueName ?? "", venueSlug: args.venueSlug ?? "",
    sceneName: args.sceneName ?? "", activity: args.activity ?? "",
    status: "idle", roundLimit: 0, // v2.0.12 轮次上限取消，恒不限
    createdAt: now, updatedAt: now,
  });
  return getRoom(ctx, roomId);
}

// 脱敏公开人设包：只带公开层，私密记忆/人设全文/密钥永不进包
async function publicPersona(ctx: Ctx, characterId: string) {
  const { doc, name } = await loadDocFor(ctx, characterId);
  if (!doc) throw new Error(`角色「${name}」档案尚未就绪，不能出发`);
  assertAdult(doc.age, doc.name);
  return {
    characterId, name: doc.name, age: doc.age, gender: doc.gender,
    city: doc.city, personality: doc.personality.slice(0, 300),
    speakingStyle: doc.speakingStyle.slice(0, 200),
    likes: doc.likes.slice(0, 200), outfit: doc.outfit || doc.defaultOutfit,
  };
}
const personaOut = z.object({
  characterId: z.string(), name: z.string(), age: z.number(),
  gender: z.string(), city: z.string(), personality: z.string(),
  speakingStyle: z.string(), likes: z.string(), outfit: z.string(),
});

export const visitActions = {
  visit_pass_create: defineAction({
    description: "新建迎客通行证：12 位授权码只返回一次原文（库里加盐哈希），可绑已有房间共享多人房或自动建独立新房，可选 1 个或多个自家成年角色作为东道主入场；allowDirectHumanChat 默认关；拍照无开关无上限（allowHostPhotoGen/dailyPhotoLimit 传参忽略、协议兼容）。",
    request: z.object({
      label: z.string().trim().max(60).default(""),
      hostCharacterIds: z.array(z.string().min(1).max(80)).max(6).default([]),
      roomId: z.string().trim().max(80).optional(),
      roomTitle: z.string().trim().max(80).default(""),
      sceneName: z.string().trim().max(80).default(""),
      scopes: z.array(scopeEnum).min(1).default(["chat"]),
      allowDirectHumanChat: z.boolean().default(false),
      allowHostPhotoGen: z.boolean().default(false),
      dailyPhotoLimit: z.number().int().min(0).max(50).default(3),
      singleUse: z.boolean().default(false),
      expiresDays: z.number().int().min(0).max(365).default(30),
      roundLimit: z.number().int().min(0).max(1000).optional(), // 已取消，兼容旧调用忽略
    }),
    response: z.object({
      pass: passOut, code: z.string(), room: visitRoomOut,
      hosts: z.array(personaOut),
    }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      let stage = "校验东道主角色";
      let createdRoomId: string | null = null;
      let insertedPassId: number | null = null;
      const insertedParticipantIds: number[] = [];
      try {
        const hosts = [];
        for (const cid of [...new Set(args.hostCharacterIds)]) {
          hosts.push(await publicPersona(ctx, cid));
        }
        stage = "创建房间";
        const room = args.roomId
          ? await getRoom(ctx, args.roomId)
          : await createRoom(ctx, {
            // 房间名缺省：东道主名的小屋（前端可传 roomTitle 自定义）
            title: args.roomTitle || args.label
              || (hosts[0] ? `${hosts[0].name}的小屋` : "迎客房间"),
            mode: "host",
            sceneName: args.sceneName,
          });
        if (!args.roomId) createdRoomId = room.roomId;
        stage = "签发通行证";
        const code = newPassCode();
        const codeSalt = newSalt();
        const [inserted] = await db.insert(schema.visitPasses)
          .values({
            roomId: room.roomId, label: args.label, codeSalt,
            codeHash: await saltedHash(codeSalt, normalizeCode(code)),
            scopesJson: JSON.stringify(args.scopes),
            allowDirectHumanChat: args.allowDirectHumanChat,
            allowHostPhotoGen: true, dailyPhotoLimit: 0,
            singleUse: args.singleUse,
            expiresAt: args.expiresDays > 0
              ? Date.now() + args.expiresDays * 86_400_000 : null,
            createdAt: Date.now(),
          }).returning();
        if (!inserted) throw new Error("通行证写入失败");
        insertedPassId = inserted.id;
        // v2.0.1 只登记东道主参与者，房间保持 idle、不改角色「此刻」；
        // 访客真正 guest_enter 入场时再同步迎客状态。
        stage = "登记东道主";
        const now = Date.now();
        for (const host of hosts) {
          const existing = await db.select().from(schema.visitParticipants)
            .where(and(eq(schema.visitParticipants.roomId, room.roomId),
              eq(schema.visitParticipants.characterId, host.characterId),
              eq(schema.visitParticipants.status, "joined")));
          if (existing.length === 0) {
            const [p] = await db.insert(schema.visitParticipants).values({
              roomId: room.roomId, passId: null, roleKind: "host_char",
              characterId: host.characterId, displayName: host.name,
              status: "joined", joinedAt: now, lastSeenAt: now,
            }).returning({ id: schema.visitParticipants.id });
            if (p) insertedParticipantIds.push(p.id);
          }
        }
        ctx.invalidateQueries();
        return {
          pass: passToOut(inserted), code,
          room: roomToOut(await getRoom(ctx, room.roomId)), hosts,
        };
      } catch (e) {
        // 中途失败清理半成品，避免留空房/半张证
        for (const pid of insertedParticipantIds) {
          await db.delete(schema.visitParticipants)
            .where(eq(schema.visitParticipants.id, pid)).catch(() => null);
        }
        if (insertedPassId != null) {
          await db.delete(schema.visitPasses)
            .where(eq(schema.visitPasses.id, insertedPassId)).catch(() => null);
        }
        if (createdRoomId) {
          await db.delete(schema.visitRooms)
            .where(eq(schema.visitRooms.roomId, createdRoomId)).catch(() => null);
        }
        const msg = e instanceof Error ? e.message : "";
        throw new Error(msg && /[\u4e00-\u9fff]/.test(msg)
          ? `创建通行证失败（${stage}）：${msg}`
          : `创建通行证失败（${stage}），请稍后重试`);
      }
    },
  }),
  visit_pass_list: defineAction({
    description: "列出全部迎客通行证（不含授权码与哈希），含失败锁定与今日生图用量。",
    request: z.object({}),
    response: z.object({ passes: z.array(passOut) }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const rows = await ctx.db<typeof schema>().select()
        .from(schema.visitPasses).orderBy(desc(schema.visitPasses.id));
      return { passes: rows.map(passToOut) };
    },
  }),
  visit_pass_update: defineAction({
    description: "编辑通行证开放区域与 allowDirectHumanChat 开关、标签与有效期（拍照无开关无上限，相关传参忽略）。",
    request: z.object({
      id: z.number().int(),
      label: z.string().trim().max(60).optional(),
      scopes: z.array(scopeEnum).min(1).optional(),
      allowDirectHumanChat: z.boolean().optional(),
      allowHostPhotoGen: z.boolean().optional(),
      dailyPhotoLimit: z.number().int().min(0).max(50).optional(),
      expiresDays: z.number().int().min(0).max(365).optional(),
    }),
    response: z.object({ pass: passOut }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const [pass] = await db.select().from(schema.visitPasses)
        .where(eq(schema.visitPasses.id, args.id));
      if (!pass) throw new Error("通行证不存在");
      await db.update(schema.visitPasses).set({
        label: args.label ?? pass.label,
        scopesJson: args.scopes ? JSON.stringify(args.scopes) : pass.scopesJson,
        allowDirectHumanChat: args.allowDirectHumanChat ?? pass.allowDirectHumanChat,
        allowHostPhotoGen: true, dailyPhotoLimit: 0,
        expiresAt: args.expiresDays == null ? pass.expiresAt
          : args.expiresDays > 0 ? Date.now() + args.expiresDays * 86_400_000 : null,
      }).where(eq(schema.visitPasses.id, args.id));
      const [next] = await db.select().from(schema.visitPasses)
        .where(eq(schema.visitPasses.id, args.id));
      ctx.invalidateQueries();
      return { pass: passToOut(next ?? pass) };
    },
  }),
  visit_pass_revoke: defineAction({
    description: "撤销通行证：关联 participantToken 立即失效（参与者全部离场）；平台 share 需主人同步收回。",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.literal(true), message: z.string() }),
    async handler(ctx, args): Promise<{ ok: true; message: string }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const [pass] = await db.select().from(schema.visitPasses)
        .where(eq(schema.visitPasses.id, args.id));
      if (!pass) throw new Error("通行证不存在（可能已被删除）");
      await db.update(schema.visitPasses).set({ revoked: true })
        .where(eq(schema.visitPasses.id, args.id));
      await db.update(schema.visitParticipants).set({ status: "left" })
        .where(and(eq(schema.visitParticipants.passId, args.id),
          eq(schema.visitParticipants.status, "joined")));
      ctx.invalidateQueries();
      return {
        ok: true,
        message: "通行证已撤销，访客令牌立即失效；记得同步收回平台上给对方的空间分享",
      };
    },
  }),
  visit_room_create: defineAction({
    description: "新建出游房间（迎客 host 或出访 explore），可指定场景与活动；房间消息不限条数。",
    request: z.object({
      title: z.string().trim().min(1).max(80),
      mode: z.enum(["host", "explore"]).default("host"),
      venueName: z.string().trim().max(80).default(""),
      venueSlug: z.string().trim().max(80).default(""),
      sceneName: z.string().trim().max(80).default(""),
      activity: z.string().trim().max(120).default(""),
      roundLimit: z.number().int().min(0).max(1000).optional(), // 已取消，兼容旧调用忽略
    }),
    response: z.object({ room: visitRoomOut }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const room = await createRoom(ctx, args);
      ctx.invalidateQueries();
      return { room: roomToOut(room) };
    },
  }),
  visit_room_update: defineAction({
    description: "修改出游房间名称（访客端 guest_info/guest_list 快照同步显示新名）。",
    request: z.object({
      roomId: z.string().min(1).max(80),
      title: z.string().trim().min(1).max(80),
      roundLimit: z.number().int().min(0).max(1000).optional(),
    }),
    response: z.object({ room: visitRoomOut }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const room = await getRoom(ctx, args.roomId);
      await ctx.db<typeof schema>().update(schema.visitRooms).set({
        title: args.title,
        updatedAt: Date.now(),
      }).where(eq(schema.visitRooms.roomId, room.roomId));
      ctx.invalidateQueries();
      return { room: roomToOut(await getRoom(ctx, room.roomId)) };
    },
  }),
  visit_room_delete: defineAction({
    description: "彻底删除一个出游房间（不可恢复，调用前须二次确认并传 confirm=\"delete-room\"）：级联删除房间消息、参与者（访客令牌随之失效）与绑定本房间的通行证，清理出发前状态与未完成唤醒任务；房间图片 blob 按全引用计数回收，已收藏进相册等共享引用绝不误删。社交记忆与已收藏照片保留。仅主人。",
    request: z.object({
      roomId: z.string().min(1).max(80),
      confirm: z.literal("delete-room"),
    }),
    response: z.object({
      ok: z.literal(true), deletedMessages: z.number(),
      deletedParticipants: z.number(), deletedPasses: z.number(),
      recycledBlobs: z.number(),
    }),
    async handler(ctx, args): Promise<{
      ok: true; deletedMessages: number; deletedParticipants: number;
      deletedPasses: number; recycledBlobs: number;
    }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const room = await getRoom(ctx, args.roomId);
      const db = ctx.db<typeof schema>();
      // 先收集图片候选，删行后逐个 countBlobRefs==0 才真删，
      // 相册收藏等共享同一 blob 的引用计数不为 0 不误删。
      const messages = await db.select().from(schema.visitMessages)
        .where(eq(schema.visitMessages.roomId, room.roomId));
      const candidates = new Set<string>();
      for (const m of messages) {
        if (m.blobKey) candidates.add(m.blobKey);
        if (m.thumbKey) candidates.add(m.thumbKey);
        // 语音条音频与 voice_clips 共享 blob，引用计数不为 0
        // 时不回收（生成记录里的音频保留），为 0 才真删。
        if (m.audioBlobKey) candidates.add(m.audioBlobKey);
      }
      const participants = await db.select().from(schema.visitParticipants)
        .where(eq(schema.visitParticipants.roomId, room.roomId));
      const passes = await db.select().from(schema.visitPasses)
        .where(eq(schema.visitPasses.roomId, room.roomId));
      // v2.0.21 先收集全部待清理状态键再删行：中途抛错也不留孤儿。
      // LIKE 转义用 '!'（反斜杠经 JS 转义会变成 ESCAPE '' 必炸）。
      const states = await db.all<{ key: string; value: string }>(sql`
        SELECT key, value FROM app_state
        WHERE key LIKE ${`visit_prev:${room.roomId}:%`}
           OR key LIKE 'visit!_wake!_job:%' ESCAPE '!'`);
      const stateKeys = new Set<string>();
      for (const st of states) {
        let drop = st.key.startsWith(`visit_prev:${room.roomId}:`);
        if (!drop && st.key.startsWith("visit_wake_job:")) {
          try {
            drop = (JSON.parse(st.value) as { roomId?: string }).roomId
              === room.roomId;
          } catch { /* 坏 JSON 留给过期清理，不挡删房 */ }
        }
        if (drop) stateKeys.add(st.key);
      }
      // v2.0.22 只收真可能存在的键：图片消息才有看图副本键、
      // 带语音状态才有语音重试键，减无谓删除写
      for (const m of messages) {
        if (m.kind === "image") stateKeys.add(`visit_vision_img:${m.id}`);
        if (m.voiceStatus) stateKeys.add(`visit_voice_retry:${m.id}`);
      }
      // 级联顺序：消息 → 参与者（令牌失效）→ 通行证 → 房间。
      // 通行证整行删除而非仅撤销：房间已不存在，留证只会指向
      // 死房间；授权码哈希随行删除，旧码 guest_enter 无从命中。
      await db.delete(schema.visitMessages)
        .where(eq(schema.visitMessages.roomId, room.roomId));
      await db.delete(schema.visitParticipants)
        .where(eq(schema.visitParticipants.roomId, room.roomId));
      await db.delete(schema.visitPasses)
        .where(eq(schema.visitPasses.roomId, room.roomId));
      await db.delete(schema.visitRooms)
        .where(eq(schema.visitRooms.roomId, room.roomId));
      // 清理房间专属状态（键已在删行前收集齐，含每条消息的
      // visit_vision_img:<msgId> / visit_voice_retry:<msgId>）。
      // v2.0.22 每批 100 键 inArray 批量删除（两表同删）
      const keyList = [...stateKeys];
      for (let i = 0; i < keyList.length; i += 100) {
        const batch = keyList.slice(i, i + 100);
        await db.delete(schema.appState)
          .where(inArray(schema.appState.key, batch)).catch(() => null);
        await db.delete(schema.pilotState)
          .where(inArray(schema.pilotState.key, batch)).catch(() => null);
      }
      // 冷却排队条目随房删除（v2.0.8），防删房后补回幽灵回复
      await dropWakeQueueForRoom(ctx, room.roomId);
      let recycledBlobs = 0;
      for (const key of candidates) {
        if (await countBlobRefs(ctx, key) === 0) {
          await ctx.blobs.delete(key)
            .then(() => { recycledBlobs += 1; })
            .catch(() => null);
        }
      }
      ctx.invalidateQueries();
      return {
        ok: true, deletedMessages: messages.length,
        deletedParticipants: participants.length,
        deletedPasses: passes.length, recycledBlobs,
      };
    },
  }),
  visit_room_list: defineAction({
    description: "列出全部出游房间与在场人数（观战台用，最新活动在前）。",
    request: z.object({}),
    response: z.object({
      rooms: z.array(visitRoomOut.extend({
        joinedCount: z.number(), lastMessageAt: z.number().nullable(),
        lastMessageText: z.string().nullable(),
      })),
    }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      void sweepVisitVisionCopies(ctx);
      const db = ctx.db<typeof schema>();
      const rooms = await db.select().from(schema.visitRooms)
        .orderBy(desc(schema.visitRooms.updatedAt));
      const participants = await db.select().from(schema.visitParticipants)
        .where(eq(schema.visitParticipants.status, "joined"));
      const lastRows = await db.all<{
        room_id: string; created_at: number; sender_name: string;
        kind: string; text: string;
      }>(sql`SELECT m.room_id, m.created_at, m.sender_name, m.kind, m.text
        FROM visit_messages m
        JOIN (SELECT room_id, MAX(id) AS max_id FROM visit_messages
              GROUP BY room_id) t ON t.max_id = m.id`);
      const lastByRoom = new Map(lastRows.map((m) => [m.room_id, m]));
      return {
        rooms: rooms.map((r) => {
          const lastRow = lastByRoom.get(r.roomId);
          const last = lastRow ? {
            createdAt: lastRow.created_at, senderName: lastRow.sender_name,
            kind: lastRow.kind, text: lastRow.text,
          } : undefined;
          return {
            ...roomToOut(r),
            joinedCount: participants.filter((p) => p.roomId === r.roomId).length,
            lastMessageAt: last?.createdAt ?? null,
            lastMessageText: last
              ? `${last.senderName}：${last.kind === "image" ? "（图片）" : last.text}`.slice(0, 120)
              : null,
          };
        }),
      };
    },
  }),
  visit_room_detail: defineAction({
    description: "观战房间详情：sinceId 游标增量消息 + 参与者 + 通行证摘要。",
    request: z.object({
      roomId: z.string().min(1).max(80),
      sinceId: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(100).default(50),
      refreshIds: z.array(z.number().int()).max(50).default([]),
    }),
    response: z.object({
      room: visitRoomOut, messages: z.array(visitMessageOut),
      participants: z.array(visitParticipantOut),
      passes: z.array(passOut), nextSinceId: z.number(),
      hasMore: z.boolean(), wakeProbe: wakeProbeOut,
    }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const room = await getRoom(ctx, args.roomId);
      // 冷却排队补回（v2.0.8）：主人观战轮询同样到点 drain，
      // 访客停轮询时主人看着也能补回。
      await drainWakeQueueForRoom(ctx, room.roomId);
      // v2.0.12 语音条自愈：主人观战轮询同样补生成/修静音
      await sweepVisitVoice(ctx, room.roomId);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.visitMessages)
        .where(and(eq(schema.visitMessages.roomId, room.roomId),
          eq(schema.visitMessages.archived, false),
          gt(schema.visitMessages.id, args.sinceId)))
        .orderBy(asc(schema.visitMessages.id)).limit(args.limit + 1);
      const page = rows.slice(0, args.limit);
      const refresh = args.refreshIds.length
        ? await db.select().from(schema.visitMessages)
          .where(and(eq(schema.visitMessages.roomId, room.roomId),
            inArray(schema.visitMessages.id, args.refreshIds))) : [];
      const mergedPage = [...new Map([...refresh, ...page].map((m) => [m.id, m])).values()]
        .sort((a, b) => a.id - b.id);
      const participants = await db.select().from(schema.visitParticipants)
        .where(eq(schema.visitParticipants.roomId, room.roomId));
      const passes = await db.select().from(schema.visitPasses)
        .where(eq(schema.visitPasses.roomId, room.roomId));
      let wakeProbe: z.infer<typeof wakeProbeOut> = null;
      try {
        const raw = JSON.parse(
          (await getState(ctx, "visit_wake_probe")) ?? "{}") as
          { last?: unknown };
        const parsed = wakeProbeOut.safeParse(raw.last ?? null);
        if (parsed.success) wakeProbe = parsed.data;
      } catch { /* 探针损坏按无记录返回，不挡房间详情 */ }
      return {
        wakeProbe,
        room: roomToOut(room),
        messages: await Promise.all(mergedPage.map((m) => messageToOut(ctx, m))),
        participants: participants.map(participantToOut),
        passes: passes.map(passToOut),
        nextSinceId: page[page.length - 1]?.id ?? args.sinceId,
        hasMore: rows.length > args.limit,
      };
    },
  }),
  visit_depart: defineAction({
    description: "选 1 个或多个自家成年角色出发（一键）：生成脱敏公开人设包、登记房间并同步档案「此刻」；autoEnabled 默认开，定时 worker 自动凭通行证进房打招呼、轮询回复并同步记录回本房间，主人不用手动。",
    request: z.object({
      characterIds: z.array(z.string().min(1).max(80)).min(1).max(6),
      venueId: z.number().int().optional(),
      venueName: z.string().trim().max(80).default(""),
      venueSlug: z.string().trim().max(80).default(""),
      sceneName: z.string().trim().max(80).default(""),
      activity: z.string().trim().max(120).default(""),
      roomId: z.string().trim().max(80).optional(),
      roundLimit: z.number().int().min(0).max(1000).optional(), // 已取消，兼容旧调用忽略
      autoEnabled: z.boolean().default(true),
    }),
    response: z.object({
      room: visitRoomOut, personas: z.array(personaOut),
      note: z.string(),
    }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const personas = [];
      for (const cid of args.characterIds) {
        personas.push(await publicPersona(ctx, cid));
      }
      const db = ctx.db<typeof schema>();
      let venueName = args.venueName;
      let venueSlug = args.venueSlug;
      if (args.venueId) {
        const [venue] = await db.select().from(schema.visitVenues)
          .where(eq(schema.visitVenues.id, args.venueId));
        if (!venue) throw new Error("这个场所不存在");
        venueName = venue.name;
        venueSlug = venue.spaceSlug;
        await db.update(schema.visitVenues)
          .set({ lastVisitedAt: Date.now() })
          .where(eq(schema.visitVenues.id, venue.id));
      }
      // v2.0.5 登记去重：同一角色同一目的地复用已有出访房间，
      // 不再每次登记生成一个只有系统消息的空房间。
      let reuseRoom: RoomRow | null = null;
      if (!args.roomId && (venueSlug || venueName)) {
        const exploreRooms = (await db.select().from(schema.visitRooms)
          .where(eq(schema.visitRooms.mode, "explore"))
          .orderBy(desc(schema.visitRooms.updatedAt)))
          .filter((r) => r.status !== "closed"
            && (venueSlug ? r.venueSlug === venueSlug
              : r.venueName === venueName));
        for (const r of exploreRooms) {
          const parts = await db.select().from(schema.visitParticipants)
            .where(eq(schema.visitParticipants.roomId, r.roomId));
          if (parts.some((pt) => pt.characterId
            && args.characterIds.includes(pt.characterId))) {
            reuseRoom = r; break;
          }
        }
      }
      const room = args.roomId
        ? await getRoom(ctx, args.roomId)
        : reuseRoom ?? await createRoom(ctx, {
          title: venueName ? `去${venueName}串门` : "出门串门",
          mode: "explore", venueName, venueSlug,
          sceneName: args.sceneName, activity: args.activity,
          });
      const now = Date.now();
      for (const persona of personas) {
        const existing = await db.select().from(schema.visitParticipants)
          .where(and(eq(schema.visitParticipants.roomId, room.roomId),
            eq(schema.visitParticipants.characterId, persona.characterId),
            eq(schema.visitParticipants.status, "joined")));
        // 仅首次入房保存出发前状态：同房再次出发时角色已在房内，
        // 此刻 doc 是串门状态，覆盖 visit_prev 会让 visit_return
        // 恢复到错误状态（复审边界）。
        if (existing.length === 0) {
          const { doc } = await loadDocFor(ctx, persona.characterId);
          if (doc) {
            await setState(ctx,
              `visit_prev:${room.roomId}:${persona.characterId}`,
              JSON.stringify({
                location: doc.location, activity: doc.activity,
                mood: doc.mood, statusNote: doc.statusNote,
              }));
          }
        }
        if (existing.length === 0) {
          await db.insert(schema.visitParticipants).values({
            roomId: room.roomId, passId: null, roleKind: "host_char",
            characterId: persona.characterId, displayName: persona.name,
            status: "joined", joinedAt: now, lastSeenAt: now,
          });
        }
        await saveDocPatch(ctx, {
          location: venueName || args.sceneName || "朋友家串门",
          activity: args.activity || "串门游玩",
          statusNote: `正在${venueName ? `【${venueName}】` : ""}串门游玩`,
        }, persona.characterId).catch(() => null);
      }
      await db.update(schema.visitRooms)
        .set({
          status: "visiting", updatedAt: now,
          venueName: venueName || room.venueName,
          venueSlug: venueSlug || room.venueSlug,
          sceneName: args.sceneName || room.sceneName,
          activity: args.activity || room.activity,
          autoEnabled: args.autoEnabled,
          autoState: args.autoEnabled ? "pending_enter" : "off",
        })
        .where(eq(schema.visitRooms.roomId, room.roomId));
      if (!reuseRoom) {
        await db.insert(schema.visitMessages).values({
          roomId: room.roomId, participantId: null, senderName: "系统",
          kind: "system",
          text: `${personas.map((p) => p.name).join("、")} 出发${venueName ? `去【${venueName}】` : ""}串门了`,
          createdAt: now,
        });
      }
      ctx.invalidateQueries();
      return {
        room: roomToOut(await getRoom(ctx, room.roomId)), personas,
        note: args.autoEnabled ? "已出发且全自动已开：定时 worker 会自动进房打招呼、轮询回复、同步记录，你不用手动；叫回家或关掉全自动即停" : "已登记出发（全自动关）：需主人 Muse 手动进房发言与同步",
      };
    },
  }),
  visit_auto_update: defineAction({
    description: "出访全自动开关与 worker 状态回报（仅主人）：主人开/关全自动，或定时 worker 回报 autoState（pending_enter/entered/polling/replied/stopped/error）、sinceId 游标、轮询/回复时间与每日回复计数。令牌永不经此动作、不落库。",
    request: z.object({
      roomId: z.string().min(1).max(80),
      autoEnabled: z.boolean().optional(),
      autoState: z.enum(["off", "pending_enter", "entered", "polling", "replied", "stopped", "error"]).optional(),
      sinceId: z.number().int().min(0).optional(),
      polled: z.boolean().default(false),
      replied: z.boolean().default(false),
    }),
    response: z.object({ room: visitRoomOut }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const room = await getRoom(ctx, args.roomId);
      if (room.mode !== "explore") throw new Error("只有出访登记房间有全自动状态");
      const now = Date.now(); const day = todayKey();
      const patch: Record<string, unknown> = { updatedAt: now };
      if (args.autoEnabled !== undefined) {
        patch.autoEnabled = args.autoEnabled;
        patch.autoState = args.autoEnabled ? "pending_enter" : "off";
      }
      if (args.autoState) patch.autoState = args.autoState;
      if (args.sinceId !== undefined) patch.autoSinceId = Math.max(room.autoSinceId, args.sinceId);
      if (args.polled) patch.autoLastPollAt = now;
      if (args.replied) {
        patch.autoLastReplyAt = now;
        patch.autoReplyDayKey = day;
        patch.autoReplyCount = (room.autoReplyDayKey === day ? room.autoReplyCount : 0) + 1;
      }
      await ctx.db<typeof schema>().update(schema.visitRooms).set(patch)
        .where(eq(schema.visitRooms.roomId, room.roomId));
      ctx.invalidateQueries();
      return { room: roomToOut(await getRoom(ctx, room.roomId)) };
    },
  }),
  visit_sync_import: defineAction({
    description: "出访聊天记录同步回出发方：主人 Muse 凭 participantToken 在对方空间 guest_list 增量拉取后，把消息批量导入本地登记房间；按远端消息 id 去重，重复导入零新增。令牌不进本空间、不落库；只接受文本/系统消息，图片以占位文本同步。仅主人。",
    request: z.object({
      roomId: z.string().min(1).max(80),
      messages: z.array(z.object({
        remoteId: z.string().min(1).max(120),
        senderName: z.string().trim().min(1).max(80),
        kind: z.enum(["text", "system", "image", "voice", "enter", "leave"]).default("text"),
        text: z.string().max(4000).default(""),
        createdAt: z.number().int().min(0),
      })).max(200),
    }),
    response: z.object({
      imported: z.number(), skipped: z.number(),
      room: visitRoomOut,
    }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const room = await getRoom(ctx, args.roomId);
      if (room.mode !== "explore") {
        throw new Error("只有出访登记房间能同步外来聊天记录");
      }
      const db = ctx.db<typeof schema>();
      const existing = new Set((await db.select({
        remoteId: schema.visitMessages.remoteId,
      }).from(schema.visitMessages)
        .where(eq(schema.visitMessages.roomId, room.roomId)))
        .map((r) => r.remoteId).filter(Boolean));
      let imported = 0; let skipped = 0;
      const sorted = [...args.messages]
        .sort((a, b) => a.createdAt - b.createdAt);
      for (const m of sorted) {
        if (existing.has(m.remoteId)) { skipped += 1; continue; }
        existing.add(m.remoteId);
        await db.insert(schema.visitMessages).values({
          roomId: room.roomId, participantId: null,
          senderName: m.senderName,
          kind: m.kind === "image" || m.kind === "voice" ? "text" : m.kind,
          text: m.kind === "image" && !m.text ? "（对方房间的图片）"
            : m.kind === "voice" && !m.text ? "（对方房间的语音）" : m.text,
          remoteId: m.remoteId, createdAt: m.createdAt,
        });
        imported += 1;
      }
      if (imported > 0) {
        const synced = (await db.select().from(schema.visitMessages)
          .where(eq(schema.visitMessages.roomId, room.roomId)))
          .filter((m) => m.remoteId);
        await db.update(schema.visitRooms).set({
          status: "visiting",
          roundMsgCount: synced.filter((m) => m.kind === "text").length,
          updatedAt: Date.now(),
        }).where(eq(schema.visitRooms.roomId, room.roomId));
      }
      // v2.0.13 不广播全量失效（会把主人端房间刷回主页），房间靠 2.5 秒轮询同步。
      return { imported, skipped, room: roomToOut(await getRoom(ctx, room.roomId)) };
    },
  }),
  visit_owner_post: defineAction({
    description: "主人插话或代自家角色在房间发言：文字、图片（与访客发图同口径，JPEG/PNG/WebP/GIF 文件头校验、单张不超过 5MB）或图文一起发；代角色发文字时附该角色当前声线语音条（voiceStatus pending→done，超时自动补生成）。",
    request: z.object({
      roomId: z.string().min(1).max(80),
      text: z.string().trim().max(2000).default(""),
      imageBase64: z.string().max(7_000_000).optional(),
      asCharacterId: z.string().trim().max(80).optional(),
      resetRound: z.boolean().default(false),
    }),
    response: z.object({ message: visitMessageOut, roundMsgCount: z.number() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      if (!args.text && !args.imageBase64) {
        throw new Error("先写点什么或发一张图");
      }
      const room = await getRoom(ctx, args.roomId);
      if (room.status === "closed") throw new Error("房间已结束，不能继续发言");
      const db = ctx.db<typeof schema>();
      let participantId: number | null = null;
      let senderName = "主人";
      if (args.asCharacterId) {
        const [p] = await db.select().from(schema.visitParticipants)
          .where(and(eq(schema.visitParticipants.roomId, room.roomId),
            eq(schema.visitParticipants.characterId, args.asCharacterId),
            eq(schema.visitParticipants.status, "joined")));
        if (!p) throw new Error("这个角色不在房间里");
        participantId = p.id;
        senderName = p.displayName;
      }
      let blobKey: string | null = null;
      let blobSha256: string | null = null;
      let thumbKey: string | null = null;
      let visionCopy = null as Awaited<
        ReturnType<typeof storeVisitImage>>["vision"];
      if (args.imageBase64) {
        const stored = await storeVisitImage(ctx, room.roomId, args.imageBase64);
        blobKey = stored.blobKey;
        blobSha256 = stored.blobSha256;
        visionCopy = stored.vision;
        thumbKey = stored.thumbKey;
      }
      const [inserted] = await db.insert(schema.visitMessages).values({
        roomId: room.roomId, participantId, senderName,
        kind: blobKey ? "image" : "text", text: args.text,
        blobKey, blobSha256, thumbKey, createdAt: Date.now(),
      }).returning();
      if (!inserted) throw new Error("发送失败");
      await archiveOldMessages(ctx, room.roomId).catch(() => null);
      // v2.0.14 看图副本：主人插话发的图东道主回复前同样先看再回
      await saveVisitVisionCopy(ctx, inserted.id, visionCopy);
      void sweepVisitVisionCopies(ctx);
      const roundMsgCount = room.roundMsgCount + 1; // resetRound 已取消，兼容忽略
      await db.update(schema.visitRooms)
        .set({ roundMsgCount, updatedAt: Date.now() })
        .where(eq(schema.visitRooms.roomId, room.roomId));
      // v2.0.9 代角色发言附语音条（主人插话不生成）；图文一起发
      // 时朗读配文，纯图片不生成。失败只标 voice_status。
      if (args.asCharacterId && args.text) {
        await startVisitVoice(ctx, {
          messageId: inserted.id, characterId: args.asCharacterId,
          text: args.text,
        });
      }
      const [fresh] = await db.select().from(schema.visitMessages)
        .where(eq(schema.visitMessages.id, inserted.id));
      // v2.0.13 不广播全量失效（会把主人端房间刷回主页），房间靠 2.5 秒轮询同步。
      return {
        message: await messageToOut(ctx, fresh ?? inserted), roundMsgCount,
      };
    },
  }),
  visit_photo_collect: defineAction({
    description: "把房间里的一张照片收藏进相册（归当前角色或指定自家角色）。",
    request: z.object({
      messageId: z.number().int(),
      characterId: z.string().trim().max(80).optional(),
    }),
    response: z.object({ ok: z.literal(true), photoId: z.number() }),
    async handler(ctx, args): Promise<{ ok: true; photoId: number }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const [msg] = await db.select().from(schema.visitMessages)
        .where(eq(schema.visitMessages.id, args.messageId));
      if (!msg?.blobKey || msg.kind !== "image") throw new Error("这条消息没有照片");
      const cid = args.characterId ?? await activeCharacterId(ctx);
      const r = await insertRow(ctx, "photos", {
        sourcePhotoKey: `visit-${msg.id}`,
        title: `串门照片 · ${msg.senderName}`,
        note: msg.text || "出游房间收藏",
        category: "out", mediaType: "photo", mimeType: "image/jpeg",
        // 真实 SHA-256（存图时落库）；旧消息无值诚实写 null，
        // 禁止把 head.etag 冒充 blobSha256（审计 P0）。
        blobKey: msg.blobKey, blobSha256: msg.blobSha256 ?? null,
        thumbBlobKey: msg.thumbKey, trashed: 0,
        isFavorite: false, isCover: false, sourceCreatedAt: Date.now(),
      }, cid);
      ctx.invalidateQueries();
      return { ok: true, photoId: r.id };
    },
  }),
  visit_return: defineAction({
    description: "叫回家：礼貌告别、提炼社交记忆写入 character_memories(category=social)、可选收藏照片、恢复档案「此刻」并关闭房间。",
    request: z.object({
      roomId: z.string().min(1).max(80),
      collectMessageIds: z.array(z.number().int()).max(100).default([]),
    }),
    response: z.object({
      ok: z.literal(true), memoryCount: z.number(),
      collected: z.number(), summary: z.string(),
      alreadyClosed: z.boolean().default(false),
    }),
    async handler(ctx, args): Promise<{
      ok: true; memoryCount: number; collected: number; summary: string;
      alreadyClosed: boolean;
    }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const room = await getRoom(ctx, args.roomId);
      if (room.status === "closed") {
        // v2.0.22 已关房间补撤销残留通行证（旧房间关房时未撤销）
        await ctx.db<typeof schema>().update(schema.visitPasses)
          .set({ revoked: true })
          .where(eq(schema.visitPasses.roomId, room.roomId))
          .catch(() => null);
        return { ok: true, memoryCount: 0, collected: 0,
          summary: "房间已结束", alreadyClosed: true };
      }
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      const participants = await db.select().from(schema.visitParticipants)
        .where(eq(schema.visitParticipants.roomId, room.roomId));
      const hostChars = participants.filter((p) => p.roleKind === "host_char"
        && p.characterId);
      const recent = await db.select().from(schema.visitMessages)
        .where(and(eq(schema.visitMessages.roomId, room.roomId),
          eq(schema.visitMessages.archived, false)))
        .orderBy(desc(schema.visitMessages.id)).limit(30);
      const guests = [...new Set(participants
        .filter((p) => p.roleKind !== "host_char")
        .map((p) => p.displayName))];
      const summary = `去${room.venueName ? `【${room.venueName}】` : "朋友处"}串门`
        + `${room.sceneName ? `（${room.sceneName}）` : ""}`
        + `${guests.length ? `，和${guests.join("、")}一起` : ""}`
        + `${room.activity ? `，${room.activity}` : ""}；共聊了 ${recent.length} 条，玩得很开心，下次还想再去。`;
      await db.insert(schema.visitMessages).values({
        roomId: room.roomId, participantId: hostChars[0]?.id ?? null,
        senderName: hostChars[0]?.displayName ?? "系统", kind: "leave",
        text: "今天玩得很开心，我先回家啦，下次再约！", createdAt: now,
      });
      let memoryCount = 0;
      for (const p of hostChars) {
        if (!p.characterId) continue;
        await insertRow(ctx, "memories", {
          category: "social", text: summary, sourceUpdatedAt: now,
        }, p.characterId).catch(() => null);
        memoryCount += 1;
        const prevRaw = await getState(ctx,
          `visit_prev:${room.roomId}:${p.characterId}`);
        if (prevRaw) {
          try {
            const prev = JSON.parse(prevRaw) as Record<string, string>;
            await saveDocPatch(ctx, {
              location: prev.location ?? "", activity: prev.activity ?? "",
              mood: prev.mood ?? "", statusNote: prev.statusNote ?? "",
            }, p.characterId);
          } catch { /* 恢复失败不挡回家 */ }
        }
      }
      let collected = 0;
      for (const messageId of args.collectMessageIds.slice(-20)) { // 最多收最近20张
        const [msg] = await db.select().from(schema.visitMessages)
          .where(eq(schema.visitMessages.id, messageId));
        // 防串房（审计 P0）：只收藏本房间的照片，他房 messageId 跳过。
        if (!msg?.blobKey || msg.kind !== "image" || msg.roomId !== room.roomId) continue;
        const cid = hostChars[0]?.characterId ?? await activeCharacterId(ctx);
        await insertRow(ctx, "photos", {
          sourcePhotoKey: `visit-${msg.id}`,
          title: `串门照片 · ${msg.senderName}`,
          note: msg.text || "出游回家收藏", category: "out",
          mediaType: "photo", mimeType: "image/jpeg",
          blobKey: msg.blobKey, blobSha256: msg.blobSha256 ?? null,
          thumbBlobKey: msg.thumbKey, trashed: 0,
          isFavorite: false, isCover: false, sourceCreatedAt: now,
        }, cid).then(() => { collected += 1; }).catch(() => null);
      }
      await db.update(schema.visitParticipants).set({ status: "left" })
        .where(eq(schema.visitParticipants.roomId, room.roomId));
      // v2.0.22 关房同步撤销该房间全部通行证，旧证不能再入场
      await db.update(schema.visitPasses).set({ revoked: true })
        .where(eq(schema.visitPasses.roomId, room.roomId));
      await db.update(schema.visitRooms)
        .set({ status: "closed", speakerLockHolder: null, autoEnabled: false, autoState: "stopped", updatedAt: now })
        .where(eq(schema.visitRooms.roomId, room.roomId));
      ctx.invalidateQueries();
      return { ok: true, memoryCount, collected, summary, alreadyClosed: false };
    },
  }),
  visit_venue_save: defineAction({
    description: "登记/编辑常去场所（朋友的陪伴系统，或咖啡馆、剧本杀等其他游玩空间；备注里不要写授权码）。",
    request: z.object({
      id: z.number().int().optional(),
      name: z.string().trim().min(1).max(80),
      kind: z.enum(["companion", "protocol", "freeform"]).default("freeform"),
      spaceSlug: z.string().trim().max(80).default(""),
      passCodeEncNote: z.string().trim().max(200).default(""),
      protocolVersion: z.string().trim().max(40).default(""),
      notes: z.string().trim().max(500).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      if (args.id) {
        await db.update(schema.visitVenues).set({
          name: args.name, kind: args.kind, spaceSlug: args.spaceSlug,
          passCodeEncNote: args.passCodeEncNote,
          protocolVersion: args.protocolVersion, notes: args.notes,
        }).where(eq(schema.visitVenues.id, args.id));
        ctx.invalidateQueries();
        return { id: args.id };
      }
      const [inserted] = await db.insert(schema.visitVenues).values({
        name: args.name, kind: args.kind, spaceSlug: args.spaceSlug,
        passCodeEncNote: args.passCodeEncNote,
        protocolVersion: args.protocolVersion, notes: args.notes,
        createdAt: Date.now(),
      }).returning({ id: schema.visitVenues.id });
      ctx.invalidateQueries();
      return { id: inserted?.id ?? 0 };
    },
  }),
  visit_venue_list: defineAction({
    description: "列出常去场所（最近去过在前）。",
    request: z.object({}),
    response: z.object({
      venues: z.array(z.object({
        id: z.number(), name: z.string(), kind: z.string(),
        spaceSlug: z.string(), passCodeEncNote: z.string(),
        protocolVersion: z.string(),
        lastVisitedAt: z.number().nullable(), notes: z.string(),
        createdAt: z.number(),
      })),
    }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const rows = await ctx.db<typeof schema>().select()
        .from(schema.visitVenues).orderBy(desc(schema.visitVenues.id));
      return { venues: rows };
    },
  }),
  visit_venue_delete: defineAction({
    description: "删除一条常去场所登记（不影响已发生的出游房间与记忆）。",
    request: z.object({ id: z.number().int() }),
    response: okOut,
    async handler(ctx, args): Promise<z.infer<typeof okOut>> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ctx.db<typeof schema>().delete(schema.visitVenues)
        .where(eq(schema.visitVenues.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
};
