// 生图提示词模块：完整合回 04db04b 的 6 层英文构建器
// （selectPortraitGenre 7 大题材路由、冲突句正向剪裁转述、
// rating/occasion/styleTags 入参），同时保留三条口径：
// 1. 否定分句整句移除（sanitizePositivePrompt，防删词反转语义）；
// 2. adult person 性别中性默认；3. FitTier 复用 mall.ts 导出，
// 调用点真实传入 tier/fitTier，不留死代码。
// 6 层：①题材壳 ②主体脸锁 ③服装英文提示 ④姿势构图
// ⑤场景光线 ⑥正向干净画面收尾。与 prompts/image-prompt-guide.md 对齐。

// Structured positive image-prompt builders (v1.6.2)
// Architecture:
//   1. Medium & genre framing (editorial / lookbook / catalog / lifestyle / fine-art)
//   2. Adult subject & portrait face lock
//   3. Wardrobe fabric, tailoring, silhouette & English fashion hints
//   4. Static pose geometry & camera framing
//   5. Lighting, atmosphere & clean setting
//   6. Positive clean-frame closing (no negative-command chains)

type PortraitView = "full" | "half" | "selfie" | "scene" | "together";
type TryOnView = "full" | "half" | "selfie";
import type { FitTier } from "./mall";
import { normalizeGender } from "./role";
export type { FitTier };

interface TryOnPromptInput {
  name: string;
  gender: string;
  age: string | number;
  height?: string;
  appearance: string;
  refCaption?: string;
  clothingName: string;
  clothing: string;
  rating?: string;
  occasion?: string;
  styleTags?: string[];
  view: TryOnView;
  sceneName: string;
  tier: FitTier;
}

interface StorySubjectInput {
  gender?: string;
  age?: string | number;
  height?: string;
  appearance: string;
}

interface StoryPartnerInput {
  label: string;
  gender?: string;
  age?: string | number;
  heightBuild?: string;
  appearance: string;
  outfit: string;
  hasRef: boolean;
  togetherNote?: string;
}

interface StoryPhotoPromptInput {
  subject?: StorySubjectInput;
  outfit: string;
  together: boolean;
  partner?: StoryPartnerInput;
  scene: string;
  time: string;
  mood: string;
  activity?: string;
  view: "selfie" | "full" | "scene" | "together";
}

interface ProductCatalogPromptInput {
  kind: "mall" | "library";
  name: string;
  itemType?: string;
  description?: string;
  pieces?: string;
  colors?: string;
  tags?: string[];
}

interface ScenePhotoPromptInput {
  name: string;
  category: string;
  description: string;
}

export function sanitizePositivePrompt(text: string): string {
  if (!text) return "";
  return text
    .split(/\n+/)
    .map((line) => {
      let negativeList = false;
      return line
      .split(/(?<=[，。；;、])/)
      .filter((clause) => {
        const c = clause.replace(/^[，。；;、\s]+/, "").replace(/[，。；;、\s]+$/, "").trim();
        if (!c) return false;
        // 否定开头分句整句移除，防删词反转语义
        if (/^(无袖|无框|无痕|无领|无肩带|无钢圈|无皱|别致|不可多得)/.test(c)) { negativeList = false; return true; }
        if (/^(不要|别|禁止|避免|切勿|勿|没有|无(?:人|杂物|水印|文字|边框|背景|修饰|多余|其他)|不(?=要|能|许|得|准|可|应|宜))/.test(c)) {
          // 「不」开头的正向词保留：不慌不忙/不紧不慢等叠词、不断/不停
          if (/^不(慌不忙|紧不慢|断|停|急|徐)/.test(c)) { negativeList = false; return true; }
          negativeList = true;
          return false;
        }
        // 否定列举的延续短词一并去掉（如「不要文字、水印、边框」）
        if (negativeList && c.length <= 5) return false;
        negativeList = false;
        return true;
      })
      .join("")
      .replace(/[，。；;、]{2,}/g, "，")
      .replace(/^[，。；;、\s]+|[，；;、\s]+$/g, "")
      .trim();
    })
    .filter(Boolean)
    .join("\n");
}

const POSITIVE_REWRITES: ReadonlyArray<[RegExp, string]> = [
  [/[（(]发图时稳定穿这一套[，,、\s]*不要退回默认常服[)）]/g, ""],
  [/[（(]支线内已明确换装[，,、\s]*以此为准[)）]/g, ""],
  [/^当前穿着[「"]([^」"]+)[」"][：:]?/g, "$1: "],
  [/不要退回默认常服/g, ""],
  [/半脱状态保留[、，,\s]*不要穿整齐/g, "relaxed draped off-shoulder styling"],
  [/不要穿整齐/g, "relaxed draped styling"],
  [/躯干大面积裸露/g, "minimalist open-front tailored silhouette"],
  [/大面积裸露/g, "minimalist open-cut silhouette"],
  [/半脱/g, "relaxed draped off-shoulder"],
  [/单人场合不硬塞[^，。；\n)]*/g, ""],
  [/不要把[^，。；\n]*拍成路人或背景人物/g, "both subjects clearly framed together"],
  [/不要假笑棚拍感/g, "authentic candid expression"],
  [/不要出现其他人/g, ""],
  [/不要出现第三个人/g, ""],
  [/不要出现人物特写/g, ""],
  [/不要出现[^，。；\n]*/g, ""],
  [/不要文字[、，,\s]*水印[、，,\s]*边框/g, ""],
  [/不要水印[、，,\s]*边框/g, ""],
  [/不要棚拍感/g, ""],
  [/不要插画感/g, ""],
  [/不要模特/g, ""],
  [/不要人物/g, ""],
  [/不要其他物品/g, ""],
  [/不要换人/g, ""],
  [/不要改款/g, ""],
];

const FASHION_HINT_RULES: ReadonlyArray<[RegExp, string]> = [
  // Swimwear & beachwear
  [/比基尼/i, "two-piece resort bikini"],
  [/泳装|泳衣|竞泳/i, "tailored swimwear"],
  [/高叉|高开衩/i, "high-cut silhouette"],
  // Neckline & tailoring cuts
  [/深\s*V|开胸/i, "deep plunging V-neckline"],
  [/露背|开背/i, "open-back tailoring"],
  [/露肩|一字肩|滑落/i, "draped off-shoulder neckline"],
  [/露腰|短款/i, "cropped fitted cut"],
  [/敞开|前襟敞开|开襟/i, "open-front layered styling"],
  // Fabrics & textures
  [/蕾丝/i, "delicate floral lace trim"],
  [/薄纱|网纱|透视|半透/i, "sheer translucent chiffon mesh"],
  [/真丝|丝绸|缎面/i, "luminous silk satin fabric"],
  [/针织|毛衣/i, "fine soft knitwear"],
  [/漆皮|皮革/i, "glossy tailored leather"],
  [/天鹅绒|丝绒/i, "plush velvet fabric"],
  [/雪纺/i, "lightweight flowing chiffon"],
  // Apparel categories
  [/内衣|文胸|胸衣/i, "boutique lingerie set"],
  [/吊带|睡裙|睡衣/i, "silk loungewear slip"],
  [/浴袍|浴巾/i, "plush spa wrap styling"],
  [/晚礼服|礼服/i, "eveningwear gown"],
  [/旗袍/i, "tailored modern qipao"],
  [/巫女|和服/i, "traditional kimono-inspired costume"],
  [/兔女郎/i, "classic stage bunny costume"],
  [/女仆|制服|水手服|空姐|护士|修女/i, "styled thematic uniform costume"],
  // Accessories
  [/长筒袜|过膝袜|吊袜带|丝袜/i, "sheer thigh-high hosiery"],
  [/高跟鞋/i, "classic heeled pumps"],
  [/流苏|蝴蝶结|丝巾/i, "ribbon and tassel accents"],
];

const OIL_PAINTING_RE = /油画|古典油画|学院派/;
const SWIMWEAR_RE = /比基尼|泳装|泳衣|沙滩|海边泳|竞泳/;
const COSPLAY_RE = /角色扮演|巫女|兔女郎|空姐|女仆|护士|修女|忍者|恶魔|圣诞|制服|cos/i;
const EVENING_RE = /礼服|晚礼服|旗袍|深\s*V/i;
const LINGERIE_RE = /内衣|蕾丝.{0,4}内|吊带睡|睡裙|浴巾|浴袍|束缚/;

/** Rewrites negative or conflicting Chinese garment phrases into positive tailoring cues. */
function sanitizePositiveClause(raw: string): string {
  // 先正向转述冲突句，再整句移除残余否定分句（防删词反转语义）；
  // 顺序不可反：先清洗会把「不要穿整齐」等在转述前整句删掉。
  let out = raw.replace(/\r\n/g, "\n");
  for (const [pattern, replacement] of POSITIVE_REWRITES) {
    out = out.replace(pattern, replacement);
  }
  out = sanitizePositivePrompt(out).replace(/\n+/g, "; ")
    .replace(/[（(]\s*[)）]/g, "")
    .replace(/；/g, "; ")
    .replace(/[；;]{2,}/g, "; ")
    .replace(/[，,]{2,}/g, ", ")
    .replace(/[、]{2,}/g, "、")
    .replace(/([；;]\s*)+([。.,])/g, "$2")
    .replace(/\s+/g, " ")
    .replace(/^[；;，,、。\s]+|[；;，,、\s]+$/g, "")
    .trim();
  return out;
}

/** Extracts deduplicated English fashion/fabric/cut descriptors from Chinese styling text. */
function inferFashionEnHints(text: string): string[] {
  const seen = new Set<string>();
  const hints: string[] = [];
  for (const [pattern, hint] of FASHION_HINT_RULES) {
    if (pattern.test(text) && !seen.has(hint)) {
      seen.add(hint);
      hints.push(hint);
    }
  }
  return hints;
}

/** Selects the most fitting positive English photography or fine-art genre shell. */
function selectPortraitGenre(opts: {
  rating?: string;
  occasion?: string;
  styleTags?: string[];
  text: string;
  view: PortraitView;
}): string {
  const combined = [opts.text, opts.occasion ?? "", ...(opts.styleTags ?? [])].join(" ");
  if (OIL_PAINTING_RE.test(combined)) {
    return "Classical European oil painting portrait in the academic atelier tradition, glazed brushwork, timeless fine-art composition.";
  }
  if (SWIMWEAR_RE.test(combined)) {
    return "Resort swimwear and beachwear editorial catalog photograph, sunlit coastal lookbook aesthetic, crisp natural fabric texture.";
  }
  if (COSPLAY_RE.test(combined)) {
    return "Styled costume fashion editorial portrait photograph, cohesive thematic styling and authentic garment construction, polished editorial lighting.";
  }
  if (EVENING_RE.test(combined)) {
    return "High-fashion eveningwear editorial portrait photograph, refined tailoring and sculpted drape, soft sculpted studio lighting.";
  }
  if (LINGERIE_RE.test(combined) || opts.rating === "adult") {
    return "Boutique lingerie and loungewear editorial lookbook photograph in a softly lit studio, refined fashion catalog aesthetic, fine fabric texture.";
  }
  if (opts.view === "together") {
    return "Natural candid lifestyle two-person portrait photograph, authentic daylight and warm depth, genuine editorial film grain.";
  }
  if (opts.view === "selfie") {
    return "Natural candid lifestyle portrait selfie photograph, authentic soft daylight, clean photographic grain.";
  }
  return "Natural lifestyle fashion lookbook photograph, crisp tailored styling, balanced soft lighting, authentic fabric texture.";
}

function adultSubjectLabel(gender: string | undefined, age: string | number | undefined): string {
  const g = normalizeGender(gender);
  const sex = g === "male"
    ? "adult man"
    : g === "female"
      ? "adult woman"
      : "adult person";
  const ageText = age !== undefined && String(age).trim() !== ""
    ? `age ${String(age).trim()}`
    : "adult";
  return `an ${sex}, ${ageText}`;
}

function formatWardrobeLine(label: string, rawText: string, hints: string[]): string {
  const cleaned = sanitizePositiveClause(rawText);
  const parts: string[] = [];
  if (cleaned) parts.push(cleaned);
  if (hints.length > 0) parts.push(`key styling details: ${hints.join(", ")}`);
  return `Wardrobe (${label}): ${parts.join("; ")}.`;
}

function tryOnFraming(view: TryOnView): string {
  if (view === "full") {
    return "Pose & framing: full-length head-to-toe editorial framing showcasing the complete outfit silhouette, standing with relaxed balanced posture and weight shifted gently onto one leg, hands resting naturally.";
  }
  if (view === "half") {
    return "Pose & framing: medium waist-up portrait framing clearly displaying the bodice, neckline, shoulders, and accessories, calm poised posture with elbows softly bent.";
  }
  return "Pose & framing: first-person mirror selfie framing showing full or three-quarter length, holding a minimalist smartphone comfortably at chest height, relaxed natural stance and angle.";
}

function tryOnMood(tier: FitTier): string {
  if (tier === "fit") {
    return "Expression: confident, poised, and at ease, gaze calm and direct toward the lens.";
  }
  if (tier === "far") {
    return "Expression: lightly candid with a subtle natural shyness or playful ease, authentic unforced eyes.";
  }
  return "Expression: relaxed, natural, and fresh with soft attentive eye contact.";
}

/** Builds a 6-layer positive try-on / outfit portrait prompt. */
export function buildTryOnPrompt(opts: TryOnPromptInput): string {
  const rawCombined = `${opts.clothingName} ${opts.clothing}`;
  const genre = selectPortraitGenre({
    rating: opts.rating,
    occasion: opts.occasion,
    styleTags: opts.styleTags,
    text: rawCombined,
    view: opts.view,
  });
  const hints = inferFashionEnHints(rawCombined);
  const subjectHeight = opts.height?.trim() ? `, height ${opts.height.trim()}` : "";
  const refClause = opts.refCaption?.trim()
    ? `; consistent facial identity and hairstyle matching archived reference (${sanitizePositiveClause(opts.refCaption)})`
    : "; consistent facial identity and hairstyle";
  const subjectLine = `Subject: ${adultSubjectLabel(opts.gender, opts.age)}${subjectHeight} (${sanitizePositiveClause(opts.name)}); portrait features: ${sanitizePositiveClause(opts.appearance)}${refClause}.`;
  const wardrobeLine = formatWardrobeLine(sanitizePositiveClause(opts.clothingName), opts.clothing, hints);
  const poseLine = `${tryOnFraming(opts.view)} ${tryOnMood(opts.tier)}`;
  const settingLine = `Setting & lighting: ${sanitizePositiveClause(opts.sceneName)}, balanced natural lighting with gentle depth and generous negative space.`;
  const finishLine = "Finish: single adult subject cleanly framed, authentic skin pores and fine fabric texture, sharp focus, clean uncluttered composition, full-bleed borderless photograph.";
  return [genre, subjectLine, wardrobeLine, poseLine, settingLine, finishLine].join("\n");
}

function storyFraming(view: StoryPhotoPromptInput["view"], together: boolean): string {
  if (together || view === "together") {
    return "Pose & framing: balanced two-person portrait framing showing both adult subjects comfortably side by side with clear faces and natural proximity, authentic candid posture.";
  }
  if (view === "selfie") {
    return "Pose & framing: first-person arm's-length portrait selfie framing showing face and upper torso from a slightly elevated natural angle, relaxed shoulders and intimate candid feel.";
  }
  if (view === "full") {
    return "Pose & framing: full-length head-to-toe portrait framing showcasing the complete outfit silhouette, standing comfortably with balanced weight and natural hand placement.";
  }
  return "Pose & framing: medium environmental portrait framing capturing the subject clearly within the surrounding setting, calm relaxed geometry.";
}

/** Builds a 6-layer positive story snapshot prompt (solo or two-person). */
export function buildStoryPhotoPrompt(opts: StoryPhotoPromptInput): string {
  const isTogether = opts.together || opts.view === "together";
  const effectiveView: PortraitView = isTogether ? "together" : opts.view;
  const genreText = [opts.outfit, opts.scene, opts.mood, opts.activity ?? ""].join(" ");
  const genre = selectPortraitGenre({ text: genreText, view: effectiveView });
  const hints = inferFashionEnHints(opts.outfit);

  const lines: string[] = [genre];

  if (opts.subject) {
    const heightPart = opts.subject.height?.trim() ? `, height ${opts.subject.height.trim()}` : "";
    lines.push(
      `Primary subject: ${adultSubjectLabel(opts.subject.gender, opts.subject.age)}${heightPart}; portrait features: ${sanitizePositiveClause(opts.subject.appearance)}; consistent facial identity and hairstyle.`,
    );
  }
  lines.push(formatWardrobeLine("primary subject", opts.outfit, hints));

  if (isTogether && opts.partner) {
    const pHints = inferFashionEnHints(opts.partner.outfit);
    const pHeight = opts.partner.heightBuild?.trim() ? `, ${sanitizePositiveClause(opts.partner.heightBuild)}` : "";
    const pRef = opts.partner.hasRef ? "; consistent facial identity matching archived reference portrait" : "";
    lines.push(
      `Companion subject (${sanitizePositiveClause(opts.partner.label)}): ${adultSubjectLabel(opts.partner.gender, opts.partner.age)}${pHeight}; portrait features: ${sanitizePositiveClause(opts.partner.appearance)}${pRef}.`,
    );
    lines.push(formatWardrobeLine(sanitizePositiveClause(opts.partner.label), opts.partner.outfit, pHints));
    if (opts.partner.togetherNote?.trim()) {
      lines.push(`Interaction note: ${sanitizePositiveClause(opts.partner.togetherNote)}.`);
    }
  }

  const activityPart = opts.activity?.trim() ? ` Activity: ${sanitizePositiveClause(opts.activity)}.` : "";
  lines.push(`${storyFraming(opts.view, isTogether)}${activityPart}`);

  const envParts = [
    opts.scene.trim() ? `location: ${sanitizePositiveClause(opts.scene)}` : "",
    opts.time.trim() ? `time & lighting: ${sanitizePositiveClause(opts.time)}` : "",
    opts.mood.trim() ? `atmosphere: ${sanitizePositiveClause(opts.mood)}` : "",
  ].filter(Boolean);
  lines.push(`Setting & lighting: ${envParts.join("; ")}, clean depth and natural ambient light.`);

  const countClause = isTogether
    ? "exactly two adult subjects cleanly framed together with both faces sharp and clear"
    : "single adult subject cleanly framed";
  lines.push(
    `Finish: ${countClause}, authentic skin and fabric textures, balanced composition, full-bleed borderless photograph.`,
  );
  return lines.join("\n");
}

/** Builds a clean commercial white-background flat-lay product photograph prompt. */
export function buildProductCatalogPrompt(opts: ProductCatalogPromptInput): string {
  const combined = [opts.name, opts.description ?? "", opts.pieces ?? "", ...(opts.tags ?? [])].join(" ");
  const hints = inferFashionEnHints(combined);
  const label = opts.kind === "mall" ? "garment ensemble" : "apparel item";
  const parts: string[] = [
    `Commercial e-commerce flat-lay product photograph of a single ${label}, centered and neatly arranged on a pure seamless white studio background, soft even diffused lighting, crisp fabric and construction detail.`,
    `Item: ${sanitizePositiveClause(opts.name)}${opts.itemType?.trim() ? ` (${sanitizePositiveClause(opts.itemType)})` : ""}.`,
  ];
  if (opts.description?.trim()) {
    parts.push(`Description: ${sanitizePositiveClause(opts.description)}.`);
  }
  if (opts.pieces?.trim()) {
    parts.push(`Components: ${sanitizePositiveClause(opts.pieces)}.`);
  }
  if (opts.colors?.trim()) {
    parts.push(`Color palette: ${sanitizePositiveClause(opts.colors)}.`);
  }
  if (opts.tags && opts.tags.length > 0) {
    parts.push(`Style tags: ${sanitizePositiveClause(opts.tags.join(", "))}.`);
  }
  if (hints.length > 0) {
    parts.push(`Tailoring details: ${hints.join(", ")}.`);
  }
  parts.push(
    "Finish: faithful color and silhouette reproduction, realistic photographic texture, isolated garment product display, generous clean white margin, full-bleed borderless studio photograph.",
  );
  return parts.join("\n");
}

/** Builds an atmospheric location / environment photograph prompt. */
export function buildScenePhotoPrompt(opts: ScenePhotoPromptInput): string {
  return [
    "Architectural and interior location editorial photograph, natural ambient lighting, authentic photographic grain, crisp spatial depth.",
    `Location: ${sanitizePositiveClause(opts.name)} (${sanitizePositiveClause(opts.category)}).`,
    `Atmosphere & details: ${sanitizePositiveClause(opts.description)}.`,
    "Finish: unoccupied atmospheric space, balanced wide framing, rich textures and natural light falloff, clean uncluttered composition, full-bleed borderless photograph.",
  ].join("\n");
}
