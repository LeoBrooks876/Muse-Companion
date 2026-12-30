import { defineAction, z, type Ctx } from "@hatch/space-sdk";
import { and, asc, eq, sql } from "drizzle-orm";
import { decode as decodeJpeg, encode as encodeJpeg } from "jpeg-js";
import { contracts } from "@space/privileged";
import * as schema from "./schema";
import { MIGRATION_ID, activeCharacterId, decodeBase64, encodeBase64, sha256Hex } from "./shared";

// 全站缩略图服务端回填（幂等，v1.9.0 统一 480px）：相册照片 +
// 衣橱/资产库/场景/参考图/商城 5 表缺 thumb 的逐张缩到宽 480（原图
// 不足 480 用实际宽度）、落 blob 并回填 thumb_blob_key，已有且 blob
// 在位的不重复生成（旧 400px 相册缩略图幂等兼容，不强制重生成）。
// JPEG 纯 JS 解码缩放；WebP 等走本机 privileged gm 转换（字节由动作
// 传入，取不到字节时传 slug+sha256 本机读 blob 文件验哈希）。
// 写入即生成（失败不阻断保存）+ bootstrap/import/快照恢复补齐。

const THUMB_WIDTH = 480;
// 最小权限（v1.4.3 P1-2）：缩略图/读字节与 Drive 上传分开授权，
// driveBackup 只挂 backup_drive_status / backup_run_now / backup_auto_tick。
export const thumbPrivileged = [contracts.makeThumbnail, contracts.readBlobBytes];
// v1.9.1 实例化兜底读内置三视图需额外特权（最小权限，只挂该动作）
export const cardRefPrivileged = [...thumbPrivileged, contracts.readBuiltinCardRef];
// 读取内置角色三视图 ref.jpg（调用动作须声明 cardRefPrivileged）
export async function readBuiltinCardRef(ctx: Ctx, cardId: string): Promise<string> {
  const r = await ctx.executePrivileged(contracts.readBuiltinCardRef, {
    slug: ctx.slug, spaceDir: ctx.spaceDir, cardId,
  });
  return r.dataBase64;
}
// 初始角色相册种子图特权（只挂 space_init）
export const seedPhotoPrivileged = [contracts.readBuiltinSeedPhoto];
export async function readBuiltinSeedPhoto(ctx: Ctx, file: string): Promise<string> {
  const r = await ctx.executePrivileged(contracts.readBuiltinSeedPhoto, {
    slug: ctx.slug, spaceDir: ctx.spaceDir, file,
  });
  return r.dataBase64;
}
export const drivePrivileged = [contracts.driveBackup];
export const backupDrivePrivileged = [
  contracts.makeThumbnail, contracts.readBlobBytes, contracts.driveBackup,
];

type ThumbBackfill = {
  total: number; already: number; created: number;
  failed: { id: number; error: string }[];
  widths: Record<string, number>;
};

// 读回 blob 字节：先经 getUrl 拉取，失败走本机特权按 key 定位文件并验哈希
// （备份包内嵌媒体/恢复共用；调用动作须声明 thumbPrivileged）。
export async function fetchBlobBytes(
  ctx: Ctx, key: string, sha256?: string | null,
): Promise<Uint8Array> {
  try {
    return await fetchBlobBytesViaUrl(ctx, key);
  } catch (urlError) {
    const head = await ctx.blobs.head(key).catch(() => null);
    const sha = sha256 ?? head?.etag ?? null;
    if (!sha) throw urlError;
    // 分块读回（备份包可达数十 MB，单次回传有上限）
    const chunks: Uint8Array[] = [];
    let offset = 0;
    let total = Number.POSITIVE_INFINITY;
    while (offset < total) {
      const r = await ctx.executePrivileged(contracts.readBlobBytes, {
        slug: ctx.slug, spaceDir: ctx.spaceDir, blobKey: key, sha256: sha,
        offset, length: 3_000_000,
      });
      total = r.byteLength;
      const chunk = decodeBase64(r.dataBase64);
      if (chunk.length === 0) break;
      chunks.push(chunk);
      offset += chunk.length;
    }
    const out = new Uint8Array(offset);
    let pos = 0;
    for (const c of chunks) { out.set(c, pos); pos += c.length; }
    if (out.length !== total) {
      throw new Error(`媒体 ${key} 分块读回不完整：${out.length}/${total}`);
    }
    // 分片读不再逐片验哈希，拼装完按 sha 一次校验（v2.0.21：
    // 未传 sha256 时用 head.etag 兜底的 sha，不跳过校验）
    if (await sha256Hex(out) !== sha) {
      throw new Error(`媒体 ${key} 读回哈希与记录不一致`);
    }
    return out;
  }
}
async function fetchBlobBytesViaUrl(ctx: Ctx, key: string): Promise<Uint8Array> {
  const urls: string[] = [];
  for (const opts of [{ public: true }, undefined] as const) {
    try {
      const u = await ctx.blobs.getUrl(key, opts);
      if (u && !urls.includes(u)) urls.push(u);
    } catch { /* 继续试下一个 */ }
  }
  let lastError = "无可用 blob URL";
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (!res.ok) { lastError = `fetch ${url.slice(0, 60)} -> HTTP ${res.status}`; continue; }
      return new Uint8Array(await res.arrayBuffer());
    } catch (e) {
      lastError = `fetch ${url.slice(0, 60)} 失败：${e instanceof Error ? e.message : String(e)}`;
    }
  }
  throw new Error(lastError);
}


// JPEG SOF 段读实际宽高（privileged 转换结果回填 thumb_width 用）。
function jpegWidth(bytes: Uint8Array): number {
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) break;
    const marker = bytes[i + 1] ?? 0;
    const len = ((bytes[i + 2] ?? 0) << 8) + (bytes[i + 3] ?? 0);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return ((bytes[i + 7] ?? 0) << 8) + (bytes[i + 8] ?? 0);
    }
    i += 2 + len;
  }
  throw new Error("缩略图 JPEG 尺寸解析失败");
}

// 双线性缩放 RGBA 到目标宽（保持比例），供 JPEG 编码。
function resizeRgba(
  src: Uint8Array, srcW: number, srcH: number, dstW: number,
): { data: Uint8Array; width: number; height: number } {
  const dstH = Math.max(1, Math.round(srcH * dstW / srcW));
  const out = new Uint8Array(dstW * dstH * 4);
  for (let y = 0; y < dstH; y += 1) {
    const sy = (y + 0.5) * srcH / dstH - 0.5;
    const y0 = Math.max(0, Math.floor(sy));
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = Math.min(1, Math.max(0, sy - y0));
    for (let x = 0; x < dstW; x += 1) {
      const sx = (x + 0.5) * srcW / dstW - 0.5;
      const x0 = Math.max(0, Math.floor(sx));
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = Math.min(1, Math.max(0, sx - x0));
      const dst = (y * dstW + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const p00 = src[(y0 * srcW + x0) * 4 + c] ?? 0;
        const p10 = src[(y0 * srcW + x1) * 4 + c] ?? 0;
        const p01 = src[(y1 * srcW + x0) * 4 + c] ?? 0;
        const p11 = src[(y1 * srcW + x1) * 4 + c] ?? 0;
        out[dst + c] = Math.round(
          (p00 * (1 - fx) + p10 * fx) * (1 - fy)
          + (p01 * (1 - fx) + p11 * fx) * fy,
        );
      }
    }
  }
  return { data: out, width: dstW, height: dstH };
}

async function headPool(
  ctx: Ctx, keys: (string | null)[],
): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  const uniq = [...new Set(keys.filter((k): k is string => !!k))];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(8, uniq.length) }, async () => {
    while (i < uniq.length) {
      const k = uniq[i++]!;
      out.set(k, !!(await ctx.blobs.head(k).catch(() => null)));
    }
  }));
  return out;
}

type PhotoRow = typeof schema.photos.$inferSelect;

// 老库兜底（v1.9.0）：5 表 thumb_blob_key 幂等 ALTER，列已存在忽略；
// 正式迁移 0011 已加列时这里零副作用。进程内只跑一次。
let thumbColumnsReady: Promise<void> | null = null;
function ensureThumbColumns(ctx: Ctx): Promise<void> {
  thumbColumnsReady ??= (async () => {
    const db = ctx.db<typeof schema>();
    for (const table of [
      "outfits", "wardrobe_library", "scenes",
      "character_ref_images", "mall_items",
    ]) {
      await db.run(sql`ALTER TABLE ${sql.raw(table)} ADD COLUMN thumb_blob_key TEXT`)
        .catch(() => null); // 列已存在（duplicate column）忽略
    }
  })();
  return thumbColumnsReady;
}

async function makeThumbBytes(
  ctx: Ctx, srcKey: string, srcSha: string | null, width: number,
): Promise<{ bytes: Uint8Array; width: number }> {
  let original: Uint8Array | null = null;
  let fetchError = "";
  try {
    original = await fetchBlobBytes(ctx, srcKey);
    if (srcSha && await sha256Hex(original) !== srcSha) {
      throw new Error("原图字节哈希与行内记录不一致，拒绝生成");
    }
  } catch (e) {
    fetchError = e instanceof Error ? e.message : String(e);
    original = null;
  }
  const isJpeg = original != null && original[0] === 0xff && original[1] === 0xd8;
  if (original && isJpeg) {
    const img = decodeJpeg(original, { useTArray: true, maxMemoryUsageInMB: 1024 });
    const w = Math.min(width, img.width);
    const bytes = w === img.width
      ? original
      : new Uint8Array(encodeJpeg(
        resizeRgba(img.data, img.width, img.height, w), 82,
      ).data);
    return { bytes, width: w };
  }
  // WebP 等非 JPEG（或取不到字节）：本机 gm 转换
  try {
    const r = await ctx.executePrivileged(contracts.makeThumbnail, original
      ? { dataBase64: encodeBase64(original), width }
      : {
        slug: ctx.slug, spaceDir: ctx.spaceDir, blobKey: srcKey,
        sha256: srcSha ?? undefined, width,
      });
    const bytes = decodeBase64(r.dataBase64);
    return { bytes, width: jpegWidth(bytes) };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(fetchError && !original
      ? `取原图失败（${fetchError}）；本机转换也失败：${msg}`
      : `本机转换失败：${msg}`);
  }
}

async function makeThumb(
  ctx: Ctx, row: PhotoRow,
): Promise<{ bytes: Uint8Array; width: number }> {
  return makeThumbBytes(ctx, row.blobKey, row.blobSha256, THUMB_WIDTH);
}

// 通用缩略图生成（v1.9.0）：原图 -> dstKey 落盘验哈希，返回 key/宽/哈希。
// 已有 dst 且在位直接复用（幂等）。失败抛错，调用方决定是否阻断。
export async function ensureBlobThumbnail(
  ctx: Ctx,
  opts: { srcKey: string; srcSha?: string | null; dstKey: string; width?: number },
): Promise<{ key: string; width: number; sha256: string }> {
  const width = opts.width ?? THUMB_WIDTH;
  const existing = await ctx.blobs.head(opts.dstKey).catch(() => null);
  if (existing) {
    return { key: opts.dstKey, width, sha256: existing.etag };
  }
  const made = await makeThumbBytes(ctx, opts.srcKey, opts.srcSha ?? null, width);
  if (made.width < 1 || made.width > width) {
    throw new Error(`缩略图宽度异常 ${made.width}`);
  }
  const hash = await sha256Hex(made.bytes);
  await ctx.blobs.put(opts.dstKey, made.bytes, { contentType: "image/jpeg" });
  const head = await ctx.blobs.head(opts.dstKey).catch(() => null);
  if (!head || head.etag !== hash) throw new Error("缩略图落盘后哈希不一致");
  return { key: opts.dstKey, width: made.width, sha256: hash };
}

// 写入即生成（失败不阻断保存）：给 5 表某行生成 480 缩略图并回填
// thumb_blob_key；原图 key 变化时 dstKey 带原图哈希前缀防串图。
type ThumbTable =
  | "outfits" | "wardrobe_library" | "scenes"
  | "character_ref_images" | "mall_items";
const THUMB_PREFIX: Record<ThumbTable, string> = {
  outfits: "outfit", wardrobe_library: "lib", scenes: "scene",
  character_ref_images: "ref", mall_items: "mall",
};
export async function attachThumb(
  ctx: Ctx, table: ThumbTable, id: number,
  srcKey: string | null, srcSha?: string | null,
  prevThumbKnown?: string | null,
): Promise<string | null> {
  if (!srcKey) return null;
  try {
    await ensureThumbColumns(ctx);
    const dstKey = `thumbs/${THUMB_PREFIX[table]}-${id}-480.jpg`;
    // 原图已换但旧缩略图还在：先删旧 dst 再生成，防列表显示旧图
    const db = ctx.db<typeof schema>();
    const prevThumb = prevThumbKnown !== undefined ? prevThumbKnown
      : (await db.all<{ thumb_blob_key: string | null }>(
        sql`SELECT thumb_blob_key FROM ${sql.raw(table)} WHERE id = ${id}`))[0]
        ?.thumb_blob_key ?? null;
    if (prevThumb === dstKey) {
      const head = await ctx.blobs.head(dstKey).catch(() => null);
      // 无法从 dst 反推原图是否变化：写入路径只在原图新写入时调用，
      // 故直接重生成覆盖（删旧再生成），保证与当前原图一致。
      if (head) await ctx.blobs.delete(dstKey).catch(() => null);
    }
    const made = await ensureBlobThumbnail(ctx, { srcKey, srcSha, dstKey });
    await db.run(sql`UPDATE ${sql.raw(table)}
      SET thumb_blob_key = ${made.key} WHERE id = ${id}`);
    return made.key;
  } catch {
    return null; // 缩略图失败不阻断保存，补齐路径会再试
  }
}

export async function ensureThumbnails(
  ctx: Ctx, characterId?: string, preloaded?: PhotoRow[],
): Promise<ThumbBackfill> {
  const db = ctx.db<typeof schema>();
  const cid = characterId ?? await activeCharacterId(ctx);
  const live = preloaded ?? await db.select().from(schema.photos)
    .where(and(eq(schema.photos.migrationId, MIGRATION_ID),
      eq(schema.photos.characterId, cid),
      eq(schema.photos.trashed, 0),
      sql`${schema.photos.mediaType} != 'video'`))
    .orderBy(asc(schema.photos.sourceId));
  const result: ThumbBackfill = {
    total: live.length, already: 0, created: 0, failed: [], widths: {},
  };
  const heads = await headPool(ctx, live.map((r) => r.thumbBlobKey));
  for (const row of live) {
    // v1.9.0 全站统一 480：旧 400px 相册缩略图回填时升级重生成
    if (row.thumbBlobKey && row.thumbWidth && (row.thumbWidth >= THUMB_WIDTH || row.thumbBlobKey.endsWith("-480.jpg"))) {
      if (heads.get(row.thumbBlobKey)) {
        result.already += 1;
        result.widths[String(row.id)] = row.thumbWidth;
        continue;
      }
    }
    try {
      const { bytes, width } = await makeThumb(ctx, row);
      if (width < 1 || width > THUMB_WIDTH) throw new Error(`缩略图宽度异常 ${width}`);
      const key = `thumbs/photo-${row.id}-480.jpg`;
      const hash = await sha256Hex(bytes);
      await ctx.blobs.put(key, bytes, { contentType: "image/jpeg" });
      const head = await ctx.blobs.head(key).catch(() => null);
      if (!head || head.etag !== hash) throw new Error("缩略图落盘后哈希不一致");
      await db.update(schema.photos)
        .set({ thumbBlobKey: key, thumbWidth: width })
        .where(eq(schema.photos.id, row.id));
      result.created += 1;
      result.widths[String(row.id)] = width;
    } catch (e) {
      result.failed.push({
        id: row.id, error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return result;
}

// 5 表历史行幂等补齐（v1.9.0）：缺 thumb_blob_key 或 blob 不在位的
// 逐张生成；已有且在位跳过。单张失败记 failed 不阻断其余。
async function ensureTableThumbs(ctx: Ctx): Promise<ThumbBackfill> {
  await ensureThumbColumns(ctx);
  const db = ctx.db<typeof schema>();
  const result: ThumbBackfill = {
    total: 0, already: 0, created: 0, failed: [], widths: {},
  };
  const jobs: {
    table: ThumbTable; id: number; srcKey: string; srcSha: string | null;
    thumbKey: string | null;
  }[] = [];
  const outfits = await db.select({ id: schema.outfits.id, photoBlobKey: schema.outfits.photoBlobKey, photoSha256: schema.outfits.photoSha256, thumbBlobKey: schema.outfits.thumbBlobKey }).from(schema.outfits);
  for (const r of outfits) {
    if (r.photoBlobKey) jobs.push({
      table: "outfits", id: r.id, srcKey: r.photoBlobKey,
      srcSha: r.photoSha256, thumbKey: r.thumbBlobKey,
    });
  }
  const library = await db.select({ id: schema.wardrobeLibrary.id, blobKey: schema.wardrobeLibrary.blobKey, blobSha256: schema.wardrobeLibrary.blobSha256, thumbBlobKey: schema.wardrobeLibrary.thumbBlobKey }).from(schema.wardrobeLibrary);
  for (const r of library) {
    if (r.blobKey) jobs.push({
      table: "wardrobe_library", id: r.id, srcKey: r.blobKey,
      srcSha: r.blobSha256, thumbKey: r.thumbBlobKey,
    });
  }
  const sceneRows = await db.select({ id: schema.scenes.id, imageBlobKey: schema.scenes.imageBlobKey, imageSha256: schema.scenes.imageSha256, thumbBlobKey: schema.scenes.thumbBlobKey }).from(schema.scenes);
  for (const r of sceneRows) {
    if (r.imageBlobKey) jobs.push({
      table: "scenes", id: r.id, srcKey: r.imageBlobKey,
      srcSha: r.imageSha256, thumbKey: r.thumbBlobKey,
    });
  }
  const refs = await db.select({ id: schema.characterRefImages.id, blobKey: schema.characterRefImages.blobKey, thumbBlobKey: schema.characterRefImages.thumbBlobKey }).from(schema.characterRefImages);
  for (const r of refs) {
    if (r.blobKey) jobs.push({
      table: "character_ref_images", id: r.id, srcKey: r.blobKey,
      srcSha: null, thumbKey: r.thumbBlobKey,
    });
  }
  const mall = await db.select({ id: schema.mallItems.id, imageBlobKey: schema.mallItems.imageBlobKey, imageSha256: schema.mallItems.imageSha256, thumbBlobKey: schema.mallItems.thumbBlobKey }).from(schema.mallItems).catch(() => []);
  for (const r of mall) {
    if (r.imageBlobKey) jobs.push({
      table: "mall_items", id: r.id, srcKey: r.imageBlobKey,
      srcSha: r.imageSha256, thumbKey: r.thumbBlobKey,
    });
  }
  result.total = jobs.length;
  const heads = await headPool(ctx, jobs.map((j) => j.thumbKey));
  for (const job of jobs) {
    if (job.thumbKey && heads.get(job.thumbKey)) {
      result.already += 1; continue;
    }
    const made = await attachThumb(ctx, job.table, job.id, job.srcKey, job.srcSha, job.thumbKey);
    if (made) result.created += 1;
    else result.failed.push({ id: job.id, error: `${job.table} 缩略图生成失败` });
  }
  return result;
}

// 恢复/导入后全角色补缩略图（逐角色调用，不跨角色泄露清单）+ 5 表补齐
export async function ensureThumbnailsAll(ctx: Ctx): Promise<ThumbBackfill> {
  const rows = await ctx.db<typeof schema>().select().from(schema.photos)
    .where(and(eq(schema.photos.migrationId, MIGRATION_ID),
      eq(schema.photos.trashed, 0),
      sql`${schema.photos.mediaType} != 'video'`))
    .orderBy(asc(schema.photos.sourceId));
  const byCid = new Map<string, PhotoRow[]>();
  for (const r of rows) {
    const list = byCid.get(r.characterId) ?? [];
    list.push(r); byCid.set(r.characterId, list);
  }
  const total: ThumbBackfill = { total: 0, already: 0, created: 0, failed: [], widths: {} };
  for (const [cid, list] of byCid) {
    const r = await ensureThumbnails(ctx, cid, list);
    total.total += r.total; total.already += r.already; total.created += r.created;
    total.failed.push(...r.failed); Object.assign(total.widths, r.widths);
  }
  const tables = await ensureTableThumbs(ctx).catch((): ThumbBackfill => ({
    total: 0, already: 0, created: 0, failed: [], widths: {},
  }));
  total.total += tables.total; total.already += tables.already;
  total.created += tables.created; total.failed.push(...tables.failed);
  return total;
}

export const thumbActions = {
  album_backfill_thumbnails: defineAction({
    description: "幂等回填全部相册照片与衣橱/场景/参考图/商城的 480px 缩略图（服务端生成落盘，已有不重复），返回总数/已存在/新建/失败与各张实际宽度。",
    privileged: thumbPrivileged,
    request: z.object({}),
    response: z.object({
      total: z.number(), already: z.number(), created: z.number(),
      failed: z.array(z.object({ id: z.number(), error: z.string() })),
      widths: z.record(z.string(), z.number()),
    }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const r = await ensureThumbnailsAll(ctx);
      ctx.invalidateQueries();
      return r;
    },
  }),

  album_thumb_pending: defineAction({
    description: "列出仍缺缩略图的照片（id+原图 URL），供客户端首启 canvas 兜底生成；齐全时为空。",
    request: z.object({}),
    response: z.object({
      pending: z.array(z.object({
        id: z.number(), imageUrl: z.string().nullable(),
      })),
    }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const rows = await db.select().from(schema.photos)
        .where(and(eq(schema.photos.migrationId, MIGRATION_ID),
          eq(schema.photos.characterId, cid)))
        .orderBy(asc(schema.photos.sourceId));
      const pending = rows.filter((r) => r.trashed === 0 && r.mediaType !== "video" && !r.thumbBlobKey);
      return {
        pending: await Promise.all(pending.map(async (r) => ({
          id: r.id,
          imageUrl: await ctx.blobs.getUrl(r.blobKey).catch(() => null),
        }))),
      };
    },
  }),
};
