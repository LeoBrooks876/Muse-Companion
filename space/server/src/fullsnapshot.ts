import { z, type Ctx } from "@hatch/space-sdk";
import { sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";
import {
  MIGRATION_ID, decodeBase64, deleteState, getState,
  setStates, sha256Hex, stableStringify,
} from "./shared";
import {
  SPECS, allRows, backfillIdMap, batchAll, captureManifest, importMedia, insertStmt,
  normalizeRow, rollbackMedia, type Row,
} from "./manifest";
import { ensureThumbnailsAll, fetchBlobBytes } from "./thumbs";

// 全量快照 v4（v1.9.0 图数分离）：13 分区完整行（含原 target ID 与
// character_id）、全部 ID 映射、owner_profile/characters/character_library、
// 核心运行态 app_state 键、主人身份卡参考图 blob；兼容读 v1/v2/v3。
// v4 清单（backups/<id>.manifest.json）只含纯数据 + blob 元数据
// （key/sha256/sizeBytes/contentType/backupBlobKey，严禁 dataBase64），
// 媒体字节按 SHA-256 内容寻址存 backups/media/<sha256> 增量去重，
// 备份内存恒定 O(单张图)。旧 v3 单文件内嵌 dataBase64 包继续可恢复。
// 空间内快照存瘦身版（v3 形状、无字节无 backupBlobKey）。
// restore 先校验哈希与媒体，损坏/冲突直接失败且不写行数据。

const rowSchema = z.record(
  z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]),
);
const fullSnapshotSchema = z.object({
  version: z.union([z.literal(3), z.literal(4)]),
  migrationId: z.string(),
  createdAt: z.number(),
  sections: z.record(z.string(), z.array(rowSchema)),
  idMap: z.array(z.object({
    domain: z.string(), sourceId: z.number(),
    targetId: z.number().nullable(), status: z.string(),
    characterId: z.string().default("default"),
  })),
  ownerProfile: z.array(rowSchema).default([]),
  characters: z.array(rowSchema).default([]),
  characterLibrary: z.array(rowSchema).default([]),
  // v1.6.0 商城商品（旧快照无此字段默认空，恢复不触碰现有货架）
  mallItems: z.array(rowSchema).default([]),
  // 不给 default：区分旧快照无此字段（不触碰）与新快照显式空数组（对齐清理）
  appState: z.array(z.object({ key: z.string(), value: z.string() })).optional(),
  blobs: z.array(z.object({
    key: z.string(), sha256: z.string().nullable(),
    sizeBytes: z.number().nullable(), contentType: z.string(),
    dataBase64: z.string().optional(),
    backupBlobKey: z.string().optional(),
  })),
});
export type FullSnapshot = z.infer<typeof fullSnapshotSchema>;

// v1.4.3（P0-2）：三表原始插入列名严格白名单（snake_case，对照 schema.ts）。
// 快照 JSON 的键拼进 SQL 前逐列校验，非法列名在解析阶段就拒绝、零写入。
const RAW_ALLOWED_COLS: Record<string, ReadonlySet<string>> = {
  owner_profile: new Set([
    "id", "owner_gender", "owner_address", "owner_role",
    "preferred_companion_gender", "include_partner", "partner_gender",
    "confirmed_at", "created_at", "updated_at",
  ]),
  character_library: new Set([
    "id", "card_id", "name", "gender", "age", "occupation", "city",
    "timezone", "appearance", "personality", "speaking_style", "likes",
    "dislikes", "relationship", "default_outfit", "voice_style",
    "story_hooks_json", "memory_seeds_json", "rules_json", "tags_json",
    "age_group", "relation_mode", "persona_json",
    "avatar_blob_key", "cover_blob_key", "source", "is_example",
    "hidden", "created_at", "updated_at",
  ]),
  mall_items: new Set([
    "id", "item_id", "name", "gender", "age_groups_json",
    "trait_tags_json", "style_tags_json", "season", "occasion",
    "pieces", "colors", "description", "rating", "image_blob_key",
    "image_sha256", "thumb_blob_key", "gen_prompt", "source", "hidden",
    "created_at", "updated_at",
  ]),
  characters: new Set([
    "id", "character_id", "display_name", "gender", "library_card_id",
    "companion_chat_id", "source", "is_active", "archived",
    "created_at", "updated_at",
  ]),
};
const snakeCol = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
function validateRawRows(table: string, rows: Row[]): void {
  const allow = RAW_ALLOWED_COLS[table];
  if (!allow) throw new Error(`快照含未知表 ${table}，已拒绝恢复、保留现场`);
  for (const row of rows) {
    const cols = Object.keys(row).map(snakeCol);
    if (cols.length === 0) {
      throw new Error(`快照表 ${table} 含空行，已拒绝恢复、保留现场`);
    }
    for (const col of cols) {
      if (!allow.has(col)) {
        throw new Error(`快照表 ${table} 含未知列名 ${col}，已拒绝恢复、保留现场`);
      }
    }
  }
}

// includeMedia 必填（v1.3.0）：每个调用点显式声明是否读媒体字节，
// 改默认的人必须逐个调用点确认；不读媒体的动作永不触发特权。
// 双哈希口径（v1.9.0）：slimSnapshotSha256=纯 DB + blob 元数据清单
// （无 backupBlobKey/dataBase64）的 stableStringify 哈希；
// mediaPackageSha256=确定性 Merkle 根
// sha256(slimHash + "\n" + blobs 的 "key:sha256:sizeBytes" 字典序逐行)。
export function slimOf(snapshot: FullSnapshot): FullSnapshot {
  return {
    ...snapshot,
    version: 3,
    blobs: snapshot.blobs.map(
      ({ dataBase64: _b, backupBlobKey: _k, ...rest }) => rest),
  };
}
export async function mediaPackageHashOf(
  snapshot: FullSnapshot, slimSnapshotSha256?: string,
): Promise<string> {
  const slimHash = slimSnapshotSha256
    ?? await sha256Hex(stableStringify(slimOf(snapshot)));
  const lines = snapshot.blobs
    .map((b) => `${b.key}:${b.sha256 ?? ""}:${b.sizeBytes ?? ""}`)
    .sort();
  return sha256Hex(`${slimHash}\n${lines.join("\n")}`);
}

export async function buildFullSnapshot(
  ctx: Ctx, opts: { includeMedia: boolean },
): Promise<{
  snapshot: FullSnapshot;
  mediaPackageSha256: string | null;
  slimSnapshotSha256: string;
  counts: Record<string, number>;
  mediaBytes: number; mediaIncluded: number; mediaUploaded: number;
}> {
  const sections: Record<string, Row[]> = {};
  const counts: Record<string, number> = {};
  const blobs: FullSnapshot["blobs"] = [];
  const seen = new Set<string>();
  let mediaUploaded = 0;
  const addBlob = async (key: string, rowSha: string | null, fallbackType: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    const head = await ctx.blobs.head(key).catch(() => null);
    const entry: FullSnapshot["blobs"][number] = {
      key, sha256: rowSha ?? head?.etag ?? null,
      sizeBytes: head?.sizeBytes ?? null,
      contentType: head?.contentType ?? fallbackType,
    };
    if (opts.includeMedia) {
      // v4 图数分离：逐张流式处理，恒定 O(单张图) 内存。
      // 先按内容寻址查 backups/media/<sha256>，已在位直接跳过（增量去重）；
      // 未命中才读这一张字节、验哈希、落盘、验回 etag 后释放引用。
      const knownSha = entry.sha256;
      const knownKey = knownSha ? `backups/media/${knownSha}` : null;
      const existing = knownKey
        ? await ctx.blobs.head(knownKey).catch(() => null) : null;
      if (knownSha && knownKey && existing && existing.etag === knownSha) {
        entry.sizeBytes = existing.sizeBytes ?? entry.sizeBytes;
        entry.backupBlobKey = knownKey;
      } else {
        const bytes = await fetchBlobBytes(ctx, key, entry.sha256);
        const hash = await sha256Hex(bytes);
        if (entry.sha256 && hash !== entry.sha256) {
          throw new Error(`媒体 ${key} 读回字节哈希与记录不一致，备份未生成`);
        }
        entry.sha256 = hash;
        entry.sizeBytes = bytes.length;
        const backupBlobKey = `backups/media/${hash}`;
        const inPlace = await ctx.blobs.head(backupBlobKey).catch(() => null);
        if (!inPlace || inPlace.etag !== hash) {
          await ctx.blobs.put(backupBlobKey, bytes, {
            contentType: entry.contentType,
          });
          const verify = await ctx.blobs.head(backupBlobKey).catch(() => null);
          if (!verify || verify.etag !== hash) {
            throw new Error(`媒体 ${key} 写入内容寻址库后哈希不一致，备份未生成`);
          }
          mediaUploaded += 1;
        }
        entry.backupBlobKey = backupBlobKey;
      }
    }
    blobs.push(entry);
  };
  for (const spec of SPECS) {
    const raw = await allRows(ctx, sql`SELECT * FROM ${sql.raw(spec.table)}
      WHERE migration_id = ${MIGRATION_ID} ORDER BY source_id`);
    const rows = raw.map((r) => {
      const out: Row = { id: r.id ?? null, characterId: r.characterId ?? "default", ...normalizeRow(spec, r) };
      if (spec.section === "photos") {
        out.thumbBlobKey = r.thumbBlobKey ?? null;
        out.thumbWidth = r.thumbWidth ?? null;
      }
      // v1.9.0：5 表 thumb_blob_key 随快照行走（清单字段外特殊处理，
      // 与相册 thumb 同口径，不进 manifest 逐字段核对）
      if (["scenes", "refs", "outfits", "library"].includes(spec.section)) {
        out.thumbBlobKey = r.thumbBlobKey ?? null;
      }
      return out;
    });
    sections[spec.section] = rows;
    counts[spec.section] = rows.length;
    for (const row of rows) {
      for (const bf of spec.blobFields) {
        const key = row[bf.key];
        if (typeof key !== "string" || !key) continue;
        await addBlob(key,
          bf.sha && typeof row[bf.sha] === "string" ? row[bf.sha] as string : null,
          "application/octet-stream");
      }
      const thumbKey = row.thumbBlobKey;
      if (typeof thumbKey === "string" && thumbKey) {
        await addBlob(thumbKey, null, "image/jpeg");
      }
      if (spec.section === "outfits" && typeof row.photosJson === "string") {
        try {
          const arr = JSON.parse(row.photosJson) as unknown;
          if (Array.isArray(arr)) {
            for (const k of arr) {
              if (typeof k === "string" && k) await addBlob(k, null, "image/jpeg");
            }
          }
        } catch { /* 坏 JSON 核对会报 */ }
      }
    }
  }
  // 全局主人身份卡参考图纳入 blobs（删光角色也不丢主人图）
  {
    const [partnerRow] = await allRows(ctx, sql`SELECT value FROM app_state
      WHERE key = 'owner_default_partner'`);
    try {
      const partner = JSON.parse(String(partnerRow?.value ?? "{}")) as {
        refImageKey?: string | null;
      };
      if (partner.refImageKey) await addBlob(partner.refImageKey, null, "image/jpeg");
    } catch { /* 身份卡坏了不挡备份，核对会报 */ }
  }
  // legacy 兼容扫描（仅旧备份/未迁移旧 doc）：旧档案残留的
  // maleLead.refImageKey 一并纳入 blobs 以免丢图，恢复后靠
  // ensureOwnerPartner lazy 迁移认领进全局卡；新 doc 无此字段。
  for (const row of sections.profile ?? []) {
    try {
      const doc = JSON.parse(String(row.docJson ?? "{}")) as {
        maleLead?: { refImageKey?: string | null };
      };
      const key = doc.maleLead?.refImageKey;
      if (key) await addBlob(key, null, "image/jpeg");
    } catch { /* 档案坏了不挡备份，核对会报 */ }
  }
  const mapRows = await allRows(ctx, sql`SELECT domain, source_id, target_id, status, character_id
    FROM id_map WHERE migration_id = ${MIGRATION_ID}
    ORDER BY character_id, domain, source_id`);
  const ownerRows = await allRows(ctx, sql`SELECT * FROM owner_profile`);
  const characterRows = await allRows(ctx, sql`SELECT * FROM characters ORDER BY id`);
  const libraryRows = await allRows(ctx, sql`SELECT * FROM character_library ORDER BY id`);
  const mallRows = await allRows(ctx, sql`SELECT * FROM mall_items ORDER BY id`)
    .catch(() => [] as Row[]);
  for (const row of mallRows) {
    const key = row.imageBlobKey;
    if (typeof key === "string" && key) {
      await addBlob(key,
        typeof row.imageSha256 === "string" ? row.imageSha256 : null,
        "image/jpeg");
    }
    const thumbKey = row.thumbBlobKey;
    if (typeof thumbKey === "string" && thumbKey) {
      await addBlob(thumbKey, null, "image/jpeg");
    }
  }
  for (const row of libraryRows) {
    for (const field of ["avatarBlobKey", "coverBlobKey"] as const) {
      const key = row[field];
      if (typeof key === "string" && key) await addBlob(key, null, "image/jpeg");
    }
  }
  const stateRows = await allRows(ctx, sql`SELECT key, value FROM app_state
    WHERE key LIKE 'story_chat:%' OR key LIKE 'story_state:%'
      OR key LIKE 'story_branch:%' OR key LIKE 'story_branch_package:%'
      OR key LIKE 'c:%:story_chat:%' OR key LIKE 'c:%:story_state:%'
      OR key LIKE 'c:%:story_branch:%' OR key LIKE 'c:%:story_branch_package:%'
      OR key = 'proactive_state' OR key LIKE 'c:%:proactive_state'
      OR key = 'voice_reply_enabled' OR key LIKE 'c:%:voice_reply_enabled'
      OR key = 'backup_settings' OR key = 'active_character_id'
      OR key = 'owner_default_partner'
      OR key = 'owner_partner_migrated_v2'`);
  const snapshot: FullSnapshot = {
    version: opts.includeMedia ? 4 : 3,
    migrationId: MIGRATION_ID, createdAt: Date.now(),
    sections,
    idMap: mapRows.map((r) => ({
      domain: String(r.domain), sourceId: Number(r.sourceId),
      targetId: r.targetId == null ? null : Number(r.targetId),
      status: String(r.status),
      characterId: String(r.characterId ?? "default"),
    })),
    ownerProfile: ownerRows,
    characters: characterRows,
    characterLibrary: libraryRows,
    mallItems: mallRows,
    appState: stateRows.map((r) => ({
      key: String(r.key), value: String(r.value),
    })),
    blobs,
  };
  // 空间内只存瘦身版（去字节/去 backupBlobKey，v3 形状），瘦身哈希单独记；
  // 旧键 full_snapshot_sha256 兼容读、新写 slim_snapshot_sha256 并删旧键。
  const slim = slimOf(snapshot);
  const slimJson = stableStringify(slim);
  const slimSnapshotSha256 = await sha256Hex(slimJson);
  await setStates(ctx, [
    ["full_snapshot_json", slimJson],
    ["slim_snapshot_sha256", slimSnapshotSha256],
    ["full_snapshot_at", String(snapshot.createdAt)],
  ]);
  await deleteState(ctx, "full_snapshot_sha256");
  return {
    snapshot,
    mediaPackageSha256: opts.includeMedia
      ? await mediaPackageHashOf(snapshot, slimSnapshotSha256) : null,
    slimSnapshotSha256,
    counts,
    mediaBytes: blobs.reduce((a, b) => a + (b.sizeBytes ?? 0), 0),
    mediaIncluded: blobs.length,
    mediaUploaded,
  };
}

export function parseFullSnapshot(json: string): FullSnapshot {
  let raw: unknown;
  try { raw = JSON.parse(json) as unknown; } catch {
    throw new Error("快照/备份包已损坏（JSON 解析失败），已保留现场、未写入任何数据");
  }
  // 兼容 v1/v2 快照：升级为 v3 形状读入（新增表缺省空，不覆盖现有）
  if (raw && typeof raw === "object"
    && [1, 2].includes((raw as { version?: unknown }).version as number)) {
    raw = { ...(raw as Record<string, unknown>), version: 3 };
  }
  const parsed = fullSnapshotSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error("快照/备份包已损坏（结构校验失败），已保留现场、未写入任何数据");
  }
  if (parsed.data.migrationId !== MIGRATION_ID) {
    throw new Error("快照/备份包 migration_id 不匹配，已保留现场、未写入任何数据");
  }
  // 三表列名白名单在解析阶段校验：非法列名零写入直接拒绝
  validateRawRows("owner_profile", parsed.data.ownerProfile);
  validateRawRows("characters", parsed.data.characters);
  validateRawRows("character_library", parsed.data.characterLibrary);
  validateRawRows("mall_items", parsed.data.mallItems);
  return parsed.data;
}

// 恢复端哈希断言（P2-4 抽取）：预期哈希 vs 包计算哈希不一致直接
// 抛错拒绝、零写入。loadFullSnapshot 与篡改自测共用同一条拒绝路径。
export async function assertSnapshotHash(
  snapshot: FullSnapshot, expectedSha256: string, label = "瘦身快照",
): Promise<string> {
  const actual = await sha256Hex(stableStringify(snapshot));
  if (actual !== expectedSha256) {
    throw new Error(`全量快照已损坏（${label}哈希不一致），已保留现场、未写入任何数据`);
  }
  return actual;
}

export async function loadFullSnapshot(
  ctx: Ctx,
): Promise<{ snapshot: FullSnapshot; slimSnapshotSha256: string }> {
  const json = await getState(ctx, "full_snapshot_json");
  // 旧键 full_snapshot_sha256 按瘦身哈希兼容读
  const slimSnapshotSha256 = await getState(ctx, "slim_snapshot_sha256")
    ?? await getState(ctx, "full_snapshot_sha256");
  if (!json || !slimSnapshotSha256) throw new Error("没有全量快照（或不完整），无法恢复");
  const snapshot = parseFullSnapshot(json);
  await assertSnapshotHash(snapshot, slimSnapshotSha256);
  return { snapshot, slimSnapshotSha256 };
}

// 只删本迁移范围全部行（自测演练用）；blob、清单、快照、非迁移行保留。
export async function clearFull(ctx: Ctx): Promise<Record<string, number>> {
  const db = ctx.db<typeof schema>();
  const deleted: Record<string, number> = {};
  const stmts: BatchItem<"sqlite">[] = [];
  for (const spec of SPECS) {
    const rows = await allRows(ctx, sql`SELECT id FROM ${sql.raw(spec.table)}
      WHERE migration_id = ${MIGRATION_ID}`);
    deleted[spec.section] = rows.length;
    stmts.push(db.run(sql`DELETE FROM ${sql.raw(spec.table)}
      WHERE migration_id = ${MIGRATION_ID}`) as BatchItem<"sqlite">);
  }
  stmts.push(db.run(sql`UPDATE id_map SET target_id = NULL, status = 'pending'
    WHERE migration_id = ${MIGRATION_ID}`) as BatchItem<"sqlite">);
  await batchAll(ctx, stmts);
  return deleted;
}

export async function restoreFullFromSnapshot(
  ctx: Ctx, snapshot: FullSnapshot,
): Promise<{
  created: Record<string, number>; thumbsCreated: number; mediaRestored: number;
}> {
  // 媒体先行，任一失败不写行数据：
  // v4：逐张确认 backups/media/<sha256> 在位且哈希一致（失败零写入），
  // 缺失的业务 key 逐张流式拷贝回并验 etag；
  // v3：包内有字节的验哈希落盘，无字节的要求目标在位且哈希一致。
  const withBytes = snapshot.blobs.filter((b) => b.dataBase64);
  const withoutBytes = snapshot.blobs.filter((b) => !b.dataBase64);
  let v4MediaRestored = 0;
  if (snapshot.version === 4) {
    for (const b of snapshot.blobs) {
      if (!b.sha256 || !b.backupBlobKey
        || b.backupBlobKey !== `backups/media/${b.sha256}`) {
        throw new Error(`v4 清单媒体 ${b.key} 缺内容寻址信息，已保留现场、未写入任何数据`);
      }
      const head = await ctx.blobs.head(b.backupBlobKey).catch(() => null);
      if (!head || head.etag !== b.sha256) {
        throw new Error(`v4 备份媒体 ${b.backupBlobKey} 缺失或哈希不一致，已保留现场、未写入任何数据`);
      }
    }
  } else {
    for (const b of withoutBytes) {
      const head = await ctx.blobs.head(b.key).catch(() => null);
      if (!head || !b.sha256 || head.etag !== b.sha256) {
        throw new Error(`快照 blob ${b.key} 缺失或哈希不一致且包内无字节，已保留现场、未写入任何数据（用含媒体的备份恢复可补回）`);
      }
    }
  }
  for (const b of withBytes) {
    const bytes = decodeBase64(b.dataBase64 ?? "");
    const hash = await sha256Hex(bytes);
    if (b.sha256 && hash !== b.sha256) {
      throw new Error(`备份包媒体 ${b.key} 字节哈希不一致，已保留现场、未写入任何数据`);
    }
    if (!b.sha256 && b.sizeBytes != null && bytes.length !== b.sizeBytes) {
      throw new Error(`备份包媒体 ${b.key} 无哈希且字节数与记录不一致，已保留现场、未写入任何数据`);
    }
  }
  // 冲突预检（v1.6.1 P0-12）：原 ID / 幂等键 / source_photo_key
  // 与其它迁移行冲突、或快照内部重复，一律失败保留现场，不静默丢行
  for (const spec of SPECS) {
    const rows = snapshot.sections[spec.section] ?? [];
    if (rows.length === 0) continue;
    const existing = await allRows(ctx, sql`SELECT id, source_id, migration_id,
      character_id, idempotency_key
      ${spec.section === "photos" ? sql`, source_photo_key` : sql``}
      FROM ${sql.raw(spec.table)}`);
    const seenIds = new Set<string>();
    const seenScoped = new Set<string>();
    const seenPhotoKeys = new Set<string>();
    for (const row of rows) {
      const cid = typeof row.characterId === "string" ? row.characterId : "default";
      const idem = cid === "default"
        ? `${MIGRATION_ID}:${spec.domain}:${String(row.sourceId)}`
        : `${MIGRATION_ID}:${cid}:${spec.domain}:${String(row.sourceId)}`;
      if (seenIds.has(String(row.id)) || seenScoped.has(`${cid}:${String(row.sourceId)}`)) {
        throw new Error(`快照${spec.label}含重复原 ID 或角色内 sourceId，已保留现场、未写入任何数据`);
      }
      seenIds.add(String(row.id));
      seenScoped.add(`${cid}:${String(row.sourceId)}`);
      const photoKey = spec.section === "photos" ? String(row.sourcePhotoKey ?? "") : "";
      if (photoKey) {
        if (seenPhotoKeys.has(photoKey)) {
          throw new Error("快照相册含重复 source_photo_key，已保留现场、未写入任何数据");
        }
        seenPhotoKeys.add(photoKey);
      }
      const clash = existing.find((r) => r.migrationId !== MIGRATION_ID
        && (r.id === row.id || r.idempotencyKey === idem
          || (photoKey && r.sourcePhotoKey === photoKey)));
      if (clash) {
        throw new Error(`${spec.label}原 ID ${String(row.id)} 或幂等键已被其它行占用，已保留现场、未写入任何数据`);
      }
    }
  }
  // v2.0.20 四表主键/唯一键内部去重预检（零写入）
  for (const [label, rows, keys] of [
    ["主人资料", snapshot.ownerProfile, ["id"]],
    ["角色", snapshot.characters, ["id", "characterId", "character_id"]],
    ["人物库", snapshot.characterLibrary, ["id", "cardId", "card_id"]],
    ["商城商品", snapshot.mallItems, ["id", "itemId", "item_id"]],
  ] as const) {
    for (const k of keys) {
      const seen = new Set<string>();
      for (const r of rows) {
        const v = (r as Record<string, unknown>)[k];
        if (v === undefined || v === null || v === "") continue;
        if (seen.has(String(v))) {
          throw new Error(`快照${label}含重复 ${k}，已保留现场、未写入任何数据`);
        }
        seen.add(String(v));
      }
    }
  }
  const media = await importMedia(ctx, withBytes.map((b) => ({
    key: b.key, sha256: b.sha256 ?? "", contentType: b.contentType,
    dataBase64: b.dataBase64,
  })));
  if (snapshot.version === 4) {
   try {
    // 业务 key 缺失/哈希不一致的逐张从内容寻址库流式拷贝回（O(单张图)）
    // v2.0.20 新建/覆写记入 media，失败统一回滚
    for (const b of snapshot.blobs) {
      const head = await ctx.blobs.head(b.key).catch(() => null);
      if (head && head.etag === b.sha256) continue;
      if (!head) {
        if (!media.newKeys.includes(b.key)) media.newKeys.push(b.key);
      } else if (!media.overwritten.some((o) => o.key === b.key)) {
        const oldBytes = await fetchBlobBytes(ctx, b.key, head.etag)
          .catch(() => null);
        if (!oldBytes || await sha256Hex(oldBytes) !== head.etag) {
          throw new Error(`v4 媒体 ${b.key} 已存在且原字节备份失败，已保留现场、未写入行数据`);
        }
        media.overwritten.push({ key: b.key, bytes: oldBytes,
          contentType: head.contentType ?? b.contentType });
      }
      const bytes = await fetchBlobBytes(ctx, b.backupBlobKey ?? "", b.sha256);
      if (await sha256Hex(bytes) !== b.sha256) {
        throw new Error(`v4 备份媒体 ${b.key} 读回字节哈希不一致，已保留现场、未写入行数据`);
      }
      await ctx.blobs.put(b.key, bytes, { contentType: b.contentType });
      const verify = await ctx.blobs.head(b.key).catch(() => null);
      if (!verify || verify.etag !== b.sha256) {
        throw new Error(`v4 备份媒体 ${b.key} 拷贝回后哈希不一致，已保留现场、未写入行数据`);
      }
      v4MediaRestored += 1;
    }
   } catch (err) {
     await rollbackMedia(ctx, media).catch(() => null);
     throw err;
   }
  }
  const db = ctx.db<typeof schema>();
  const stmts: BatchItem<"sqlite">[] = [];
  // v1.4.1 原子覆盖：同一 batch 先删快照范围旧行（本 migration 全部
  // 角色），再插入快照行与映射（显式 character_id），非空库真回退。
  for (const spec of SPECS) {
    stmts.push(db.run(sql`DELETE FROM ${sql.raw(spec.table)}
      WHERE migration_id = ${MIGRATION_ID}`) as BatchItem<"sqlite">);
  }
  stmts.push(db.run(sql`DELETE FROM id_map
    WHERE migration_id = ${MIGRATION_ID}`) as BatchItem<"sqlite">);
  for (const spec of SPECS) {
    for (const row of snapshot.sections[spec.section] ?? []) {
      stmts.push(insertStmt(ctx, spec, normalizeRow(spec, row),
        MIGRATION_ID, Number(row.id),
        typeof row.characterId === "string" ? row.characterId : "default",
        true) as BatchItem<"sqlite">);
    }
  }
  for (const row of snapshot.sections.photos ?? []) {
    if (typeof row.thumbBlobKey === "string" && row.thumbBlobKey) {
      stmts.push(db.run(sql`UPDATE photos
        SET thumb_blob_key = ${row.thumbBlobKey},
            thumb_width = ${typeof row.thumbWidth === "number" ? row.thumbWidth : null}
        WHERE id = ${Number(row.id)} AND migration_id = ${MIGRATION_ID}`,
      ) as BatchItem<"sqlite">);
    }
  }
  // v1.9.0：5 表 thumb_blob_key 恢复回填（mall_items 走原始行插入自带列）
  for (const [section, table] of [
    ["scenes", "scenes"], ["refs", "character_ref_images"],
    ["outfits", "outfits"], ["library", "wardrobe_library"],
  ] as const) {
    for (const row of snapshot.sections[section] ?? []) {
      if (typeof row.thumbBlobKey === "string" && row.thumbBlobKey) {
        stmts.push(db.run(sql`UPDATE ${sql.raw(table)}
          SET thumb_blob_key = ${row.thumbBlobKey}
          WHERE id = ${Number(row.id)} AND migration_id = ${MIGRATION_ID}`,
        ) as BatchItem<"sqlite">);
      }
    }
  }
  // 快照内映射去重（同角色/域/source 只留一条，防复合唯一键整批失败）
  const seenMap = new Set<string>();
  for (const m of snapshot.idMap) {
    const cid = m.characterId ?? "default";
    const mapKey = `${cid}:${m.domain}:${m.sourceId}`;
    if (seenMap.has(mapKey)) continue;
    seenMap.add(mapKey);
    const idem = cid === "default"
      ? `${MIGRATION_ID}:${m.domain}:${m.sourceId}`
      : `${MIGRATION_ID}:${cid}:${m.domain}:${m.sourceId}`;
    stmts.push(db.run(sql`
      INSERT INTO id_map (migration_id, character_id, domain, source_id, target_id, idempotency_key, status)
      VALUES (${MIGRATION_ID}, ${cid}, ${m.domain}, ${m.sourceId}, ${m.targetId},
        ${idem}, ${m.status})
      ON CONFLICT DO UPDATE SET target_id = excluded.target_id,
        idempotency_key = excluded.idempotency_key, status = excluded.status`,
    ) as BatchItem<"sqlite">);
  }
  // v3 三表 + 运行态（旧快照为空则不触碰现有）
  const insertRaw = (table: string, row: Row) => {
    validateRawRows(table, [row]);
    const cols = Object.keys(row).map(snakeCol);
    const vals = Object.values(row).map((v) =>
      typeof v === "boolean" ? (v ? 1 : 0) : v);
    return db.run(sql`INSERT INTO ${sql.raw(table)}
      (${sql.raw(cols.join(", "))})
      VALUES (${sql.join(vals.map((v) => sql`${v}`), sql`, `)})`) as BatchItem<"sqlite">;
  };
  if (snapshot.ownerProfile.length > 0) {
    stmts.push(db.run(sql`DELETE FROM owner_profile`) as BatchItem<"sqlite">);
    for (const r of snapshot.ownerProfile) stmts.push(insertRaw("owner_profile", r));
  }
  if (snapshot.characters.length > 0) {
    stmts.push(db.run(sql`DELETE FROM characters`) as BatchItem<"sqlite">);
    for (const r of snapshot.characters) stmts.push(insertRaw("characters", r));
  }
  if (snapshot.characterLibrary.length > 0) {
    stmts.push(db.run(sql`DELETE FROM character_library`) as BatchItem<"sqlite">);
    for (const r of snapshot.characterLibrary) stmts.push(insertRaw("character_library", r));
  }
  if (snapshot.mallItems.length > 0) {
    stmts.push(db.run(sql`DELETE FROM mall_items`) as BatchItem<"sqlite">);
    for (const r of snapshot.mallItems) stmts.push(insertRaw("mall_items", r));
  }
  if (snapshot.appState !== undefined) {
    // 对齐运行态：删快照之后新增的同范围脏键（新快照显式为空也清理）
    const keepKeys = new Set(snapshot.appState.map((x) => x.key));
    const dirty = await allRows(ctx, sql`SELECT key FROM app_state
      WHERE key LIKE 'story_chat:%' OR key LIKE 'story_state:%'
        OR key LIKE 'story_branch:%' OR key LIKE 'story_branch_package:%'
        OR key LIKE 'c:%:story_chat:%' OR key LIKE 'c:%:story_state:%'
        OR key LIKE 'c:%:story_branch:%' OR key LIKE 'c:%:story_branch_package:%'
        OR key = 'proactive_state' OR key LIKE 'c:%:proactive_state'
        OR key = 'voice_reply_enabled' OR key LIKE 'c:%:voice_reply_enabled'
        OR key = 'backup_settings' OR key = 'active_character_id'
        OR key = 'owner_default_partner'
        OR key = 'owner_partner_migrated_v2'`);
    for (const d of dirty) {
      const key = String(d.key);
      if (!keepKeys.has(key)) {
        stmts.push(db.run(sql`DELETE FROM app_state WHERE key = ${key}`) as BatchItem<"sqlite">);
      }
    }
    for (const s of snapshot.appState) {
      stmts.push(db.run(sql`INSERT INTO app_state (key, value, updated_at)
        VALUES (${s.key}, ${s.value}, ${Date.now()})
        ON CONFLICT(key) DO UPDATE SET value = excluded.value,
          updated_at = excluded.updated_at`) as BatchItem<"sqlite">);
    }
  }
  // 旧备份无主人卡迁移标记：清掉现存标记，恢复后首次读取由
  // ensureOwnerPartner 从旧 doc 的 legacy maleLead 认领主人资料
  // （含 appState 缺失的 v1/v2 快照；新备份带标记则原样保留）。
  if (!snapshot.appState?.some(
    (x) => x.key === "owner_partner_migrated_v2")) {
    stmts.push(db.run(sql`DELETE FROM app_state
      WHERE key = 'owner_partner_migrated_v2'`) as BatchItem<"sqlite">);
    stmts.push(db.run(sql`DELETE FROM pilot_state
      WHERE key = 'owner_partner_migrated_v2'`) as BatchItem<"sqlite">);
  }
  try {
    await batchAll(ctx, stmts);
  } catch (e) {
    // batch 失败回滚本次新建/覆写媒体，现场保留
    await rollbackMedia(ctx, media);
    throw e;
  }
  const thumbs = await ensureThumbnailsAll(ctx);
  // 恢复后清单与库对齐：目标角色取快照激活角色，其次快照档案行
  // 角色（旧快照无 characters 表时），再解析当前激活；用目标 cid
  // 补 id_map 并第二遍读回捕获清单（origin 如实标
  // captured-from-target，不冒充源清单），核对随之查对角色。
  const snapActive = snapshot.characters.find(
    (r) => r.isActive === 1 || r.isActive === true
      || r.is_active === 1 || r.is_active === true);
  const snapProfile = (snapshot.sections.profile ?? [])[0];
  const snapActiveId = snapActive?.characterId ?? snapActive?.character_id;
  const targetCid = (typeof snapActiveId === "string" && snapActiveId)
    || (typeof snapProfile?.characterId === "string" && snapProfile.characterId)
    || undefined;
  await backfillIdMap(ctx, targetCid).catch(() => null);
  await captureManifest(ctx, targetCid).catch(() => null);
  const created: Record<string, number> = {};
  for (const spec of SPECS) {
    const actual = await allRows(ctx, sql`SELECT id FROM ${sql.raw(spec.table)}
      WHERE migration_id = ${MIGRATION_ID}`);
    created[spec.section] = actual.length;
  }
  return { created, thumbsCreated: thumbs.created, mediaRestored: media.written + v4MediaRestored };
}

export async function restoreFull(
  ctx: Ctx,
): Promise<{ created: Record<string, number>; thumbsCreated: number }> {
  const { snapshot } = await loadFullSnapshot(ctx);
  const r = await restoreFullFromSnapshot(ctx, snapshot);
  return { created: r.created, thumbsCreated: r.thumbsCreated };
}
