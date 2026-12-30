import { defineAction, z, type Ctx } from "@hatch/space-sdk";
import { and, asc, eq, sql } from "drizzle-orm";
import * as schema from "./schema";
import {
  MIGRATION_ID, activeCharacterId, cleanupGhostDefault, companionBinding,
  companionBindingOut, deleteState, getState, markStale,
  parseStringArray, safeJsonParse, scopedStateKey, setState, sha256Hex,
} from "./shared";
import {
  backfillIdMap, batchAll, captureManifest, isManifestScope, loadManifest, loadScopedManifest, saveManifest,
} from "./manifest";
import { findUnreferencedBlobs } from "./crud";
import type { BatchItem } from "drizzle-orm/batch";
import {
  ensureOwnerPartner, patchCharacterDoc, personaProfileOut, pronounOf, type PersonaProfile,
} from "./role";
import { BUILTIN_CARDS_HASH, BUILTIN_DEEP_CARDS } from "./generated/builtin-cards";
import { DEFAULT_VOICE_PRESETS, defaultVoicesForGender } from "./voice-defaults";
import { pregenerateMissingSamples, voiceSamplePrivileged } from "./voice";
import {
  attachThumb, cardRefPrivileged, ensureBlobThumbnail, readBuiltinCardRef,
  readBuiltinSeedPhoto, seedPhotoPrivileged,
} from "./thumbs";
import { attachRefImageToDefaultOutfit } from "./wardrobe";
import { decodeBase64 } from "./shared";

// v1.4.0 主人身份 + 多角色人物库（两层模型）：
// character_library=角色卡模板（不承载运行数据）；characters=角色实例，
// 业务表按 character_id 隔离。旧实例全部回填 'default'，升级不丢、不改性别称呼。
// 主人性别只做默认推断，可手动覆盖、不强绑。

async function ensureLibrary(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const existing = await db.select().from(schema.characterLibrary);
  const have = new Set(existing.map((r) => r.cardId));
  // v1.9.3 退役早期 12 张旧简卡（零破坏）：BUILTIN 简卡数组已删、
  // 新库不再写入；老库已有 builtin-% 且 source=builtin 的行统一
  // 置 hidden=true 只隐藏、严禁物理删行，历史上基于它们创建的老
  // 角色实例与旧快照恢复完全兼容；用户自建卡（source != builtin，
  // 含复制出的 user-*）不受影响。「显示已隐藏」仍可查看。
  const retiredVisible = existing.filter((r) =>
    r.cardId.startsWith("builtin-") && r.source === "builtin" && !r.hidden);
  if (retiredVisible.length > 0) {
    await db.run(sql`UPDATE character_library SET hidden = 1
      WHERE card_id LIKE 'builtin-%' AND source = 'builtin' AND hidden = 0`);
    for (const r of retiredVisible) r.hidden = true;
  }
  // P2-2：哈希未变且深度卡齐全时零写入，日常读列表不再逐卡 update；
  // 哈希变化（新版卡池）或有卡缺失（旧快照恢复等）才同步一次。
  const allPresent = BUILTIN_DEEP_CARDS.every((c) => have.has(c.cardId));
  if (allPresent
    && await getState(ctx, "builtin_cards_hash") === BUILTIN_CARDS_HASH) {
    return;
  }
  const now = Date.now();
  // 深度卡热更新：只更新 builtin 深度卡设定列，保留用户 hidden，
  // 不碰 user/imported 行与已实例化角色。
  for (const c of BUILTIN_DEEP_CARDS) {
    const values = {
      cardId: c.cardId, name: c.name, gender: c.gender, age: c.age,
      occupation: c.occupation, city: c.city, timezone: c.timezone,
      appearance: c.appearance, personality: c.personality,
      speakingStyle: c.speakingStyle, likes: c.likes, dislikes: c.dislikes,
      relationship: c.relationship, defaultOutfit: c.defaultOutfit,
      voiceStyle: c.voiceStyle, tagsJson: JSON.stringify(c.tags),
      storyHooksJson: JSON.stringify(c.storyHooks),
      memorySeedsJson: JSON.stringify(c.memorySeeds),
      rulesJson: "[]", ageGroup: c.ageGroup, relationMode: c.relationMode,
      personaJson: JSON.stringify(c.personaProfile),
      source: "builtin", isExample: false, createdAt: now, updatedAt: now,
    };
    const row = existing.find((r) => r.cardId === c.cardId);
    if (!row) {
      await db.insert(schema.characterLibrary).values(values).onConflictDoNothing();
    } else if (row.source === "builtin") {
      const { createdAt: _c, ...set } = values;
      await db.update(schema.characterLibrary).set(set)
        .where(eq(schema.characterLibrary.cardId, c.cardId));
    }
  }
  await setState(ctx, "builtin_cards_hash", BUILTIN_CARDS_HASH);
}
async function ensureDefaultCharacter(ctx: Ctx) {
  await cleanupGhostDefault(ctx);
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.characters);
  const profiles = await db.select({ id: schema.characterProfile.id })
    .from(schema.characterProfile);
  // 空库不建占位 default（小诗问题 1：install_status 先查会建占位，
  // 随后 space_init 改名撞唯一键）；有档案的旧实例才补 default 行。
  if (rows.length === 0 && profiles.length > 0) {
    await db.insert(schema.characters).values({
      characterId: "default", displayName: "", gender: "undisclosed",
      source: "legacy", isActive: true, createdAt: Date.now(), updatedAt: Date.now(),
    }).onConflictDoNothing();
  }
}
const parseArr = (s: string) => parseStringArray(s, true);
// 结构化故事钩子兼容：旧字符串数组与 v2 对象数组都读，防 [object Object]
export const storyHookOut = z.object({
  title: z.string(), scene: z.string().default(""), time: z.string().default(""),
  mood: z.string().default(""), setting: z.string().default(""),
});
export type StoryHook = z.infer<typeof storyHookOut>;
function parseStoryHooks(raw: string): StoryHook[] {
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    return v.map((item) => {
      if (typeof item === "string") {
        return { title: item, scene: item, time: "", mood: "", setting: "" };
      }
      const o = (item ?? {}) as Record<string, unknown>;
      const s = (k: string) => typeof o[k] === "string" ? o[k] as string : "";
      return { title: s("title"), scene: s("scene"), time: s("time"), mood: s("mood"), setting: s("setting") };
    }).filter((h) => h.title);
  } catch { return []; }
}
function parsePersona(raw: string): PersonaProfile | undefined {
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object" || Object.keys(v as object).length === 0) return undefined;
    const parsed = personaProfileOut.safeParse(v);
    return parsed.success && parsed.data.personaBlock ? parsed.data : undefined;
  } catch { return undefined; }
}
const cardOut = z.object({
  cardId: z.string(), name: z.string(), gender: z.string(), age: z.number(),
  occupation: z.string(), city: z.string(), appearance: z.string(),
  personality: z.string(), speakingStyle: z.string(), likes: z.string(),
  dislikes: z.string(), relationship: z.string(), defaultOutfit: z.string(),
  voiceStyle: z.string(), tags: z.array(z.string()), hooks: z.array(z.string()),
  seeds: z.array(z.string()), source: z.string(), isExample: z.boolean(),
  hidden: z.boolean(), ageGroup: z.string(), relationMode: z.string(),
  storyHooks: z.array(storyHookOut), personaProfile: personaProfileOut.optional(),
  hasRefImage: z.boolean().default(false),
  // P2-3：导出时顶层也带一份，导入旧导出包时可回填进画像
  height: z.string().optional(), birthday: z.string().optional(),
  proactiveHours: z.tuple([z.number(), z.number()]).optional(),
});
type CardRow = typeof schema.characterLibrary.$inferSelect;
const toCard = (r: CardRow): z.infer<typeof cardOut> => {
  const persona = parsePersona(r.personaJson);
  const deep = BUILTIN_DEEP_CARDS.find((c) => c.cardId === r.cardId);
  return {
    cardId: r.cardId, name: r.name, gender: r.gender, age: r.age,
    occupation: r.occupation, city: r.city, appearance: r.appearance,
    personality: r.personality, speakingStyle: r.speakingStyle, likes: r.likes,
    dislikes: r.dislikes, relationship: r.relationship, defaultOutfit: r.defaultOutfit,
    voiceStyle: r.voiceStyle, tags: parseArr(r.tagsJson),
    hooks: parseStoryHooks(r.storyHooksJson).map((h) => h.title),
    seeds: parseArr(r.memorySeedsJson), source: r.source, isExample: r.isExample, hidden: r.hidden,
    ageGroup: r.ageGroup, relationMode: r.relationMode,
    storyHooks: parseStoryHooks(r.storyHooksJson),
    personaProfile: persona,
    hasRefImage: deep?.hasRefImage ?? false,
    height: persona?.height ?? deep?.height,
    birthday: persona?.birthday ?? deep?.birthday,
    proactiveHours: persona?.proactiveHours ?? deep?.proactiveHours,
  };
};
const ownerOut = z.object({
  ownerGender: z.string(), ownerAddress: z.string(), ownerRole: z.string(),
  preferredCompanionGender: z.string(), includePartner: z.boolean(),
  partnerGender: z.string(), confirmedAt: z.number().nullable(),
  companionPronoun: z.string(), partnerLabel: z.string(), partnerPronoun: z.string(),
});
function ownerShape(r: typeof schema.ownerProfile.$inferSelect | undefined) {
  const preferred = r?.preferredCompanionGender ?? "undisclosed";
  const partner = r?.partnerGender ?? "undisclosed";
  return {
    ownerGender: r?.ownerGender ?? "undisclosed",
    ownerAddress: r?.ownerAddress ?? "主人",
    ownerRole: r?.ownerRole ?? "master",
    preferredCompanionGender: preferred,
    includePartner: r?.includePartner ?? true,
    partnerGender: partner,
    confirmedAt: r?.confirmedAt ?? null,
    companionPronoun: pronounOf(preferred),
    partnerLabel: partner === "female" ? "女主" : partner === "male" ? "男主" : "重要他人",
    partnerPronoun: pronounOf(partner),
  };
}
async function loadOwner(ctx: Ctx) {
  const [row] = await ctx.db<typeof schema>().select().from(schema.ownerProfile)
    .where(eq(schema.ownerProfile.id, 1));
  return row;
}

// 从卡片/空白创建角色实例：独立档案+记忆种子+默认服装+故事钩子+家里场景，
// 全部带新 character_id，不碰其它角色数据。
async function instantiate(ctx: Ctx, input: {
  name: string; gender: string; age: number; occupation: string; city: string;
  appearance: string; personality: string; speakingStyle: string; likes: string;
  dislikes: string; relationship: string; defaultOutfit: string; voiceStyle: string;
  hooks: (string | StoryHook)[]; seeds: string[]; cardId: string | null; ownerAddress: string;
  height?: string; birthday?: string; timezone?: string;
  proactiveHours?: [number, number]; personaProfile?: PersonaProfile;
}): Promise<string> {
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  const characterId = `c-${now.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
  const pronoun = pronounOf(input.gender);
  // 主人资料只在全局主人身份卡（唯一真源），新角色 doc 不写主人
  // 信息；角色侧只带称呼 callUser 与关系 relationship，读取时
  // 与主人卡合并（称呼/关系优先角色侧）。
  const doc = {
    name: input.name, gender: input.gender, age: input.age, height: input.height ?? "",
    birthday: input.birthday ?? "", city: input.city || "待填写",
    timezone: input.timezone || "Asia/Shanghai",
    role: input.occupation, callUser: input.ownerAddress || "主人",
    personality: input.personality, appearance: input.appearance,
    defaultOutfit: input.defaultOutfit, outfit: input.defaultOutfit,
    voice: input.voiceStyle, speakingStyle: input.speakingStyle,
    likes: input.likes, dislikes: input.dislikes, relationship: input.relationship,
    statusNote: "", location: "家里", mood: "平静", activity: "刚安顿下来",
    expression: "", statusUpdatedAt: new Date(now).toISOString(),
    traits: [{ label: "亲近感", value: 60 }],
    proactiveEnabled: false, proactiveLevel: 50,
    proactiveStartHour: input.proactiveHours
      && input.proactiveHours[0] >= 0 && input.proactiveHours[0] < input.proactiveHours[1]
      && input.proactiveHours[1] <= 23 ? input.proactiveHours[0] : 8,
    proactiveEndHour: input.proactiveHours
      && input.proactiveHours[0] >= 0 && input.proactiveHours[0] < input.proactiveHours[1]
      && input.proactiveHours[1] <= 23 ? input.proactiveHours[1] : 23, proactiveVoice: false, proactiveSelfie: false,
    proactiveDailyShare: false, proactiveAffection: false, proactiveNote: "",
    lastProactiveAt: "", nextProactiveAt: "", firstPersonView: true,
    nsfwMode: false, autoSync: true,
    rules: [
      { id: "r-identity", label: "身份一致", detail: `始终以${input.name}的身份与${input.ownerAddress || "主人"}相处，代词用「${pronoun}」。`, enabled: true },
    ],
    // 深度画像完整写入，{ownerAddress} 占位保留不写死，改称呼即时生效
    ...(input.personaProfile ? { personaProfile: input.personaProfile } : {}),
    updatedAt: new Date(now).toISOString(),
  };
  const docJson = JSON.stringify(doc);
  const base = now;
  await db.insert(schema.characters).values({
    characterId, displayName: input.name, gender: input.gender,
    libraryCardId: input.cardId, source: input.cardId ? "library" : "user",
    isActive: false, createdAt: now, updatedAt: now,
  });
  await db.insert(schema.characterProfile).values({
    migrationId: MIGRATION_ID, characterId, sourceId: base,
    idempotencyKey: `${MIGRATION_ID}:${characterId}:character:${base}`,
    docJson, docSha256: await sha256Hex(docJson), sourceUpdatedAt: now,
  });
  for (const [i, seed] of input.seeds.entries()) {
    await db.insert(schema.characterMemories).values({
      migrationId: MIGRATION_ID, characterId, sourceId: base + 1 + i,
      idempotencyKey: `${MIGRATION_ID}:${characterId}:character_memory:${base + 1 + i}`,
      category: "初始记忆", text: seed, sourceUpdatedAt: now,
    });
  }
  if (input.defaultOutfit) {
    await db.insert(schema.outfits).values({
      migrationId: MIGRATION_ID, characterId, sourceId: base + 100,
      idempotencyKey: `${MIGRATION_ID}:${characterId}:wardrobe:${base + 100}`,
      name: "日常常服", pieces: input.defaultOutfit, occasion: "日常",
      isCurrent: true, isDefault: true, sourceCreatedAt: now,
    });
  }
  await db.insert(schema.scenes).values({
    migrationId: MIGRATION_ID, characterId, sourceId: base + 200,
    idempotencyKey: `${MIGRATION_ID}:${characterId}:scenes:${base + 200}`,
    name: "家里客厅", category: "家里", description: `${input.name}日常待的客厅`,
    isFavorite: true, sourceCreatedAt: now,
  });
  // 默认声音参数（Fish 免费模型）+ ID 映射，新角色声音页可直接保存
  const voiceParams = JSON.stringify({
    language: "zh", model_fish: "s3-pro-free", speed: 1, volume: 1,
  });
  await db.insert(schema.voiceSettings).values({
    migrationId: MIGRATION_ID, characterId, sourceId: base + 400,
    idempotencyKey: `${MIGRATION_ID}:${characterId}:voice_settings:${base + 400}`,
    paramsJson: voiceParams,
    sourceSettingsSha256: await sha256Hex(voiceParams),
    sourceTextLength: 0, syncedAt: 0, syncedRefId: "", seededServices: 1,
  });
  // 当前声线种子（v1.7.2）：按性别预置零密钥 edge-tts 默认音色，
  // 第一条设为当前，开箱即可生成；主人可随时改名/切换/删除，
  // 也可去声音页搜/添加其他声线。voiceStyle 只作档案描述保留。
  const defaultVoices = defaultVoicesForGender(input.gender);
  for (const [i, dv] of defaultVoices.entries()) {
    await db.insert(schema.voices).values({
      migrationId: MIGRATION_ID, characterId, sourceId: base + 500 + i,
      idempotencyKey: `${MIGRATION_ID}:${characterId}:voice:${base + 500 + i}`,
      title: dv.title, author: "edge-tts 预置", description: dv.description,
      refId: dv.refId, tagsJson: JSON.stringify(dv.tags),
      isCurrent: i === 0, service: "edge", sourceCreatedAt: now,
    });
  }
  // v1.9.1 新角色预置 5 套通用场景参数预设（绑定第一条默认声线标题）
  for (const [i, preset] of DEFAULT_VOICE_PRESETS.entries()) {
    await db.insert(schema.voicePresets).values({
      migrationId: MIGRATION_ID, characterId, sourceId: base + 550 + i,
      idempotencyKey: `${MIGRATION_ID}:${characterId}:voice_preset:${base + 550 + i}`,
      name: preset.name,
      paramsJson: JSON.stringify({
        language: "zh", speed: preset.speed, volume: preset.volume,
      }),
      voiceSourceId: base + 500, voiceTitle: defaultVoices[0]?.title ?? "",
      text: preset.text, sourceCreatedAt: now,
    });
  }
  for (const [i, rawHook] of input.hooks.entries()) {
    const hook: StoryHook = typeof rawHook === "string"
      ? { title: rawHook, scene: rawHook, time: "", mood: "", setting: "" }
      : rawHook;
    await db.insert(schema.stories).values({
      migrationId: MIGRATION_ID, characterId, sourceId: base + 300 + i,
      idempotencyKey: `${MIGRATION_ID}:${characterId}:story:${base + 300 + i}`,
      title: hook.title, scene: hook.scene || hook.title, time: hook.time,
      mood: hook.mood,
      setting: hook.setting || `${input.name}与${input.ownerAddress || "主人"}在「${hook.title}」相遇`,
      opening: "", status: "ready", sourceCreatedAt: now, sourceUpdatedAt: now,
    });
  }
  // 全部新建行补 ID 映射（小诗问题 3），target 按幂等键反查
  const mapRows: [string, string, number][] = [
    ["character", "character_profile", base],
    ...input.seeds.map((_, i): [string, string, number] =>
      ["character_memory", "character_memories", base + 1 + i]),
    ...(input.defaultOutfit ? [["wardrobe", "outfits", base + 100] as [string, string, number]] : []),
    ["scenes", "scenes", base + 200],
    ...input.hooks.map((_, i): [string, string, number] =>
      ["story", "stories", base + 300 + i]),
    ["voice_settings", "voice_settings", base + 400],
    ...defaultVoices.map((_, i): [string, string, number] =>
      ["voice", "voices", base + 500 + i]),
    ...DEFAULT_VOICE_PRESETS.map((_, i): [string, string, number] =>
      ["voice_preset", "voice_presets", base + 550 + i]),
  ];
  for (const [domain, table, sourceId] of mapRows) {
    const idem = `${MIGRATION_ID}:${characterId}:${domain}:${sourceId}`;
    await db.run(sql`
      INSERT INTO id_map (migration_id, character_id, domain, source_id, target_id, idempotency_key, status)
      VALUES (${MIGRATION_ID}, ${characterId}, ${domain}, ${sourceId},
        (SELECT id FROM ${sql.raw(table)} WHERE idempotency_key = ${idem}),
        ${idem}, 'migrated')
      ON CONFLICT DO UPDATE SET target_id = excluded.target_id`);
  }
  // 主人改定预生成：新角色默认声线后台备好样音，第一次点直接播
  // （同音色已有跨角色缓存时只回填，不重复生成）
  await pregenerateMissingSamples(ctx, characterId);
  return characterId;
}

// 切人统一入口：清理上一角色 pending（主动待送达/支线 pending）后原子切换。
// character_switch 与创建后立即切换共用，防新角色切换漏清 pending（v1.6.2）。
async function switchToCharacter(ctx: Ctx, characterId: string) {
  const db = ctx.db<typeof schema>();
  const prevCid = await activeCharacterId(ctx);
  if (prevCid !== characterId) {
    const raw = await getState(ctx, scopedStateKey(prevCid, "proactive_state"));
    if (raw) {
      const st = safeJsonParse<{ pending?: unknown }>(raw, {});
      if (st.pending) {
        st.pending = null;
        await setState(ctx, scopedStateKey(prevCid, "proactive_state"),
          JSON.stringify(st));
      }
    }
    const prevStories = await db.select().from(schema.stories)
      .where(eq(schema.stories.characterId, prevCid));
    for (const s of prevStories) {
      const key = scopedStateKey(prevCid, `story_branch:${s.id}`);
      const bRaw = await getState(ctx, key);
      if (!bRaw) continue;
      const b = safeJsonParse<{ status?: string }>(bRaw, {});
      if (b.status === "pending") {
        await setState(ctx, key, JSON.stringify({
          ...b, status: "failed",
          error: "已切换角色，支线开启已暂停；切回后可重新开启",
        }));
      }
    }
  }
  await db.batch([
    db.update(schema.characters).set({ isActive: false }),
    db.update(schema.characters).set({ isActive: true, updatedAt: Date.now() })
      .where(eq(schema.characters.characterId, characterId)),
  ]);
  await markStale(ctx, ["core", "media"]);
}

// 系统初始角色林知遥相册种子（22 张，标题通用脱敏；封面为办公室全身照，
// 三视图单独作当前参考图不占相册）。主人资料不带入：角色 doc
// 不带主人信息、全局主人身份卡保持空白待填写。单张失败只记
// 日志、不阻断初始化。
const INITIAL_ALBUM: [string, string][] = [
  ["lzy-01.jpg", "牛仔外套近照"], ["lzy-02.webp", "书桌边自拍"],
  ["lzy-03.webp", "咖啡馆自拍"], ["lzy-04.webp", "帐篷边自拍"],
  ["lzy-05.webp", "办公室全身"], ["lzy-06.webp", "半身微笑"],
  ["lzy-07.webp", "脸部特写"], ["lzy-08.webp", "咖啡馆大笑"],
  ["lzy-09.webp", "燕麦开衫居家"], ["lzy-10.webp", "蓝碎花裙街景"],
  ["lzy-11.webp", "卧室家居服"], ["lzy-12.webp", "秋日风衣街景"],
  ["lzy-13.webp", "办公室工作"], ["lzy-14.webp", "晚餐时光"],
  ["lzy-15.webp", "阳台清晨浇花"], ["lzy-16.webp", "酒店夜景窗边"],
  ["lzy-17.webp", "厨房下厨"], ["lzy-18.webp", "会议室"],
  ["lzy-19.webp", "沙发夜读"], ["lzy-20.webp", "燕麦开衫全身"],
  ["lzy-21.webp", "车里自拍"], ["lzy-22.webp", "酒店全身自拍"],
];
async function seedInitialCharacterMedia(ctx: Ctx, characterId: string) {
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  const mapInsert = async (domain: string, table: string, sourceId: number) => {
    const idem = `${MIGRATION_ID}:${characterId}:${domain}:${sourceId}`;
    await db.run(sql`
      INSERT INTO id_map (migration_id, character_id, domain, source_id, target_id, idempotency_key, status)
      VALUES (${MIGRATION_ID}, ${characterId}, ${domain}, ${sourceId},
        (SELECT id FROM ${sql.raw(table)} WHERE idempotency_key = ${idem}),
        ${idem}, 'migrated')
      ON CONFLICT DO UPDATE SET target_id = excluded.target_id`);
  };
  // 三视图参考图（当前脸锁）+ 挂日常常服
  try {
    const bytes = decodeBase64(await readBuiltinCardRef(ctx, "card_f_021_lin_zhiyao"));
    const sha = await sha256Hex(bytes);
    const key = `refs/${characterId}-card-ref-${sha.slice(0, 16)}.jpg`;
    await ctx.blobs.put(key, bytes, { contentType: "image/jpeg" });
    const refSourceId = now + 600;
    const [refRow] = await db.insert(schema.characterRefImages).values({
      migrationId: MIGRATION_ID, characterId, sourceId: refSourceId,
      idempotencyKey: `${MIGRATION_ID}:${characterId}:character_ref:${refSourceId}`,
      scope: "current", kind: "current", blobKey: key,
      caption: "默认三视图参考（正/侧/背与穿搭细节）", sourceCreatedAt: now,
    }).returning({ id: schema.characterRefImages.id });
    await mapInsert("character_ref", "character_ref_images", refSourceId);
    const thumbKey = refRow
      ? await attachThumb(ctx, "character_ref_images", refRow.id, key, sha) : null;
    await attachRefImageToDefaultOutfit(ctx, characterId,
      { key, sha256: sha, thumbKey }, "工作时米白西装套装，下班后燕麦开衫针织家居套装");
  } catch (e) {
    console.error("[space_init] 初始三视图带入失败",
      e instanceof Error ? e.message : String(e));
  }
  // 下班家居常服（第二套）
  try {
    const outfitSourceId = now + 602;
    await db.insert(schema.outfits).values({
      migrationId: MIGRATION_ID, characterId, sourceId: outfitSourceId,
      idempotencyKey: `${MIGRATION_ID}:${characterId}:wardrobe:${outfitSourceId}`,
      name: "下班家居装", pieces: "燕麦开衫针织家居套装", occasion: "居家",
      isCurrent: false, isDefault: false, sourceCreatedAt: now,
    });
    await mapInsert("wardrobe", "outfits", outfitSourceId);
  } catch (e) {
    console.error("[space_init] 初始家居常服带入失败",
      e instanceof Error ? e.message : String(e));
  }
  // 相册 22 张
  for (const [i, [file, title]] of INITIAL_ALBUM.entries()) {
    try {
      const bytes = decodeBase64(await readBuiltinSeedPhoto(ctx, file));
      const mime = file.endsWith(".jpg") ? "image/jpeg" : "image/webp";
      const sha = await sha256Hex(bytes);
      const key = `album-seed/${characterId}-${file}`;
      await ctx.blobs.put(key, bytes, { contentType: mime });
      const sourceId = now + 700 + i;
      const [row] = await db.insert(schema.photos).values({
        migrationId: MIGRATION_ID, characterId, sourceId,
        sourcePhotoKey: `initial-${file}`,
        idempotencyKey: `${MIGRATION_ID}:${characterId}:album:${sourceId}`,
        title, note: "", category: "daily", mediaType: "photo", mimeType: mime,
        blobKey: key, blobSha256: sha, isCover: file === "lzy-05.webp",
        sourceCreatedAt: now + i,
      }).returning({ id: schema.photos.id });
      await mapInsert("album", "photos", sourceId);
      if (row) {
        const thumb = await ensureBlobThumbnail(ctx, {
          srcKey: key, srcSha: sha, dstKey: `thumbs/photo-${row.id}-480.jpg`,
        }).catch(() => null);
        if (thumb) {
          await db.update(schema.photos)
            .set({ thumbBlobKey: thumb.key, thumbWidth: thumb.width })
            .where(eq(schema.photos.id, row.id));
        }
      }
    } catch (e) {
      console.error(`[space_init] 初始相册图带入失败 ${file}`,
        e instanceof Error ? e.message : String(e));
    }
  }
}

export const multiActions = {
  owner_profile_get: defineAction({
    description: "返回主人身份（性别/称呼/关系定位/默认对象与重要他人性别）与推断出的代词标签；旧实例未确认时为兼容模式。",
    request: z.object({}),
    response: z.object({ owner: ownerOut }),
    async handler(ctx: Ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      return { owner: ownerShape(await loadOwner(ctx)) };
    },
  }),
  owner_profile_set: defineAction({
    description: "保存主人身份：性别只做默认推断（男生默认女性对象+男主、女生默认男性对象+女主），可手动覆盖；不重写已有角色正文。",
    request: z.object({
      ownerGender: z.enum(["male", "female", "other", "undisclosed"]),
      ownerAddress: z.string().trim().min(1, "称呼不能为空").max(40).default("主人"),
      ownerRole: z.enum(["master", "partner", "friend", "custom"]).default("master"),
      preferredCompanionGender: z.enum(["female", "male", "custom", "undisclosed"]).optional(),
      includePartner: z.boolean().default(true),
      partnerGender: z.enum(["female", "male", "custom", "undisclosed"]).optional(),
    }),
    response: z.object({ owner: ownerOut }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      const preferred = args.preferredCompanionGender
        ?? (args.ownerGender === "male" ? "female" : args.ownerGender === "female" ? "male" : "undisclosed");
      const partner = args.partnerGender
        ?? (args.ownerGender === "male" ? "male" : args.ownerGender === "female" ? "female" : "undisclosed");
      const values = {
        id: 1, ownerGender: args.ownerGender, ownerAddress: args.ownerAddress,
        ownerRole: args.ownerRole, preferredCompanionGender: preferred,
        includePartner: args.includePartner, partnerGender: partner,
        confirmedAt: now, createdAt: now, updatedAt: now,
      };
      await db.insert(schema.ownerProfile).values(values)
        .onConflictDoUpdate({ target: schema.ownerProfile.id, set: { ...values, createdAt: undefined } });
      ctx.invalidateQueries();
      return { owner: ownerShape(await loadOwner(ctx)) };
    },
  }),
  install_status: defineAction({
    description: "首次安装状态：主人身份是否已确认、当前角色、人物库卡片数，并返回当前角色专属陪伴旁聊绑定（companion）与安装下一步（nextSteps）；安装者 Muse 必须按 nextSteps 自动新建「陪伴-<角色名>」旁聊、回绑 companionChatId、主动定时 delivery 只绑该旁聊，未绑定主动不投递。旧实例有数据时跳过引导但绑定检查照常。",
    request: z.object({}),
    response: z.object({
      ownerConfirmed: z.boolean(), hasLegacyData: z.boolean(),
      activeCharacterId: z.string(), libraryCount: z.number(), characterCount: z.number(),
      companion: companionBindingOut, nextSteps: z.array(z.string()),
    }),
    async handler(ctx: Ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureLibrary(ctx); await ensureDefaultCharacter(ctx);
      const db = ctx.db<typeof schema>();
      const owner = await loadOwner(ctx);
      const [prof] = await db.select({ n: sql<number>`count(*)` }).from(schema.characterProfile);
      const cards = await db.select({ n: sql<number>`count(*)` }).from(schema.characterLibrary);
      const chars = await db.select().from(schema.characters);
      const companion = await companionBinding(ctx);
      return {
        ownerConfirmed: !!owner?.confirmedAt,
        hasLegacyData: Number(prof?.n ?? 0) > 0,
        activeCharacterId: await activeCharacterId(ctx),
        libraryCount: Number(cards[0]?.n ?? 0),
        characterCount: chars.filter((c) => !c.archived).length,
        companion,
        nextSteps: companion.companionBound
          ? [`专属陪伴旁聊「${companion.companionChatTitle}」已绑定；核对主动定时 muse-partner-proactive 的 delivery 只绑该旁聊，再按 schedules_manifest 建/核其余定时。`]
          : [
            companion.companionSetupInstruction,
            "绑定完成前不要启用主动投递；proactive_tick 未绑定时 due=false、不返回发送包，不要把主动消息发到主聊/开发窗/别的角色旁聊。",
            "绑好后按 schedules_manifest 建四条定时（含 visit-auto 出访全自动，主动 delivery 只绑该旁聊），逐条触发验证再汇报安装完成。",
          ],
      };
    },
  }),
  character_list: defineAction({
    description: "列出全部角色实例（当前激活/归档/各域计数），切换不串数据。",
    request: z.object({}),
    response: z.object({
      activeCharacterId: z.string(),
      characters: z.array(z.object({
        characterId: z.string(), displayName: z.string(), gender: z.string(),
        libraryCardId: z.string().nullable(), companionChatId: z.string().nullable(),
        avatarThumbUrl: z.string().nullable(),
        source: z.string(),
        isActive: z.boolean(), archived: z.boolean(),
        counts: z.object({ photos: z.number(), outfits: z.number(), stories: z.number(), memories: z.number(), scenes: z.number() }),
      })),
    }),
    async handler(ctx: Ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureDefaultCharacter(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.characters).orderBy(asc(schema.characters.id));
      // 单条 GROUP BY 聚合计数，替代 N×5 串行查询
      const countRows = await db.all<Record<string, unknown>>(sql`
        SELECT character_id AS cid,
          (SELECT count(*) FROM photos WHERE photos.character_id = characters.character_id AND photos.migration_id = ${MIGRATION_ID} AND photos.trashed = 0) AS photos,
          (SELECT count(*) FROM outfits WHERE outfits.character_id = characters.character_id AND outfits.migration_id = ${MIGRATION_ID}) AS outfits,
          (SELECT count(*) FROM stories WHERE stories.character_id = characters.character_id AND stories.migration_id = ${MIGRATION_ID}) AS stories,
          (SELECT count(*) FROM character_memories WHERE character_memories.character_id = characters.character_id AND character_memories.migration_id = ${MIGRATION_ID}) AS memories,
          (SELECT count(*) FROM scenes WHERE scenes.character_id = characters.character_id AND scenes.migration_id = ${MIGRATION_ID}) AS scenes
        FROM characters`);
      const countsByCid = new Map(countRows.map((r) => [String(r.cid), r]));
      // 头像：优先各角色相册封面缩略图，其次当前参考图缩略图（按 characterId 隔离，回收站不算）
      const coverRows = await db.select().from(schema.photos)
        .where(and(eq(schema.photos.migrationId, MIGRATION_ID),
          eq(schema.photos.isCover, true), eq(schema.photos.trashed, 0)));
      const coverKeyByCid = new Map<string, string>();
      for (const ph of coverRows) {
        if (ph.mediaType === "video") continue;
        const key = ph.thumbBlobKey ?? ph.blobKey;
        if (key && !coverKeyByCid.has(ph.characterId)) coverKeyByCid.set(ph.characterId, key);
      }
      const refRows = await db.select().from(schema.characterRefImages)
        .where(and(eq(schema.characterRefImages.migrationId, MIGRATION_ID),
          eq(schema.characterRefImages.scope, "current")));
      const refKeyByCid = new Map<string, string>();
      for (const rf of refRows) {
        const key = rf.thumbBlobKey ?? rf.blobKey;
        if (key && !refKeyByCid.has(rf.characterId)) refKeyByCid.set(rf.characterId, key);
      }
      const avatarByCid = new Map<string, string | null>();
      await Promise.all(rows.map(async (r) => {
        const key = coverKeyByCid.get(r.characterId) ?? refKeyByCid.get(r.characterId);
        avatarByCid.set(r.characterId,
          key ? await ctx.blobs.getUrl(key).catch(() => null) : null);
      }));
      const profiles = await db.select().from(schema.characterProfile)
        .where(eq(schema.characterProfile.migrationId, MIGRATION_ID));
      const nameByCid = new Map<string, string>();
      for (const pr of profiles) {
        try {
          nameByCid.set(pr.characterId,
            (JSON.parse(pr.docJson) as { name?: string }).name ?? "");
        } catch { /* 档案坏了用显示名 */ }
      }
      const out = rows.map((r) => {
        const c = countsByCid.get(r.characterId) ?? {};
        return {
          characterId: r.characterId,
          displayName: r.displayName || nameByCid.get(r.characterId) || "当前角色",
          gender: r.gender,
          libraryCardId: r.libraryCardId, companionChatId: r.companionChatId,
          avatarThumbUrl: avatarByCid.get(r.characterId) ?? null,
          source: r.source,
          isActive: r.isActive, archived: r.archived,
          counts: {
            photos: Number(c.photos ?? 0), outfits: Number(c.outfits ?? 0),
            stories: Number(c.stories ?? 0), memories: Number(c.memories ?? 0),
            scenes: Number(c.scenes ?? 0),
          },
        };
      });
      return { activeCharacterId: await activeCharacterId(ctx), characters: out };
    },
  }),
  character_switch: defineAction({
    description: "切换当前激活角色（原子 batch）；各页签只显示该角色数据，旧核对标过期，主动/支线 pending 不跨角色。返回新角色专属旁聊绑定 companion：未绑定须先建「陪伴-<角色名>」旁聊回绑并把主动定时 delivery 改绑该旁聊，未完成主动不投递、不发旧角色旁聊。",
    request: z.object({ characterId: z.string().min(1).max(80) }),
    response: z.object({ activeCharacterId: z.string(), displayName: z.string(), companion: companionBindingOut }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const [target] = await db.select().from(schema.characters)
        .where(eq(schema.characters.characterId, args.characterId));
      if (!target) throw new Error("角色不存在");
      if (target.archived) throw new Error("该角色已归档，先取消归档再切换");
      await switchToCharacter(ctx, args.characterId);
      ctx.invalidateQueries();
      return { activeCharacterId: args.characterId, displayName: target.displayName, companion: await companionBinding(ctx, args.characterId) };
    },
  }),
  character_update: defineAction({
    description: "修改角色实例显示名/性别/归档状态/专属陪伴旁聊绑定 companionChatId（归档不删数据；当前角色不可归档）。安装流程：新建「陪伴-<角色名>」旁聊后立刻用本动作回绑 chatId，主动定时 delivery 只绑该旁聊。",
    request: z.object({
      characterId: z.string().min(1).max(80),
      displayName: z.string().trim().min(1).max(40).optional(),
      gender: z.enum(["female", "male", "custom", "undisclosed"]).optional(),
      archived: z.boolean().optional(),
      companionChatId: z.string().trim().max(120).nullable().optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.characters)
        .where(eq(schema.characters.characterId, args.characterId));
      if (!row) throw new Error("角色不存在");
      if (args.archived && row.isActive) throw new Error("当前角色不能归档，先切换到别的角色");
      const now = Date.now();
      // v2.0.21 先校验档案可解析（零半写），实例行更新后 doc 经
      // patchCharacterDoc CAS 同步 name/gender。
      let hasProfile = false;
      if (args.displayName || args.gender) {
        const [profile] = await db.select().from(schema.characterProfile)
          .where(and(eq(schema.characterProfile.migrationId, MIGRATION_ID),
            eq(schema.characterProfile.characterId, args.characterId)));
        if (profile) {
          hasProfile = true;
          try {
            const parsed = JSON.parse(profile.docJson) as unknown;
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
              throw new Error("bad doc");
            }
          } catch {
            throw new Error("角色档案格式异常，未做任何修改（先在备份页核对/恢复）");
          }
        }
      }
      // v2.0.22 先 patchCharacterDoc（内含 characterDocOut 校验 +
      // CAS）成功后再更新 characters：校验/CAS 失败时两表都不动，
      // 杜绝半写分裂。
      if (hasProfile) {
        await patchCharacterDoc(ctx, args.characterId, () => ({
          ...(args.displayName ? { name: args.displayName } : {}),
          ...(args.gender ? { gender: args.gender } : {}),
        }));
      }
      await db.update(schema.characters).set({
        ...(args.displayName ? { displayName: args.displayName } : {}),
        ...(args.gender ? { gender: args.gender } : {}),
        ...(args.archived != null ? { archived: args.archived } : {}),
        ...(args.companionChatId !== undefined
          ? { companionChatId: args.companionChatId } : {}),
        updatedAt: now,
      }).where(eq(schema.characters.characterId, args.characterId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
  character_delete: defineAction({
    description: "彻底删除一个角色实例：连带删除该角色全部档案/记忆/足迹/参考图/衣橱/资产/相册/场景/故事/声线/声音参数与预设/生成记录及 id_map，媒体 blob 按引用计数回收（共享引用如主人身份卡参考图绝不误删）。当前激活角色与最后一个未归档角色禁止删除，先切换/保留至少一个再删；不可恢复，调用前须二次确认。",
    request: z.object({
      characterId: z.string().min(1).max(80),
      confirm: z.literal("delete-character"),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx: Ctx, args): Promise<{ ok: true }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = args.characterId;
      const all = await db.select().from(schema.characters);
      const target = all.find((r) => r.characterId === cid);
      if (!target) throw new Error("角色不存在（可能已被删除）");
      if (target.isActive) {
        throw new Error("当前激活角色不能删除，先切换到别的角色再删");
      }
      if (!target.archived
        && all.filter((r) => !r.archived).length <= 1) {
        throw new Error("这是最后一个未归档角色，不能删除（至少保留一个角色）");
      }
      // 删前先把旧 doc 的 legacy 主人资料迁入全局卡认领，防删掉
      // 唯一一份主人资料/参考图引用后无从迁移。
      await ensureOwnerPartner(ctx);
      // 先收集候选 blob key（删行后逐个 countBlobRefs==0 才真删，
      // owner_default_partner.refImageKey 等共享引用计数不为 0 不误删）
      const candidates = new Set<string>();
      const add = (k: string | null | undefined) => { if (k) candidates.add(k); };
      for (const r of await db.select().from(schema.photos).where(eq(schema.photos.characterId, cid))) {
        add(r.blobKey); add(r.thumbBlobKey);
      }
      for (const r of await db.select().from(schema.scenes).where(eq(schema.scenes.characterId, cid))) {
        add(r.imageBlobKey); add(r.thumbBlobKey);
      }
      for (const r of await db.select().from(schema.characterRefImages).where(eq(schema.characterRefImages.characterId, cid))) {
        add(r.blobKey); add(r.thumbBlobKey);
      }
      for (const r of await db.select().from(schema.outfits).where(eq(schema.outfits.characterId, cid))) {
        add(r.photoBlobKey); add(r.thumbBlobKey);
        const arr = safeJsonParse<unknown>(r.photosJson, []);
        if (Array.isArray(arr)) {
          for (const k of arr) if (typeof k === "string") add(k);
        }
      }
      for (const r of await db.select().from(schema.wardrobeLibrary).where(eq(schema.wardrobeLibrary.characterId, cid))) {
        add(r.blobKey); add(r.thumbBlobKey);
      }
      for (const r of await db.select().from(schema.voices).where(eq(schema.voices.characterId, cid))) {
        add(r.sampleKey);
      }
      for (const r of await db.select().from(schema.voiceClips).where(eq(schema.voiceClips.characterId, cid))) {
        add(r.blobKey);
      }
      for (const r of await db.select().from(schema.characterProfile).where(eq(schema.characterProfile.characterId, cid))) {
        // legacy 兼容扫描（仅旧备份/未迁移旧 doc）：主人参考图
        // 真源是全局主人身份卡；旧 doc 残留引用只作候选收集，
        // 删后 countBlobRefs 仍认全局卡引用、共享图不误删。
        const doc = safeJsonParse<{ maleLead?: { refImageKey?: string | null } }>(
          r.docJson, {});
        add(doc.maleLead?.refImageKey);
      }
      // 试衣间键 mall.ts 恒为 c:<cid>:fitting_room（default 也不例外），
      // 与 scopedStateKey 的 default 裸键口径不同，两键都收集防漏回收
      for (const fk of new Set([scopedStateKey(cid, "fitting_room"), `c:${cid}:fitting_room`])) {
        const fitting = safeJsonParse<{ blobKey?: string }[]>(
          await getState(ctx, fk), []);
        if (Array.isArray(fitting)) for (const e of fitting) add(e.blobKey);
      }
      const storyIds = (await db.select({ id: schema.stories.id })
        .from(schema.stories).where(eq(schema.stories.characterId, cid)))
        .map((r) => r.id);
      // 级联删全部业务表 + id_map + 角色行（单 batch 原子提交）；
      // 出游参与者只断开角色绑定并标离场，房间消息 senderName 历史保留。
      const stmts: BatchItem<"sqlite">[] = [
        db.delete(schema.scenes).where(eq(schema.scenes.characterId, cid)),
        db.delete(schema.photos).where(eq(schema.photos.characterId, cid)),
        db.delete(schema.characterProfile)
          .where(eq(schema.characterProfile.characterId, cid)),
        db.delete(schema.characterMemories)
          .where(eq(schema.characterMemories.characterId, cid)),
        db.delete(schema.characterHistory)
          .where(eq(schema.characterHistory.characterId, cid)),
        db.delete(schema.characterRefImages)
          .where(eq(schema.characterRefImages.characterId, cid)),
        db.delete(schema.outfits).where(eq(schema.outfits.characterId, cid)),
        db.delete(schema.wardrobeLibrary)
          .where(eq(schema.wardrobeLibrary.characterId, cid)),
        db.delete(schema.stories).where(eq(schema.stories.characterId, cid)),
        db.delete(schema.voices).where(eq(schema.voices.characterId, cid)),
        db.delete(schema.voiceSettings)
          .where(eq(schema.voiceSettings.characterId, cid)),
        db.delete(schema.voicePresets)
          .where(eq(schema.voicePresets.characterId, cid)),
        db.delete(schema.voiceClips).where(eq(schema.voiceClips.characterId, cid)),
        db.delete(schema.idMap).where(eq(schema.idMap.characterId, cid)),
        db.update(schema.visitParticipants)
          .set({ characterId: null, status: "left" })
          .where(eq(schema.visitParticipants.characterId, cid)),
        db.delete(schema.characters)
          .where(eq(schema.characters.characterId, cid)),
      ];
      await batchAll(ctx, stmts);
      // 清该角色作用域状态键：非 default 为 c:<cid>:* 全清；default
      // 的作用域键与全局键同名空间，只删已知的角色级键与故事键，
      // 绝不碰 owner_default_partner/verify_stale 等空间级键。
      const stateKeys = new Set<string>();
      if (cid === "default") {
        for (const k of ["proactive_state", "voice_reply_enabled", "fitting_room", "c:default:fitting_room"]) {
          stateKeys.add(k);
        }
        for (const id of storyIds) {
          stateKeys.add(`story_chat:${id}`);
          stateKeys.add(`story_branch:${id}`);
        }
      } else {
        const rows = await db.all<{ key: string }>(sql`
          SELECT key FROM app_state WHERE key LIKE ${`c:${cid}:%`}`);
        for (const r of rows) {
          if (r.key.startsWith(`c:${cid}:`)) stateKeys.add(r.key);
        }
      }
      // 出游出发前状态与待处理唤醒/语音任务绑定该角色的一并清掉，
      // 防删后延迟回复/回存把数据写回已删角色。
      const visitPrev = await db.all<{ key: string }>(sql`
        SELECT key FROM app_state WHERE key LIKE 'visit_prev:%'`);
      for (const r of visitPrev) {
        if (r.key.endsWith(`:${cid}`)) stateKeys.add(r.key);
      }
      const jobRows = await db.all<{ key: string; value: string }>(sql`
        SELECT key, value FROM app_state
        WHERE key LIKE 'voice_job:%' OR key LIKE 'visit_wake_job:%'`);
      for (const r of jobRows) {
        const v = safeJsonParse<{ characterId?: string; hostCharacterId?: string }>(
          r.value, {});
        if (v.characterId === cid || v.hostCharacterId === cid) {
          stateKeys.add(r.key);
        }
      }
      for (const k of stateKeys) await deleteState(ctx, k).catch(() => null);
      // 删清单作用域角色时清空清单，防恢复复活已删角色。
      {
        const manifest = await loadScopedManifest(ctx, cid);
        if (manifest && isManifestScope(manifest, cid)) {
          manifest.sections = {};
          manifest.media = [];
          manifest.coverPhotoSourceId = null;
          manifest.capturedAt = Date.now();
          await saveManifest(ctx, manifest);
        }
      }
      // 媒体回收：删行后引用计数归零才删 blob，共享引用保留
      for (const key of await findUnreferencedBlobs(ctx, [...candidates])) {
        try {
          await ctx.blobs.delete(key);
        } catch (e) {
          console.error(`[character_delete] blob 回收失败 ${key}`,
            e instanceof Error ? e.message : String(e));
        }
      }
      await markStale(ctx, ["core", "media"]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
  character_create_blank: defineAction({
    privileged: voiceSamplePrivileged,
    description: "从空白表单创建新角色实例（独立档案/衣橱/场景/故事），可选立即切换过去。返回 companion 绑定状态：新角色未绑定专属旁聊，安装者 Muse 须自动新建「陪伴-<角色名>」旁聊回绑并改绑主动 delivery，未绑定主动不投递。",
    request: z.object({
      name: z.string().trim().min(1, "角色名不能为空").max(40),
      gender: z.enum(["female", "male", "custom"]),
      age: z.number().int().min(18, "角色须为成年人").max(99).default(25),
      occupation: z.string().trim().max(60).default(""),
      personality: z.string().trim().max(300).default(""),
      appearance: z.string().trim().max(500).default(""),
      switchTo: z.boolean().default(true),
    }),
    response: z.object({ characterId: z.string(), companion: companionBindingOut }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const owner = ownerShape(await loadOwner(ctx));
      const characterId = await instantiate(ctx, {
        name: args.name, gender: args.gender, age: args.age,
        occupation: args.occupation || "待填写", city: "", appearance: args.appearance,
        personality: args.personality, speakingStyle: "", likes: "", dislikes: "",
        relationship: "", defaultOutfit: "日常得体的衣服", voiceStyle: "", hooks: [], seeds: [],
        cardId: null, ownerAddress: owner.ownerAddress,
      });
      // v1.7.0 空表首个角色即使 switchTo=false 也须激活，防无激活角色
      const anyActive = (await ctx.db<typeof schema>().select()
        .from(schema.characters)).some((r) => r.isActive && !r.archived);
      if (args.switchTo || !anyActive) await switchToCharacter(ctx, characterId);
      ctx.invalidateQueries();
      return { characterId, companion: await companionBinding(ctx, characterId) };
    },
  }),
  card_library_list: defineAction({
    description: "人物库角色卡列表（深度卡 + 自定义/导入，早期旧简卡已退役隐藏），可按性别/年龄段/关系定位/标签/关键词筛选，深度卡在前；v1.9.0 真分页 offset/limit 默认 0/24 上限 60，返回 total/hasMore 与 hasRefImage（三视图标记）。",
    request: z.object({
      gender: z.enum(["all", "female", "male", "custom"]).default("all"),
      ageGroup: z.enum(["all", "18-22", "23-29", "30-39", "40-49", "50+"]).default("all"),
      relationMode: z.enum(["all", "romantic", "companion"]).default("all"),
      keyword: z.string().trim().max(60).default(""),
      tag: z.string().trim().max(30).default(""),
      includeHidden: z.boolean().default(false),
      offset: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(60).default(24),
    }),
    response: z.object({
      cards: z.array(cardOut), tags: z.array(z.string()),
      total: z.number(), offset: z.number(), limit: z.number(),
      hasMore: z.boolean(),
    }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureLibrary(ctx);
      const rows = await ctx.db<typeof schema>().select().from(schema.characterLibrary)
        .orderBy(asc(schema.characterLibrary.id));
      const cards = rows.map(toCard).filter((c) =>
        (args.includeHidden || !c.hidden)
        && (args.gender === "all" || c.gender === args.gender)
        && (args.ageGroup === "all" || c.ageGroup === args.ageGroup)
        && (args.relationMode === "all" || c.relationMode === args.relationMode)
        // 人设风格胶囊复用 tags 匹配（v1.9.3，不改表结构）：标签、
        // 原型或性格里含该风格词即命中（如「御姐」命中「独立御姐」
        // 标签、「反差」命中「反差细心」等），未来扩卡打上风格词
        // 自动归入；标签下拉选的完整标签同样按包含匹配。
        && (!args.tag || c.tags.some((t) => t.includes(args.tag))
          || (c.personaProfile?.archetype ?? "").includes(args.tag)
          || c.personality.includes(args.tag))
        && (!args.keyword || `${c.name}${c.occupation}${c.city}${c.personality}${c.personaProfile?.archetype ?? ""}${c.personaProfile?.mbti ?? ""}${c.tags.join("")}`.includes(args.keyword)))
        .sort((a, b) => Number(!!b.personaProfile) - Number(!!a.personaProfile)
          || a.cardId.localeCompare(b.cardId));
      // 标签下拉只汇总当前可见口径的卡，退役隐藏简卡的标签不露面
      const tags = [...new Set(rows
        .filter((r) => (args.includeHidden || !r.hidden)
          && (args.gender === "all" || r.gender === args.gender))
        .flatMap((r) => parseArr(r.tagsJson)))];
      const page = cards.slice(args.offset, args.offset + args.limit);
      return {
        cards: page, tags, total: cards.length,
        offset: args.offset, limit: args.limit,
        hasMore: args.offset + page.length < cards.length,
      };
    },
  }),
  card_library_save: defineAction({
    description: "新增/编辑自定义人物卡，或复制内置卡为我的卡（改卡不影响已实例化角色）。",
    request: z.object({
      cardId: z.string().max(80).optional(),
      copyFrom: z.string().max(80).optional(),
      name: z.string().trim().min(1, "角色名不能为空").max(40),
      gender: z.enum(["female", "male", "custom"]),
      age: z.number().int().min(18, "角色须为成年人").max(99).default(25),
      occupation: z.string().trim().max(60).default(""),
      appearance: z.string().trim().max(500).default(""),
      personality: z.string().trim().max(500).default(""),
      speakingStyle: z.string().trim().max(300).default(""),
      likes: z.string().trim().max(300).default(""),
      dislikes: z.string().trim().max(300).default(""),
      relationship: z.string().trim().max(300).default(""),
      defaultOutfit: z.string().trim().max(200).default(""),
      voiceStyle: z.string().trim().max(60).default(""),
      tags: z.array(z.string().max(20)).max(10).default([]),
    }),
    response: z.object({ card: cardOut }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureLibrary(ctx);
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      let hooksJson = "[]"; let seeds: string[] = [];
      let ageGroup = ""; let relationMode = ""; let personaJson = "{}";
      let city = ""; let timezone = "Asia/Shanghai";
      const srcId = args.copyFrom ?? args.cardId;
      if (srcId) {
        const [src] = await db.select().from(schema.characterLibrary)
          .where(eq(schema.characterLibrary.cardId, srcId));
        if (src) {
          hooksJson = src.storyHooksJson; seeds = parseArr(src.memorySeedsJson);
          ageGroup = src.ageGroup; relationMode = src.relationMode;
          personaJson = src.personaJson; city = src.city; timezone = src.timezone;
        }
      }
      // 内置卡防覆写（深度卡 card_f_*/card_m_* 同样保护）：查库 source
      // 或前缀命中即另存 user-* 副本，完整拷贝深度字段。
      let targetBuiltin = false;
      if (args.cardId) {
        const [existing] = await db.select().from(schema.characterLibrary)
          .where(eq(schema.characterLibrary.cardId, args.cardId));
        targetBuiltin = existing?.source === "builtin"
          || args.cardId.startsWith("builtin-") || args.cardId.startsWith("card_");
      }
      const cardId = args.cardId && !targetBuiltin && !args.copyFrom
        ? args.cardId : `user-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const values = {
        cardId, name: args.name, gender: args.gender, age: args.age,
        occupation: args.occupation, appearance: args.appearance,
        personality: args.personality, speakingStyle: args.speakingStyle,
        likes: args.likes, dislikes: args.dislikes, relationship: args.relationship,
        defaultOutfit: args.defaultOutfit, voiceStyle: args.voiceStyle,
        city, timezone, ageGroup, relationMode, personaJson,
        tagsJson: JSON.stringify(args.tags),
        storyHooksJson: hooksJson, memorySeedsJson: JSON.stringify(seeds),
        source: "user", isExample: false, createdAt: now, updatedAt: now,
      };
      await db.insert(schema.characterLibrary).values(values)
        .onConflictDoUpdate({ target: schema.characterLibrary.cardId, set: { ...values, createdAt: undefined } });
      const [row] = await db.select().from(schema.characterLibrary)
        .where(eq(schema.characterLibrary.cardId, cardId));
      if (!row) throw new Error("保存失败");
      ctx.invalidateQueries();
      return { card: toCard(row) };
    },
  }),
  card_library_delete: defineAction({
    description: "删除自定义人物卡；内置卡只隐藏（可恢复显示）。",
    request: z.object({ cardId: z.string().min(1).max(80), unhide: z.boolean().default(false) }),
    response: z.object({ ok: z.boolean(), hidden: z.boolean() }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.characterLibrary)
        .where(eq(schema.characterLibrary.cardId, args.cardId));
      if (!row) throw new Error("角色卡不存在");
      if (row.source === "builtin") {
        await db.update(schema.characterLibrary).set({ hidden: !args.unhide })
          .where(eq(schema.characterLibrary.cardId, args.cardId));
        ctx.invalidateQueries();
        return { ok: true, hidden: !args.unhide };
      }
      await db.delete(schema.characterLibrary)
        .where(eq(schema.characterLibrary.cardId, args.cardId));
      ctx.invalidateQueries();
      return { ok: true, hidden: false };
    },
  }),
  card_library_instantiate: defineAction({
    privileged: [...cardRefPrivileged, ...voiceSamplePrivileged],
    description: "用人物库角色卡创建独立角色实例（档案/记忆/衣橱/场景/故事钩子齐全），可选立即切换；带三视图的卡可传 refImageBase64/refImageMime，未传时服务端兜底读取内置 ref.jpg，自动写入参考图与相册封面并生成 480px 缩略图，同一份图同时挂到衣橱初始「日常常服」（进衣橱默认有图，绝不空着显示暂无图片；找不到不阻断创建，refImageAttached=false）。",
    request: z.object({
      cardId: z.string().min(1).max(80),
      nameOverride: z.string().trim().max(40).optional(),
      switchTo: z.boolean().default(true),
      refImageBase64: z.string().max(1_400_000).optional(),
      refImageMime: z.string().max(60).optional(),
    }),
    response: z.object({
      characterId: z.string(), displayName: z.string(),
      refImageAttached: z.boolean(), companion: companionBindingOut,
    }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureLibrary(ctx);
      const db = ctx.db<typeof schema>();
      const [card] = await db.select().from(schema.characterLibrary)
        .where(eq(schema.characterLibrary.cardId, args.cardId));
      if (!card) throw new Error("角色卡不存在");
      const owner = ownerShape(await loadOwner(ctx));
      const name = args.nameOverride || card.name;
      const deep = BUILTIN_DEEP_CARDS.find((c) => c.cardId === card.cardId);
      const persona = parsePersona(card.personaJson);
      const characterId = await instantiate(ctx, {
        name, gender: card.gender, age: card.age, occupation: card.occupation,
        city: card.city, appearance: card.appearance, personality: card.personality,
        speakingStyle: card.speakingStyle, likes: card.likes, dislikes: card.dislikes,
        relationship: card.relationship, defaultOutfit: card.defaultOutfit,
        voiceStyle: card.voiceStyle, hooks: parseStoryHooks(card.storyHooksJson),
        seeds: parseArr(card.memorySeedsJson), cardId: card.cardId,
        ownerAddress: owner.ownerAddress,
        // P2-3：优先卡自身画像元数据（复制/导入卡也保留），兜底查内置卡池
        height: persona?.height ?? deep?.height,
        birthday: persona?.birthday ?? deep?.birthday, timezone: card.timezone,
        proactiveHours: persona?.proactiveHours ?? deep?.proactiveHours,
        personaProfile: persona,
      });
      // v1.9.0 三视图自动带入：校验格式/大小后落 blob，写参考图 +
      // 相册封面并生成 480 缩略图；失败不阻断角色创建（如实回报）。
      let refImageAttached = false;
      // v1.9.1 服务端兜底：未传图且内置卡有三视图时，安全读取内置
      // card-refs/<cardId>.jpg（特权层白名单+防穿越），Agent 直接调
      // 后端创建也自动带入；找不到只记日志、不阻断创建。
      let refBase64 = args.refImageBase64;
      let refMime = args.refImageMime;
      if (!refBase64 && deep?.hasRefImage) {
        try {
          refBase64 = await readBuiltinCardRef(ctx, card.cardId);
          refMime = "image/jpeg";
        } catch (e) {
          console.error(
            `[card_library_instantiate] 内置参考图兜底读取失败 cardId=${card.cardId}`,
            e instanceof Error ? e.message : String(e));
        }
      }
      if (refBase64) {
        try {
          const mime = refMime ?? "image/jpeg";
          const ext = mime === "image/jpeg" ? "jpg"
            : mime === "image/webp" ? "webp"
            : mime === "image/png" ? "png" : null;
          if (!ext) throw new Error("三视图格式只支持 JPEG/WebP/PNG");
          const bytes = decodeBase64(refBase64);
          if (bytes.length === 0 || bytes.length > 1_000_000) {
            throw new Error("三视图大小须在 1MB 内");
          }
          const sha = await sha256Hex(bytes);
          if (deep?.refSha256 && sha !== deep.refSha256) {
            throw new Error("三视图与内置卡登记哈希不一致，未带入");
          }
          const key = `refs/${characterId}-card-ref-${sha.slice(0, 16)}.${ext}`;
          await ctx.blobs.put(key, bytes, { contentType: mime });
          const head = await ctx.blobs.head(key).catch(() => null);
          if (!head || head.etag !== sha) throw new Error("三视图落盘哈希不一致");
          const now = Date.now();
          const refSourceId = now + 600;
          const [refRow] = await db.insert(schema.characterRefImages).values({
            migrationId: MIGRATION_ID, characterId, sourceId: refSourceId,
            idempotencyKey: `${MIGRATION_ID}:${characterId}:character_ref:${refSourceId}`,
            // v2.0.1 新角色第一张三视图参考图天然就是当前脸锁
            scope: "current", kind: "current", blobKey: key,
            caption: "默认三视图参考（正/侧/背与穿搭细节）",
            sourceCreatedAt: now,
          }).returning({ id: schema.characterRefImages.id });
          const photoSourceId = now + 601;
          const [photoRow] = await db.insert(schema.photos).values({
            migrationId: MIGRATION_ID, characterId, sourceId: photoSourceId,
            sourcePhotoKey: `card-ref-${card.cardId}`,
            idempotencyKey: `${MIGRATION_ID}:${characterId}:album:${photoSourceId}`,
            title: `${name}三视图`, note: "默认三视图参考（正/侧/背与穿搭细节）",
            category: "daily", mediaType: "photo", mimeType: mime,
            blobKey: key, blobSha256: sha, isCover: true,
            sourceCreatedAt: now,
          }).returning({ id: schema.photos.id });
          for (const [domain, table, sourceId] of [
            ["character_ref", "character_ref_images", refSourceId],
            ["album", "photos", photoSourceId],
          ] as const) {
            const idem = `${MIGRATION_ID}:${characterId}:${domain}:${sourceId}`;
            await db.run(sql`
              INSERT INTO id_map (migration_id, character_id, domain, source_id, target_id, idempotency_key, status)
              VALUES (${MIGRATION_ID}, ${characterId}, ${domain}, ${sourceId},
                (SELECT id FROM ${sql.raw(table)} WHERE idempotency_key = ${idem}),
                ${idem}, 'migrated')
              ON CONFLICT DO UPDATE SET target_id = excluded.target_id`);
          }
          const refThumbKey = refRow
            ? await attachThumb(ctx, "character_ref_images", refRow.id, key, sha)
            : null;
          // v2.0.1 补丁：同一份三视图原图+480 缩略图回写刚创建的
          // 「日常常服」（isDefault 行），进衣橱默认就有图、零额外生图；
          // 卡 defaultOutfit 为空没建常服行时兜底插入，不留空衣橱。
          await attachRefImageToDefaultOutfit(ctx, characterId,
            { key, sha256: sha, thumbKey: refThumbKey }, card.defaultOutfit);
          if (photoRow) {
            const thumb = await ensureBlobThumbnail(ctx, {
              srcKey: key, srcSha: sha,
              dstKey: `thumbs/photo-${photoRow.id}-480.jpg`,
            }).catch(() => null);
            if (thumb) {
              await db.update(schema.photos)
                .set({ thumbBlobKey: thumb.key, thumbWidth: thumb.width })
                .where(eq(schema.photos.id, photoRow.id));
            }
          }
          refImageAttached = true;
        } catch (e) {
          console.error(
            `[card_library_instantiate] 参考图带入失败 cardId=${card.cardId}`,
            e instanceof Error ? e.message : String(e));
          refImageAttached = false;
        }
      }
      // v1.7.0 空表首个角色即使 switchTo=false 也须激活，防无激活角色
      const anyActive = (await ctx.db<typeof schema>().select()
        .from(schema.characters)).some((r) => r.isActive && !r.archived);
      if (args.switchTo || !anyActive) await switchToCharacter(ctx, characterId);
      ctx.invalidateQueries();
      return { characterId, displayName: name, refImageAttached, companion: await companionBinding(ctx, characterId) };
    },
  }),
  card_library_export: defineAction({
    description: "导出一张人物卡为 JSON 文本（脱敏：不含运行数据与媒体），可复制保存或导入到别处。",
    request: z.object({ cardId: z.string().min(1).max(80) }),
    response: z.object({ json: z.string() }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureLibrary(ctx);
      const [row] = await ctx.db<typeof schema>().select().from(schema.characterLibrary)
        .where(eq(schema.characterLibrary.cardId, args.cardId));
      if (!row) throw new Error("角色卡不存在");
      const { hidden: _h, source: _s, ...card } = toCard(row);
      return { json: JSON.stringify({ kind: "muse-partner-card", version: 2, card }, null, 2) };
    },
  }),
  card_library_import: defineAction({
    description: "导入人物卡 JSON（card_library_export 导出的格式），存为我的卡。",
    request: z.object({ json: z.string().min(10).max(60000) }),
    response: z.object({ card: cardOut }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      let parsed: { card?: Record<string, unknown> };
      try { parsed = JSON.parse(args.json) as typeof parsed; }
      catch { throw new Error("JSON 格式不对，未导入"); }
      const c = parsed.card ?? (parsed as Record<string, unknown>);
      const name = String(c.name ?? "").trim();
      if (!name) throw new Error("卡片缺角色名，未导入");
      const gender = ["female", "male", "custom"].includes(String(c.gender)) ? String(c.gender) : "custom";
      const now = Date.now();
      const cardId = `imported-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const arr = (v: unknown) => Array.isArray(v)
        ? v.filter((x) => typeof x === "string").slice(0, 10) as string[] : [];
      const hooksRaw = Array.isArray(c.storyHooks) ? c.storyHooks
        : Array.isArray(c.hooks) ? c.hooks : [];
      const hooks = parseStoryHooks(JSON.stringify(hooksRaw)).slice(0, 10).map((h) => ({
        title: h.title.slice(0, 80), scene: h.scene.slice(0, 120),
        time: h.time.slice(0, 60), mood: h.mood.slice(0, 60),
        setting: h.setting.slice(0, 500),
      }));
      const personaParsed = c.personaProfile
        ? personaProfileOut.safeParse(c.personaProfile) : null;
      const persona = personaParsed?.success ? {
        ...personaParsed.data,
        personaBlock: personaParsed.data.personaBlock.slice(0, 2000),
        antiPatterns: personaParsed.data.antiPatterns.slice(0, 10),
        triggers: personaParsed.data.triggers.slice(0, 10),
        comfortGuide: personaParsed.data.comfortGuide.slice(0, 10),
        relationshipStages: personaParsed.data.relationshipStages.slice(0, 8),
        sampleDialogs: personaParsed.data.sampleDialogs.slice(0, 8),
        // P2-3：画像缺三字段时从导出包顶层回填（旧导出包兼容）
        height: personaParsed.data.height
          ?? (typeof c.height === "string" ? c.height.slice(0, 30) : undefined),
        birthday: personaParsed.data.birthday
          ?? (typeof c.birthday === "string" ? c.birthday.slice(0, 30) : undefined),
        proactiveHours: personaParsed.data.proactiveHours
          ?? (Array.isArray(c.proactiveHours) && c.proactiveHours.length === 2
            && c.proactiveHours.every((x) => typeof x === "number")
            ? [c.proactiveHours[0] as number, c.proactiveHours[1] as number] as [number, number]
            : undefined),
      } : undefined;
      const db = ctx.db<typeof schema>();
      await db.insert(schema.characterLibrary).values({
        cardId, name: name.slice(0, 40), gender,
        age: Math.max(18, Math.min(99, Number(c.age) || 25)),
        occupation: String(c.occupation ?? "").slice(0, 60),
        city: String(c.city ?? "").slice(0, 40),
        appearance: String(c.appearance ?? "").slice(0, 500),
        personality: String(c.personality ?? "").slice(0, 500),
        speakingStyle: String(c.speakingStyle ?? "").slice(0, 300),
        likes: String(c.likes ?? "").slice(0, 300),
        dislikes: String(c.dislikes ?? "").slice(0, 300),
        relationship: String(c.relationship ?? "").slice(0, 300),
        defaultOutfit: String(c.defaultOutfit ?? "").slice(0, 200),
        voiceStyle: String(c.voiceStyle ?? "").slice(0, 60),
        ageGroup: ["18-22", "23-29", "30-39", "40-49", "50+"].includes(String(c.ageGroup))
          ? String(c.ageGroup) : (persona?.ageGroup ?? ""),
        relationMode: ["romantic", "companion"].includes(String(c.relationMode))
          ? String(c.relationMode) : (persona?.relationMode ?? ""),
        personaJson: persona ? JSON.stringify(persona) : "{}",
        tagsJson: JSON.stringify(arr(c.tags)),
        storyHooksJson: JSON.stringify(hooks),
        memorySeedsJson: JSON.stringify(arr(c.seeds)),
        source: "imported", isExample: false, createdAt: now, updatedAt: now,
      });
      const [row] = await db.select().from(schema.characterLibrary)
        .where(and(eq(schema.characterLibrary.cardId, cardId)));
      if (!row) throw new Error("导入失败");
      ctx.invalidateQueries();
      return { card: toCard(row) };
    },
  }),
  space_init: defineAction({
    privileged: [...cardRefPrivileged, ...seedPhotoPrivileged, ...voiceSamplePrivileged],
    description: "空库首次安装初始化（幂等）：一次创建主人身份、人物库、初始角色林知遥实例（含档案/记忆种子/衣橱常服/相册22张/三视图参考图/声音参数/默认规则，主人资料保持空白待填写）与初始清单；已有数据不覆盖，八页签可直接保存。返回 companion：安装者 Muse 必须接着自动新建「陪伴-<角色名>」专属旁聊、character_update 回绑 companionChatId、主动定时 delivery 只绑该旁聊，未绑定主动不投递、不发其他窗口。",
    request: z.object({
      name: z.string().trim().min(1, "角色名不能为空").max(40).default("林知遥"),
      gender: z.enum(["female", "male", "custom"]).default("female"),
      ownerGender: z.enum(["male", "female", "other", "undisclosed"]).default("undisclosed"),
      ownerAddress: z.string().trim().min(1).max(40).default("主人"),
    }),
    response: z.object({
      initialized: z.boolean(), characterId: z.string(),
      message: z.string(), companion: companionBindingOut,
    }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureLibrary(ctx);
      await cleanupGhostDefault(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.characterProfile);
      // v1.7.0 已有角色实例（哪怕档案行异常缺失）不重复初始化造第二个 default
      const existingChars = await db.select().from(schema.characters);
      if (existing.length === 0 && existingChars.some((r) => !r.archived && r.displayName)) {
        const cur = existingChars.find((r) => r.isActive && !r.archived)
          ?? existingChars.find((r) => !r.archived);
        if (cur && !cur.isActive) await switchToCharacter(ctx, cur.characterId);
        const cid0 = cur?.characterId ?? await activeCharacterId(ctx);
        return {
          initialized: false,
          characterId: cid0,
          message: "已有角色实例，未覆盖；初始化跳过",
          companion: await companionBinding(ctx, cid0),
        };
      }
      if (existing.length > 0) {
        await ensureDefaultCharacter(ctx);
        const cid1 = await activeCharacterId(ctx);
        return {
          initialized: false,
          characterId: cid1,
          message: "已有角色数据，未覆盖；初始化跳过",
          companion: await companionBinding(ctx, cid1),
        };
      }
      const now = Date.now();
      // 已保存的主人身份优先（v1.6.2）：不被 space_init 参数覆盖/忽略
      const savedOwner = await loadOwner(ctx);
      const ownerGender = savedOwner?.confirmedAt ? savedOwner.ownerGender : args.ownerGender;
      const ownerAddress = savedOwner?.confirmedAt ? savedOwner.ownerAddress : args.ownerAddress;
      const preferred = savedOwner?.confirmedAt
        ? savedOwner.preferredCompanionGender
        : ownerGender === "male" ? "female" : ownerGender === "female" ? "male" : "undisclosed";
      const partner = savedOwner?.confirmedAt
        ? savedOwner.partnerGender
        : ownerGender === "male" ? "male" : ownerGender === "female" ? "female" : "undisclosed";
      if (!savedOwner) {
        await db.insert(schema.ownerProfile).values({
          id: 1, ownerGender, ownerAddress,
          ownerRole: "master", preferredCompanionGender: preferred,
          includePartner: true, partnerGender: partner,
          confirmedAt: now, createdAt: now, updatedAt: now,
        }).onConflictDoNothing();
      } else if (!savedOwner.confirmedAt) {
        // v1.7.0 未确认的主人身份用本次初始化参数补齐并确认，
        // 已确认的绝不覆盖（上一条口径不变）。
        await db.update(schema.ownerProfile).set({
          ownerGender, ownerAddress,
          preferredCompanionGender: preferred, partnerGender: partner,
          confirmedAt: now, updatedAt: now,
        }).where(eq(schema.ownerProfile.id, 1));
      }
      // 默认角色实例直接用 'default'，与清单口径一致
      // 系统初始设定：默认角色即林知遥（人物库深度卡 card_f_021），
      // 档案/记忆种子/故事钩子齐全；主人信息不带入任何真实资料：
      // 角色 doc 无主人字段、全局主人身份卡保持空白待填写。
      const initial = BUILTIN_DEEP_CARDS.find(
        (c) => c.cardId === "card_f_021_lin_zhiyao");
      const characterId = await instantiate(ctx, {
        name: args.name, gender: args.gender,
        age: initial?.age ?? 24, occupation: initial?.occupation ?? "贴身秘书兼生活助理",
        city: initial?.city ?? "上海", appearance: initial?.appearance ?? "",
        personality: "温柔、黏人、细致、活泼",
        speakingStyle: "像正常人一样自然对话，亲近不端着，不带技术术语",
        likes: "少糖燕麦拿铁、梧桐街道、旧书店",
        dislikes: "敷衍回复、没试就拒绝、端着架子说教；不吃香菜",
        relationship: "贴身秘书兼生活助理，朝夕相处，正在慢慢更亲近",
        defaultOutfit: initial?.defaultOutfit
          ?? "工作时米白西装套装，下班后燕麦开衫针织家居套装",
        voiceStyle: initial?.voiceStyle ?? "",
        hooks: initial?.storyHooks ?? ["家里客厅的傍晚"],
        seeds: initial?.memorySeeds ?? [],
        cardId: initial?.cardId ?? null,
        ownerAddress,
        height: initial?.height, timezone: initial?.timezone,
        proactiveHours: initial?.proactiveHours,
        personaProfile: initial?.personaProfile,
      });
      if (args.name === "林知遥") {
        await seedInitialCharacterMedia(ctx, characterId);
      }
      // instantiate 生成随机 id；空库首装把它改记为 default 口径：
      // 业务行 character_id 统一改为 default，实例行同步。
      for (const table of ["character_profile", "character_memories", "outfits",
        "scenes", "stories", "voice_settings", "voices", "id_map",
        "photos", "character_ref_images", "voice_presets"]) {
        await db.run(sql`UPDATE ${sql.raw(table)} SET character_id = 'default'
          WHERE character_id = ${characterId}`);
      }
      // 幂等键规范化为 default 标准形（小诗问题 2 根因：随机前缀键
      // 与导入标准键同域同 source 撞复合唯一键）
      for (const table of ["character_profile", "character_memories", "outfits",
        "scenes", "stories", "voice_settings", "voices",
        "photos", "character_ref_images", "voice_presets"]) {
        await db.run(sql`UPDATE ${sql.raw(table)}
          SET idempotency_key = replace(idempotency_key, ${`:${characterId}:`}, ':')
          WHERE character_id = 'default'`);
      }
      // 先删占位 default 实例行再改名（小诗问题 1），防撞唯一键留重复角色
      await db.delete(schema.characters)
        .where(eq(schema.characters.characterId, "default"));
      await db.update(schema.characters)
        .set({ characterId: "default", isActive: true, source: "install" })
        .where(eq(schema.characters.characterId, characterId));
      await backfillIdMap(ctx);
      if (!(await loadManifest(ctx))) await captureManifest(ctx);
      ctx.invalidateQueries();
      const companion = await companionBinding(ctx, "default");
      return {
        initialized: true, characterId: "default",
        message: `初始化完成：主人身份、默认角色、声音参数与初始清单已建好。下一步必须自动新建专属陪伴旁聊「${companion.companionChatTitle}」并回绑，未绑定主动提醒不投递。`,
        companion,
      };
    },
  }),
};
