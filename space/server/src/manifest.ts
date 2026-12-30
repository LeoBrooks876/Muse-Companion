import { z, type Ctx, type SpaceDb } from "@hatch/space-sdk";
import { sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";
import {
  MIGRATION_ID, activeCharacterId, decodeBase64, getState, setState, sha256Hex,
  snake, stableStringify, type Check,
  safeJsonParse, withBackupGcLock,
} from "./shared";

// 私有清单引擎（P0-1/3/5/6）：实例行数据与媒体字节不进源码。
// 来源二选一：导入参数 payloadJson（源数据+媒体 base64，落盘前验 SHA-256），
// 或 manifest_capture 从当前库第二遍读回生成（origin 标注，不冒充源核对）。
// 清单只存 app_state 私有键（旧 pilot_state 兼容读）；核对逐字段对照清单、按行内 blob key 回读哈希、
// ID 映射逐条反查目标行。

export type Row = Record<string, string | number | boolean | null>;
type MediaItem = { key: string; sha256: string; contentType: string; dataBase64?: string };
export type Manifest = {
  version: 1;
  migrationId: string;
  origin: "import-payload" | "captured-from-target";
  capturedAt: number;
  coverPhotoSourceId: number | null;
  // v2.0.4：清单作用域角色（捕获/导入时定版）；旧清单无此字段，
  // 核对时按 resolveVerifyCharacterId 解析当前激活角色兼容。
  characterId?: string;
  sections: Record<string, Row[]>;
  media: MediaItem[];
};

type Spec = {
  section: string; // 清单分区名
  table: string; // SQL 表名（白名单常量）
  domain: string; // id_map domain
  label: string;
  fields: string[]; // camelCase 字段（不含 id/migrationId/idempotencyKey）
  boolFields: string[];
  blobFields: { key: string; sha: string | null }[];
  mutable: string[]; // 用户可切换字段（收藏/当前），切换时同步清单
};

const F = {
  scenes: ["sourceId", "name", "category", "description", "imageBlobKey", "imageSha256", "genPrompt", "isFavorite", "sourceCreatedAt"],
  photos: ["sourceId", "sourcePhotoKey", "title", "note", "category", "mediaType", "mimeType", "blobKey", "blobSha256", "trashed", "isFavorite", "isCover", "sourceCreatedAt"],
  profile: ["sourceId", "docJson", "docSha256", "sourceUpdatedAt"],
  memories: ["sourceId", "category", "text", "sourceUpdatedAt"],
  history: ["sourceId", "location", "mood", "activity", "outfit", "note", "sourceCreatedAt"],
  refs: ["sourceId", "scope", "kind", "blobKey", "assetKey", "caption", "sourceCreatedAt"],
  outfits: ["sourceId", "name", "pieces", "occasion", "note", "photosJson", "photoBlobKey", "photoSha256", "isCurrent", "isFavorite", "praised", "isDefault", "genPrompt", "mallItemId", "acquiredVia", "sourceCreatedAt"],
  library: ["sourceId", "type", "name", "note", "tagsJson", "blobKey", "blobSha256", "genPrompt", "sourceCreatedAt"],
  stories: ["sourceId", "title", "scene", "time", "outfit", "mood", "setting", "opening", "preferences", "tagsJson", "status", "isFavorite", "openCount", "lastOpenedAt", "sideChatTitle", "sourceCreatedAt", "sourceUpdatedAt"],
  voices: ["sourceId", "title", "author", "description", "refId", "sampleKey", "sampleSha256", "tagsJson", "likeCount", "taskCount", "isCurrent", "service", "sourceCreatedAt"],
  voiceSettings: ["sourceId", "paramsJson", "sourceSettingsSha256", "sourceTextLength", "syncedAt", "syncedRefId", "seededServices"],
  voicePresets: ["sourceId", "name", "paramsJson", "voiceSourceId", "voiceTitle", "text", "sourceCreatedAt"],
  clips: ["sourceId", "voiceSourceId", "voiceTargetId", "voiceTitle", "refId", "model", "text", "textSha256", "status", "blobKey", "blobSha256", "format", "httpStatus", "durationSec", "sizeBytes", "error", "service", "sourceCreatedAt"],
};

export const SPECS: Spec[] = [
  { section: "scenes", table: "scenes", domain: "scenes", label: "场景", fields: F.scenes, boolFields: ["isFavorite"], blobFields: [{ key: "imageBlobKey", sha: "imageSha256" }], mutable: ["isFavorite"] },
  { section: "photos", table: "photos", domain: "album", label: "相册", fields: F.photos, boolFields: ["isFavorite", "isCover"], blobFields: [{ key: "blobKey", sha: "blobSha256" }], mutable: ["isFavorite"] },
  { section: "profile", table: "character_profile", domain: "character", label: "角色档案", fields: F.profile, boolFields: [], blobFields: [], mutable: [] },
  { section: "memories", table: "character_memories", domain: "character_memory", label: "记忆", fields: F.memories, boolFields: [], blobFields: [], mutable: [] },
  { section: "history", table: "character_history", domain: "character_history", label: "足迹", fields: F.history, boolFields: [], blobFields: [], mutable: [] },
  { section: "refs", table: "character_ref_images", domain: "character_ref", label: "参考图", fields: F.refs, boolFields: [], blobFields: [{ key: "blobKey", sha: null }], mutable: [] },
  { section: "outfits", table: "outfits", domain: "wardrobe", label: "衣橱", fields: F.outfits, boolFields: ["isCurrent", "isFavorite", "praised", "isDefault"], blobFields: [{ key: "photoBlobKey", sha: "photoSha256" }], mutable: ["isCurrent", "isFavorite"] },
  { section: "library", table: "wardrobe_library", domain: "wardrobe_library", label: "资产库", fields: F.library, boolFields: [], blobFields: [{ key: "blobKey", sha: "blobSha256" }], mutable: [] },
  { section: "stories", table: "stories", domain: "story", label: "故事", fields: F.stories, boolFields: ["isFavorite"], blobFields: [], mutable: ["isFavorite", "status", "openCount", "lastOpenedAt", "sideChatTitle"] },
  { section: "voices", table: "voices", domain: "voice", label: "声线", fields: F.voices, boolFields: ["isCurrent"], blobFields: [{ key: "sampleKey", sha: "sampleSha256" }], mutable: ["isCurrent"] },
  { section: "voiceSettings", table: "voice_settings", domain: "voice_settings", label: "声音参数", fields: F.voiceSettings, boolFields: [], blobFields: [], mutable: [] },
  { section: "voicePresets", table: "voice_presets", domain: "voice_preset", label: "声音预设", fields: F.voicePresets, boolFields: [], blobFields: [], mutable: [] },
  { section: "clips", table: "voice_clips", domain: "voice_clip", label: "生成记录", fields: F.clips, boolFields: [], blobFields: [{ key: "blobKey", sha: "blobSha256" }], mutable: [] },
];
export const specBySection = (section: string): Spec => {
  const s = SPECS.find((x) => x.section === section);
  if (!s) throw new Error(`未知分区 ${section}`);
  return s;
};

const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

type Db = SpaceDb<typeof schema>;
async function allRows(ctx: Ctx, query: ReturnType<typeof sql>): Promise<Row[]> {
  const db: Db = ctx.db<typeof schema>();
  const rows = await db.all<Record<string, unknown>>(query);
  return rows.map((r) => {
    const out: Row = {};
    for (const [k, v] of Object.entries(r)) {
      out[camel(k)] = (v === undefined ? null : v) as Row[string];
    }
    return out;
  });
}

// v2.0.4：清单/核对作用域角色解析。旧版写死 'default'，人物库建的
// 非 default 角色恢复后核对全查 0 条误报。优先当前激活角色（须在
// character_profile 有记录），否则首个未归档且有档案的角色，再退
// 首个未归档角色，最后兜底 'default'（兼容老单角色空间）。
export async function resolveVerifyCharacterId(ctx: Ctx): Promise<string> {
  try {
    const active = await activeCharacterId(ctx);
    const hasProfile = async (cid: string) => (await allRows(ctx, sql`
      SELECT id FROM character_profile
      WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid} LIMIT 1`)).length > 0;
    if (active && await hasProfile(active)) return active;
    const chars = await allRows(ctx, sql`
      SELECT character_id FROM characters WHERE archived = 0
      ORDER BY created_at ASC`);
    for (const c of chars) {
      const cid = String(c.characterId);
      if (await hasProfile(cid)) return cid;
    }
    if (chars.length > 0) return String(chars[0]?.characterId);
    if (active) return active;
  } catch { /* 表未建等早期状态走兜底 */ }
  return "default";
}

// 幂等键口径：default 角色保持历史格式（兼容老清单/老映射），
// 非 default 带角色段防同 sourceId 跨角色撞键。
const idemKeyOf = (cid: string, migrationId: string, domain: string, sourceId: unknown) =>
  cid === "default"
    ? `${migrationId}:${domain}:${String(sourceId)}`
    : `${migrationId}:${cid}:${domain}:${String(sourceId)}`;

export async function listSectionRows(
  ctx: Ctx, spec: Spec, migrationId = MIGRATION_ID, characterId?: string,
): Promise<Row[]> {
  const cid = characterId ?? await resolveVerifyCharacterId(ctx);
  const rows = await allRows(ctx, sql`SELECT * FROM ${sql.raw(spec.table)}
    WHERE migration_id = ${migrationId} AND character_id = ${cid}
    ORDER BY source_id ASC`);
  return rows.map((r) => normalizeRow(spec, r));
}

// 行归一化：只留清单字段，布尔字段转 boolean，缺失补 null。
export function normalizeRow(spec: Spec, row: Row): Row {
  const out: Row = {};
  for (const f of spec.fields) {
    let v = row[f] ?? null;
    if (spec.boolFields.includes(f)) v = v === true || v === 1;
    // v1.6.0 旧清单/旧快照无 acquiredVia：缺省 manual，与迁移默认值一致
    if (f === "acquiredVia" && (v == null || v === "")) v = "manual";
    out[f] = v;
  }
  return out;
}

const manifestSchema = z.object({
  version: z.literal(1),
  migrationId: z.string().min(1),
  origin: z.enum(["import-payload", "captured-from-target"]),
  capturedAt: z.number(),
  // v1.3.0 改名 coverPhotoSourceId；旧清单的 pilotPhotoSourceId 兼容读，
  // 新写只写新名。
  coverPhotoSourceId: z.number().nullable().optional(),
  characterId: z.string().min(1).optional(),
  pilotPhotoSourceId: z.number().nullable().optional(),
  sections: z.record(z.string(), z.array(z.record(
    z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]),
  ))),
  media: z.array(z.object({
    key: z.string().min(1), sha256: z.string(),
    contentType: z.string(), dataBase64: z.string().optional(),
  })),
});

function normalizeManifest(raw: z.infer<typeof manifestSchema>): Manifest {
  const { pilotPhotoSourceId: legacy, ...rest } = raw;
  return { ...rest, coverPhotoSourceId: raw.coverPhotoSourceId ?? legacy ?? null };
}

export async function loadManifest(ctx: Ctx): Promise<Manifest | null> {
  const raw = await getState(ctx, "private_manifest");
  if (!raw) return null;
  const parsed = manifestSchema.safeParse(safeJsonParse<unknown>(raw, null));
  return parsed.success ? normalizeManifest(parsed.data) : null;
}
export function isManifestScope(manifest: Manifest, characterId: string): boolean {
  return characterId === (manifest.characterId ?? "default");
}
export async function loadScopedManifest(
  ctx: Ctx, characterId: string,
): Promise<Manifest | null> {
  const manifest = await loadManifest(ctx);
  return manifest && isManifestScope(manifest, characterId) ? manifest : null;
}
export async function saveManifest(ctx: Ctx, m: Manifest) {
  // 媒体字节不长期存清单（已落 blob），只留 key/哈希/类型清单
  const slim: Manifest = { ...m, media: m.media.map(({ dataBase64: _b, ...rest }) => rest) };
  await setState(ctx, "private_manifest", JSON.stringify(slim));
}

// 解析导入参数：校验分区/字段白名单，返回清单（origin=import-payload）。
export function parsePayload(payloadJson: string): Manifest {
  let raw: unknown;
  try { raw = JSON.parse(payloadJson) as unknown; } catch { throw new Error("导入参数不是合法 JSON"); }
  const parsed = manifestSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`导入参数格式不对：${parsed.error.issues[0]?.message ?? "未知"}`);
  const m = normalizeManifest(parsed.data);
  for (const [section, rows] of Object.entries(m.sections)) {
    const spec = specBySection(section);
    for (const row of rows) {
      for (const k of Object.keys(row)) {
        if (!spec.fields.includes(k)) throw new Error(`${section} 含未知字段 ${k}，已拒绝导入`);
      }
      if (typeof row.sourceId !== "number") throw new Error(`${section} 有行缺 sourceId，已拒绝导入`);
    }
  }
  return { ...m, origin: "import-payload" };
}

// ID 映射回填（小诗问题 2/3）：实例化/首装直接建的行只有 voice_settings
// 一条映射，核对与恢复后 core_verify 会报「无映射」。为作用域角色
// 全部业务行补标准幂等键映射；已存在的只更新 target_id 并把幂等键
// 规范化（首装改名遗留的随机 character 前缀键在此纠正，防导入时
// 撞 (migration_id, character_id, domain, source_id) 复合唯一键）。
export async function backfillIdMap(ctx: Ctx, characterId?: string): Promise<number> {
  const cid = characterId ?? await resolveVerifyCharacterId(ctx);
  const db: Db = ctx.db<typeof schema>();
  const stmts: BatchItem<"sqlite">[] = [];
  for (const spec of SPECS) {
    const rows = await allRows(ctx, sql`SELECT id, source_id FROM ${sql.raw(spec.table)}
      WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}`);
    for (const r of rows) {
      const sourceId = Number(r.sourceId);
      const idem = idemKeyOf(cid, MIGRATION_ID, spec.domain, sourceId);
      stmts.push(db.run(sql`
        INSERT INTO id_map (migration_id, character_id, domain, source_id, target_id, idempotency_key, status)
        VALUES (${MIGRATION_ID}, ${cid}, ${spec.domain}, ${sourceId}, ${Number(r.id)}, ${idem}, 'migrated')
        ON CONFLICT DO UPDATE SET target_id = excluded.target_id,
          idempotency_key = excluded.idempotency_key,
          status = CASE WHEN id_map.status = 'verified' THEN 'verified' ELSE 'migrated' END`,
      ) as BatchItem<"sqlite">);
    }
  }
  await batchAll(ctx, stmts);
  return stmts.length;
}

// 从当前库捕获清单（第二遍读回）：行字段 + 行内 blob 清单（head 哈希/大小）。
export async function captureManifest(ctx: Ctx, characterId?: string): Promise<Manifest> {
  const cid = characterId ?? await resolveVerifyCharacterId(ctx);
  await backfillIdMap(ctx, cid);
  const sections: Record<string, Row[]> = {};
  const media: MediaItem[] = [];
  const seen = new Set<string>();
  for (const spec of SPECS) {
    const rows = await listSectionRows(ctx, spec, MIGRATION_ID, cid);
    sections[spec.section] = rows;
    for (const row of rows) {
      const keys: { key: string; sha: string | null }[] = [];
      for (const bf of spec.blobFields) {
        const key = row[bf.key];
        if (typeof key === "string" && key) {
          keys.push({ key, sha: bf.sha && typeof row[bf.sha] === "string" ? row[bf.sha] as string : null });
        }
      }
      if (spec.section === "outfits" && typeof row.photosJson === "string") {
        try {
          const arr = JSON.parse(row.photosJson) as unknown;
          if (Array.isArray(arr)) {
            for (const k of arr) if (typeof k === "string" && k) keys.push({ key: k, sha: null });
          }
        } catch { /* 坏 JSON 核对会报 */ }
      }
      for (const { key, sha } of keys) {
        if (seen.has(key)) continue;
        seen.add(key);
        const head = await ctx.blobs.head(key).catch(() => null);
        media.push({
          key,
          sha256: sha ?? head?.etag ?? "",
          contentType: head?.contentType ?? "application/octet-stream",
        });
      }
    }
  }
  const cover = (sections.photos ?? []).find((p) => p.isCover === true);
  const m: Manifest = {
    version: 1, migrationId: MIGRATION_ID, origin: "captured-from-target",
    capturedAt: Date.now(),
    coverPhotoSourceId: typeof cover?.sourceId === "number" ? cover.sourceId : null,
    characterId: cid,
    sections, media,
  };
  await saveManifest(ctx, m);
  return m;
}

// 媒体字节真导入：逐个解码→SHA-256 校验→落盘→head 回读 etag；
// 无字节时要求目标已存在且 etag 一致。返回本次新建的 blob key（回滚用）。
type ImportMediaResult = {
  written: number; newKeys: string[];
  overwritten: { key: string; bytes: Uint8Array; contentType: string }[];
};
export async function importMedia(
  ctx: Ctx, media: MediaItem[],
): Promise<ImportMediaResult> {
  let written = 0;
  const newKeys: string[] = [];
  const overwritten: ImportMediaResult["overwritten"] = [];
  const result: ImportMediaResult = { written: 0, newKeys, overwritten };
  try {
  for (const item of media) {
    const before = await ctx.blobs.head(item.key).catch(() => null);
    if (item.dataBase64) {
      const bytes = decodeBase64(item.dataBase64);
      const hash = await sha256Hex(bytes);
      if (item.sha256 && hash !== item.sha256) {
        throw new Error(`媒体 ${item.key} 字节哈希与清单不一致，已拒绝导入`);
      }
      if (!before || before.etag !== hash) {
        if (before) {
          // 覆写前备份原字节，批次失败可真回滚（v1.6.1 P0-12）
          let oldBytes: Uint8Array | null = null;
          try {
            const url = await ctx.blobs.getUrl(item.key);
            const res = await fetch(url);
            if (res.ok) oldBytes = new Uint8Array(await res.arrayBuffer());
          } catch { /* 下面统一拒绝 */ }
          if (!oldBytes || await sha256Hex(oldBytes) !== before.etag) {
            throw new Error(`媒体 ${item.key} 已存在且哈希不一致，原字节备份失败，已拒绝覆写导入`);
          }
          overwritten.push({
            key: item.key, bytes: oldBytes,
            contentType: before.contentType ?? item.contentType,
          });
        }
        await ctx.blobs.put(item.key, bytes, { contentType: item.contentType });
        written += 1;
        if (!before) newKeys.push(item.key);
      }
    }
    const head = await ctx.blobs.head(item.key).catch(() => null);
    if (!head) throw new Error(`媒体 ${item.key} 未落盘（无字节且目标缺失），已拒绝导入`);
    if (item.sha256 && head.etag !== item.sha256) {
      throw new Error(`媒体 ${item.key} 落盘后哈希不一致，已拒绝导入`);
    }
  }
  } catch (err) {
    result.written = written;
    await rollbackMedia(ctx, result).catch(() => null);
    throw err;
  }
  return { written, newKeys, overwritten };
}
export async function rollbackMedia(ctx: Ctx, media: ImportMediaResult) {
  for (const key of media.newKeys) await ctx.blobs.delete(key).catch(() => null);
  for (const o of media.overwritten) {
    await ctx.blobs.put(o.key, o.bytes, { contentType: o.contentType }).catch(() => null);
  }
}

// characterId 缺省 'default' 仅兼容老调用/老快照行无角色段；
// 新路径（导入/恢复）必须显式传作用域角色。
function insertStmt(ctx: Ctx, spec: Spec, row: Row, migrationId: string, explicitId?: number, characterId = "default", strict = false) {
  const db: Db = ctx.db<typeof schema>();
  const cols = ["migration_id", "character_id", "idempotency_key", ...spec.fields.map(snake)];
  const vals: (string | number | null)[] = [
    migrationId, characterId,
    idemKeyOf(characterId, migrationId, spec.domain, row.sourceId),
    ...spec.fields.map((f) => {
      const v = row[f] ?? null;
      return typeof v === "boolean" ? (v ? 1 : 0) : v;
    }),
  ];
  if (explicitId != null) { cols.unshift("id"); vals.unshift(explicitId); }
  return db.run(sql`${sql.raw(strict ? "INSERT" : "INSERT OR IGNORE")} INTO ${sql.raw(spec.table)}
    (${sql.raw(cols.join(", "))}) VALUES (${sql.join(vals.map((v) => sql`${v}`), sql`, `)})`);
}

async function batchAll(ctx: Ctx, stmts: BatchItem<"sqlite">[]) {
  if (stmts.length === 0) return;
  const db = ctx.db<typeof schema>();
  const [first, ...rest] = stmts;
  if (first) await db.batch([first, ...rest]);
}

// 原子导入（审计修复 1）：①全部分区先预检（已有行不可变字段冲突、行内媒体
// 缺失/哈希不对、媒体字节哈希不对）——预检失败零写入；②写导入日志
// import_journal（pending，中断后重跑即续跑，幂等不重复）；③媒体落盘，
// 失败删本次新建 blob 回滚；④全部行+ID 映射单 batch 原子提交，失败同样
// 回滚新建 blob；⑤日志标 done。返回各分区新建数与是否续跑。
// v2.0.22 导入复用备份 GC 跨进程共享锁（原进程内 importChain
// 只串行本进程，跨进程与备份/恢复仍可并发误删/覆写）；runId
// 带入 import_journal 标识本次运行，失败回滚/续跑不互相误认。
// 已持备份锁的调用方（backup_selftest 全程持锁）必须用
// importSectionsWithinBackupLock，锁不可重入，嵌套抢锁会死等。
export async function importSections(
  ctx: Ctx, manifest: Manifest, sections: string[],
): Promise<{ created: Record<string, number>; resumed: boolean }> {
  return withBackupGcLock(ctx, () => importSectionsLocked(ctx, manifest, sections));
}
export async function importSectionsWithinBackupLock(
  ctx: Ctx, manifest: Manifest, sections: string[],
): Promise<{ created: Record<string, number>; resumed: boolean }> {
  return importSectionsLocked(ctx, manifest, sections);
}
async function importSectionsLocked(
  ctx: Ctx, manifest: Manifest, sections: string[],
): Promise<{ created: Record<string, number>; resumed: boolean }> {
  const runId = crypto.randomUUID();
  try {
    return await importSectionsInner(ctx, manifest, sections, runId);
  } catch (e) {
    // 预检失败也留日志（零写入的证据），续跑/排障可查
    const raw = await getState(ctx, "import_journal").catch(() => null);
    // v2.0.22 runId 真正生效：只有本次 run 已落 failed 日志才不
    // 覆写；历史旧失败不得屏蔽本次预检失败日志。
    let parsed: { status?: string; runId?: string } = {};
    try { parsed = JSON.parse(raw ?? "{}") as typeof parsed; } catch { parsed = {}; }
    if (!(parsed.runId === runId && parsed.status === "failed")) {
      await setState(ctx, "import_journal", JSON.stringify({
        runId, status: "failed", phase: "precheck", sections,
        migrationId: manifest.migrationId, failedAt: Date.now(),
        rolledBackBlobs: 0,
        error: e instanceof Error ? e.message : String(e),
      })).catch(() => null);
    }
    throw e;
  }
}

async function importSectionsInner(
  ctx: Ctx, manifest: Manifest, sections: string[], runId: string,
): Promise<{ created: Record<string, number>; resumed: boolean }> {
  // 导入目标角色：清单带作用域用清单的，否则当前激活角色
  const cid = manifest.characterId ?? await resolveVerifyCharacterId(ctx);
  const prepared = sections.map((section) => {
    const spec = specBySection(section);
    const rows = (manifest.sections[section] ?? []).map((r) => normalizeRow(spec, r));
    return { section, spec, rows };
  });
  // ① 预检：不写任何数据
  const mediaKeys = new Set<string>();
  for (const { spec, rows } of prepared) {
    const before = await listSectionRows(ctx, spec, manifest.migrationId, cid);
    for (const row of rows) {
      const existing = before.find((r) => r.sourceId === row.sourceId);
      if (existing) {
        for (const f of spec.fields) {
          if (spec.mutable.includes(f)) continue;
          if (existing[f] !== row[f]) {
            throw new Error(`${spec.label} sourceId=${String(row.sourceId)} 已存在且字段 ${f} 与清单不一致，已拒绝导入（未写入任何数据）`);
          }
        }
      }
      for (const bf of spec.blobFields) {
        const key = row[bf.key];
        if (typeof key === "string" && key) mediaKeys.add(key);
      }
    }
  }
  const mediaItems = manifest.media.filter((m) => mediaKeys.has(m.key));
  const listed = new Set(mediaItems.map((m) => m.key));
  for (const item of mediaItems) {
    if (item.dataBase64) {
      const hash = await sha256Hex(decodeBase64(item.dataBase64));
      if (item.sha256 && hash !== item.sha256) {
        throw new Error(`媒体 ${item.key} 字节哈希与清单不一致，已拒绝导入（未写入任何数据）`);
      }
    } else {
      const head = await ctx.blobs.head(item.key).catch(() => null);
      if (!head || (item.sha256 && head.etag !== item.sha256)) {
        throw new Error(`媒体 ${item.key} 未落盘或哈希不一致，已拒绝导入（未写入任何数据）`);
      }
    }
  }
  for (const { spec, rows } of prepared) {
    for (const row of rows) {
      for (const bf of spec.blobFields) {
        const key = row[bf.key];
        if (typeof key !== "string" || !key || listed.has(key)) continue;
        const head = await ctx.blobs.head(key).catch(() => null);
        const want = bf.sha ? row[bf.sha] : null;
        if (!head || (typeof want === "string" && want && head.etag !== want)) {
          throw new Error(`${spec.label}行内媒体 ${key} 未落盘或哈希不一致，已拒绝导入（未写入任何数据）`);
        }
      }
    }
  }
  // ② 导入日志（续跑标记）
  const journalRaw = await getState(ctx, "import_journal");
  let resumed = false;
  if (journalRaw) {
    try {
      const j = JSON.parse(journalRaw) as { status?: string; sections?: string[]; runId?: string };
      resumed = j.status === "pending"
        && sections.every((x) => (j.sections ?? []).includes(x));
    } catch { resumed = false; }
  }
  await setState(ctx, "import_journal", JSON.stringify({
    runId, status: "pending", sections, migrationId: manifest.migrationId,
    startedAt: Date.now(), resumed,
  }));
  const created: Record<string, number> = {};
  let newBlobKeys: string[] = [];
  let mediaResult: ImportMediaResult | null = null;
  try {
    // ③ 媒体落盘
    const media = await importMedia(ctx, mediaItems);
    mediaResult = media;
    newBlobKeys = media.newKeys;
    // ④ 行 + 映射单 batch（映射 target_id 用子查询按幂等键反查，同批可见）
    const db: Db = ctx.db<typeof schema>();
    const stmts: BatchItem<"sqlite">[] = [];
    for (const { section, spec, rows } of prepared) {
      const before = await listSectionRows(ctx, spec, manifest.migrationId, cid);
      const beforeIds = new Set(before.map((r) => r.sourceId));
      created[section] = rows.filter((r) => !beforeIds.has(r.sourceId)).length;
      for (const r of rows) {
        stmts.push(insertStmt(ctx, spec, r, manifest.migrationId, undefined, cid) as BatchItem<"sqlite">);
      }
      for (const r of rows) {
        const idem = idemKeyOf(cid, manifest.migrationId, spec.domain, r.sourceId);
        stmts.push(db.run(sql`
          INSERT INTO id_map (migration_id, character_id, domain, source_id, target_id, idempotency_key, status)
          VALUES (${manifest.migrationId}, ${cid}, ${spec.domain}, ${r.sourceId as number},
            (SELECT id FROM ${sql.raw(spec.table)} WHERE idempotency_key = ${idem}),
            ${idem}, 'migrated')
          ON CONFLICT DO UPDATE SET target_id = excluded.target_id,
            migration_id = excluded.migration_id,
            idempotency_key = excluded.idempotency_key,
            status = CASE WHEN id_map.status = 'verified' THEN 'verified' ELSE 'migrated' END`,
        ) as BatchItem<"sqlite">);
      }
    }
    await batchAll(ctx, stmts);
  } catch (e) {
    // 回滚本次新建/覆写 blob；行与映射单 batch 未提交即全无
    if (mediaResult) await rollbackMedia(ctx, mediaResult);
    else for (const key of newBlobKeys) await ctx.blobs.delete(key).catch(() => null);
    await setState(ctx, "import_journal", JSON.stringify({
      runId, status: "failed", sections, migrationId: manifest.migrationId,
      failedAt: Date.now(), rolledBackBlobs: newBlobKeys.length,
      error: e instanceof Error ? e.message : String(e),
    })).catch(() => null);
    throw e;
  }
  await setState(ctx, "import_journal", JSON.stringify({
    runId, status: "done", sections, migrationId: manifest.migrationId,
    finishedAt: Date.now(), created, resumed,
  }));
  return { created, resumed };
}

// 逐字段核对一个分区（P0-3）：计数、全部字段、行内 blob 哈希、ID 映射反查。
export async function verifySection(
  ctx: Ctx, manifest: Manifest, section: string,
  onlySourceIds?: Set<number>,
): Promise<Check[]> {
  const spec = specBySection(section);
  const cid = manifest.characterId ?? await resolveVerifyCharacterId(ctx);
  const expected = (manifest.sections[section] ?? [])
    .map((r) => normalizeRow(spec, r))
    .filter((r) => !onlySourceIds || onlySourceIds.has(r.sourceId as number));
  const actualAll = await listSectionRows(ctx, spec, manifest.migrationId, cid);
  const actual = actualAll.filter((r) => !onlySourceIds || onlySourceIds.has(r.sourceId as number));
  const checks: Check[] = [];
  checks.push({
    label: `${spec.label}计数 ${expected.length}`,
    ok: actual.length === expected.length,
    detail: `当前 ${actual.length} 条 · 清单 ${expected.length} 条（来源 ${manifest.origin}）`,
  });
  const diffs: string[] = [];
  for (const exp of expected) {
    const act = actual.find((r) => r.sourceId === exp.sourceId);
    if (!act) { diffs.push(`sourceId=${String(exp.sourceId)} 缺失`); continue; }
    for (const f of spec.fields) {
      if (act[f] !== exp[f]) diffs.push(`sourceId=${String(exp.sourceId)}.${f}`);
    }
  }
  checks.push({
    label: `${spec.label}逐字段一致（含收藏/当前等可变字段）`,
    ok: diffs.length === 0,
    detail: diffs.length === 0 ? `${expected.length} 条全部字段与清单一致` : `不一致：${diffs.slice(0, 8).join("、")}`,
  });
  // 行内 blob key 回读哈希（不用清单/常量 key 代替行内引用）
  let blobTotal = 0;
  const blobBad: string[] = [];
  for (const act of actual) {
    for (const bf of spec.blobFields) {
      const key = act[bf.key];
      if (typeof key !== "string" || !key) continue;
      blobTotal += 1;
      const head = await ctx.blobs.head(key).catch(() => null);
      const want = bf.sha ? act[bf.sha] : null;
      if (!head || (typeof want === "string" && want && head.etag !== want)) {
        blobBad.push(`sourceId=${String(act.sourceId)}`);
      }
    }
  }
  if (spec.blobFields.length > 0) {
    checks.push({
      label: `${spec.label}行内媒体 SHA-256 一致（${blobTotal} 个）`,
      ok: blobBad.length === 0,
      detail: blobBad.length === 0
        ? "按行内 blob key 回读，etag 与行内哈希逐一相同"
        : `缺失或哈希不一致：${blobBad.join("、")}`,
    });
  }
  // ID 映射逐条反查：domain/sourceId/幂等键/status + 目标行存在且对得上
  const mapRows = await allRows(ctx, sql`SELECT * FROM id_map
    WHERE migration_id = ${manifest.migrationId} AND character_id = ${cid}
      AND domain = ${spec.domain}`);
  const targetRows = await allRows(ctx, sql`SELECT id, source_id, migration_id
    FROM ${sql.raw(spec.table)} WHERE migration_id = ${manifest.migrationId}
      AND character_id = ${cid}`);
  const mapBad: string[] = [];
  for (const exp of expected) {
    const m = mapRows.find((r) => r.sourceId === exp.sourceId);
    if (!m) { mapBad.push(`sourceId=${String(exp.sourceId)} 无映射`); continue; }
    if (m.idempotencyKey !== idemKeyOf(cid, manifest.migrationId, spec.domain, exp.sourceId)) {
      mapBad.push(`sourceId=${String(exp.sourceId)} 幂等键不对`);
    }
    if (m.status !== "migrated" && m.status !== "verified") {
      mapBad.push(`sourceId=${String(exp.sourceId)} status=${String(m.status)}`);
    }
    const target = targetRows.find((r) => r.id === m.targetId);
    if (!target || target.sourceId !== exp.sourceId) {
      mapBad.push(`sourceId=${String(exp.sourceId)} 目标行反查失败`);
    }
  }
  checks.push({
    label: `${spec.label} ID 映射逐条反查（${expected.length} 条）`,
    ok: mapBad.length === 0,
    detail: mapBad.length === 0
      ? "domain/sourceId/幂等键/status 与目标行逐条对得上"
      : mapBad.slice(0, 8).join("、"),
  });
  return checks;
}

export async function markMapsVerified(ctx: Ctx, domains: string[], characterId?: string) {
  const cid = characterId ?? await resolveVerifyCharacterId(ctx);
  const db: Db = ctx.db<typeof schema>();
  await batchAll(ctx, domains.map((d) => db.run(sql`
    UPDATE id_map SET status = 'verified'
    WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}
      AND domain = ${d} AND target_id IS NOT NULL`,
  ) as BatchItem<"sqlite">));
}

// 脱敏对账摘要（v1.3.0 源清单两层口径的第一层，可入仓）：只含计数、
// 逐行哈希、canonical 哈希、ID 映射与媒体哈希，不含正文、blob key
// 与图片本体。完整源清单（含正文）只在本地/私有环境传给
// source_manifest_import 对账，绝不入仓；脱敏摘要不能拿去调导入对账。
type DesensitizedSummary = {
  generatedAt: number;
  migrationId: string;
  manifestOrigin: string;
  sourceManifestOrigin: string | null;
  sections: {
    section: string; label: string; count: number;
    canonicalSha256: string;
    rows: { sourceId: number; rowSha256: string }[];
  }[];
  media: { count: number; sha256List: string[] };
  idMap: { domain: string; sourceId: number; targetId: number | null; status: string }[];
  slimSnapshotSha256: string | null;
  mediaPackageSha256: string | null;
};

// 双哈希真源：slim 快照哈希 + 最新非手动非回收站媒体包哈希
export async function loadLatestDualHashes(ctx: Ctx): Promise<{
  slimSnapshotSha256: string | null; mediaPackageSha256: string | null;
}> {
  const slimSnapshotSha256 = await getState(ctx, "slim_snapshot_sha256")
    ?? await getState(ctx, "full_snapshot_sha256");
  let mediaPackageSha256: string | null = null;
  try {
    const histRaw = await getState(ctx, "backup_history");
    const hist = histRaw ? JSON.parse(histRaw) as {
      mediaPackageSha256?: string; packageSha256?: string;
      manualEntry?: boolean; trashed?: boolean;
    }[] : [];
    const latest = hist.find((r) => !r.manualEntry && !r.trashed
      && (r.mediaPackageSha256 || r.packageSha256));
    mediaPackageSha256 = latest?.mediaPackageSha256
      || latest?.packageSha256 || null;
  } catch { mediaPackageSha256 = null; }
  return { slimSnapshotSha256, mediaPackageSha256 };
}

export async function desensitizedSummary(
  ctx: Ctx,
): Promise<DesensitizedSummary> {
  const manifest = await loadManifest(ctx);
  const cid = manifest?.characterId ?? await resolveVerifyCharacterId(ctx);
  const sourceRaw = await getState(ctx, "source_manifest");
  let sourceOrigin: string | null = null;
  if (sourceRaw) {
    try {
      sourceOrigin = (JSON.parse(sourceRaw) as { origin?: string }).origin ?? null;
    } catch { sourceOrigin = null; }
  }
  const sections: DesensitizedSummary["sections"] = [];
  const mediaHashes = new Set<string>();
  for (const spec of SPECS) {
    const rows = await listSectionRows(ctx, spec, MIGRATION_ID, cid);
    const rowHashes: { sourceId: number; rowSha256: string }[] = [];
    for (const row of rows) {
      rowHashes.push({
        sourceId: Number(row.sourceId),
        rowSha256: await sha256Hex(stableStringify(row)),
      });
      for (const bf of spec.blobFields) {
        const sha = bf.sha ? row[bf.sha] : null;
        if (typeof sha === "string" && sha) mediaHashes.add(sha);
      }
    }
    sections.push({
      section: spec.section, label: spec.label, count: rows.length,
      canonicalSha256: await sha256Hex(stableStringify(rows)),
      rows: rowHashes,
    });
  }
  const mapRows = await allRows(ctx, sql`SELECT domain, source_id, target_id, status
    FROM id_map WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}
    ORDER BY domain, source_id`);
  const { slimSnapshotSha256: slim, mediaPackageSha256 } =
    await loadLatestDualHashes(ctx);
  return {
    generatedAt: Date.now(), migrationId: MIGRATION_ID,
    manifestOrigin: manifest?.origin ?? "none",
    sourceManifestOrigin: sourceOrigin,
    sections,
    media: { count: mediaHashes.size, sha256List: [...mediaHashes].sort() },
    idMap: mapRows.map((r) => ({
      domain: String(r.domain), sourceId: Number(r.sourceId),
      targetId: r.targetId == null ? null : Number(r.targetId),
      status: String(r.status),
    })),
    slimSnapshotSha256: slim,
    mediaPackageSha256,
  };
}

// 真实证据（P0-6）：每域计数/canonical 哈希/blob 清单 + 第二遍读回计数比对。
type Evidence = {
  generatedAt: number;
  migrationId: string;
  manifestOrigin: string;
  slimSnapshotSha256: string | null;
  mediaPackageSha256: string | null;
  domains: {
    section: string; label: string; count: number; secondReadbackCount: number;
    canonicalSha256: string;
    blobs: { key: string; rowSha256: string | null; etag: string | null; sizeBytes: number | null; ok: boolean }[];
  }[];
  idMap: { domain: string; sourceId: number; targetId: number | null; status: string }[];
};
export async function generateEvidence(ctx: Ctx): Promise<Evidence> {
  const manifest = await loadManifest(ctx);
  const cid = manifest?.characterId ?? await resolveVerifyCharacterId(ctx);
  const domains: Evidence["domains"] = [];
  for (const spec of SPECS) {
    const rows = await listSectionRows(ctx, spec, MIGRATION_ID, cid);
    const blobs: Evidence["domains"][number]["blobs"] = [];
    for (const row of rows) {
      for (const bf of spec.blobFields) {
        const key = row[bf.key];
        if (typeof key !== "string" || !key) continue;
        const head = await ctx.blobs.head(key).catch(() => null);
        const rowSha = bf.sha && typeof row[bf.sha] === "string" ? row[bf.sha] as string : null;
        blobs.push({
          key, rowSha256: rowSha, etag: head?.etag ?? null,
          sizeBytes: head?.sizeBytes ?? null,
          ok: !!head && (!rowSha || head.etag === rowSha),
        });
      }
    }
    const second = await listSectionRows(ctx, spec, MIGRATION_ID, cid);
    domains.push({
      section: spec.section, label: spec.label,
      count: rows.length, secondReadbackCount: second.length,
      canonicalSha256: await sha256Hex(stableStringify(rows)),
      blobs,
    });
  }
  const mapRows = await allRows(ctx, sql`SELECT domain, source_id, target_id, status
    FROM id_map WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}
    ORDER BY domain, source_id`);
  const dual = await loadLatestDualHashes(ctx);
  const evidence: Evidence = {
    generatedAt: Date.now(), migrationId: MIGRATION_ID,
    manifestOrigin: manifest?.origin ?? "none",
    slimSnapshotSha256: dual.slimSnapshotSha256,
    mediaPackageSha256: dual.mediaPackageSha256,
    domains,
    idMap: mapRows.map((r) => ({
      domain: String(r.domain), sourceId: Number(r.sourceId),
      targetId: r.targetId == null ? null : Number(r.targetId), status: String(r.status),
    })),
  };
  await setState(ctx, "evidence_json", JSON.stringify(evidence));
  return evidence;
}

// 可变字段切换后同步清单，避免核对拿旧值误报。
export async function syncManifestMutable(
  ctx: Ctx, section: string, sourceId: number, patch: Row,
  characterId?: string,
) {
  const manifest = await loadManifest(ctx);
  if (!manifest) return;
  // 清单只承载作用域角色：其它角色的切换绝不写清单，
  // 防同 sourceId 串改作用域角色行。
  const scope = manifest.characterId ?? await resolveVerifyCharacterId(ctx);
  if ((characterId ?? await activeCharacterId(ctx)) !== scope) return;
  const rows = manifest.sections[section] ?? [];
  const row = rows.find((r) => r.sourceId === sourceId);
  if (!row) return;
  // v2.0.22 向前守卫：带 sourceUpdatedAt 的 patch 比清单现有
  // 更旧时跳过，防并发乱序把清单回退到旧值
  if (typeof patch.sourceUpdatedAt === "number"
    && typeof row.sourceUpdatedAt === "number"
    && patch.sourceUpdatedAt < row.sourceUpdatedAt) return;
  Object.assign(row, patch);
  await saveManifest(ctx, manifest);
}

export { insertStmt, batchAll, allRows };
