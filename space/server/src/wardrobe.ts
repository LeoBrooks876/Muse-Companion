import { defineAction, z, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";
import { MIGRATION_ID, activeCharacterId, markStale, parseStringArray } from "./shared";
import { batchAll, loadScopedManifest, saveManifest, syncManifestMutable } from "./manifest";
import { insertRow, updateRow } from "./crud";
import { attachThumb } from "./thumbs";
import { patchCharacterDoc } from "./role";

// 衣橱域：服装 + 资产库；当前穿着归衣橱（is_current 唯一真源，batch 原子切换）。
export const outfitOut = z.object({
  id: z.number(), sourceId: z.number(), name: z.string(), pieces: z.string(),
  occasion: z.string(), note: z.string(), imageUrl: z.string().nullable(),
  thumbUrl: z.string().nullable(),
  photoUrls: z.array(z.string()),
  photoSha256: z.string().nullable(), isCurrent: z.boolean(), isFavorite: z.boolean(),
  praised: z.boolean(), isDefault: z.boolean(), sourceCreatedAt: z.number(),
  mallItemId: z.string().nullable(), acquiredVia: z.string(),
});
export const libraryOut = z.object({
  id: z.number(), sourceId: z.number(), type: z.string(), name: z.string(),
  note: z.string(), tags: z.array(z.string()), imageUrl: z.string().nullable(),
  thumbUrl: z.string().nullable(),
  sourceCreatedAt: z.number(),
});

export const parseTags = parseStringArray;

type OutfitRow = typeof schema.outfits.$inferSelect;
type LibraryRow = typeof schema.wardrobeLibrary.$inferSelect;

async function outfitToOut(ctx: Ctx, r: OutfitRow): Promise<z.infer<typeof outfitOut>> {
  const photoKeys = [...new Set([
    ...parseTags(r.photosJson),
    ...(r.photoBlobKey ? [r.photoBlobKey] : []),
  ])];
  const photoUrls = (await Promise.all(photoKeys.map((k) =>
    ctx.blobs.getUrl(k).catch(() => null))))
    .filter((u): u is string => !!u);
  return {
    id: r.id, sourceId: r.sourceId, name: r.name, pieces: r.pieces,
    occasion: r.occasion, note: r.note,
    imageUrl: r.photoBlobKey ? await ctx.blobs.getUrl(r.photoBlobKey).catch(() => null) : null,
    thumbUrl: r.thumbBlobKey ? await ctx.blobs.getUrl(r.thumbBlobKey).catch(() => null) : null,
    photoUrls,
    photoSha256: r.photoSha256, isCurrent: r.isCurrent, isFavorite: r.isFavorite,
    praised: r.praised, isDefault: r.isDefault, sourceCreatedAt: r.sourceCreatedAt,
    mallItemId: r.mallItemId, acquiredVia: r.acquiredVia,
  };
}
async function libraryToOut(ctx: Ctx, r: LibraryRow): Promise<z.infer<typeof libraryOut>> {
  return {
    id: r.id, sourceId: r.sourceId, type: r.type, name: r.name, note: r.note,
    tags: parseTags(r.tagsJson),
    imageUrl: r.blobKey ? await ctx.blobs.getUrl(r.blobKey).catch(() => null) : null,
    thumbUrl: r.thumbBlobKey ? await ctx.blobs.getUrl(r.thumbBlobKey).catch(() => null) : null,
    sourceCreatedAt: r.sourceCreatedAt,
  };
}

// v2.0.1 补丁：角色只要有参考图，衣橱默认常服绝不空着显示
// 「暂无图片」。人物库建角带入三视图、或 ref_add 上传参考图后调用：
// 优先回写 isDefault（其次 isCurrent）且无图、非商城来源的常服行；
// 衣橱连 1 套都没有时顺手插入「日常常服」（当前+常服，组成带档案
// defaultOutfit）并补 id_map/清单（insertRow/updateRow 底座同步）。
// 原图与 480 缩略图与参考图共用同一份 blob（零额外生图/存储）；
// 未传缩略图时给服装行单独生成。已有图/商城常服不覆盖，返回 false。
export async function attachRefImageToDefaultOutfit(
  ctx: Ctx, characterId: string,
  image: { key: string; sha256: string; thumbKey?: string | null },
  piecesFallback = "",
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.outfits)
    .where(and(eq(schema.outfits.migrationId, MIGRATION_ID),
      eq(schema.outfits.characterId, characterId)))
    .orderBy(asc(schema.outfits.sourceId));
  const empty = (r: OutfitRow) => !r.photoBlobKey && !r.mallItemId;
  const target = rows.find((r) => r.isDefault && empty(r))
    ?? rows.find((r) => r.isCurrent && empty(r));
  const setThumb = async (outfitId: number) => {
    if (image.thumbKey) {
      await db.update(schema.outfits)
        .set({ thumbBlobKey: image.thumbKey })
        .where(eq(schema.outfits.id, outfitId));
    } else {
      await attachThumb(ctx, "outfits", outfitId, image.key, image.sha256);
    }
  };
  if (target) {
    await updateRow(ctx, "outfits", target.id, {
      photoBlobKey: image.key, photoSha256: image.sha256,
    }, characterId);
    await setThumb(target.id);
    return true;
  }
  if (rows.length > 0) return false;
  let pieces = piecesFallback.trim();
  if (!pieces) {
    const [profile] = await db.select().from(schema.characterProfile)
      .where(and(eq(schema.characterProfile.migrationId, MIGRATION_ID),
        eq(schema.characterProfile.characterId, characterId)));
    try {
      const doc = JSON.parse(profile?.docJson ?? "{}") as {
        defaultOutfit?: string; outfit?: string;
      };
      pieces = (doc.defaultOutfit || doc.outfit || "").trim();
    } catch { pieces = ""; }
  }
  const r = await insertRow(ctx, "outfits", {
    name: "日常常服", pieces, occasion: "日常", note: "",
    photosJson: "[]", photoBlobKey: image.key, photoSha256: image.sha256,
    isCurrent: true, isDefault: true, isFavorite: false, praised: false,
    genPrompt: null, sourceCreatedAt: Date.now(),
  }, characterId);
  await setThumb(r.id);
  return true;
}

// 当前穿着同步档案 doc.outfit（衣橱 is_current 是真源，档案跟随）
export async function syncDocOutfit(ctx: Ctx, characterId: string, name: string) {
  try {
    await patchCharacterDoc(ctx, characterId,
      (doc) => (doc.outfit === name ? null : { outfit: name }),
      { markStale: false });
  } catch { /* 档案坏了不挡换装 */ }
}

// 唯一换装入口：原子切换 is_current + 同步 doc.outfit + 单次清单读写
export async function setCurrentOutfit(
  ctx: Ctx, cid: string, outfitId: number, name: string,
) {
  const db = ctx.db<typeof schema>();
  await batchAll(ctx, [
    db.run(sql`UPDATE outfits SET is_current = 0
      WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}`) as BatchItem<"sqlite">,
    db.run(sql`UPDATE outfits SET is_current = 1 WHERE id = ${outfitId}`) as BatchItem<"sqlite">,
  ]);
  // doc.outfit 经 patchCharacterDoc CAS 同步（清单 profile 行随之同步）
  await syncDocOutfit(ctx, cid, name);
  const manifest = await loadScopedManifest(ctx, cid);
  if (manifest) {
    const rows = await db.select().from(schema.outfits)
      .where(and(eq(schema.outfits.migrationId, MIGRATION_ID),
        eq(schema.outfits.characterId, cid)));
    const currentSource = rows.find((r) => r.id === outfitId)?.sourceId;
    for (const r of manifest.sections.outfits ?? []) {
      r.isCurrent = r.sourceId === currentSource;
    }
    await saveManifest(ctx, manifest);
  }
  await markStale(ctx, ["core"]);
}

export const wardrobeActions = {
  wardrobe_list: defineAction({
    description: "分页列出衣橱服装（当前穿着优先）与资产库（v1.9.0 真分页：outfitsOffset/outfitsLimit、libraryOffset/libraryLimit 默认 0/24 上限 60，可带 keyword 服务端筛选；返回总数/收藏/夸过/当前穿着与 hasMore，旧调用传 {} 返回前 24 条）。",
    request: z.object({
      outfitsOffset: z.number().int().min(0).default(0),
      outfitsLimit: z.number().int().min(1).max(100).default(24),
      libraryOffset: z.number().int().min(0).default(0),
      libraryLimit: z.number().int().min(1).max(60).default(24),
      keyword: z.string().trim().max(60).default(""),
      occasion: z.string().trim().max(60).default(""),
      favoriteOnly: z.boolean().default(false),
      praisedOnly: z.boolean().default(false),
    }),
    response: z.object({
      outfits: z.array(outfitOut), library: z.array(libraryOut),
      outfitsTotal: z.number(), libraryTotal: z.number(),
      favoriteCount: z.number(), praisedCount: z.number(),
      currentOutfit: outfitOut.nullable(),
      outfitsHasMore: z.boolean(), libraryHasMore: z.boolean(),
      occasions: z.array(z.string()),
    }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const kw = args.keyword;
      const allOutfits = await db.select().from(schema.outfits)
        .where(and(eq(schema.outfits.migrationId, MIGRATION_ID),
          eq(schema.outfits.characterId, cid)))
        .orderBy(desc(schema.outfits.isCurrent), desc(schema.outfits.isFavorite), asc(schema.outfits.sourceId));
      const filteredOutfits = allOutfits.filter((r) =>
        (!kw || `${r.name}${r.pieces}${r.occasion}${r.note}`.includes(kw))
        && (!args.occasion || r.occasion === args.occasion)
        && (!args.favoriteOnly || r.isFavorite)
        && (!args.praisedOnly || r.praised));
      const allLibrary = await db.select().from(schema.wardrobeLibrary)
        .where(and(eq(schema.wardrobeLibrary.migrationId, MIGRATION_ID),
          eq(schema.wardrobeLibrary.characterId, cid)))
        .orderBy(asc(schema.wardrobeLibrary.sourceId));
      const filteredLibrary = kw
        ? allLibrary.filter((r) =>
          `${r.name}${r.type}${r.note}${r.tagsJson}`.includes(kw))
        : allLibrary;
      const outfitPage = filteredOutfits.slice(
        args.outfitsOffset, args.outfitsOffset + args.outfitsLimit);
      const libraryPage = filteredLibrary.slice(
        args.libraryOffset, args.libraryOffset + args.libraryLimit);
      const currentRow = allOutfits.find((r) => r.isCurrent) ?? allOutfits[0];
      return {
        outfits: await Promise.all(outfitPage.map((r) => outfitToOut(ctx, r))),
        library: await Promise.all(libraryPage.map((r) => libraryToOut(ctx, r))),
        outfitsTotal: filteredOutfits.length,
        libraryTotal: filteredLibrary.length,
        favoriteCount: allOutfits.filter((r) => r.isFavorite).length,
        praisedCount: allOutfits.filter((r) => r.praised).length,
        currentOutfit: currentRow ? await outfitToOut(ctx, currentRow) : null,
        outfitsHasMore: args.outfitsOffset + outfitPage.length < filteredOutfits.length,
        libraryHasMore: args.libraryOffset + libraryPage.length < filteredLibrary.length,
        occasions: [...new Set(allOutfits.map((r) => r.occasion).filter(Boolean))],
      };
    },
  }),

  wardrobe_set_current: defineAction({
    description: "把一套服装设为当前穿着（衣橱域唯一真源，batch 原子切换）；同步清单并标记旧核对过期。",
    request: z.object({ id: z.number().int() }),
    response: z.object({ id: z.number(), name: z.string() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const [row] = await db.select().from(schema.outfits)
        .where(and(eq(schema.outfits.id, args.id), eq(schema.outfits.characterId, cid)));
      if (!row) throw new Error("服装不存在（或不属于当前角色）");
      await setCurrentOutfit(ctx, cid, args.id, row.name);
      ctx.invalidateQueries();
      return { id: args.id, name: row.name };
    },
  }),

  wardrobe_toggle_favorite: defineAction({
    description: "切换一套服装的收藏（wardrobe 域）；同步清单并标记旧核对过期。",
    request: z.object({ id: z.number().int() }),
    response: z.object({ id: z.number(), isFavorite: z.boolean() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const [row] = await db.select().from(schema.outfits)
        .where(and(eq(schema.outfits.id, args.id), eq(schema.outfits.characterId, cid)));
      if (!row) throw new Error("服装不存在（或不属于当前角色）");
      const next = !row.isFavorite;
      await db.update(schema.outfits).set({ isFavorite: next }).where(eq(schema.outfits.id, args.id));
      await syncManifestMutable(ctx, "outfits", row.sourceId, { isFavorite: next }, row.characterId);
      await markStale(ctx, ["core"]);
      ctx.invalidateQueries();
      return { id: args.id, isFavorite: next };
    },
  }),
};
