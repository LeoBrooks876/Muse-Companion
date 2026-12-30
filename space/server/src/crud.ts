import { z, type Ctx } from "@hatch/space-sdk";
import { sql } from "drizzle-orm";
import * as schema from "./schema";
import { MIGRATION_ID, activeCharacterId, decodeBase64, sha256Hex, snake } from "./shared";
import {
  allRows, batchAll, insertStmt, loadScopedManifest, normalizeRow, saveManifest,
  specBySection, type Row,
} from "./manifest";
import type { BatchItem } from "drizzle-orm/batch";

// 主人自改的通用增删改底座：所有写操作同步私有清单 + ID 映射，
// 逐字段核对口径不变（新行进清单、删行出清单、改行同步字段）。
// 删除只删行与映射，blob 保留（快照恢复仍可找回媒体）。

export const imageInput = z.object({
  dataBase64: z.string().min(100).max(9_000_000),
  mimeType: z.string().max(60),
});
export type ImageInput = z.infer<typeof imageInput>;

const IMAGE_EXT: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
};

// 上传图片落 blob：验类型/大小/哈希，登记进清单媒体表，返回 key 与哈希。
export async function uploadImage(
  ctx: Ctx, prefix: string, image: ImageInput,
): Promise<{ key: string; sha256: string }> {
  const ext = IMAGE_EXT[image.mimeType];
  if (!ext) throw new Error("只支持 JPG / PNG / WebP / GIF 图片");
  const bytes = decodeBase64(image.dataBase64);
  if (bytes.length === 0 || bytes.length > 6_500_000) {
    throw new Error("图片太大（上限约 6MB），换一张小一点的");
  }
  const sha256 = await sha256Hex(bytes);
  const key = `${prefix}/${sha256.slice(0, 16)}-${Date.now()}.${ext}`;
  await ctx.blobs.put(key, bytes, { contentType: image.mimeType });
  const head = await ctx.blobs.head(key).catch(() => null);
  if (!head || head.etag !== sha256) throw new Error("图片落盘后哈希不一致，未保存");
  {
    const manifest = await loadScopedManifest(ctx, await activeCharacterId(ctx));
    if (manifest && !manifest.media.some((m) => m.key === key)) {
      manifest.media.push({ key, sha256, contentType: image.mimeType });
      await saveManifest(ctx, manifest);
    }
  }
  return { key, sha256 };
}

// v1.4.1：findRow 带回 characterId 并强制属于当前角色，
// 跨角色按 id 读写一律拒绝（零串读零串写）。
async function findRow(
  ctx: Ctx, section: string, id: number, characterId?: string,
): Promise<Row> {
  const spec = specBySection(section);
  const cid = characterId ?? await activeCharacterId(ctx);
  const rows = await allRows(ctx, sql`SELECT * FROM ${sql.raw(spec.table)}
    WHERE id = ${id} AND migration_id = ${MIGRATION_ID}
      AND character_id = ${cid}`);
  const row = rows[0];
  if (!row) throw new Error(`${spec.label}不存在（可能已被删除，或不属于当前角色）`);
  return { ...normalizeRow(spec, row), characterId: String(row.characterId ?? cid) };
}

export async function getRow(ctx: Ctx, section: string, id: number): Promise<Row> {
  return findRow(ctx, section, id);
}

// 新增一行：sourceId 按 (migration_id, character_id) 取最大值+1，
// 唯一冲突有限重试；行直接带 character_id 落库，清单只承载 default。
export async function insertRow(
  ctx: Ctx, section: string, fields: Row, characterId?: string,
  opts?: { skipManifestSync?: boolean },
): Promise<{ id: number; sourceId: number }> {
  const spec = specBySection(section);
  const db = ctx.db<typeof schema>();
  const cid = characterId ?? await activeCharacterId(ctx);
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const maxRows = await allRows(ctx, sql`SELECT max(source_id) AS m FROM ${sql.raw(spec.table)}
      WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}`);
    const sourceId = Number(maxRows[0]?.m ?? 0) + 1 + attempt;
    const row = normalizeRow(spec, { ...fields, sourceId });
    const idem = cid === "default"
      ? `${MIGRATION_ID}:${spec.domain}:${sourceId}`
      : `${MIGRATION_ID}:${cid}:${spec.domain}:${sourceId}`;
    try {
      await batchAll(ctx, [
        insertStmt(ctx, spec, row, MIGRATION_ID, undefined, cid) as BatchItem<"sqlite">,
        db.run(sql`INSERT INTO id_map
          (migration_id, character_id, domain, source_id, target_id, idempotency_key, status)
          VALUES (${MIGRATION_ID}, ${cid}, ${spec.domain}, ${sourceId},
            (SELECT id FROM ${sql.raw(spec.table)} WHERE idempotency_key = ${idem}),
            ${idem}, 'migrated')
          ON CONFLICT DO UPDATE SET target_id = excluded.target_id,
            migration_id = excluded.migration_id, character_id = excluded.character_id,
            idempotency_key = excluded.idempotency_key`) as BatchItem<"sqlite">,
      ]);
    } catch (e) { lastError = e; continue; }
    const idRows = await allRows(ctx, sql`SELECT id FROM ${sql.raw(spec.table)}
      WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}
        AND source_id = ${sourceId}`);
    const id = Number(idRows[0]?.id ?? 0);
    if (!id) {
      // 冲突被 OR IGNORE 时清掉同批写入的脏 id_map（v1.6.2）
      await db.run(sql`DELETE FROM id_map
        WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}
          AND domain = ${spec.domain} AND source_id = ${sourceId}
          AND target_id IS NULL`).catch(() => null);
      lastError = new Error("insert ignored"); continue;
    }
    if (!opts?.skipManifestSync) {
      const manifest = await loadScopedManifest(ctx, cid);
      if (manifest) {
        const rows = manifest.sections[section] ?? [];
        if (!rows.some((r) => r.sourceId === sourceId)) rows.push(row);
        manifest.sections[section] = rows;
        await saveManifest(ctx, manifest);
      }
    }
    return { id, sourceId };
  }
  throw lastError instanceof Error ? lastError : new Error(`${spec.label}新增失败，未写入`);
}

// 修改一行指定字段并同步清单对应行。
export async function updateRow(
  ctx: Ctx, section: string, id: number, patch: Row, characterId?: string,
): Promise<{ sourceId: number }> {
  const spec = specBySection(section);
  const existing = await findRow(ctx, section, id, characterId);
  const entries = Object.entries(patch).filter(([k]) => spec.fields.includes(k));
  if (entries.length === 0) return { sourceId: Number(existing.sourceId) };
  const db = ctx.db<typeof schema>();
  const sets = entries.map(([k, v]) =>
    sql`${sql.raw(snake(k))} = ${typeof v === "boolean" ? (v ? 1 : 0) : v}`);
  await db.run(sql`UPDATE ${sql.raw(spec.table)}
    SET ${sql.join(sets, sql`, `)} WHERE id = ${id}
      AND character_id = ${String(existing.characterId)}`);
  const manifest = await loadScopedManifest(ctx, String(existing.characterId));
  if (manifest) {
    const row = (manifest.sections[section] ?? [])
      .find((r) => r.sourceId === existing.sourceId);
    if (row) Object.assign(row, Object.fromEntries(entries));
    await saveManifest(ctx, manifest);
  }
  return { sourceId: Number(existing.sourceId) };
}

// 删除一行 + ID 映射 + 清单行（blob 保留）。
export async function deleteRow(
  ctx: Ctx, section: string, id: number, characterId?: string,
): Promise<{ sourceId: number }> {
  const spec = specBySection(section);
  // v2.0.22 可选 characterId：非当前角色的行（如切角后场景
  // 去重）也能按所属角色删，不再因 findRow 限当前角色漏删
  const existing = await findRow(ctx, section, id, characterId);
  const db = ctx.db<typeof schema>();
  await batchAll(ctx, [
    db.run(sql`DELETE FROM ${sql.raw(spec.table)}
      WHERE id = ${id} AND migration_id = ${MIGRATION_ID}
        AND character_id = ${String(existing.characterId)}`) as BatchItem<"sqlite">,
    db.run(sql`DELETE FROM id_map
      WHERE migration_id = ${MIGRATION_ID}
        AND character_id = ${String(existing.characterId)}
        AND domain = ${spec.domain}
        AND source_id = ${Number(existing.sourceId)}`) as BatchItem<"sqlite">,
  ]);
  const manifest = await loadScopedManifest(ctx, String(existing.characterId));
  if (manifest) {
    manifest.sections[section] = (manifest.sections[section] ?? [])
      .filter((r) => r.sourceId !== existing.sourceId);
    await saveManifest(ctx, manifest);
  }
  return { sourceId: Number(existing.sourceId) };
}

// 登记媒体进清单（仅 default 角色的清单承载；调用方传 characterId 判定）
export async function registerManifestMedia(
  ctx: Ctx, characterId: string, key: string, sha256: string | null,
  contentType = "image/jpeg",
) {
  if (!key || !sha256) return;
  const manifest = await loadScopedManifest(ctx, characterId);
  if (manifest && !manifest.media.some((m) => m.key === key)) {
    manifest.media.push({ key, sha256, contentType });
    await saveManifest(ctx, manifest);
  }
}

// blob 全引用计数（v1.6.1 P0-11）：所有表 + outfits.photos_json +
// 全局主人身份卡 refImageKey（主人参考图唯一真源）+
// 人物库头像/封面 + 商城图 + 试衣间草稿 + 出游房间消息图
// （串门照片收藏进相册与原消息共享同一 blob，v2.0.2 补计）。
// 彻底删除前用它判定文件是否仍被别处引用，防误删活图。
export async function countBlobRefs(ctx: Ctx, key: string): Promise<number> {
  const db = ctx.db<typeof schema>();
  const rows = await db.all<{ n: number }>(sql`
    SELECT
      (SELECT count(*) FROM photos WHERE blob_key = ${key} OR thumb_blob_key = ${key})
      + (SELECT count(*) FROM scenes WHERE image_blob_key = ${key} OR thumb_blob_key = ${key})
      + (SELECT count(*) FROM character_ref_images WHERE blob_key = ${key} OR thumb_blob_key = ${key})
      + (SELECT count(*) FROM outfits WHERE photo_blob_key = ${key} OR thumb_blob_key = ${key})
      + (SELECT count(*) FROM wardrobe_library WHERE blob_key = ${key} OR thumb_blob_key = ${key})
      + (SELECT count(*) FROM voices WHERE sample_key = ${key})
      + (SELECT count(*) FROM voice_clips WHERE blob_key = ${key})
      + (SELECT count(*) FROM mall_items WHERE image_blob_key = ${key} OR thumb_blob_key = ${key})
      + (SELECT count(*) FROM character_library
           WHERE avatar_blob_key = ${key} OR cover_blob_key = ${key})
      + (SELECT count(*) FROM visit_messages
           WHERE blob_key = ${key} OR thumb_key = ${key}
              OR audio_blob_key = ${key})
      AS n`);
  let n = Number(rows[0]?.n ?? 0);
  const outfits = await db.select({ photosJson: schema.outfits.photosJson })
    .from(schema.outfits);
  for (const o of outfits) {
    try {
      const arr = JSON.parse(o.photosJson) as unknown;
      if (Array.isArray(arr) && arr.includes(key)) n += 1;
    } catch { /* 坏 JSON 不挡计数 */ }
  }
  // legacy 兼容扫描（仅旧备份/未迁移旧 doc）：旧档案残留的
  // maleLead.refImageKey 仍计引用，防迁移认领前误删主人图；
  // 新 doc 不再写此字段，真源只认下方全局主人身份卡。
  const profiles = await db.select({ docJson: schema.characterProfile.docJson })
    .from(schema.characterProfile);
  for (const pr of profiles) {
    try {
      const doc = JSON.parse(pr.docJson) as {
        maleLead?: { refImageKey?: string | null };
      };
      if (doc.maleLead?.refImageKey === key) n += 1;
    } catch { /* 同上 */ }
  }
  // 全局主人身份卡参考图计入引用，GC 不误回收
  const [partnerState] = await db.all<{ value: string }>(sql`
    SELECT value FROM app_state WHERE key = 'owner_default_partner'`);
  try {
    const partner = JSON.parse(partnerState?.value ?? "{}") as {
      refImageKey?: string | null;
    };
    if (partner.refImageKey === key) n += 1;
  } catch { /* 同上 */ }
  const states = await db.all<{ value: string }>(sql`
    SELECT value FROM app_state WHERE key LIKE 'c:%:fitting_room'`);
  for (const st of states) {
    try {
      const arr = JSON.parse(st.value) as { blobKey?: string }[];
      if (Array.isArray(arr)) n += arr.filter((e) => e.blobKey === key).length;
    } catch { /* 同上 */ }
  }
  return n;
}

// 批量版引用判定：一次扫描收集全部仍被引用的 blob key，
// 覆盖范围与 countBlobRefs 一致（10 表列 + photosJson +
// 旧 doc maleLead + 主人身份卡 + 试衣间 + visit_messages）。
export async function findUnreferencedBlobs(
  ctx: Ctx, keys: string[],
): Promise<string[]> {
  if (keys.length === 0) return [];
  const db = ctx.db<typeof schema>();
  const referenced = new Set<string>();
  const wanted = new Set(keys);
  const note = (k: string | null | undefined) => {
    if (k && wanted.has(k)) referenced.add(k);
  };
  const colQueries: [string, string][] = [
    ["photos", "blob_key"], ["photos", "thumb_blob_key"],
    ["scenes", "image_blob_key"], ["scenes", "thumb_blob_key"],
    ["character_ref_images", "blob_key"],
    ["character_ref_images", "thumb_blob_key"],
    ["outfits", "photo_blob_key"], ["outfits", "thumb_blob_key"],
    ["wardrobe_library", "blob_key"], ["wardrobe_library", "thumb_blob_key"],
    ["voices", "sample_key"], ["voice_clips", "blob_key"],
    ["mall_items", "image_blob_key"], ["mall_items", "thumb_blob_key"],
    ["character_library", "avatar_blob_key"],
    ["character_library", "cover_blob_key"],
    ["visit_messages", "blob_key"], ["visit_messages", "thumb_key"],
    ["visit_messages", "audio_blob_key"],
  ];
  for (const [table, col] of colQueries) {
    const rows = await db.all<{ k: string | null }>(sql`
      SELECT DISTINCT ${sql.raw(col)} AS k FROM ${sql.raw(table)}
      WHERE ${sql.raw(col)} IS NOT NULL`);
    for (const r of rows) note(r.k);
  }
  const outfits = await db.select({ photosJson: schema.outfits.photosJson })
    .from(schema.outfits);
  for (const o of outfits) {
    try {
      const arr = JSON.parse(o.photosJson) as unknown;
      if (Array.isArray(arr)) for (const k of arr) {
        if (typeof k === "string") note(k);
      }
    } catch { /* 坏 JSON 不挡判定 */ }
  }
  const profiles = await db.select({ docJson: schema.characterProfile.docJson })
    .from(schema.characterProfile);
  for (const pr of profiles) {
    try {
      const doc = JSON.parse(pr.docJson) as {
        maleLead?: { refImageKey?: string | null };
      };
      note(doc.maleLead?.refImageKey);
    } catch { /* 同上 */ }
  }
  const states = await db.all<{ key: string; value: string }>(sql`
    SELECT key, value FROM app_state
    WHERE key = 'owner_default_partner' OR key LIKE 'c:%:fitting_room'`);
  for (const st of states) {
    try {
      if (st.key === "owner_default_partner") {
        note((JSON.parse(st.value) as { refImageKey?: string | null }).refImageKey);
      } else {
        const arr = JSON.parse(st.value) as { blobKey?: string }[];
        if (Array.isArray(arr)) for (const e of arr) note(e.blobKey);
      }
    } catch { /* 同上 */ }
  }
  return keys.filter((k) => !referenced.has(k));
}
