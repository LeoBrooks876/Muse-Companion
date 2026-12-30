import { z, type Ctx } from "@hatch/space-sdk";
import * as schema from "./schema";
import { MIGRATION_ID } from "./shared";
import { loadManifest, parsePayload, saveManifest, type Manifest } from "./manifest";

// 统一输出形状与清单解析（场景归核心域、相册归媒体域，
// 全部写入走 manifest/crud 同一路径）。
export const sceneOut = z.object({
  id: z.number(), sourceId: z.number(), name: z.string(), category: z.string(),
  // 卡面人话描述：已剥离【统一空镜 scene_...】内部 ID 标记（v2.0.2）；
  // 完整生图提示词在 genPrompt 详情字段，卡面不要直接展示。
  description: z.string(),
  genPrompt: z.string().nullable(),
  imageUrl: z.string().nullable(),
  thumbUrl: z.string().nullable(),
  // 统一空镜原图键：客户端按此回落到打包进构件的 36 张原图；
  // 用户上传/重新生成的 imageUrl 优先。
  builtinSceneId: z.string().nullable(),
  imageSha256: z.string().nullable(), isFavorite: z.boolean(),
  sourceCreatedAt: z.number(),
});
export const photoOut = z.object({
  id: z.number(), sourceId: z.number(), sourcePhotoKey: z.string(),
  title: z.string(), note: z.string(), category: z.string(),
  mediaType: z.string(), mimeType: z.string(),
  imageUrl: z.string().nullable(), thumbUrl: z.string().nullable(),
  thumbWidth: z.number().nullable(),
  blobSha256: z.string().nullable(),
  trashed: z.number(), isFavorite: z.boolean(), isCover: z.boolean(),
  sourceCreatedAt: z.number(),
});
type SceneRow = typeof schema.scenes.$inferSelect;
type PhotoRow = typeof schema.photos.$inferSelect;
function builtinSceneIdOf(r: SceneRow): string | null {
  const marker = r.description.match(/【统一空镜 (scene_\d{3}_[a-z0-9_]+)】/)?.[1];
  if (marker) return marker;
  const promptHead = (r.genPrompt ?? "").split(/\s+/)[0] ?? "";
  return /^scene_\d{3}_[a-z0-9_]+$/.test(promptHead) ? promptHead : null;
}
// 场景卡正文脱敏（v2.0.2）：存储层 description 保留
// 【统一空镜 scene_...】标记供收进幂等判定，列表输出剥离标记本身，
// 只留时段/光线/标签等人话部分；完整提示词走 genPrompt 详情字段。
export function cleanSceneDescription(description: string): string {
  return description
    .replace(/【统一空镜\s+scene_\d{3}_[a-z0-9_]+】/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
export async function sceneToOut(ctx: Ctx, r: SceneRow): Promise<z.infer<typeof sceneOut>> {
  return {
    id: r.id, sourceId: r.sourceId, name: r.name, category: r.category,
    description: cleanSceneDescription(r.description),
    genPrompt: r.genPrompt,
    imageUrl: r.imageBlobKey ? await ctx.blobs.getUrl(r.imageBlobKey).catch(() => null) : null,
    thumbUrl: r.thumbBlobKey ? await ctx.blobs.getUrl(r.thumbBlobKey).catch(() => null) : null,
    builtinSceneId: builtinSceneIdOf(r),
    imageSha256: r.imageSha256, isFavorite: r.isFavorite,
    sourceCreatedAt: r.sourceCreatedAt,
  };
}
export async function photoToOut(ctx: Ctx, r: PhotoRow): Promise<z.infer<typeof photoOut>> {
  return {
    id: r.id, sourceId: r.sourceId, sourcePhotoKey: r.sourcePhotoKey,
    title: r.title, note: r.note, category: r.category,
    mediaType: r.mediaType, mimeType: r.mimeType,
    imageUrl: await ctx.blobs.getUrl(r.blobKey).catch(() => null),
    thumbUrl: r.thumbBlobKey ? await ctx.blobs.getUrl(r.thumbBlobKey).catch(() => null) : null,
    thumbWidth: r.thumbWidth,
    blobSha256: r.blobSha256, trashed: r.trashed,
    isFavorite: r.isFavorite, isCover: r.isCover,
    sourceCreatedAt: r.sourceCreatedAt,
  };
}
export async function resolveManifest(ctx: Ctx, payloadJson?: string): Promise<Manifest> {
  if (payloadJson) {
    const m = parsePayload(payloadJson);
    if (m.migrationId !== MIGRATION_ID) throw new Error("导入参数 migrationId 与本空间不一致");
    await saveManifest(ctx, m);
    return m;
  }
  const m = await loadManifest(ctx);
  if (!m) throw new Error("还没有私有清单：请带导入参数（payloadJson）导入，或先在备份页捕获清单");
  return m;
}
