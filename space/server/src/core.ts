import { z, type Ctx } from "@hatch/space-sdk";
import { and, eq } from "drizzle-orm";
import * as schema from "./schema";
import {
  MIGRATION_ID, checkOut, getState, isStale, setStates, sha256Hex, type Check,
  safeJsonParse,
} from "./shared";
import {
  listSectionRows, loadManifest, markMapsVerified, resolveVerifyCharacterId,
  specBySection, verifySection,
} from "./manifest";
import { parseDoc } from "./role";

// 核心域编排：角色/衣橱/故事/声音各分区逐字段核对（manifest 通用引擎）+ 唯一性检查。
export const CORE_SECTIONS = [
  "scenes", "profile", "memories", "history", "refs", "outfits", "library",
  "stories", "voices", "voiceSettings", "voicePresets",
];
export const MEDIA_SECTIONS = ["photos", "clips"];

export const coreCountsOut = z.object({
  memories: z.number(), history: z.number(), refImages: z.number(), rules: z.number(),
  outfits: z.number(), library: z.number(), stories: z.number(),
  voices: z.number(), presets: z.number(),
});
export const coreVerifyOut = z.object({
  passed: z.boolean(), checkedAt: z.number(), stale: z.boolean(),
  counts: coreCountsOut, checks: z.array(checkOut),
});
export type CoreVerify = z.infer<typeof coreVerifyOut>;

export async function coreCounts(ctx: Ctx, characterId?: string): Promise<z.infer<typeof coreCountsOut>> {
  const cid = characterId ?? await resolveVerifyCharacterId(ctx);
  const db = ctx.db<typeof schema>();
  const count = async (section: string) =>
    (await listSectionRows(ctx, specBySection(section), MIGRATION_ID, cid)).length;
  const [profile] = await db.select().from(schema.characterProfile)
    .where(and(eq(schema.characterProfile.migrationId, MIGRATION_ID), eq(schema.characterProfile.characterId, cid)));
  const doc = parseDoc(profile?.docJson);
  return {
    memories: await count("memories"),
    history: await count("history"),
    refImages: await count("refs"),
    rules: doc.rules?.length ?? 0,
    outfits: await count("outfits"),
    library: await count("library"),
    stories: await count("stories"),
    voices: await count("voices"),
    presets: await count("voicePresets"),
  };
}

export async function verifyCore(ctx: Ctx): Promise<CoreVerify> {
  const manifest = await loadManifest(ctx);
  const cid = manifest?.characterId ?? await resolveVerifyCharacterId(ctx);
  const checks: Check[] = [];
  if (!manifest) {
    checks.push({
      label: "私有清单在位", ok: false,
      detail: "还没有清单：先经导入参数导入，或在备份页从当前库捕获清单",
    });
  } else {
    for (const section of CORE_SECTIONS) {
      checks.push(...await verifySection(ctx, manifest, section));
    }
  }
  const db = ctx.db<typeof schema>();
  const outfits = await db.select().from(schema.outfits)
    .where(and(eq(schema.outfits.migrationId, MIGRATION_ID), eq(schema.outfits.characterId, cid)));
  const voices = await db.select().from(schema.voices)
    .where(and(eq(schema.voices.migrationId, MIGRATION_ID), eq(schema.voices.characterId, cid)));
  const [profile] = await db.select().from(schema.characterProfile)
    .where(and(eq(schema.characterProfile.migrationId, MIGRATION_ID), eq(schema.characterProfile.characterId, cid)));
  const doc = parseDoc(profile?.docJson);
  const rules = doc.rules ?? [];
  checks.push({
    label: "当前穿着归衣橱且唯一",
    ok: outfits.filter((o) => o.isCurrent).length === 1,
    detail: `当前穿着「${outfits.find((o) => o.isCurrent)?.name ?? "无"}」· 收藏 ${outfits.filter((o) => o.isFavorite).length} 套`,
  });
  const services = [...new Set(voices.map((v) => v.service))];
  checks.push({
    label: "当前声线归声音且唯一（全部声线原样）",
    ok: voices.filter((v) => v.isCurrent).length === 1,
    detail: `当前「${voices.find((v) => v.isCurrent)?.title ?? "无"}」· 声线共 ${voices.length} 条 · 服务 ${services.join("/")}`,
  });
  checks.push({
    label: "角色档案 doc 哈希自洽",
    ok: !!profile && (await sha256Hex(profile.docJson)) === profile.docSha256,
    detail: profile
      ? `doc ${profile.docSha256.slice(0, 16)}… · 规则 ${rules.length} 条（启用 ${rules.filter((r) => r.enabled).length}）`
      : "档案未导入",
  });
  const passed = checks.every((c) => c.ok);
  // 只有源清单对账（import-payload）才标 verified；
  // captured-from-target 自捕获保持 migrated，不虚标。
  if (passed && manifest?.origin === "import-payload") {
    await markMapsVerified(ctx, CORE_SECTIONS.map((s) => specBySection(s).domain), cid);
  }
  const result: CoreVerify = {
    passed, checkedAt: Date.now(), stale: false,
    counts: await coreCounts(ctx, cid), checks,
  };
  await setStates(ctx, [
    ["core_last_verify", JSON.stringify(result)], ["verify_stale:core", "0"],
  ]);
  return result;
}

export async function getCoreVerify(ctx: Ctx): Promise<CoreVerify | null> {
  const raw = await getState(ctx, "core_last_verify");
  if (!raw) return null;
  const v = safeJsonParse<CoreVerify | null>(raw, null);
  if (!v) return null;
  return { ...v, stale: await isStale(ctx, "core", v.checkedAt) };
}

// ---- 媒体域（相册+生成记录）计数与核对：与核心域同一引擎，统一写入路径 ----
export const mediaCountsOut = z.object({
  photos: z.number(), favorites: z.number(),
  coverKey: z.string().nullable(), clips: z.number(),
});
export const mediaVerifyOut = z.object({
  passed: z.boolean(), checkedAt: z.number(), stale: z.boolean(),
  counts: mediaCountsOut, checks: z.array(checkOut),
});
export type MediaVerify = z.infer<typeof mediaVerifyOut>;

export async function mediaCounts(ctx: Ctx, characterId?: string): Promise<z.infer<typeof mediaCountsOut>> {
  const cid = characterId ?? await resolveVerifyCharacterId(ctx);
  const all = await listSectionRows(ctx, specBySection("photos"), MIGRATION_ID, cid);
  const photos = all.filter((p) => Number(p.trashed ?? 0) === 0);
  const clips = await listSectionRows(ctx, specBySection("clips"), MIGRATION_ID, cid);
  const cover = photos.find((p) => p.isCover === true);
  return {
    photos: photos.length,
    favorites: photos.filter((p) => p.isFavorite === true).length,
    coverKey: typeof cover?.sourcePhotoKey === "string" ? cover.sourcePhotoKey : null,
    clips: clips.length,
  };
}

export async function verifyMedia(ctx: Ctx): Promise<MediaVerify> {
  const manifest = await loadManifest(ctx);
  const cid = manifest?.characterId ?? await resolveVerifyCharacterId(ctx);
  const checks: Check[] = [];
  if (!manifest) {
    checks.push({
      label: "私有清单在位", ok: false,
      detail: "还没有清单：先经导入参数导入，或在备份页从当前库捕获清单",
    });
  } else {
    for (const section of MEDIA_SECTIONS) {
      checks.push(...await verifySection(ctx, manifest, section));
    }
  }
  const db = ctx.db<typeof schema>();
  const photos = await db.select().from(schema.photos)
    .where(and(eq(schema.photos.migrationId, MIGRATION_ID),
      eq(schema.photos.characterId, cid)));
  const clips = await db.select().from(schema.voiceClips)
    .where(and(eq(schema.voiceClips.migrationId, MIGRATION_ID),
      eq(schema.voiceClips.characterId, cid)));
  const voices = await db.select().from(schema.voices)
    .where(and(eq(schema.voices.migrationId, MIGRATION_ID), eq(schema.voices.characterId, cid)));
  const [settings] = await db.select().from(schema.voiceSettings)
    .where(and(eq(schema.voiceSettings.migrationId, MIGRATION_ID),
      eq(schema.voiceSettings.characterId, cid)));
  const liveForCover = photos.filter((p) => p.trashed === 0);
  const covers = liveForCover.filter((p) => p.isCover);
  checks.push({
    label: "封面唯一/最爱清单/回收站",
    // 回收站是主人正常操作：只要求在册封面唯一（无在册照片时为 0），回收站张数如实报
    ok: covers.length === (liveForCover.length > 0 ? 1 : 0)
      && photos.filter((p) => p.trashed !== 0).every((p) => !p.isCover),
    detail: `封面 ${covers.map((p) => p.sourcePhotoKey).join("/") || "无"} · 最爱 ${liveForCover.filter((p) => p.isFavorite).length} 张 · 回收站 ${photos.filter((p) => p.trashed !== 0).length} 张（可恢复）`,
  });
  // 缩略图硬核对：每张在册照片都要有 thumb blob（回读在位）且宽度 ≤480
  const livePhotos = photos.filter((p) => p.trashed === 0 && p.mediaType !== "video");
  const thumbBad: string[] = [];
  for (const p of livePhotos) {
    if (!p.thumbBlobKey || !p.thumbWidth || p.thumbWidth > 480) {
      thumbBad.push(`#${p.id} 缺缩略图`);
      continue;
    }
    const head = await ctx.blobs.head(p.thumbBlobKey).catch(() => null);
    if (!head) thumbBad.push(`#${p.id} 缩略图 blob 缺失`);
  }
  checks.push({
    label: `480px 缩略图齐全 ${livePhotos.length - thumbBad.length}/${livePhotos.length}`,
    ok: thumbBad.length === 0,
    detail: thumbBad.length === 0
      ? `每张都有缩略图 blob 回读在位，宽度 ${[...new Set(livePhotos.map((p) => p.thumbWidth))].join("/")}px`
      : thumbBad.join("、"),
  });
  // 全部生成记录逐条校验引用自洽；声线已删的作历史快照保留，
  // 不与当前 syncedRefId 硬绑定（换声线标记同步后仍应 PASS）。
  const clipBad: string[] = [];
  for (const clip of clips) {
    if (clip.voiceSourceId == null) continue;
    const v = voices.find((x) => x.sourceId === clip.voiceSourceId);
    if (!v) continue; // 历史快照：声线已删，记录保留
    if (clip.voiceTargetId !== v.id || clip.refId !== v.refId) {
      clipBad.push(`记录#${clip.sourceId}`);
    }
  }
  checks.push({
    label: "引用回填：生成记录 → 声线（逐条）",
    ok: clipBad.length === 0,
    detail: clips.length === 0
      ? "无生成记录"
      : clipBad.length === 0
        ? `${clips.length} 条生成记录引用自洽 · 参数同步 refId ${settings?.syncedRefId ?? "未标记"}（与历史记录不硬绑定）`
        : `引用不一致：${clipBad.join("、")}`,
  });
  const passed = checks.every((c) => c.ok);
  if (passed && manifest?.origin === "import-payload") {
    await markMapsVerified(ctx, MEDIA_SECTIONS.map((s) => specBySection(s).domain), cid);
  }
  const result: MediaVerify = {
    passed, checkedAt: Date.now(), stale: false,
    counts: await mediaCounts(ctx, cid), checks,
  };
  await setStates(ctx, [
    ["media_last_verify", JSON.stringify(result)], ["verify_stale:media", "0"],
  ]);
  return result;
}

