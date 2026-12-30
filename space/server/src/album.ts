import { defineAction, z, type Ctx } from "@hatch/space-sdk";
import { and, desc, eq, sql } from "drizzle-orm";
import * as schema from "./schema";
import {
  MIGRATION_ID, activeCharacterId, decodeBase64, getState, markStale,
  setState, sha256Hex,
} from "./shared";
import { syncManifestMutable } from "./manifest";
import { photoOut, photoToOut } from "./outs";
import {
  ensureBlobThumbnail, readBuiltinSeedPhoto, seedPhotoPrivileged,
  thumbPrivileged,
} from "./thumbs";

// 相册补图（主人令）：时尚杂志目录框架生成，随构件打包在
// album-seed/ 下，只留本地不推送仓库。何佳雯 v2.0.15 海边度假
// 3 张、v2.0.16 写真 4 张、v2.0.17 换姿势角度 3 张他拍；
// 林知遥 v2.0.18 写真 2 张他拍（阳台露背礼服背影 / 海边礁石
// 仰拍坐姿镂空连体泳装，不看镜头）；v2.0.19 再补 4 张他拍
// （酒红丝绒晚礼服仰拍 / 墨绿旗袍侧坐 / 海边碎花长裙仰拍 /
// 黑色缎面礼服镜前侧面；海边比基尼与私房吊带裙 2 张被生成
// 服务拦截，未成图）。
// v2.0.19 修「没找到她」：旧版 default 角色 displayName 为空、
// 名字只在档案 docJson.name 里（界面靠 doc.name 回退显示），
// 补图只查 displayName/libraryCardId 必然漏掉她；现一并查档案名。
// 幂等：每批按 sourcePhotoKey 查缺补缺，补过后写各自 app_state
// 标记，主人删掉照片也不会被重新塞回；不抢封面、不标最爱。
type AlbumSeedBatch = {
  files: [string, string][]; marker: string; note: string;
  keyPrefix: string; sourceIdOffset: number;
};
const HE_JIAWEN_SEED_BATCHES: AlbumSeedBatch[] = [
  {
    files: [
      ["hjw-01.webp", "海边木栈道·白色比基尼"],
      ["hjw-02.webp", "沙滩伞下·深蓝连体泳装"],
      ["hjw-03.webp", "海边露台·碎花连衣裙"],
    ],
    marker: "hjw_beach_album_seeded_v1",
    note: "夏日海边度假照，性感知性时尚杂志泳装目录风",
    keyPrefix: "hjw-beach",
    sourceIdOffset: 800,
  },
  {
    files: [
      ["hjw-04.webp", "宴会厅走廊·酒红丝绒晚礼服"],
      ["hjw-05.webp", "茶馆庭院·墨绿丝绒旗袍"],
      ["hjw-06.webp", "度假村泳池·黑色镂空连体泳装"],
      ["hjw-07.webp", "黄昏海滩·条纹比基尼纱笼裙"],
    ],
    marker: "hjw_portraits_album_seeded_v1",
    note: "性感知性写真，时尚杂志目录风（晚礼服/旗袍/海边泳装）",
    keyPrefix: "hjw-portrait",
    sourceIdOffset: 900,
  },
  {
    files: [
      ["hjw-08.webp", "海边步道·祖母绿丝绸裙"],
      ["hjw-09.webp", "阳台夜色·香槟露背礼服"],
      ["hjw-10.webp", "沙滩俯拍·锈红比基尼"],
    ],
    marker: "hjw_angles_album_seeded_v1",
    note: "他拍写真，换姿势角度（仰拍全身/背影/俯拍躺姿），时尚杂志目录风",
    keyPrefix: "hjw-angle",
    sourceIdOffset: 1000,
  },
];
const HE_JIAWEN_SEED_TOTAL =
  HE_JIAWEN_SEED_BATCHES.reduce((n, b) => n + b.files.length, 0);
const LIN_ZHIYAO_SEED_BATCHES: AlbumSeedBatch[] = [
  {
    files: [
      ["lzy-23.webp", "阳台夜色·香槟露背礼服背影"],
      ["lzy-24.webp", "海边礁石·黑色镂空连体泳装"],
    ],
    marker: "lzy_portraits_album_seeded_v1",
    note: "他拍写真，换姿势角度（背影/仰拍坐姿），时尚杂志目录风",
    keyPrefix: "lzy-portrait",
    sourceIdOffset: 1100,
  },
  {
    files: [
      ["lzy-25.webp", "酒店楼梯·酒红丝绒晚礼服"],
      ["lzy-26.webp", "茶馆庭院·墨绿丝绒旗袍"],
      ["lzy-27.webp", "海边木栈道·碎花吊带长裙"],
      ["lzy-28.webp", "酒店长廊·黑色缎面礼服"],
    ],
    marker: "lzy_portraits2_album_seeded_v1",
    note: "他拍写真，换姿势角度（仰拍/侧坐/仰拍行走/镜前侧面），时尚杂志目录风",
    keyPrefix: "lzy-portrait2",
    sourceIdOffset: 1200,
  },
];
const LIN_ZHIYAO_SEED_TOTAL =
  LIN_ZHIYAO_SEED_BATCHES.reduce((n, b) => n + b.files.length, 0);

// 补一批：标记已写直接跳过（删图不回塞）；查缺补缺后写标记。
async function seedAlbumBatch(
  ctx: Ctx, cid: string, have: Set<string>, batch: AlbumSeedBatch,
): Promise<number> {
  if (await getState(ctx, batch.marker)) return 0;
  // v2.0.22 缺文件跳过标记（24 小时内不重复空跑；文件补齐后
  // 次日自动重试，不永久堵死补图）
  const missingMarker = `${batch.marker}:missing`;
  try {
    const raw = await getState(ctx, missingMarker);
    if (raw) {
      const at = (JSON.parse(raw) as { at?: number }).at ?? 0;
      if (Date.now() - at < 86_400_000) return 0;
    }
  } catch { /* 标记损坏按无处理 */ }
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  let added = 0;
  const missing: string[] = [];
  for (const [i, [file, title]] of batch.files.entries()) {
    const sourcePhotoKey = `${batch.keyPrefix}-${file}`;
    if (have.has(sourcePhotoKey)) continue;
    // v2.0.22 种图文件不在本机（只留本地不入仓，仓库版/新装
    // 可能缺）：单张跳过记日志，不抛错阻断后续批次
    let seedBase64: string;
    try {
      seedBase64 = await readBuiltinSeedPhoto(ctx, file);
    } catch (e) {
      missing.push(file);
      console.warn(`album seed 跳过缺失种图 ${file}：${
        e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const bytes = decodeBase64(seedBase64);
    const sha = await sha256Hex(bytes);
    const key = `album-seed/${cid}-${file}`;
    await ctx.blobs.put(key, bytes, { contentType: "image/webp" });
    const sourceId = now + batch.sourceIdOffset + i;
    const idem = `${MIGRATION_ID}:${cid}:album:${sourceId}`;
    const [row] = await db.insert(schema.photos).values({
      migrationId: MIGRATION_ID, characterId: cid, sourceId,
      sourcePhotoKey, idempotencyKey: idem,
      title, note: batch.note,
      category: "out", mediaType: "photo", mimeType: "image/webp",
      blobKey: key, blobSha256: sha, isCover: false,
      sourceCreatedAt: now + i,
    }).returning({ id: schema.photos.id });
    await db.run(sql`
      INSERT INTO id_map (migration_id, character_id, domain, source_id, target_id, idempotency_key, status)
      VALUES (${MIGRATION_ID}, ${cid}, 'album', ${sourceId},
        (SELECT id FROM photos WHERE idempotency_key = ${idem}),
        ${idem}, 'migrated')
      ON CONFLICT DO UPDATE SET target_id = excluded.target_id`);
    if (row) {
      const thumb = await ensureBlobThumbnail(ctx, {
        srcKey: key, srcSha: sha,
        dstKey: `thumbs/photo-${row.id}-480.jpg`,
      }).catch(() => null);
      if (thumb) {
        await db.update(schema.photos)
          .set({ thumbBlobKey: thumb.key, thumbWidth: thumb.width })
          .where(eq(schema.photos.id, row.id));
      }
    }
    have.add(sourcePhotoKey);
    added += 1;
  }
  if (missing.length > 0) {
    // 有缺失不写完成标记（文件补齐后可再补），只写跳过标记防
    // 每次打开空间反复空跑同一批
    await setState(ctx, missingMarker, JSON.stringify({
      at: Date.now(), files: missing,
    })).catch(() => null);
  } else {
    await setState(ctx, batch.marker, cid);
  }
  return added;
}

// 相册域：SQL 分页（WHERE+LIMIT/OFFSET+COUNT）、480px 真缩略图（客户端生成后上传落盘）。
export const albumActions = {
  album_list: defineAction({
    description: "SQL 分页列出相册照片（可按分类/最爱筛选），返回本页照片（含缩略图 URL）与筛选后总数。",
    request: z.object({
      offset: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(100).default(12),
      category: z.enum(["all", "work", "daily", "out"]).default("all"),
      favoriteOnly: z.boolean().default(false),
    }),
    response: z.object({
      photos: z.array(photoOut), total: z.number(),
      offset: z.number(), limit: z.number(),
    }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const conds = [
        eq(schema.photos.migrationId, MIGRATION_ID),
        eq(schema.photos.characterId, cid),
        eq(schema.photos.trashed, 0),
        ...(args.category === "all" ? [] : [eq(schema.photos.category, args.category)]),
        ...(args.favoriteOnly ? [eq(schema.photos.isFavorite, true)] : []),
      ];
      const where = and(...conds);
      const [countRow] = await db.select({ n: sql<number>`count(*)` })
        .from(schema.photos).where(where);
      const page = await db.select().from(schema.photos).where(where)
        .orderBy(desc(schema.photos.sourceCreatedAt), desc(schema.photos.id)).limit(args.limit).offset(args.offset);
      return {
        photos: await Promise.all(page.map((r) => photoToOut(ctx, r))),
        total: Number(countRow?.n ?? 0), offset: args.offset, limit: args.limit,
      };
    },
  }),

  album_toggle_favorite: defineAction({
    description: "切换一张相册照片的最爱（album 域）；同步清单并标记旧核对过期。",
    request: z.object({ id: z.number().int() }),
    response: z.object({ id: z.number(), isFavorite: z.boolean() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const [row] = await db.select().from(schema.photos)
        .where(and(eq(schema.photos.id, args.id), eq(schema.photos.characterId, cid)));
      if (!row) throw new Error("照片不存在（或不属于当前角色）");
      const next = !row.isFavorite;
      await db.update(schema.photos).set({ isFavorite: next }).where(eq(schema.photos.id, args.id));
      await syncManifestMutable(ctx, "photos", row.sourceId, { isFavorite: next }, row.characterId);
      await markStale(ctx, ["core", "media"]);
      ctx.invalidateQueries();
      return { id: args.id, isFavorite: next };
    },
  }),

  album_set_thumbnail: defineAction({
    description: "保存一张照片的 480px 缩略图（JPEG base64，验宽后落 blob 并回填 thumb 字段）。",
    request: z.object({
      id: z.number().int(),
      dataBase64: z.string().min(100).max(2_000_000),
      width: z.number().int().min(1).max(480),
    }),
    response: z.object({ id: z.number(), thumbWidth: z.number(), thumbSha256: z.string() }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const [row] = await db.select().from(schema.photos)
        .where(and(eq(schema.photos.id, args.id), eq(schema.photos.characterId, cid)));
      if (!row) throw new Error("照片不存在（或不属于当前角色）");
      const bytes = decodeBase64(args.dataBase64);
      const hash = await sha256Hex(bytes);
      const key = `thumbs/photo-${row.id}-480.jpg`;
      await ctx.blobs.put(key, bytes, { contentType: "image/jpeg" });
      const head = await ctx.blobs.head(key).catch(() => null);
      if (!head || head.etag !== hash) throw new Error("缩略图落盘后哈希不一致");
      await db.update(schema.photos)
        .set({ thumbBlobKey: key, thumbWidth: args.width })
        .where(eq(schema.photos.id, args.id));
      await markStale(ctx, ["media"]);
      ctx.invalidateQueries();
      return { id: args.id, thumbWidth: args.width, thumbSha256: hash };
    },
  }),

  album_seed_he_jiawen_beach: defineAction({
    privileged: [...seedPhotoPrivileged, ...thumbPrivileged],
    description: "给何佳雯补上写真照（海边度假3张+晚礼服/旗袍/海边泳装写真4张+仰拍全身/背影/俯拍躺姿他拍3张共10张，幂等查缺补缺，补过不再重复；找不到何佳雯角色时如实返回 found=false）。",
    request: z.object({}),
    response: z.object({
      found: z.boolean(), characterId: z.string().nullable(),
      added: z.number(), total: z.number(),
    }),
    async handler(ctx: Ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const chars = await db.select().from(schema.characters);
      const target = chars.find((c) => !c.archived && c.displayName === "何佳雯")
        ?? chars.find((c) => !c.archived && c.displayName === "何嘉敏")
        ?? chars.find((c) => !c.archived
          && c.libraryCardId === "card_f_001_wen_zhixia");
      if (!target) {
        return { found: false, characterId: null, added: 0, total: HE_JIAWEN_SEED_TOTAL };
      }
      const cid = target.characterId;
      const existing = await db.select({ k: schema.photos.sourcePhotoKey })
        .from(schema.photos)
        .where(and(eq(schema.photos.migrationId, MIGRATION_ID),
          eq(schema.photos.characterId, cid)));
      const have = new Set(existing.map((r) => r.k));
      let added = 0;
      for (const batch of HE_JIAWEN_SEED_BATCHES) {
        added += await seedAlbumBatch(ctx, cid, have, batch);
      }
      if (added > 0) {
        await markStale(ctx, ["core", "media"]);
        ctx.invalidateQueries();
      }
      return { found: true, characterId: cid, added, total: HE_JIAWEN_SEED_TOTAL };
    },
  }),

  album_seed_lin_zhiyao_portraits: defineAction({
    privileged: [...seedPhotoPrivileged, ...thumbPrivileged],
    description: "给林知遥补上写真照（阳台露背礼服背影/海边礁石镂空连体泳装/酒红丝绒晚礼服/墨绿旗袍/海边碎花长裙/黑色缎面礼服共6张他拍，幂等查缺补缺，补过不再重复；按显示名、人物卡或档案名认人，优先补当前角色，找不到林知遥时如实返回 found=false）。",
    request: z.object({}),
    response: z.object({
      found: z.boolean(), characterId: z.string().nullable(),
      added: z.number(), total: z.number(),
    }),
    async handler(ctx: Ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const chars = await db.select().from(schema.characters);
      // 旧版 default 角色 displayName 为空、名字只在档案 docJson.name
      // （界面靠 doc.name 回退显示「林知遥·当前」），只查角色表会漏掉她。
      const profiles = await db.select({
        characterId: schema.characterProfile.characterId,
        docJson: schema.characterProfile.docJson,
      }).from(schema.characterProfile);
      const profileName = new Map(profiles.map((p) => {
        try {
          const name = (JSON.parse(p.docJson) as { name?: unknown }).name;
          return [p.characterId, typeof name === "string" ? name.trim() : ""] as const;
        } catch { return [p.characterId, ""] as const; }
      }));
      const isLin = (c: (typeof chars)[number]) => !c.archived
        && (c.displayName === "林知遥"
          || c.libraryCardId === "card_f_021_lin_zhiyao"
          || profileName.get(c.characterId) === "林知遥");
      const target = chars.find((c) => c.isActive && isLin(c))
        ?? chars.find(isLin);
      if (!target) {
        return { found: false, characterId: null, added: 0, total: LIN_ZHIYAO_SEED_TOTAL };
      }
      const cid = target.characterId;
      const existing = await db.select({ k: schema.photos.sourcePhotoKey })
        .from(schema.photos)
        .where(and(eq(schema.photos.migrationId, MIGRATION_ID),
          eq(schema.photos.characterId, cid)));
      const have = new Set(existing.map((r) => r.k));
      let added = 0;
      for (const batch of LIN_ZHIYAO_SEED_BATCHES) {
        added += await seedAlbumBatch(ctx, cid, have, batch);
      }
      if (added > 0) {
        await markStale(ctx, ["core", "media"]);
        ctx.invalidateQueries();
      }
      return { found: true, characterId: cid, added, total: LIN_ZHIYAO_SEED_TOTAL };
    },
  }),
};
