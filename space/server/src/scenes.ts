import { defineAction, z, type Ctx } from "@hatch/space-sdk";
import { and, desc, eq } from "drizzle-orm";
import * as schema from "./schema";
import { MIGRATION_ID, activeCharacterId, markStale } from "./shared";
import { captureManifest, loadScopedManifest, syncManifestMutable } from "./manifest";
import { sceneOut, sceneToOut } from "./outs";
import { BUILTIN_SCENES, type BuiltinScene } from "./generated/builtin-scenes";
import { deleteRow, insertRow } from "./crud";

// 场景域动作（收藏优先；收藏切换同步清单并标记旧核对过期）。
// v1.7.0：36 套统一空镜目录（builtin_scene_list / acquire / acquire_all），
// 收进当前角色场景库后可收藏、设为当前地点、在试穿/支线里选作场景；
// 重复收进幂等不增行。v1.7.2：36 张目录图（480px/q60 缩略图）打包进客户端 assets，
// 目录与已收进场景直接显示目录图（用户上传/重新生成图优先）。
const builtinOut = z.object({
  sceneId: z.string(), name: z.string(), category: z.string(),
  orientation: z.string(), timeOfDay: z.string(), lighting: z.string(),
  description: z.string(), tags: z.array(z.string()),
  added: z.boolean(), addedSceneId: z.number().nullable(),
  hasImage: z.boolean(),
});

function markerOf(b: BuiltinScene): string {
  return `【统一空镜 ${b.sceneId}】`;
}
async function addedMap(ctx: Ctx, cid: string) {
  const rows = await ctx.db<typeof schema>().select().from(schema.scenes)
    .where(and(eq(schema.scenes.migrationId, MIGRATION_ID),
      eq(schema.scenes.characterId, cid)));
  const map = new Map<string, typeof rows[number]>();
  for (const b of BUILTIN_SCENES) {
    const hit = rows.find((r) => r.description.includes(markerOf(b))
      || (r.genPrompt ?? "").includes(b.sceneId));
    if (hit) map.set(b.sceneId, hit);
  }
  return map;
}
async function acquireOne(
  ctx: Ctx, cid: string, b: BuiltinScene,
  map?: Map<string, { id: number }>, deferManifest = false,
) {
  const existing = (map ?? await addedMap(ctx, cid)).get(b.sceneId);
  if (existing) return { id: existing.id, created: false };
  const description = [
    b.description,
    `${markerOf(b)}${b.timeOfDay} · ${b.lighting} · ${b.orientation === "portrait" ? "竖屏" : "横屏"} · 标签：${b.tags.join("、")}`,
  ].join("\n");
  const r = await insertRow(ctx, "scenes", {
    name: b.name, category: b.category, description,
    imageBlobKey: null, imageSha256: null,
    genPrompt: `${b.sceneId}\n${b.description}\n时段：${b.timeOfDay}；光线：${b.lighting}`,
    isFavorite: false, sourceCreatedAt: Date.now(),
  }, cid, { skipManifestSync: deferManifest });
  return { id: r.id, created: true };
}

// v2.0.21 并发收进幂等：按内置标记分组去重，保留最小 id，
// 其余重复行连 id_map/清单一并删除（并发双写后收敛为一行）。
async function dedupeBuiltinScenes(ctx: Ctx, cid: string): Promise<void> {
  const rows = await ctx.db<typeof schema>().select().from(schema.scenes)
    .where(and(eq(schema.scenes.migrationId, MIGRATION_ID),
      eq(schema.scenes.characterId, cid)));
  for (const b of BUILTIN_SCENES) {
    const hits = rows.filter((r) => r.description.includes(markerOf(b))
      || (r.genPrompt ?? "").includes(b.sceneId))
      .sort((a, b2) => a.id - b2.id);
    for (const dup of hits.slice(1)) {
      await deleteRow(ctx, "scenes", dup.id, cid).catch(() => null);
    }
  }
}

export const scenesActions = {
  scenes_list: defineAction({
    description: "分页列出场景（收藏优先、原始创建时间倒序；v1.9.0 真分页 offset/limit 默认 0/24 上限 60，可带 category/keyword 服务端筛选，返回 total/hasMore，旧调用传 {} 返回前 24 条）。",
    request: z.object({
      offset: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(100).default(24),
      category: z.enum(["all", "家里", "办公室", "外出"]).default("all"),
      keyword: z.string().trim().max(60).default(""),
    }),
    response: z.object({
      scenes: z.array(sceneOut), total: z.number(),
      offset: z.number(), limit: z.number(), hasMore: z.boolean(),
    }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const cid = await activeCharacterId(ctx);
      const rows = await ctx.db<typeof schema>().select().from(schema.scenes)
        .where(and(eq(schema.scenes.migrationId, MIGRATION_ID),
          eq(schema.scenes.characterId, cid)))
        .orderBy(desc(schema.scenes.isFavorite), desc(schema.scenes.sourceCreatedAt));
      const filtered = rows.filter((r) =>
        (args.category === "all" || r.category === args.category)
        && (!args.keyword
          || `${r.name} ${r.description} ${r.category}`.includes(args.keyword)));
      const page = filtered.slice(args.offset, args.offset + args.limit);
      return {
        scenes: await Promise.all(page.map((r) => sceneToOut(ctx, r))),
        total: filtered.length, offset: args.offset, limit: args.limit,
        hasMore: args.offset + page.length < filtered.length,
      };
    },
  }),

  builtin_scene_list: defineAction({
    description: "36 套统一空镜场景目录（24 日常 + 12 暗调夜景，目录图已接入）：名称/分类/时段/光线/标签/空镜描述，标注当前角色是否已收进场景库。",
    request: z.object({
      category: z.enum(["all", "家里", "办公室", "外出"]).default("all"),
      keyword: z.string().trim().max(60).default(""),
    }),
    response: z.object({
      total: z.number(), addedCount: z.number(),
      scenes: z.array(builtinOut),
    }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const cid = await activeCharacterId(ctx);
      const map = await addedMap(ctx, cid);
      const kw = args.keyword;
      const scenes = BUILTIN_SCENES
        .filter((b) => (args.category === "all" || b.category === args.category)
          && (!kw || `${b.name}${b.timeOfDay}${b.tags.join("")}${b.description}`.includes(kw)))
        .map((b) => {
          const hit = map.get(b.sceneId);
          return {
            sceneId: b.sceneId, name: b.name, category: b.category,
            orientation: b.orientation, timeOfDay: b.timeOfDay,
            lighting: b.lighting, description: b.description, tags: b.tags,
            added: !!hit, addedSceneId: hit?.id ?? null,
            // 目录图随构件打包，目录与已收进场景都有图可显示
            hasImage: true,
          };
        });
      return { total: BUILTIN_SCENES.length, addedCount: map.size, scenes };
    },
  }),

  builtin_scene_acquire: defineAction({
    description: "把一套统一空镜场景收进当前角色场景库（幂等，重复收不增行）；收进后直接显示目录图，可收藏、设为当前地点。",
    request: z.object({ sceneId: z.string().trim().min(1).max(80) }),
    response: z.object({ id: z.number(), created: z.boolean(), name: z.string() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const b = BUILTIN_SCENES.find((x) => x.sceneId === args.sceneId);
      if (!b) throw new Error("这套统一空镜不存在");
      const cid = await activeCharacterId(ctx);
      const r = await acquireOne(ctx, cid, b);
      await dedupeBuiltinScenes(ctx, cid);
      const kept = (await addedMap(ctx, cid)).get(b.sceneId);
      await markStale(ctx, ["core"]);
      ctx.invalidateQueries();
      return { id: kept?.id ?? r.id, created: r.created, name: b.name };
    },
  }),

  builtin_scene_acquire_all: defineAction({
    description: "一键把 36 套统一空镜场景全部收进当前角色场景库（已收的跳过，幂等）。",
    request: z.object({}),
    response: z.object({
      total: z.number(), created: z.number(), skipped: z.number(),
    }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const cid = await activeCharacterId(ctx);
      const map = await addedMap(ctx, cid);
      let created = 0;
      for (const b of BUILTIN_SCENES) {
        const r = await acquireOne(ctx, cid, b, map, true);
        if (r.created) { created += 1; map.set(b.sceneId, { id: r.id } as never); }
      }
      await dedupeBuiltinScenes(ctx, cid);
      if (created > 0 && await loadScopedManifest(ctx, cid)) {
        await captureManifest(ctx, cid);
      }
      await markStale(ctx, ["core"]);
      ctx.invalidateQueries();
      return {
        total: BUILTIN_SCENES.length, created,
        skipped: BUILTIN_SCENES.length - created,
      };
    },
  }),

  scenes_toggle_favorite: defineAction({
    description: "切换一个场景的收藏（scenes 域）；同步清单并标记旧核对过期。",
    request: z.object({ id: z.number().int() }),
    response: z.object({ id: z.number(), isFavorite: z.boolean() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const [row] = await db.select().from(schema.scenes)
        .where(and(eq(schema.scenes.id, args.id), eq(schema.scenes.characterId, cid)));
      if (!row) throw new Error("场景不存在（或不属于当前角色）");
      const next = !row.isFavorite;
      await db.update(schema.scenes).set({ isFavorite: next }).where(eq(schema.scenes.id, args.id));
      await syncManifestMutable(ctx, "scenes", row.sourceId, { isFavorite: next }, row.characterId);
      await markStale(ctx, ["core"]);
      ctx.invalidateQueries();
      return { id: args.id, isFavorite: next };
    },
  }),
};
