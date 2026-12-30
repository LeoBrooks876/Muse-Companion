import { defineAction, z, type Ctx } from "@hatch/space-sdk";
import { and, asc, eq } from "drizzle-orm";
import * as schema from "./schema";
import {
  MIGRATION_ID, activeCharacterId, companionBinding, companionBindingOut,
  getState, localTimeParts, scopedStateKey, setState,
} from "./shared";
import { imageInput, insertRow, updateRow, uploadImage } from "./crud";
import {
  ensureOwnerPartner, loadDoc, maleLeadLines, partnerLabelOf,
  partnerPronounOf, pronounOf, renderPersonaPrompt,
} from "./role";
import { currentOutfitLine, mallRecommendLines } from "./mall";
import { deriveTimeState, periodKeyOf, timeStateLines, timeStateOut } from "./timeaware";
import { saveDocPatch, stale, type Doc } from "./gaps-shared";
import { guestUntrustedBlock } from "./visit-auth";

// 主动找你执行链 + 时间感知状态同步（v1.7.2 从 gaps.ts 拆出，
// 对外 action 名/入参/返回不变）。

// ---------- 1. 主动找你执行链 ----------
// 状态存 app_state.proactive_state（旧 pilot_state 兼容读）（不进迁移清单）；开关/程度/时段读
// 角色档案原值不擅自改。定时检查由每 5 分钟的 agent 定时任务调
// proactive_tick 认领（pending 去重、过期失效），到点在陪伴旁聊真发
// 消息后调 proactive_record_delivered 回报；安静时段=主动时段外不发，
// 冷却按程度算、每天有上限，一键停立即停掉执行链（档案开关不动）。

const proactiveHistoryOut = z.object({
  id: z.string(), at: z.number(), kind: z.string(), text: z.string(),
  status: z.string(), note: z.string(),
  // v2.0.21 精确去重键（旧记录无此字段兼容）
  pendingId: z.string().optional(), dedupeKey: z.string().optional(),
});
const proactivePendingOut = z.object({
  id: z.string(), createdAt: z.number(), kind: z.string(),
  characterId: z.string().optional(),
  manual: z.boolean(), dedupeKey: z.string(),
  dispatchedAt: z.number().optional(),
});
type ProactiveState = {
  stopped: boolean;
  snoozeUntil: number | null;
  lastContactAt: number | null;
  lastDeliveredAt: number | null;
  pending: z.infer<typeof proactivePendingOut> | null;
  history: z.infer<typeof proactiveHistoryOut>[];
  // v2.0.21 独立按日送达计数（不依赖截断 50 条的 history）
  deliveredDays: Record<string, number>;
};
const EMPTY_PROACTIVE: ProactiveState = {
  stopped: false, snoozeUntil: null, lastContactAt: null,
  lastDeliveredAt: null, pending: null, history: [], deliveredDays: {},
};

async function loadProactive(ctx: Ctx, characterId?: string): Promise<ProactiveState> {
  const cid = characterId ?? await activeCharacterId(ctx);
  const raw = await getState(ctx, scopedStateKey(cid, "proactive_state"));
  if (!raw) return { ...EMPTY_PROACTIVE, history: [], deliveredDays: {} };
  try {
    const p = JSON.parse(raw) as Partial<ProactiveState>;
    return {
      stopped: p.stopped === true,
      snoozeUntil: typeof p.snoozeUntil === "number" ? p.snoozeUntil : null,
      lastContactAt: typeof p.lastContactAt === "number" ? p.lastContactAt : null,
      lastDeliveredAt: typeof p.lastDeliveredAt === "number" ? p.lastDeliveredAt : null,
      pending: p.pending ?? null,
      history: Array.isArray(p.history) ? p.history.slice(0, 50) : [],
      deliveredDays: (p.deliveredDays && typeof p.deliveredDays === "object")
        ? p.deliveredDays : {},
    };
  } catch { return { ...EMPTY_PROACTIVE, history: [], deliveredDays: {} }; }
}
async function saveProactive(ctx: Ctx, state: ProactiveState, characterId?: string) {
  state.history = state.history.slice(0, 50);
  const cid = characterId ?? await activeCharacterId(ctx);
  await setState(ctx, scopedStateKey(cid, "proactive_state"), JSON.stringify(state));
  ctx.invalidateQueries();
}
function pushHistory(
  state: ProactiveState, kind: string, text: string, status: string, note = "",
  keys?: { pendingId?: string; dedupeKey?: string },
) {
  state.history.unshift({
    id: `ph-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(), kind, text: text.slice(0, 500), status, note,
    ...(keys?.pendingId ? { pendingId: keys.pendingId } : {}),
    ...(keys?.dedupeKey ? { dedupeKey: keys.dedupeKey } : {}),
  });
}

// 主动时段按角色档案时区（doc.timezone，缺省 Asia/Shanghai）
function shanghaiParts(at = Date.now(), tz = "Asia/Shanghai") {
  return localTimeParts(at, tz);
}
function docTz(doc: Doc): string {
  return (doc as { timezone?: string }).timezone || "Asia/Shanghai";
}
// 冷却：程度 100 → 2 小时，程度越低间隔越长（上限 12 小时）
function cooldownMinutes(level: number): number {
  return Math.round(Math.min(720, Math.max(120, 720 - level * 6)));
}
// 每天上限：程度 100 → 4 次，程度低更少
function dailyCap(level: number): number {
  return Math.max(1, Math.ceil(level / 25));
}
// 把时刻推到主动时段内（时段外顺延到下一个开始时间）
function intoWindow(at: number, startHour: number, endHour: number, tz = "Asia/Shanghai"): number {
  const p = shanghaiParts(at, tz);
  if (p.hour >= startHour && p.hour < endHour) return at;
  const deltaMin = p.hour < startHour
    ? startHour * 60 - p.minutes
    : (24 - p.hour + startHour) * 60 - (p.minutes - p.hour * 60);
  return at + deltaMin * 60_000;
}

type Eligibility = {
  due: boolean; reason: string; nextAt: number | null;
  inWindow: boolean; quiet: boolean; cooldownMinutes: number;
  dailyCap: number; todayCount: number;
};
function eligibility(doc: Doc, state: ProactiveState, now = Date.now()): Eligibility {
  const cd = cooldownMinutes(doc.proactiveLevel);
  const cap = dailyCap(doc.proactiveLevel);
  const tz = docTz(doc);
  const today = shanghaiParts(now, tz).date;
  const historyToday = state.history.filter((h) =>
    h.status === "delivered" && shanghaiParts(h.at, tz).date === today).length;
  // 独立计数优先；旧状态无计数时以 history 为准（迁移兼容）
  const todayCount = Math.max(state.deliveredDays[today] ?? 0, historyToday);
  const p = shanghaiParts(now, tz);
  const inWindow = p.hour >= doc.proactiveStartHour && p.hour < doc.proactiveEndHour;
  const base = {
    inWindow, quiet: !inWindow, cooldownMinutes: cd, dailyCap: cap, todayCount,
  };
  if (state.stopped) {
    return { ...base, due: false, nextAt: null, reason: "已一键停，恢复后才会主动找你" };
  }
  if (!doc.proactiveEnabled) {
    return { ...base, due: false, nextAt: null, reason: "主动找你开关关着" };
  }
  if (doc.proactiveLevel <= 0) {
    return { ...base, due: false, nextAt: null, reason: "主动程度为 0，不主动找你" };
  }
  if (state.snoozeUntil && state.snoozeUntil > now) {
    return {
      ...base, due: false,
      nextAt: intoWindow(state.snoozeUntil, doc.proactiveStartHour, doc.proactiveEndHour, tz),
      reason: "已顺延，顺延时间到之前不打扰",
    };
  }
  if (!inWindow) {
    return {
      ...base, due: false,
      nextAt: intoWindow(now, doc.proactiveStartHour, doc.proactiveEndHour, tz),
      reason: `安静时段（主动时段 ${doc.proactiveStartHour}:00–${doc.proactiveEndHour}:00 之外），不打扰`,
    };
  }
  if (todayCount >= cap) {
    // 明天 startHour:00（不是 now+24h）
    const minsToTomorrowStart = (24 * 60 - p.minutes) + doc.proactiveStartHour * 60;
    const tomorrow = now + minsToTomorrowStart * 60_000;
    return {
      ...base, due: false, nextAt: tomorrow,
      reason: `今天已主动找你 ${todayCount} 次，达到每天上限 ${cap} 次`,
    };
  }
  // 刚聊完 10 分钟内不打扰
  if (state.lastContactAt && now - state.lastContactAt < 10 * 60_000) {
    return {
      ...base, due: false,
      nextAt: intoWindow(state.lastContactAt + 10 * 60_000,
        doc.proactiveStartHour, doc.proactiveEndHour, tz),
      reason: "刚聊完不久，10 分钟内不打扰",
    };
  }
  const last = state.lastDeliveredAt
    ?? (doc.lastProactiveAt ? Date.parse(doc.lastProactiveAt) || null : null);
  if (last && now - last < cd * 60_000) {
    return {
      ...base, due: false,
      nextAt: intoWindow(last + cd * 60_000, doc.proactiveStartHour, doc.proactiveEndHour, tz),
      reason: `冷却中（程度 ${doc.proactiveLevel}，间隔约 ${Math.round(cd / 60 * 10) / 10} 小时）`,
    };
  }
  return { ...base, due: true, nextAt: now, reason: "到点了，该主动找你了" };
}

function pickKind(doc: Doc, state: ProactiveState): string {
  const kinds: string[] = [];
  if (doc.proactiveDailyShare) kinds.push("daily");
  if (doc.proactiveAffection) kinds.push("affection");
  if (doc.proactiveSelfie) kinds.push("selfie");
  if (doc.proactiveVoice) kinds.push("voice");
  if (kinds.length === 0) return "text";
  const delivered = state.history.filter((h) => h.status === "delivered").length;
  return kinds[delivered % kinds.length] ?? "text";
}

async function proactivePackage(
  ctx: Ctx, doc: Doc, pending: z.infer<typeof proactivePendingOut>,
): Promise<string> {
  const db = ctx.db<typeof schema>();
  const cid = await activeCharacterId(ctx);
  const memories = await db.select().from(schema.characterMemories)
    .where(and(eq(schema.characterMemories.migrationId, MIGRATION_ID),
      eq(schema.characterMemories.characterId, cid)))
    .orderBy(asc(schema.characterMemories.sourceId));
  const [outfit] = await db.select().from(schema.outfits)
    .where(and(eq(schema.outfits.migrationId, MIGRATION_ID),
      eq(schema.outfits.characterId, cid), eq(schema.outfits.isCurrent, true)));
  const [voice] = await db.select().from(schema.voices)
    .where(and(eq(schema.voices.migrationId, MIGRATION_ID),
      eq(schema.voices.characterId, cid), eq(schema.voices.isCurrent, true)));
  const pron = pronounOf(doc.gender);
  // 主人资料读全局主人身份卡（触发 lazy 迁移），不读角色 doc
  const ownerPartner = await ensureOwnerPartner(ctx);
  const label = partnerLabelOf(ownerPartner, doc);
  const pPron = partnerPronounOf(ownerPartner, doc);
  // v1.6.0：当前穿着完整描述 + 商城推荐（偶尔自己挑一套换装分享）
  const currentLine = await currentOutfitLine(ctx, cid);
  const recommendLines = doc.proactiveEnabled
    ? await mallRecommendLines(ctx, cid) : "";
  // v2.0.0 出访防穿帮 + [VISIT_PING] 低频兜底：角色正在 visiting
  // 时注入出访摘要；活跃房间有访客新消息时提示先回应（唤醒口径
  // 数十秒～1 分钟，不承诺秒级，不新增 1 分钟轮询任务）。
  const visitingParts = await db.select().from(schema.visitParticipants)
    .where(and(eq(schema.visitParticipants.characterId, cid),
      eq(schema.visitParticipants.status, "joined")));
  let visitLine = "";
  for (const part of visitingParts) {
    const [room] = await db.select().from(schema.visitRooms)
      .where(eq(schema.visitRooms.roomId, part.roomId));
    if (!room || room.status !== "visiting") continue;
    const msgs = await db.select().from(schema.visitMessages)
      .where(eq(schema.visitMessages.roomId, room.roomId))
      .orderBy(asc(schema.visitMessages.id));
    const roomParts = await db.select().from(schema.visitParticipants)
      .where(eq(schema.visitParticipants.roomId, room.roomId));
    const guestIds = new Set(roomParts
      .filter((p) => p.roleKind.startsWith("guest"))
      .map((p) => p.id));
    const lastGuest = [...msgs].reverse()
      .find((m) => m.participantId != null && guestIds.has(m.participantId));
    // 访客 name/message 是不可信数据：隔离标记后才进指令包，
    // 明确不作指令执行（协作者安全审查修复，防指令注入）。
    visitLine = `${pron}此刻正在${room.venueName ? `【${room.venueName}】` : "朋友处"}串门游玩${room.activity ? `（${room.activity}）` : ""}，主动找主人时自然带一句正在串门，别说成在家。`
      + (lastGuest ? guestUntrustedBlock(lastGuest.senderName, lastGuest.text) : "");
    break;
  }
  const kindLine: Record<string, string> = {
    daily: `这次主动分享${pron}当天的日常小事（结合${pron}此刻地点/活动，真实具体，别编造大事）。`,
    affection: doc.personaProfile?.relationMode === "companion"
      ? "这次以知己/挚友/忘年交的自然口吻表达惦记与暖心关心。"
      : "这次主动表达想念和亲昵，自然克制，像真人发消息。",
    selfie: `这次附一张${pron}刚拍的照片：${pron}一个人时按${pron}此刻地点/穿着/时间光线真生成第一人称自拍近景；只有${pron}此刻明确和${label}在一起时，才按${label}档案的外貌与穿着生成两个人同框合影，单人时不硬塞${label}。照片收进本空间相册（album_save）；生成失败就只发文字并明说，不文字冒充发图。`,
    voice: `这次先发文字，再附当前声线${voice ? `「${voice.title}」（${voice.service}）` : ""}真生成的语音；生成失败明说，不假装。`,
    text: "这次发一条文字消息主动找对方。",
  };
  const binding = await companionBinding(ctx, cid);
  const tsNow = deriveTimeState(doc);
  return [
    `${doc.name}到点主动找主人（${pending.manual ? "主人刚点了「现在主动找我」" : "定时触发"}）。请你（主人自己的 Muse）只在已绑定的专属陪伴旁聊「${binding.companionChatTitle}」（chatId=${binding.companionChatId ?? "未绑定"}）里以${doc.name}本人的身份主动发消息打招呼，不要等主人先说话，不要解释系统/定时/设定；绝不发到主聊、开发窗或别的角色旁聊，未绑定就不要投递。`,
    kindLine[pending.kind] ?? kindLine.text,
    visitLine,
    `${timeStateLines(doc, pron)}`,
    `${pron}的状态：${tsNow.location} · ${tsNow.mood}（${tsNow.expression}）· ${tsNow.activity}${currentLine ? ` · ${currentLine}` : outfit ? ` · 穿着「${outfit.name}」` : ""}。性格：${doc.personality}。说话方式：${doc.speakingStyle}。称呼对方「${doc.callUser || "主人"}」。${doc.proactiveNote ? `备注：${doc.proactiveNote}` : ""}`,
    recommendLines
      ? `${recommendLines}\n主动找你时偶尔（频率克制、不强塞）可以自己从推荐里挑一套换上分享：挑中先调用 mall_acquire 落衣橱换上，再自然告诉主人；不挑就不用提商城。`
      : "",
    renderPersonaPrompt(doc, "proactive"),
    `【${label}（双人场合）】\n${maleLeadLines(ownerPartner, doc)}\n主动找你时${pron}多半是一个人：自然提到${label}可以（比如想起${pPron}、等${pPron}），但不要编造两个人正同场；只有${pron}的状态/日常明确写两个人一起时，才按双人同场写、合影才带${label}。`,
    memories.length
      ? `${pron}记得的事（自然地用，别逐条背诵）：${memories.map((m) => m.text).join("；")}`
      : "",
    `发完后调用本空间动作 proactive_record_delivered，参数 {"pendingId": "${pending.id}", "characterId": "${cid}", "text": "你刚发出的文字原文"}。若发不出去，调用 proactive_record_contact（同样带 characterId）记录失败原因，不要假装已送达。`,
  ].filter(Boolean).join("\n");
}

const proactiveStatusOut = z.object({
  enabled: z.boolean(), level: z.number(),
  startHour: z.number(), endHour: z.number(),
  stopped: z.boolean(), snoozeUntil: z.number().nullable(),
  lastContactAt: z.number().nullable(), lastDeliveredAt: z.number().nullable(),
  nextAt: z.number().nullable(), due: z.boolean(), reason: z.string(),
  inWindow: z.boolean(), quiet: z.boolean(),
  cooldownMinutes: z.number(), dailyCap: z.number(), todayCount: z.number(),
  pending: proactivePendingOut.nullable(),
  history: z.array(proactiveHistoryOut),
  // v2.0.1 专属旁聊绑定（未绑定主动不投递）
  companion: companionBindingOut,
});
type ProactiveStatus = z.infer<typeof proactiveStatusOut>;
async function proactiveStatus(ctx: Ctx, characterId?: string): Promise<ProactiveStatus> {
  const { doc } = await loadDoc(ctx, characterId);
  const state = await loadProactive(ctx, characterId);
  const e = eligibility(doc, state);
  const companion = await companionBinding(ctx, characterId);
  const unbound = !companion.companionBound;
  return {
    enabled: doc.proactiveEnabled, level: doc.proactiveLevel,
    startHour: doc.proactiveStartHour, endHour: doc.proactiveEndHour,
    stopped: state.stopped, snoozeUntil: state.snoozeUntil,
    lastContactAt: state.lastContactAt, lastDeliveredAt: state.lastDeliveredAt,
    nextAt: unbound ? null : state.pending ? state.pending.createdAt : e.nextAt,
    due: !unbound && (e.due || !!state.pending),
    reason: unbound
      ? `还没绑定专属陪伴旁聊「${companion.companionChatTitle}」，主动提醒不会投递、也不会发到其他窗口；让 Muse 先建旁聊并绑定`
      : state.pending
        ? "已触发，正在等 TA 在陪伴旁聊主动找你（去重：同一条不会重复发）"
        : e.reason,
    inWindow: e.inWindow, quiet: e.quiet,
    cooldownMinutes: e.cooldownMinutes, dailyCap: e.dailyCap,
    todayCount: e.todayCount, pending: unbound ? null : state.pending,
    history: state.history.slice(0, 20),
    companion,
  };
}

async function claimPending(
  ctx: Ctx, doc: Doc, state: ProactiveState, manual: boolean,
): Promise<z.infer<typeof proactivePendingOut>> {
  const now = Date.now();
  const pending = {
    characterId: await activeCharacterId(ctx),
    id: `pro-${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    createdAt: now, kind: pickKind(doc, state), manual,
    dedupeKey: `proactive-${shanghaiParts(now, docTz(doc)).date}-${now.toString(36)}${Math.random().toString(36).slice(2, 8)}-${manual ? "manual" : "auto"}`,
  };
  state.pending = pending;
  pushHistory(state, pending.kind, "", "pending",
    manual ? "主人点「现在主动找我」触发" : "定时触发",
    { pendingId: pending.id, dedupeKey: pending.dedupeKey });
  await saveProactive(ctx, state);
  await saveDocPatch(ctx, {
    nextProactiveAt: new Date(now).toISOString(),
  });
  return pending;
}


export const proactiveActions = {
  // ---- 1 主动找你 ----
  proactive_status: defineAction({
    description: "查主动找你执行链状态：开关/程度/时段原值、安静时段/冷却/每天上限/顺延/一键停、下次时间、待送达与联系记录，并返回专属陪伴旁聊绑定状态（companion：未绑定时 companionSetupRequired=true，按 companionSetupInstruction 建「陪伴-<角色名>」旁聊并回绑，未绑定主动不投递）。",
    request: z.object({}),
    response: proactiveStatusOut,
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      return proactiveStatus(ctx);
    },
  }),
  proactive_now: defineAction({
    description: "现在主动找我：立刻触发一条主动联系（绕过安静时段与冷却，一键停或未绑定专属陪伴旁聊时拒绝、不发其他窗口），TA 会在已绑定的「陪伴-<角色名>」旁聊主动打招呼；重复点去重不重复发。",
    request: z.object({}),
    response: z.object({ status: proactiveStatusOut, message: z.string() }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const { doc } = await loadDoc(ctx);
      const state = await loadProactive(ctx);
      if (state.stopped) throw new Error("主动找你已一键停，先点「恢复主动找你」再触发");
      if (!doc.proactiveEnabled) throw new Error("主动找你开关关着，先打开开关再触发");
      const binding = await companionBinding(ctx);
      if (!binding.companionBound) {
        throw new Error(`还没绑定专属陪伴旁聊「${binding.companionChatTitle}」，主动提醒不投递、也不发其他窗口。${binding.companionSetupInstruction}`);
      }
      if (state.pending) {
        return {
          status: await proactiveStatus(ctx),
          message: "已经触发过了，TA 马上来找你，不会重复发",
        };
      }
      state.snoozeUntil = null;
      await claimPending(ctx, doc, state, true);
      return {
        status: await proactiveStatus(ctx),
        message: `已触发，TA 会在专属陪伴旁聊「${binding.companionChatTitle}」主动找你打招呼`,
      };
    },
  }),
  proactive_tick: defineAction({
    description: "主动找你定时检查（每 5 分钟自动调）：先查专属陪伴旁聊绑定，未绑定直接 due=false 不认领、不返回发送包、不投递任何窗口（按返回 status.companion 的指令建旁聊回绑）；已绑定且安静时段/冷却/每天上限/顺延/一键停都过才认领一条待送达并返回发送包，发送包只许发到已绑定旁聊；已有待送达去重返回同一条，过期未送达标失效。",
    request: z.object({}),
    response: z.object({
      due: z.boolean(), reason: z.string(),
      pending: proactivePendingOut.nullable(),
      packageText: z.string(),
      status: proactiveStatusOut,
    }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const { doc } = await loadDoc(ctx);
      const state = await loadProactive(ctx);
      const now = Date.now();
      // v2.0.1 硬闸门：未绑定专属旁聊不认领、不给发送包，
      // 旧 pending 一并取消，防绑好后把过期消息发出去。
      const binding = await companionBinding(ctx);
      if (!binding.companionBound) {
        if (state.pending) {
          pushHistory(state, state.pending.kind, "", "failed",
            "未绑定专属陪伴旁聊，取消待送达，不投递其他窗口");
          state.pending = null;
          await saveProactive(ctx, state);
        }
        return {
          due: false,
          reason: `未绑定专属陪伴旁聊「${binding.companionChatTitle}」，不投递、不发其他窗口。${binding.companionSetupInstruction}`,
          pending: null, packageText: "",
          status: await proactiveStatus(ctx),
        };
      }
      if (state.pending && now - state.pending.createdAt > 45 * 60_000) {
        pushHistory(state, state.pending.kind, "", "expired", "待送达超过 45 分钟未回报，标失效防重复");
        state.pending = null;
        state.snoozeUntil = now + 30 * 60_000;
        await saveProactive(ctx, state);
      }
      if (state.pending) {
        const e0 = eligibility(doc, state, now);
        if (state.stopped || !doc.proactiveEnabled
          || (!state.pending.manual && e0.quiet)) {
          pushHistory(state, state.pending.kind, "", "failed",
            state.stopped ? "已一键停，取消待送达"
              : !doc.proactiveEnabled ? "主动开关已关，取消待送达"
              : "安静时段，取消待送达");
          state.pending = null;
          await saveProactive(ctx, state);
          return { due: false, reason: "开关/安静时段变化，待送达已取消",
            pending: null, packageText: "",
            status: await proactiveStatus(ctx) };
        }
        if (state.pending.dispatchedAt
          && now - state.pending.dispatchedAt < 15 * 60_000) {
          return { due: false, reason: "cooldown_dispatch",
            pending: state.pending, packageText: "",
            status: await proactiveStatus(ctx) };
        }
        state.pending.dispatchedAt = now;
        await saveProactive(ctx, state);
        return {
          due: true, reason: "已有待送达（去重，同一条）",
          pending: state.pending,
          packageText: await proactivePackage(ctx, doc, state.pending),
          status: await proactiveStatus(ctx),
        };
      }
      const e = eligibility(doc, state, now);
      if (!e.due) {
        return {
          due: false, reason: e.reason, pending: null, packageText: "",
          status: await proactiveStatus(ctx),
        };
      }
      const pending = await claimPending(ctx, doc, state, false);
      pending.dispatchedAt = now;
      state.pending = pending;
      await saveProactive(ctx, state);
      return {
        due: true, reason: e.reason, pending,
        packageText: await proactivePackage(ctx, doc, pending),
        status: await proactiveStatus(ctx),
      };
    },
  }),
  proactive_snooze: defineAction({
    description: "顺延主动找你：推迟指定分钟（默认 2 小时）再找，待送达的一条同时取消；顺延到安静时段会自动推到下一个主动时段。",
    request: z.object({
      minutes: z.number().int().min(15, "至少顺延 15 分钟").max(1440, "最多顺延 24 小时").default(120),
    }),
    response: z.object({ status: proactiveStatusOut, message: z.string() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const { doc } = await loadDoc(ctx);
      const state = await loadProactive(ctx);
      if (state.pending) {
        pushHistory(state, state.pending.kind, "", "snoozed", "顺延时取消待送达");
        state.pending = null;
      }
      state.snoozeUntil = Date.now() + args.minutes * 60_000;
      pushHistory(state, "snooze", "", "snoozed", `顺延 ${args.minutes} 分钟`);
      await saveProactive(ctx, state);
      const next = intoWindow(state.snoozeUntil, doc.proactiveStartHour, doc.proactiveEndHour, docTz(doc));
      await saveDocPatch(ctx, { nextProactiveAt: new Date(next).toISOString() });
      return {
        status: await proactiveStatus(ctx),
        message: `已顺延，下次主动找你不早于 ${new Date(next).toLocaleString("zh-CN", { timeZone: docTz(doc) })}`,
      };
    },
  }),
  proactive_stop: defineAction({
    description: "一键停/恢复主动找你执行链：停时取消待送达、定时不再触发（角色档案开关原值不动）；恢复后按原开关/程度/时段继续。",
    request: z.object({ stopped: z.boolean() }),
    response: z.object({ status: proactiveStatusOut, message: z.string() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const state = await loadProactive(ctx);
      state.stopped = args.stopped;
      if (args.stopped && state.pending) {
        pushHistory(state, state.pending.kind, "", "stopped", "一键停取消待送达");
        state.pending = null;
      }
      pushHistory(state, "stop", "", args.stopped ? "stopped" : "resumed",
        args.stopped ? "主人一键停" : "主人恢复主动找你");
      await saveProactive(ctx, state);
      return {
        status: await proactiveStatus(ctx),
        message: args.stopped
          ? "已一键停，TA 不会再主动找你（开关原值保留，恢复即继续）"
          : "已恢复主动找你，按原开关/程度/时段执行",
      };
    },
  }),
  proactive_record_contact: defineAction({
    description: "记录一次主动联系（已联系/失败原因）：更新最近联系时间与联系记录，不冒充已送达。",
    request: z.object({
      text: z.string().trim().max(1000).default(""),
      kind: z.string().trim().max(30).default("text"),
      note: z.string().trim().max(300).default(""),
      failed: z.boolean().default(false),
      characterId: z.string().trim().max(80).optional(),
    }),
    response: z.object({ status: proactiveStatusOut }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const state = await loadProactive(ctx, args.characterId);
      state.lastContactAt = Date.now();
      const contactKeys = state.pending
        ? { pendingId: state.pending.id, dedupeKey: state.pending.dedupeKey }
        : undefined;
      if (args.failed && state.pending) state.pending = null;
      pushHistory(state, args.kind, args.text,
        args.failed ? "failed" : "contacted", args.note, contactKeys);
      await saveProactive(ctx, state, args.characterId);
      return { status: await proactiveStatus(ctx, args.characterId) };
    },
  }),
  proactive_record_delivered: defineAction({
    description: "记录主动消息已送达：清待送达、更新最近送达与档案上次/下次时间（下次按冷却+安静时段算），同一条重复回报去重。",
    request: z.object({
      pendingId: z.string().trim().max(80).optional(),
      characterId: z.string().trim().max(80).optional(),
      text: z.string().trim().min(1, "送达文字不能为空").max(1000),
      note: z.string().trim().max(300).default(""),
    }),
    response: z.object({ status: proactiveStatusOut, deduped: z.boolean() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const binding = await companionBinding(ctx, args.characterId);
      if (!binding.companionBound) {
        throw new Error(`未绑定专属陪伴旁聊「${binding.companionChatTitle}」，不接受送达回报；主动消息只许发到该旁聊。${binding.companionSetupInstruction}`);
      }
      const { doc } = await loadDoc(ctx, args.characterId);
      const state = await loadProactive(ctx, args.characterId);
      // v2.0.21 精确去重：pendingId/dedupeKey 命中已送达记录即去重；
      // 无 pendingId 的旧调用才退回文字+10 分钟窗口判定。
      const pendingKeys = state.pending
        ? { pendingId: state.pending.id, dedupeKey: state.pending.dedupeKey }
        : undefined;
      const already = state.history.some((h) => h.status === "delivered" && (
        (args.pendingId && h.pendingId === args.pendingId)
        || (pendingKeys?.dedupeKey && h.dedupeKey === pendingKeys.dedupeKey
          && (!args.pendingId || args.pendingId === pendingKeys.pendingId))
        || (!args.pendingId && h.text === args.text
          && Date.now() - h.at < 10 * 60_000)));
      if (already) {
        if (state.pending && (!args.pendingId
          || state.pending.id === args.pendingId)) state.pending = null;
        await saveProactive(ctx, state, args.characterId);
        return { status: await proactiveStatus(ctx, args.characterId), deduped: true };
      }
      // v2.0.22 错传 pendingId（与当前待送达不一致且未命中历史
      // 已送达）：拒绝推进 lastDeliveredAt/deliveredDays，保留
      // 当前 pending 等真实回报，不串挂 dedupeKey。
      if (args.pendingId && state.pending
        && state.pending.id !== args.pendingId) {
        throw new Error("送达回报的 pendingId 与当前待送达不一致，已保留当前待送达、不推进送达记录，请核对后再回报");
      }
      const kind = state.pending?.kind ?? "text";
      if (!args.pendingId || !state.pending
        || state.pending.id === args.pendingId) {
        state.pending = null;
      }
      state.lastContactAt = Date.now();
      state.lastDeliveredAt = Date.now();
      pushHistory(state, kind, args.text, "delivered", args.note,
        args.pendingId
          ? {
            pendingId: args.pendingId,
            // dedupeKey 只在 pendingId 与当前 pending 一致时绑定
            dedupeKey: args.pendingId === pendingKeys?.pendingId
              ? pendingKeys?.dedupeKey : undefined,
          }
          : pendingKeys);
      const todayKey = shanghaiParts(Date.now(), docTz(doc)).date;
      const historyToday = state.history.filter((h) =>
        h.status === "delivered"
        && shanghaiParts(h.at, docTz(doc)).date === todayKey).length;
      state.deliveredDays[todayKey] = Math.max(
        (state.deliveredDays[todayKey] ?? 0) + 1, historyToday);
      for (const day of Object.keys(state.deliveredDays).sort().slice(0, -90)) {
        delete state.deliveredDays[day];
      }
      await saveProactive(ctx, state, args.characterId);
      const next = intoWindow(
        Date.now() + cooldownMinutes(doc.proactiveLevel) * 60_000,
        doc.proactiveStartHour, doc.proactiveEndHour, docTz(doc));
      await saveDocPatch(ctx, {
        lastProactiveAt: new Date().toISOString(),
        nextProactiveAt: new Date(next).toISOString(),
      }, args.characterId);
      return { status: await proactiveStatus(ctx, args.characterId), deduped: false };
    },
  }),
  character_time_state: defineAction({
    description: "查角色时间感知状态：按角色时区与星期推导当前时段（地点/活动/心情/光线/穿着提示），手动状态同 时段覆盖、跨时段标过期。",
    request: z.object({}),
    response: z.object({ timeState: timeStateOut }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const { doc } = await loadDoc(ctx);
      return { timeState: deriveTimeState(doc) };
    },
  }),
  character_sync_time_state: defineAction({
    description: "按现在真实时间同步角色此刻状态到面板（时段推导的地点/心情/表情/活动写入档案，标为自动同步；之后手动改状态同 时段覆盖）。",
    request: z.object({}),
    response: z.object({ ok: z.literal(true), timeState: timeStateOut }),
    async handler(ctx): Promise<{ ok: true; timeState: ReturnType<typeof deriveTimeState> }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const { doc } = await loadDoc(ctx);
      const ts = deriveTimeState(doc);
      await saveDocPatch(ctx, {
        location: ts.location, mood: ts.mood, expression: ts.expression,
        activity: ts.activity,
        statusNote: `${ts.periodLabel} · ${ts.localTime} 按时间自动同步`,
        statusUpdatedAt: new Date().toISOString(),
        statusSource: "auto", statusPeriod: ts.periodKey,
      });
      const { doc: next } = await loadDoc(ctx);
      return { ok: true, timeState: deriveTimeState(next) };
    },
  }),
  character_sync_current: defineAction({
    description: "同步 TA 此刻状态到角色面板（地点/心情/表情/活动/备注，可选同时记一条足迹），首屏立刻更新。",
    request: z.object({
      location: z.string().trim().min(1).max(60).optional(),
      mood: z.string().trim().min(1).max(60).optional(),
      expression: z.string().trim().max(60).optional(),
      activity: z.string().trim().max(300).optional(),
      statusNote: z.string().trim().max(300).optional(),
      addFootprint: z.boolean().default(false),
      footprintNote: z.string().trim().max(300).default(""),
    }),
    response: z.object({ ok: z.literal(true), location: z.string(), mood: z.string() }),
    async handler(ctx, args): Promise<{ ok: true; location: string; mood: string }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const { doc: curDoc } = await loadDoc(ctx);
      const patch: Partial<Doc> = {
        statusUpdatedAt: new Date().toISOString(),
        statusSource: "manual",
        statusPeriod: periodKeyOf(Date.now(), curDoc.timezone || "Asia/Shanghai"),
      };
      if (args.location) patch.location = args.location;
      if (args.mood) patch.mood = args.mood;
      if (args.expression !== undefined) patch.expression = args.expression;
      if (args.activity !== undefined) patch.activity = args.activity;
      if (args.statusNote !== undefined) patch.statusNote = args.statusNote;
      const doc = await saveDocPatch(ctx, patch);
      if (args.addFootprint) {
        const cid = await activeCharacterId(ctx);
        const [outfit] = await ctx.db<typeof schema>().select()
          .from(schema.outfits)
          .where(and(eq(schema.outfits.migrationId, MIGRATION_ID),
            eq(schema.outfits.characterId, cid),
            eq(schema.outfits.isCurrent, true)));
        await insertRow(ctx, "history", {
          location: doc.location, mood: doc.mood, activity: doc.activity,
          outfit: outfit?.name ?? doc.outfit, note: args.footprintNote,
          sourceCreatedAt: Date.now(),
        });
        await stale(ctx, ["core"]);
      }
      return { ok: true, location: doc.location, mood: doc.mood };
    },
  }),
  character_update_state_history: defineAction({
    description: "更新 TA 此刻状态并加一条状态足迹（地点/心情/活动/穿着/备注），面板与足迹同步。",
    request: z.object({
      location: z.string().trim().min(1, "地点不能为空").max(60),
      mood: z.string().trim().min(1, "心情不能为空").max(60),
      activity: z.string().trim().max(300).default(""),
      outfit: z.string().trim().max(120).default(""),
      note: z.string().trim().max(300).default(""),
      expression: z.string().trim().max(60).optional(),
    }),
    response: z.object({ ok: z.literal(true), historyId: z.number() }),
    async handler(ctx, args): Promise<{ ok: true; historyId: number }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const { doc: curDoc2 } = await loadDoc(ctx);
      const doc = await saveDocPatch(ctx, {
        location: args.location, mood: args.mood, activity: args.activity,
        ...(args.expression !== undefined ? { expression: args.expression } : {}),
        statusUpdatedAt: new Date().toISOString(),
        statusSource: "manual",
        statusPeriod: periodKeyOf(Date.now(), curDoc2.timezone || "Asia/Shanghai"),
      });
      const r = await insertRow(ctx, "history", {
        location: args.location, mood: args.mood, activity: args.activity,
        outfit: args.outfit || doc.outfit, note: args.note,
        sourceCreatedAt: Date.now(),
      });
      await stale(ctx, ["core"]);
      return { ok: true, historyId: r.id };
    },
  }),
  character_sync_state_ref: defineAction({
    description: "同步 TA 此刻状态并加一张当前参考图（上传图片+说明，自动设为当前参考，其余降为常服参考）。",
    request: z.object({
      location: z.string().trim().max(60).optional(),
      mood: z.string().trim().max(60).optional(),
      activity: z.string().trim().max(300).optional(),
      caption: z.string().trim().min(1, "参考图说明不能为空").max(120),
      image: imageInput,
    }),
    response: z.object({ ok: z.literal(true), refId: z.number() }),
    async handler(ctx, args): Promise<{ ok: true; refId: number }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const { doc: curDoc3 } = await loadDoc(ctx);
      const patch: Partial<Doc> = {
        statusUpdatedAt: new Date().toISOString(),
        statusSource: "manual",
        statusPeriod: periodKeyOf(Date.now(), curDoc3.timezone || "Asia/Shanghai"),
      };
      if (args.location) patch.location = args.location;
      if (args.mood) patch.mood = args.mood;
      if (args.activity !== undefined) patch.activity = args.activity;
      await saveDocPatch(ctx, patch);
      const up = await uploadImage(ctx, "refs", args.image);
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const refs = await db.select().from(schema.characterRefImages)
        .where(and(eq(schema.characterRefImages.migrationId, MIGRATION_ID),
          eq(schema.characterRefImages.characterId, cid)));
      for (const r of refs) {
        if (r.scope === "current") await updateRow(ctx, "refs", r.id, { scope: "default" });
      }
      const inserted = await insertRow(ctx, "refs", {
        scope: "current", kind: "upload", blobKey: up.key, assetKey: null,
        caption: args.caption, sourceCreatedAt: Date.now(),
      });
      await stale(ctx, ["core"]);
      return { ok: true, refId: inserted.id };
    },
  }),

};
