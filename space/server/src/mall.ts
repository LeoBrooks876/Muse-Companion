import { defineAction, z, type Ctx } from "@hatch/space-sdk";
import { and, asc, eq } from "drizzle-orm";
import * as schema from "./schema";
import {
  MIGRATION_ID, activeCharacterId, generateMediaFriendly, getState, markStale, parseStringArray, setState,
} from "./shared";
import { countBlobRefs, insertRow, registerManifestMedia, updateRow } from "./crud";
import { attachThumb, ensureThumbnails, thumbPrivileged } from "./thumbs";
import {
  characterDocOut, loadDocFor, normalizeGender, pronounOf,
} from "./role";
import { BUILTIN_MALL_HASH, BUILTIN_MALL_ITEMS } from "./generated/builtin-mall";
import { buildProductCatalogPrompt, buildTryOnPrompt } from "./image-prompt";
import { setCurrentOutfit } from "./wardrobe";
import { deriveTimeState } from "./timeaware";

// v1.6.0 服装商城（公共货架，不绑角色）+ 试衣间暂存层。
// - 商品按 rating general/adult 分级，源码目录 mall/general 与
//   mall/adult 物理分离；「成人专区」只是普通分类分区开关（默认关、
//   每次进商场重置，客户端传 adultZone），不绑关系定位/NSFW 开关
//   （v1.6.1 全模态解锁）；自己挑/自动推荐仍默认常规款。
// - 试衣间草稿只存 app_state（c:<cid>:fitting_room）+ fitting/ 临时
//   blob，不写 outfits/photos、不进清单与快照备份包；上限 10 条。
// - 适配三档纯定性（契合/轻度反差/跨度大），零打分。

type Doc = z.infer<typeof characterDocOut>;
type MallRow = typeof schema.mallItems.$inferSelect;

const parseArr = parseStringArray;

export async function ensureMall(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const existing = await db.select({ itemId: schema.mallItems.itemId, source: schema.mallItems.source })
    .from(schema.mallItems);
  const have = new Set(existing.map((r) => r.itemId));
  const allPresent = BUILTIN_MALL_ITEMS.every((i) => have.has(i.itemId));
  if (allPresent && await getState(ctx, "builtin_mall_hash") === BUILTIN_MALL_HASH) return;
  const now = Date.now();
  for (const i of BUILTIN_MALL_ITEMS) {
    const values = {
      itemId: i.itemId, name: i.name, gender: i.gender,
      ageGroupsJson: JSON.stringify(i.ageGroups),
      traitTagsJson: JSON.stringify(i.traitTags),
      styleTagsJson: JSON.stringify(i.styleTags),
      season: i.season, occasion: i.occasion, pieces: i.pieces,
      colors: i.colors, description: i.description, rating: i.rating,
      source: "builtin", createdAt: now, updatedAt: now,
    };
    const row = existing.find((r) => r.itemId === i.itemId);
    if (!row) {
      await db.insert(schema.mallItems).values(values).onConflictDoNothing();
    } else if (row.source === "builtin") {
      // 热更新设定列，保留 hidden 与用户生成的 imageBlobKey/genPrompt
      const { createdAt: _c, ...set } = values;
      await db.update(schema.mallItems).set(set)
        .where(eq(schema.mallItems.itemId, i.itemId));
    }
  }
  await setState(ctx, "builtin_mall_hash", BUILTIN_MALL_HASH);
}

async function assertCharacter(ctx: Ctx, characterId: string) {
  const db = ctx.db<typeof schema>();
  const [row] = await db.select().from(schema.characters)
    .where(eq(schema.characters.characterId, characterId));
  if (!row && characterId !== "default") throw new Error("角色不存在");
  if (row?.archived) throw new Error("该角色已归档，先恢复再试穿");
  return row;
}

// ---- 四维特征适配（纯规则，零打分）----
const TRAIT_KEYWORDS: Record<string, string> = {
  "低调不张扬": "低调|社恐|怕.*注视|不张扬|清冷|克制|淡泊|沉静|内敛|安静",
  "利落重质感": "利落|质感|干练|精英|职场|通勤|律师|经理|总裁|医生|御姐|飒",
  "舒展防束缚": "舒展|防束缚|怕拘束|运动|攀岩|户外|活力|元气|直球|自由",
  "天然亲肤透气": "棉麻|天然|亲肤|透气|手作|古籍|泡茶|文艺|书卷|修复",
  "保暖耐穿得体": "保暖|耐穿|得体|北方|冬|长辈|沉稳|可靠|居家",
  "宅家松弛": "宅|居家|松弛|慵懒|猫系|插画|追剧|休息",
  "节日氛围感": "节日|氛围|浪漫|仪式|庆祝|派对",
  "角色扮演趣味": "角色扮演|趣味|cos|二次元|动漫|游戏",
  "日常百搭": "日常|百搭|随和|邻家|生活",
};
const AVOID_KEYWORDS: [RegExp, string[]][] = [
  [/怕.*注视|社恐|低存在感|不张扬|怕扎眼/, ["节日氛围感", "角色扮演趣味"]],
  [/怕拘束|防束缚|舒展/, ["利落重质感"]],
  [/反感.*高调|抗拒.*老气|怕.*沉闷/, ["保暖耐穿得体"]],
];

export type FitTier = "fit" | "mild" | "far";

// v1.9.1 忌讳色识别：从 dislikes/triggers/outfitTraits.avoid（本身即
// 回避语境）与记忆（须否定语境+颜色词）提取不喜欢的色系，命中商品
// colors/name 直接降 far。
const COLOR_GROUPS: Record<string, string[]> = {
  "红": ["大红", "酒红", "玫红", "枣红", "正红", "红色", "红"],
  "粉": ["粉红", "樱粉", "藕粉", "粉色", "粉"],
  "橙": ["橙色", "橘色", "橙", "橘"],
  "黄": ["明黄", "鹅黄", "黄色", "黄"],
  "绿": ["墨绿", "军绿", "薄荷绿", "翠绿", "绿色", "绿"],
  "蓝": ["宝蓝", "藏蓝", "雾蓝", "天蓝", "蓝色", "蓝"],
  "紫": ["紫色", "紫"],
  "黑": ["黑色", "黑"],
  "白": ["米白", "奶白", "纯白", "白色", "白"],
  "灰": ["灰色", "灰"],
  "棕": ["咖啡色", "棕色", "驼色", "棕", "驼"],
  "金": ["金色", "金"],
  "银": ["银色", "银"],
  "荧光": ["荧光"],
};
const NEGATION_RE = /不喜欢|讨厌|厌恶|反感|忌讳|避开|不要|不穿|不爱|排斥|雷区|不想要|受不了|怕穿/;
// 非颜色固定词先剔除，免得「拉黑/白眼/网红/灰心/拜金」误判忌讳色
const NON_COLOR_IDIOM_RE = /拉黑|抹黑|黑脸|黑心|黑白|白眼|明白|苍白|白费|坦白|表白|白莲|网红|眼红|红线|灰心|拜金|金钱|黄腔/g;
export function dislikedColors(
  doc: Doc | null, memoryText = "",
): Set<string> {
  const out = new Set<string>();
  if (!doc) return out;
  const sources: { text: string; implied: boolean }[] = [
    { text: doc.dislikes, implied: true },
    { text: (doc.personaProfile?.triggers ?? []).join("；"), implied: true },
    { text: (doc.personaProfile?.outfitTraits?.avoid ?? []).join("；"), implied: true },
    { text: memoryText, implied: false },
  ];
  for (const { text, implied } of sources) {
    for (const seg of text.split(/[。；;，,\n]/)) {
      if (!seg.trim()) continue;
      if (!implied && !NEGATION_RE.test(seg)) continue;
      const cleaned = seg.replace(NON_COLOR_IDIOM_RE, "");
      for (const [canonical, aliases] of Object.entries(COLOR_GROUPS)) {
        if (aliases.some((a) => cleaned.includes(a))) out.add(canonical);
      }
    }
  }
  return out;
}
async function loadMemoryText(ctx: Ctx, characterId: string): Promise<string> {
  const rows = await ctx.db<typeof schema>()
    .select({ text: schema.characterMemories.text })
    .from(schema.characterMemories)
    .where(and(eq(schema.characterMemories.migrationId, MIGRATION_ID),
      eq(schema.characterMemories.characterId, characterId)));
  return rows.map((r) => r.text).join("；");
}

type FitContext = {
  pron: string; badColors: Set<string>; docGender: string;
  docAgeGroup: string; hay: string; avoidHay: string;
  traitRes: Map<string, RegExp>;
};
function fitContext(doc: Doc, memoryText: string): FitContext {
  return {
    pron: pronounOf(doc.gender),
    badColors: dislikedColors(doc, memoryText),
    docGender: normalizeGender(doc.gender),
    docAgeGroup: doc.personaProfile?.ageGroup
      || (doc.age <= 22 ? "18-22" : doc.age <= 29 ? "23-29"
        : doc.age <= 39 ? "30-39" : doc.age <= 49 ? "40-49" : "50+"),
    hay: [
      doc.personality, doc.likes, doc.role, doc.defaultOutfit,
      doc.personaProfile?.archetype ?? "", doc.personaProfile?.mbti ?? "",
      ...(doc.personaProfile?.outfitTraits?.fit ?? []),
    ].join(" "),
    avoidHay: [
      doc.dislikes, ...(doc.personaProfile?.triggers ?? []),
      ...(doc.personaProfile?.outfitTraits?.avoid ?? []),
    ].join(" "),
    traitRes: new Map(Object.entries(TRAIT_KEYWORDS)
      .map(([t, pat]) => [t, new RegExp(pat)])),
  };
}

export function fitOf(doc: Doc | null, item: MallRow, memoryText = "",
  pre?: FitContext): { tier: FitTier; reason: string } {
  const pron = pre?.pron ?? pronounOf(doc?.gender);
  if (!doc) return { tier: "mild", reason: "基础百搭，可自由挑选" };
  const fctx = pre ?? fitContext(doc, memoryText);
  const badColors = fctx.badColors;
  if (badColors.size > 0) {
    const itemColors = `${item.colors} ${item.name}`;
    const hit = [...badColors].some((c) =>
      (COLOR_GROUPS[c] ?? [c]).some((a) => itemColors.includes(a)));
    if (hit) {
      return { tier: "far", reason: `含${pron}不喜欢的色系，已避开推荐` };
    }
  }
  const docGender = fctx.docGender;
  const genderOk = item.gender === "unisex" || item.gender === docGender
    || docGender === "custom";
  const ageGroups = parseArr(item.ageGroupsJson);
  const docAgeGroup = doc.personaProfile?.ageGroup
    || (doc.age <= 22 ? "18-22" : doc.age <= 29 ? "23-29"
      : doc.age <= 39 ? "30-39" : doc.age <= 49 ? "40-49" : "50+");
  const ageOk = ageGroups.includes("all") || ageGroups.includes(docAgeGroup);
  const hay = fctx.hay;
  const avoidHay = fctx.avoidHay;
  const traits = parseArr(item.traitTagsJson);
  const styles = parseArr(item.styleTagsJson);
  const hitTraits = traits.filter((t) => {
    const pat = fctx.traitRes.get(t);
    return (pat && pat.test(hay)) || hay.includes(t);
  });
  const hitStyles = styles.filter((s) => hay.includes(s));
  const avoidHit = traits.some((t) => avoidHay.includes(t))
    || AVOID_KEYWORDS.some(([re, bad]) =>
      re.test(`${hay} ${avoidHay}`) && traits.some((t) => bad.includes(t))
      && hitTraits.length === 0);
  if (!genderOk) {
    return { tier: "far", reason: `这套是${item.gender === "male" ? "男" : "女"}装，与${pron}性别跨度大` };
  }
  if (!ageOk) {
    return { tier: "far", reason: `更适合 ${ageGroups.join("/")} 年龄段，与${pron}代际跨度大` };
  }
  if (avoidHit) {
    return { tier: "far", reason: `与${pron}的穿着底线或性格特征跨度大，慎选` };
  }
  if (hitTraits.length > 0 || hitStyles.length > 0) {
    const why = [...hitTraits, ...hitStyles].slice(0, 2).join("、");
    return { tier: "fit", reason: `契合${pron}的特征：${why}` };
  }
  return { tier: "mild", reason: `轻度反差可尝试，不触${pron}的底线` };
}

function adultGate(_doc: Doc | null, adultZone: boolean): boolean {
  return adultZone;
}
// adultZone 只作 mall_list 分类显隐开关（v1.6.2）：试穿/收进衣橱
// 不再后台拦截，聊天里直接让角色试穿/收成人款也能走通。

const mallItemOut = z.object({
  itemId: z.string(), name: z.string(), gender: z.string(),
  ageGroups: z.array(z.string()), traitTags: z.array(z.string()),
  styleTags: z.array(z.string()), season: z.string(), occasion: z.string(),
  pieces: z.string(), colors: z.string(), description: z.string(),
  rating: z.string(), source: z.string(), hidden: z.boolean(),
  imageUrl: z.string().nullable(), thumbUrl: z.string().nullable(),
  hasCover: z.boolean(),
  fitTier: z.enum(["fit", "mild", "far"]), fitReason: z.string(),
  owned: z.boolean(),
});
type MallItemOut = z.infer<typeof mallItemOut>;

async function ownedItemIds(ctx: Ctx, characterId: string): Promise<Set<string>> {
  const rows = await ctx.db<typeof schema>().select({ mallItemId: schema.outfits.mallItemId })
    .from(schema.outfits)
    .where(and(eq(schema.outfits.migrationId, MIGRATION_ID),
      eq(schema.outfits.characterId, characterId)));
  return new Set(rows.map((r) => r.mallItemId).filter((x): x is string => !!x));
}

async function toOut(ctx: Ctx, item: MallRow, doc: Doc | null, owned: Set<string>,
  memoryText = "", preFit?: { tier: FitTier; reason: string }):
  Promise<MallItemOut> {
  const fit = preFit ?? fitOf(doc, item, memoryText);
  return {
    itemId: item.itemId, name: item.name, gender: item.gender,
    ageGroups: parseArr(item.ageGroupsJson),
    traitTags: parseArr(item.traitTagsJson),
    styleTags: parseArr(item.styleTagsJson),
    season: item.season, occasion: item.occasion, pieces: item.pieces,
    colors: item.colors, description: item.description,
    rating: item.rating, source: item.source, hidden: item.hidden,
    imageUrl: item.imageBlobKey
      ? await ctx.blobs.getUrl(item.imageBlobKey).catch(() => null) : null,
    thumbUrl: item.thumbBlobKey
      ? await ctx.blobs.getUrl(item.thumbBlobKey).catch(() => null) : null,
    hasCover: BUILTIN_MALL_ITEMS.some((i) => i.itemId === item.itemId && i.coverSha256),
    fitTier: fit.tier, fitReason: fit.reason,
    owned: owned.has(item.itemId),
  };
}

const tierRank: Record<FitTier, number> = { fit: 0, mild: 1, far: 2 };
function sortByFit(items: MallItemOut[]): MallItemOut[] {
  return items.sort((a, b) =>
    tierRank[a.fitTier] - tierRank[b.fitTier]
    || Number(a.owned) - Number(b.owned)
    || a.name.localeCompare(b.name, "zh"));
}

// ---- 试衣间暂存 ----
export type FittingEntry = {
  tryId: string; kind: "mall" | "outfit";
  itemId: string; itemName: string; outfitId?: number;
  view: string; sceneName: string; prompt: string;
  blobKey: string; createdAt: number;
};
const fittingKey = (cid: string) => `c:${cid}:fitting_room`;
async function loadFitting(ctx: Ctx, cid: string): Promise<FittingEntry[]> {
  const raw = await getState(ctx, fittingKey(cid));
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v as FittingEntry[] : [];
  } catch { return []; }
}
async function saveFitting(ctx: Ctx, cid: string, entries: FittingEntry[]) {
  await setState(ctx, fittingKey(cid), JSON.stringify(entries.slice(0, 10)));
}
async function pushFitting(ctx: Ctx, cid: string, entry: FittingEntry):
  Promise<number> {
  const entries = [entry, ...await loadFitting(ctx, cid)];
  const dropped = entries.splice(10);
  await saveFitting(ctx, cid, entries);
  for (const d of dropped) {
    if ((await countBlobRefs(ctx, d.blobKey)) === 0) {
      await ctx.blobs.delete(d.blobKey).catch(() => null);
    }
  }
  return entries.length;
}

// 当前穿着完整描述（支线/主动发图透传，防退回默认常服）
export async function currentOutfitLine(ctx: Ctx, characterId: string):
  Promise<string> {
  const [row] = await ctx.db<typeof schema>().select().from(schema.outfits)
    .where(and(eq(schema.outfits.migrationId, MIGRATION_ID),
      eq(schema.outfits.characterId, characterId),
      eq(schema.outfits.isCurrent, true)));
  if (!row) return "";
  const desc = [row.pieces.trim(), row.genPrompt?.trim()]
    .filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join("；");
  return `当前穿着「${row.name}」${desc ? `：${desc}` : ""}（发图时稳定穿这一套，不要退回默认常服）`;
}

// 推荐行（支线/主动找你提示词共用）：前 N 套 + 理由，成人款永不进
export async function mallRecommendLines(ctx: Ctx, characterId: string, n = 5):
  Promise<string> {
  await ensureMall(ctx);
  const { doc, name } = await loadDocFor(ctx, characterId);
  if (!doc) return "";
  const owned = await ownedItemIds(ctx, characterId);
  const memoryText = await loadMemoryText(ctx, characterId);
  const rows = await ctx.db<typeof schema>().select().from(schema.mallItems)
    .where(eq(schema.mallItems.hidden, false));
  const items = sortByFit(await Promise.all(rows
    .filter((r) => r.rating !== "adult")
    .map((r) => toOut(ctx, r, doc, owned, memoryText))))
    .filter((i) => !i.owned && i.fitTier !== "far")
    .slice(0, n);
  if (!items.length) return "";
  return [
    `【服装商城·为${name}推荐】主人问起想穿哪套、或你想换装分享时，可从下面挑一套（说理由，不强塞）：`,
    ...items.map((i) => `- 「${i.name}」（${i.itemId}）：${i.fitReason}`),
    `挑中后调用本空间动作 mall_acquire，参数 {"itemId":"<上面的 itemId>","acquiredVia":"gift","setCurrent":true} 落进衣橱并换上；不挑也不用提。`,
  ].join("\n");
}

async function acquireItem(ctx: Ctx, opts: {
  item: MallRow; characterId: string; setCurrent: boolean;
  via: string; note?: string; photoBlobKey?: string | null;
  photoSha256?: string | null;
}): Promise<{ outfitId: number; created: boolean }> {
  const db = ctx.db<typeof schema>();
  const [existing] = await db.select().from(schema.outfits)
    .where(and(eq(schema.outfits.migrationId, MIGRATION_ID),
      eq(schema.outfits.characterId, opts.characterId),
      eq(schema.outfits.mallItemId, opts.item.itemId)));
  let outfitId: number;
  let created = false;
  if (existing) {
    outfitId = existing.id;
    if (opts.photoBlobKey) {
      const photos = parseArr(existing.photosJson);
      if (!photos.includes(opts.photoBlobKey)) photos.push(opts.photoBlobKey);
      await updateRow(ctx, "outfits", existing.id, {
        photosJson: JSON.stringify(photos),
        photoBlobKey: opts.photoBlobKey,
        photoSha256: opts.photoSha256 ?? null,
        genPrompt: opts.item.description,
      }, opts.characterId);
    }
  } else {
    const inserted = await insertRow(ctx, "outfits", {
      name: opts.item.name, pieces: opts.item.pieces,
      occasion: opts.item.occasion, note: opts.note ?? "",
      photosJson: JSON.stringify(opts.photoBlobKey ? [opts.photoBlobKey] : []),
      photoBlobKey: opts.photoBlobKey ?? opts.item.imageBlobKey,
      photoSha256: opts.photoSha256 ?? opts.item.imageSha256,
      isCurrent: false, isFavorite: false, praised: false, isDefault: false,
      genPrompt: opts.item.description,
      mallItemId: opts.item.itemId, acquiredVia: opts.via,
      sourceCreatedAt: Date.now(),
    }, opts.characterId);
    outfitId = inserted.id;
    created = true;
  }
  const mediaKey = opts.photoBlobKey ?? opts.item.imageBlobKey;
  const mediaSha = opts.photoSha256 ?? opts.item.imageSha256;
  if (mediaKey) {
    await attachThumb(ctx, "outfits", outfitId, mediaKey, mediaSha);
  }
  if (mediaKey && mediaSha) {
    const head = await ctx.blobs.head(mediaKey).catch(() => null);
    await registerManifestMedia(ctx, opts.characterId, mediaKey,
      mediaSha, head?.contentType ?? "image/jpeg");
  }
  if (opts.setCurrent) {
    await setCurrentOutfit(ctx, opts.characterId, outfitId, opts.item.name);
  }
  ctx.invalidateQueries();
  return { outfitId, created };
}

async function tryOnPrompt(ctx: Ctx, opts: {
  doc: Doc; characterId: string; clothing: string; clothingName: string;
  view: "full" | "half" | "selfie"; sceneId?: number; tier: FitTier;
  rating?: string; occasion?: string; styleTags?: string[];
}): Promise<{ prompt: string; sceneName: string }> {
  let sceneName = "柔和自然光的室内环境";
  if (opts.sceneId) {
    const [scene] = await ctx.db<typeof schema>().select().from(schema.scenes)
      .where(and(eq(schema.scenes.id, opts.sceneId),
        eq(schema.scenes.characterId, opts.characterId)));
    if (scene) sceneName = `${scene.name}${scene.description ? `（${scene.description}）` : ""}`;
  }
  const refs = await ctx.db<typeof schema>().select().from(schema.characterRefImages)
    .where(and(eq(schema.characterRefImages.migrationId, MIGRATION_ID),
      eq(schema.characterRefImages.characterId, opts.characterId)));
  const ts = deriveTimeState(opts.doc);
  const prompt = buildTryOnPrompt({
    name: opts.doc.name, gender: opts.doc.gender ?? "", age: opts.doc.age,
    height: opts.doc.height, appearance: opts.doc.appearance,
    refCaption: refs[0]?.caption,
    clothingName: opts.clothingName, clothing: opts.clothing,
    rating: opts.rating, occasion: opts.occasion, styleTags: opts.styleTags,
    view: opts.view,
    sceneName: opts.sceneId ? sceneName
      : `${sceneName}，时间与光线：${ts.periodLabel} ${ts.localTime}，${ts.lighting}`,
    tier: opts.tier,
  });
  return { prompt, sceneName };
}

const fittingOut = z.object({
  tryId: z.string(), kind: z.string(), itemId: z.string(),
  itemName: z.string(), view: z.string(), sceneName: z.string(),
  photoUrl: z.string().nullable(), createdAt: z.number(),
});

export const mallActions = {
  mall_list: defineAction({
    description: "服装商城商品列表：按风格/季节/场景/性别/关键词筛选，带当前角色三档特征适配、理由与已拥有标记；成人专区开关打开即展示成人款。v1.9.0 真分页 offset/limit 默认 0/24 上限 60，返回 total/hasMore。",
    request: z.object({
      characterId: z.string().max(80).optional(),
      gender: z.enum(["all", "female", "male", "unisex"]).default("all"),
      season: z.string().max(10).default(""),
      occasion: z.string().max(10).default(""),
      styleTag: z.string().max(20).default(""),
      keyword: z.string().trim().max(60).default(""),
      adultZone: z.boolean().default(false),
      includeHidden: z.boolean().default(false),
      offset: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(100).default(24),
      onlyFit: z.boolean().default(false),
    }),
    response: z.object({
      items: z.array(mallItemOut),
      total: z.number(), offset: z.number(), limit: z.number(),
      hasMore: z.boolean(),
      character: z.object({
        characterId: z.string(), name: z.string(), gender: z.string(),
        age: z.number(), relationMode: z.string(), nsfwMode: z.boolean(),
        archetype: z.string(),
      }),
      adultVisible: z.boolean(),
      fittingCount: z.number(),
    }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureMall(ctx);
      const cid = args.characterId ?? await activeCharacterId(ctx);
      await assertCharacter(ctx, cid);
      const { doc, name } = await loadDocFor(ctx, cid);
      const owned = await ownedItemIds(ctx, cid);
      const memoryText = await loadMemoryText(ctx, cid);
      const adultVisible = adultGate(doc, args.adultZone);
      const rows = await ctx.db<typeof schema>().select().from(schema.mallItems)
        .orderBy(asc(schema.mallItems.id));
      const filtered = rows.filter((r) =>
        (args.includeHidden || !r.hidden)
        && (r.rating !== "adult" || adultVisible)
        && (args.gender === "all" || r.gender === args.gender)
        && (!args.season || r.season === args.season || r.season === "四季")
        && (!args.occasion || r.occasion === args.occasion)
        && (!args.styleTag || parseArr(r.styleTagsJson).includes(args.styleTag))
        && (!args.keyword
          || `${r.name}${r.pieces}${r.description}${r.styleTagsJson}`.includes(args.keyword)));
      // v1.9.0 真分页：先按适配排序（只用元数据），切片后只对本页签 URL
      const fctx = doc ? fitContext(doc, memoryText) : undefined;
      const rankedAll = filtered
        .map((r) => ({ r, fit: fitOf(doc, r, memoryText, fctx) }))
        .filter(({ fit }) => !args.onlyFit || fit.tier === "fit");
      const ranked = rankedAll
        .sort((a, b) => tierRank[a.fit.tier] - tierRank[b.fit.tier]
          || Number(owned.has(a.r.itemId)) - Number(owned.has(b.r.itemId))
          || a.r.name.localeCompare(b.r.name, "zh"));
      const pageRows = ranked.slice(args.offset, args.offset + args.limit);
      const items = await Promise.all(
        pageRows.map(({ r, fit }) => toOut(ctx, r, doc, owned, memoryText, fit)));
      return {
        items,
        total: ranked.length, offset: args.offset, limit: args.limit,
        hasMore: args.offset + items.length < ranked.length,
        character: {
          characterId: cid, name, gender: doc?.gender ?? "",
          age: doc?.age ?? 0,
          relationMode: doc?.personaProfile?.relationMode ?? "",
          nsfwMode: doc?.nsfwMode ?? false,
          archetype: doc?.personaProfile?.archetype ?? "",
        },
        adultVisible,
        fittingCount: (await loadFitting(ctx, cid)).length,
      };
    },
  }),

  mall_recommend: defineAction({
    description: "为指定角色推荐前 N 套商城服装（特征理由，不含成人款与已拥有）。面板内推荐走 mall_list/recommendLines，本动作保留给支线/主动找你/技能等外部调用方按角色取推荐（v1.7.2 核查后保留，不下线）。",
    request: z.object({
      characterId: z.string().max(80).optional(),
      limit: z.number().int().min(1).max(20).default(5),
    }),
    response: z.object({ items: z.array(mallItemOut) }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureMall(ctx);
      const cid = args.characterId ?? await activeCharacterId(ctx);
      const { doc } = await loadDocFor(ctx, cid);
      const owned = await ownedItemIds(ctx, cid);
      const memoryText = await loadMemoryText(ctx, cid);
      const rows = await ctx.db<typeof schema>().select().from(schema.mallItems)
        .where(eq(schema.mallItems.hidden, false));
      const items = sortByFit(await Promise.all(rows
        .filter((r) => r.rating !== "adult")
        .map((r) => toOut(ctx, r, doc, owned, memoryText))))
        .filter((i) => !i.owned && i.fitTier !== "far")
        .slice(0, args.limit);
      return { items };
    },
  }),

  mall_acquire: defineAction({
    description: "把商城服装收进指定角色衣橱（可赠送给其他角色、可同时设为当前穿着），按 mall_item_id 幂等不重复建套；成人专区开关只管商城列表显隐，不拦试穿/收进。",
    request: z.object({
      itemId: z.string().min(1).max(80),
      characterId: z.string().max(80).optional(),
      setCurrent: z.boolean().default(false),
      acquiredVia: z.enum(["mall", "manual", "gift"]).default("mall"),
      adultZone: z.boolean().default(false),
    }),
    response: z.object({
      outfitId: z.number(), created: z.boolean(), name: z.string(),
      reaction: z.string(),
    }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureMall(ctx);
      const cid = args.characterId ?? await activeCharacterId(ctx);
      await assertCharacter(ctx, cid);
      const [item] = await ctx.db<typeof schema>().select().from(schema.mallItems)
        .where(eq(schema.mallItems.itemId, args.itemId));
      if (!item) throw new Error("商品不存在");
      const { doc } = await loadDocFor(ctx, cid);
      const fit = fitOf(doc, item, await loadMemoryText(ctx, cid));
      const pron = pronounOf(doc?.gender);
      const reaction = fit.tier === "fit"
        ? `${pron}很喜欢这套，${fit.reason}`
        : fit.tier === "far"
          ? `${pron}有点意外这套的风格，但愿意试试看`
          : `${pron}觉得这套挺新鲜，想试试`;
      const r = await acquireItem(ctx, {
        item, characterId: cid, setCurrent: args.setCurrent,
        via: args.acquiredVia, note: reaction,
      });
      return { ...r, name: item.name, reaction };
    },
  }),

  mall_self_pick: defineAction({
    description: "让角色自己从商城推荐里挑一套收进衣橱并换上（永不挑成人款），挑选记录进关联记忆；无可挑时明说。",
    request: z.object({
      characterId: z.string().max(80).optional(),
      setCurrent: z.boolean().default(true),
    }),
    response: z.object({
      picked: z.boolean(), name: z.string(), reason: z.string(),
    }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureMall(ctx);
      const cid = args.characterId ?? await activeCharacterId(ctx);
      await assertCharacter(ctx, cid);
      const { doc, name } = await loadDocFor(ctx, cid);
      const owned = await ownedItemIds(ctx, cid);
      const memoryText = await loadMemoryText(ctx, cid);
      const rows = await ctx.db<typeof schema>().select().from(schema.mallItems)
        .where(eq(schema.mallItems.hidden, false));
      const items = sortByFit(await Promise.all(rows
        .filter((r) => r.rating !== "adult")
        .map((r) => toOut(ctx, r, doc, owned, memoryText))))
        .filter((i) => !i.owned && i.fitTier === "fit");
      const pick = items[0];
      if (!pick) {
        return { picked: false, name: "", reason: "暂时没有契合特征又未拥有的新款，先逛逛商城" };
      }
      const [item] = await ctx.db<typeof schema>().select().from(schema.mallItems)
        .where(eq(schema.mallItems.itemId, pick.itemId));
      if (!item) throw new Error("商品不存在");
      await acquireItem(ctx, {
        item, characterId: cid, setCurrent: args.setCurrent, via: "gift",
        note: `${name}自己挑的：${pick.fitReason}`,
      });
      await insertRow(ctx, "memories", {
        category: "穿搭",
        text: `${name}自己挑了「${item.name}」${args.setCurrent ? "并换上了" : "收进衣橱"}（${pick.fitReason}）`,
        sourceUpdatedAt: Date.now(),
      }, cid);
      return { picked: true, name: item.name, reason: pick.fitReason };
    },
  }),

  mall_try_on: defineAction({
    description: "进试衣间试穿生图：角色脸锁+服装精描+视角/场景真生成上身照，只存试衣间草稿（上限10条，不进衣橱/相册/备份）；成人专区开关只管商城列表显隐，不拦试穿/收进。",
    request: z.object({
      itemId: z.string().min(1).max(80),
      characterId: z.string().max(80).optional(),
      view: z.enum(["full", "half", "selfie"]).default("full"),
      sceneId: z.number().int().optional(),
      adultZone: z.boolean().default(false),
    }),
    response: z.object({
      tryId: z.string(), photoUrl: z.string().nullable(),
      fittingCount: z.number(), itemName: z.string(),
    }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureMall(ctx);
      const cid = args.characterId ?? await activeCharacterId(ctx);
      await assertCharacter(ctx, cid);
      const [item] = await ctx.db<typeof schema>().select().from(schema.mallItems)
        .where(eq(schema.mallItems.itemId, args.itemId));
      if (!item) throw new Error("商品不存在");
      const { doc } = await loadDocFor(ctx, cid);
      if (!doc) throw new Error("角色档案尚未导入，先去角色大厅选角色");
      const fit = fitOf(doc, item, await loadMemoryText(ctx, cid));
      const { prompt, sceneName } = await tryOnPrompt(ctx, {
        doc, characterId: cid,
        clothing: `${item.description} 部件：${item.pieces.replace(/\n/g, "；")} 配色：${item.colors}`,
        clothingName: item.name, view: args.view, sceneId: args.sceneId,
        tier: fit.tier, rating: item.rating, occasion: item.occasion,
        styleTags: parseArr(item.styleTagsJson),
      });
      const tryId = `try-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const media = await generateMediaFriendly(ctx, prompt, {
        orientation: "portrait",
        key: `fitting/${cid}/${tryId}.jpg`,
      });
      const head = await ctx.blobs.head(media.blobKey).catch(() => null);
      if (!head) throw new Error("试穿图生成后落盘核实失败，未进试衣间");
      const count = await pushFitting(ctx, cid, {
        tryId, kind: "mall", itemId: item.itemId, itemName: item.name,
        view: args.view, sceneName, prompt, blobKey: media.blobKey,
        createdAt: Date.now(),
      });
      ctx.invalidateQueries();
      return {
        tryId,
        photoUrl: await ctx.blobs.getUrl(media.blobKey).catch(() => null),
        fittingCount: count, itemName: item.name,
      };
    },
  }),

  outfit_generate_image: defineAction({
    description: "衣橱已有服装补拍：让角色穿上拍一张（选视角/场景），先存试衣间预览，确认后再落衣橱/相册，不满意不覆写原图。",
    request: z.object({
      outfitId: z.number().int(),
      characterId: z.string().max(80).optional(),
      view: z.enum(["full", "half", "selfie"]).default("full"),
      sceneId: z.number().int().optional(),
    }),
    response: z.object({
      tryId: z.string(), photoUrl: z.string().nullable(),
      fittingCount: z.number(), itemName: z.string(),
    }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const cid = args.characterId ?? await activeCharacterId(ctx);
      await assertCharacter(ctx, cid);
      const [outfit] = await ctx.db<typeof schema>().select().from(schema.outfits)
        .where(and(eq(schema.outfits.id, args.outfitId),
          eq(schema.outfits.characterId, cid)));
      if (!outfit) throw new Error("服装不存在（或不属于该角色）");
      const { doc } = await loadDocFor(ctx, cid);
      if (!doc) throw new Error("角色档案尚未导入");
      const { prompt, sceneName } = await tryOnPrompt(ctx, {
        doc, characterId: cid,
        clothing: [outfit.pieces.trim(), outfit.genPrompt?.trim()]
          .filter(Boolean).join("；") || outfit.name,
        clothingName: outfit.name, view: args.view, sceneId: args.sceneId,
        tier: "fit", occasion: outfit.occasion,
      });
      const tryId = `try-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const media = await generateMediaFriendly(ctx, prompt, {
        orientation: "portrait",
        key: `fitting/${cid}/${tryId}.jpg`,
      });
      const head = await ctx.blobs.head(media.blobKey).catch(() => null);
      if (!head) throw new Error("补拍图生成后落盘核实失败，原图未动");
      const count = await pushFitting(ctx, cid, {
        tryId, kind: "outfit", itemId: outfit.mallItemId ?? "",
        itemName: outfit.name, outfitId: outfit.id,
        view: args.view, sceneName, prompt, blobKey: media.blobKey,
        createdAt: Date.now(),
      });
      ctx.invalidateQueries();
      return {
        tryId,
        photoUrl: await ctx.blobs.getUrl(media.blobKey).catch(() => null),
        fittingCount: count, itemName: outfit.name,
      };
    },
  }),

  mall_fitting_list: defineAction({
    description: "列出指定角色试衣间暂存草稿（临时对比，不进备份包，换机/恢复不带走）。",
    request: z.object({ characterId: z.string().max(80).optional() }),
    response: z.object({ entries: z.array(fittingOut) }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const cid = args.characterId ?? await activeCharacterId(ctx);
      await assertCharacter(ctx, cid);
      const entries = await loadFitting(ctx, cid);
      return {
        entries: await Promise.all(entries.map(async (e) => ({
          tryId: e.tryId, kind: e.kind, itemId: e.itemId,
          itemName: e.itemName, view: e.view, sceneName: e.sceneName,
          photoUrl: await ctx.blobs.getUrl(e.blobKey).catch(() => null),
          createdAt: e.createdAt,
        }))),
      };
    },
  }),

  mall_fitting_keep: defineAction({
    privileged: thumbPrivileged,
    description: "满意留下：把试穿草稿正式收进衣橱（同款多视角追加不重复建套）并可选收进相册/设为当前穿着，随后移除草稿。",
    request: z.object({
      tryId: z.string().min(1).max(80),
      characterId: z.string().max(80).optional(),
      setCurrent: z.boolean().default(false),
      saveToAlbum: z.boolean().default(true),
    }),
    response: z.object({ outfitId: z.number(), name: z.string() }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const cid = args.characterId ?? await activeCharacterId(ctx);
      await assertCharacter(ctx, cid);
      const entries = await loadFitting(ctx, cid);
      const entry = entries.find((e) => e.tryId === args.tryId);
      if (!entry) throw new Error("试穿草稿不存在（可能已清理或换机恢复不带走）");
      const head = await ctx.blobs.head(entry.blobKey).catch(() => null);
      if (!head) throw new Error("试穿图已不在，重新试穿一次");
      let outfitId: number;
      if (entry.kind === "outfit" && entry.outfitId) {
        const [outfit] = await ctx.db<typeof schema>().select().from(schema.outfits)
          .where(and(eq(schema.outfits.id, entry.outfitId),
            eq(schema.outfits.characterId, cid)));
        if (!outfit) throw new Error("原服装不存在，草稿保留");
        const photos = parseArr(outfit.photosJson);
        if (!photos.includes(entry.blobKey)) photos.push(entry.blobKey);
        await updateRow(ctx, "outfits", outfit.id, {
          photosJson: JSON.stringify(photos),
          photoBlobKey: entry.blobKey, photoSha256: head.etag,
        }, cid);
        outfitId = outfit.id;
        await attachThumb(ctx, "outfits", outfitId, entry.blobKey, head.etag);
        if (args.setCurrent) await setCurrentOutfit(ctx, cid, outfitId, outfit.name);
      } else {
        await ensureMall(ctx);
        const [item] = await ctx.db<typeof schema>().select().from(schema.mallItems)
          .where(eq(schema.mallItems.itemId, entry.itemId));
        if (!item) throw new Error("商品不存在，草稿保留");
        const r = await acquireItem(ctx, {
          item, characterId: cid, setCurrent: args.setCurrent, via: "mall",
          note: `试穿满意收进衣橱（${entry.view === "full" ? "全身照" : entry.view === "half" ? "半身" : "对镜自拍"}）`,
          photoBlobKey: entry.blobKey, photoSha256: head.etag,
        });
        outfitId = r.outfitId;
      }
      if (args.saveToAlbum) {
        // v2.0.22 幂等：部分失败后重试时同 sourcePhotoKey/blobKey
        // 已入相册则跳过重复插入（photos 有唯一键，硬插必撞键
        // 卡死草稿清理），继续走清理草稿收尾
        const [dupPhoto] = await ctx.db<typeof schema>().select()
          .from(schema.photos)
          .where(and(eq(schema.photos.migrationId, MIGRATION_ID),
            eq(schema.photos.characterId, cid),
            eq(schema.photos.sourcePhotoKey, `fitting-${entry.tryId}`)));
        const [dupBlob] = dupPhoto ? [dupPhoto]
          : await ctx.db<typeof schema>().select().from(schema.photos)
            .where(and(eq(schema.photos.migrationId, MIGRATION_ID),
              eq(schema.photos.characterId, cid),
              eq(schema.photos.blobKey, entry.blobKey)));
        if (!dupBlob) await insertRow(ctx, "photos", {
          sourcePhotoKey: `fitting-${entry.tryId}`,
          title: `试穿「${entry.itemName}」`,
          note: `服装商城试衣间收进 · ${entry.sceneName}`,
          category: "daily", mediaType: "photo", mimeType: head.contentType || "image/jpeg",
          blobKey: entry.blobKey, blobSha256: head.etag,
          trashed: 0, isFavorite: false, isCover: false,
          sourceCreatedAt: Date.now(),
        }, cid);
        await ensureThumbnails(ctx, cid).catch(() => null);
      }
      await registerManifestMedia(ctx, cid, entry.blobKey, head.etag,
        head.contentType || "image/jpeg");
      await saveFitting(ctx, cid, entries.filter((e) => e.tryId !== args.tryId));
      await markStale(ctx, ["core", "media"]);
      ctx.invalidateQueries();
      return { outfitId, name: entry.itemName };
    },
  }),

  mall_fitting_discard: defineAction({
    description: "不满意丢弃：删除一条试穿草稿并清理临时图，衣橱/相册/备份零残留。",
    request: z.object({
      tryId: z.string().min(1).max(80),
      characterId: z.string().max(80).optional(),
    }),
    response: z.object({ ok: z.boolean(), fittingCount: z.number() }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const cid = args.characterId ?? await activeCharacterId(ctx);
      const entries = await loadFitting(ctx, cid);
      const entry = entries.find((e) => e.tryId === args.tryId);
      const rest = entries.filter((e) => e.tryId !== args.tryId);
      await saveFitting(ctx, cid, rest);
      if (entry && (await countBlobRefs(ctx, entry.blobKey)) === 0) {
        await ctx.blobs.delete(entry.blobKey).catch(() => null);
      }
      ctx.invalidateQueries();
      return { ok: true, fittingCount: rest.length };
    },
  }),

  mall_fitting_clear: defineAction({
    description: "清空指定角色试衣间全部草稿并清理临时图。",
    request: z.object({ characterId: z.string().max(80).optional() }),
    response: z.object({ ok: z.boolean(), cleared: z.number() }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const cid = args.characterId ?? await activeCharacterId(ctx);
      const entries = await loadFitting(ctx, cid);
      await saveFitting(ctx, cid, []);
      for (const e of entries) {
        if ((await countBlobRefs(ctx, e.blobKey)) === 0) {
          await ctx.blobs.delete(e.blobKey).catch(() => null);
        }
      }
      ctx.invalidateQueries();
      return { ok: true, cleared: entries.length };
    },
  }),

  mall_save: defineAction({
    description: "自加/编辑商城商品（内置商品防覆写，编辑另存我的商品）。",
    request: z.object({
      itemId: z.string().max(80).optional(),
      name: z.string().trim().min(1, "商品名不能为空").max(60),
      gender: z.enum(["female", "male", "unisex"]).default("female"),
      season: z.enum(["春夏", "秋冬", "四季"]).default("四季"),
      occasion: z.enum(["日常", "居家", "通勤", "职场", "约会", "运动", "节日", "角色扮演"]).default("日常"),
      pieces: z.string().trim().max(1000).default(""),
      colors: z.string().trim().max(200).default(""),
      description: z.string().trim().max(1000).default(""),
      styleTags: z.array(z.string().max(20)).max(8).default([]),
      traitTags: z.array(z.string().max(20)).max(8).default([]),
      rating: z.enum(["general", "adult"]).default("general"),
    }),
    response: z.object({ itemId: z.string() }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureMall(ctx);
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      let targetBuiltin = false;
      let existingAgeGroups: string | null = null;
      if (args.itemId) {
        const [existing] = await db.select().from(schema.mallItems)
          .where(eq(schema.mallItems.itemId, args.itemId));
        targetBuiltin = existing?.source === "builtin";
        existingAgeGroups = existing?.ageGroupsJson ?? null;
      }
      const itemId = args.itemId && !targetBuiltin
        ? args.itemId
        : `user-mall-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const values = {
        itemId, name: args.name, gender: args.gender, season: args.season,
        occasion: args.occasion, pieces: args.pieces, colors: args.colors,
        description: args.description || args.pieces,
        styleTagsJson: JSON.stringify(args.styleTags),
        traitTagsJson: JSON.stringify(args.traitTags),
        // 编辑/复制不重置年龄段（v1.6.2）
        ageGroupsJson: existingAgeGroups ?? JSON.stringify(["all"]),
        rating: args.rating, source: "user", createdAt: now, updatedAt: now,
      };
      await db.insert(schema.mallItems).values(values)
        .onConflictDoUpdate({ target: schema.mallItems.itemId, set: { ...values, createdAt: undefined } });
      ctx.invalidateQueries();
      return { itemId };
    },
  }),

  mall_delete: defineAction({
    description: "删除自加商品；内置商品只隐藏（可恢复显示）。",
    request: z.object({
      itemId: z.string().min(1).max(80),
      unhide: z.boolean().default(false),
    }),
    response: z.object({ ok: z.boolean(), hidden: z.boolean() }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureMall(ctx);
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.mallItems)
        .where(eq(schema.mallItems.itemId, args.itemId));
      if (!row) throw new Error("商品不存在");
      if (row.source === "builtin") {
        await db.update(schema.mallItems).set({ hidden: !args.unhide })
          .where(eq(schema.mallItems.itemId, args.itemId));
        ctx.invalidateQueries();
        return { ok: true, hidden: !args.unhide };
      }
      await db.delete(schema.mallItems)
        .where(eq(schema.mallItems.itemId, args.itemId));
      ctx.invalidateQueries();
      return { ok: true, hidden: false };
    },
  }),

  mall_generate_image: defineAction({
    privileged: thumbPrivileged,
    description: "按商品描述生成白底货架图（纯白背景整套平整展示），已有图则重新生成替换。",
    request: z.object({ itemId: z.string().min(1).max(80) }),
    response: z.object({ ok: z.literal(true), imageUrl: z.string().nullable() }),
    async handler(ctx: Ctx, args): Promise<{ ok: true; imageUrl: string | null }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureMall(ctx);
      const db = ctx.db<typeof schema>();
      const [item] = await db.select().from(schema.mallItems)
        .where(eq(schema.mallItems.itemId, args.itemId));
      if (!item) throw new Error("商品不存在");
      const prompt = buildProductCatalogPrompt({
        kind: "mall", name: item.name, description: item.description,
        pieces: item.pieces.replace(/\n/g, "；"), colors: item.colors,
        tags: parseArr(item.styleTagsJson),
      });
      const media = await generateMediaFriendly(ctx, prompt, {
        orientation: "portrait",
        key: `mall/${item.itemId}-${Date.now().toString(36)}.jpg`,
      });
      const head = await ctx.blobs.head(media.blobKey).catch(() => null);
      if (!head) throw new Error("白底图生成后落盘核实失败，未替换");
      await db.update(schema.mallItems).set({
        imageBlobKey: media.blobKey, imageSha256: head.etag,
        genPrompt: prompt, updatedAt: Date.now(),
      }).where(eq(schema.mallItems.itemId, item.itemId));
      await attachThumb(ctx, "mall_items", item.id, media.blobKey, head.etag);
      ctx.invalidateQueries();
      return { ok: true, imageUrl: await ctx.blobs.getUrl(media.blobKey).catch(() => null) };
    },
  }),

  mall_export: defineAction({
    description: "导出一件商城商品为 JSON 文本（脱敏，不含媒体字节）。",
    request: z.object({ itemId: z.string().min(1).max(80) }),
    response: z.object({ json: z.string() }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await ensureMall(ctx);
      const [row] = await ctx.db<typeof schema>().select().from(schema.mallItems)
        .where(eq(schema.mallItems.itemId, args.itemId));
      if (!row) throw new Error("商品不存在");
      const item = {
        name: row.name, gender: row.gender, season: row.season,
        occasion: row.occasion, pieces: row.pieces, colors: row.colors,
        description: row.description, rating: row.rating,
        ageGroups: parseArr(row.ageGroupsJson),
        traitTags: parseArr(row.traitTagsJson),
        styleTags: parseArr(row.styleTagsJson),
      };
      return { json: JSON.stringify({ kind: "muse-partner-mall-item", version: 1, item }, null, 2) };
    },
  }),

  mall_import: defineAction({
    description: "导入商城商品 JSON（mall_export 格式），存为自加商品。",
    request: z.object({ json: z.string().min(10).max(30000) }),
    response: z.object({ itemId: z.string(), name: z.string() }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      let parsed: { item?: Record<string, unknown> };
      try { parsed = JSON.parse(args.json) as typeof parsed; }
      catch { throw new Error("JSON 格式不对，未导入"); }
      const c = parsed.item ?? (parsed as Record<string, unknown>);
      const name = String(c.name ?? "").trim();
      if (!name) throw new Error("商品缺名称，未导入");
      const arr = (v: unknown) => Array.isArray(v)
        ? v.filter((x) => typeof x === "string").slice(0, 8) as string[] : [];
      const now = Date.now();
      const itemId = `imported-mall-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      await ctx.db<typeof schema>().insert(schema.mallItems).values({
        itemId, name: name.slice(0, 60),
        gender: ["female", "male", "unisex"].includes(String(c.gender)) ? String(c.gender) : "female",
        season: ["春夏", "秋冬", "四季"].includes(String(c.season)) ? String(c.season) : "四季",
        occasion: String(c.occasion ?? "日常").slice(0, 10),
        pieces: String(c.pieces ?? "").slice(0, 1000),
        colors: String(c.colors ?? "").slice(0, 200),
        description: String(c.description ?? "").slice(0, 1000),
        rating: c.rating === "adult" ? "adult" : "general",
        ageGroupsJson: JSON.stringify(arr(c.ageGroups).length ? arr(c.ageGroups) : ["all"]),
        traitTagsJson: JSON.stringify(arr(c.traitTags)),
        styleTagsJson: JSON.stringify(arr(c.styleTags)),
        source: "imported", createdAt: now, updatedAt: now,
      });
      ctx.invalidateQueries();
      return { itemId, name };
    },
  }),
};
