import { defineAction, z, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import * as schema from "./schema";
import { MIGRATION_ID, activeCharacterId, cleanupGhostDefault, getState, markStale, safeJsonParse, setState, setStates, sha256Hex } from "./shared";
import { syncManifestMutable } from "./manifest";
import { photoOut, photoToOut } from "./outs";
import { imageInput, uploadImage } from "./crud";
import { deriveTimeState, periodKeyOf, timeStateOut } from "./timeaware";

// 角色域：档案 doc 原文 + 记忆/足迹/参考图；当前穿着/声线只读引用衣橱/声音。
// 名字等资料全部读档案 doc，源码不写死任何实例内容。
//
// 主人身份卡（主人定版：主人=账号使用者，全局只有一张卡）：
// 完整主人档案只存空间级 app_state 键 owner_default_partner，
// 是主人资料的唯一真源；角色 doc 不再带主人信息（旧 doc 里的
// legacy maleLead 解析时自动剥离，首次读取由 ensureOwnerPartner
// 迁入全局卡，见下方迁移段）。角色侧只保留称呼 doc.callUser 与
// 关系 doc.relationship 两项，读取时优先于主人卡同名字段。
// 双人场合（支线/空间内聊/旁聊设定包/主动找你/合影生成）统一
// 读 maleLeadLines（主人卡+角色 doc）带上主人，单人场合不硬塞。
// 未填写时是带「待填写」标注的占位（isExample=true），不带任何
// 具体人物设定；支线与合影不使用占位外貌生成、先提示填写。
// 内部类型/字段名 maleLead/maleLeadOut 为历史名保留，避免无谓
// 改名波及备份格式；语义即全局主人身份卡。
export const maleLeadExample = {
  name: "待填写（男主）",
  callName: "待填写",
  age: "待填写",
  heightBuild: "待填写（身高体型）",
  appearance: "待填写（男主真实外貌，合影按此生成）",
  personality: "待填写（男主性格）",
  occupation: "待填写（男主职业/身份）",
  outfit: "待填写（他常穿/当前穿着）",
  likes: "待填写",
  dislikes: "待填写（雷区）",
  relationship: "待填写（他和她的关系）",
  togetherNote: "待填写（双人同场备注）",
  isExample: true,
  gender: "",
  refImageKey: null as string | null,
  refImageCaption: "",
};
export const maleLeadOut = z.object({
  name: z.string().default(maleLeadExample.name),
  callName: z.string().default(maleLeadExample.callName),
  age: z.string().default(maleLeadExample.age),
  heightBuild: z.string().default(maleLeadExample.heightBuild),
  appearance: z.string().default(maleLeadExample.appearance),
  personality: z.string().default(maleLeadExample.personality),
  occupation: z.string().default(maleLeadExample.occupation),
  outfit: z.string().default(maleLeadExample.outfit),
  likes: z.string().default(maleLeadExample.likes),
  dislikes: z.string().default(maleLeadExample.dislikes),
  relationship: z.string().default(maleLeadExample.relationship),
  togetherNote: z.string().default(maleLeadExample.togetherNote),
  isExample: z.boolean().default(true),
  // v1.6.0：重要他人性别显式字段，标签优先读它（主人填真实名字后不再退回男主）
  gender: z.string().default(""),
  refImageKey: z.string().nullable().default(null),
  refImageCaption: z.string().default(""),
});
export type MaleLead = z.infer<typeof maleLeadOut>;

// 代词与重要他人标签：角色代词按档案 gender；重要他人（即主人
// 本人）标签优先读全局主人身份卡 gender，未填时按占位名、再按
// 角色性别反推，兼容旧数据。doc 只取角色侧保留项（称呼/关系/
// 性别），主人资料一律读主人卡。
export type PartnerDocSide = {
  gender?: string; callUser?: string; relationship?: string;
};
export function normalizeGender(gender: string | null | undefined): string {
  if (gender === "女" || gender === "女性") return "female";
  if (gender === "男" || gender === "男性") return "male";
  return gender ?? "";
}
export function pronounOf(gender: string | null | undefined): string {
  const g = normalizeGender(gender);
  return g === "male" ? "他" : g === "female" ? "她" : "TA";
}
export function partnerLabelOf(
  owner: MaleLead | null | undefined,
  doc?: PartnerDocSide | null,
): string {
  const g = owner?.gender;
  if (g === "female") return "女主";
  if (g === "male") return "男主";
  if (g === "custom" || g === "undisclosed") return "重要他人";
  // 已填卡按名字推断；占位名（待填写（男主））不压过角色性别反推
  if (!isPlaceholderPartner(owner) && owner?.name.includes("女主")) return "女主";
  if (!isPlaceholderPartner(owner) && owner?.name.includes("男主")) return "男主";
  if (normalizeGender(doc?.gender) === "male") return "女主";
  if (normalizeGender(doc?.gender) === "female") return "男主";
  if (owner?.name.includes("女主")) return "女主";
  if (owner?.name.includes("男主")) return "男主";
  return "重要他人";
}
export function partnerPronounOf(
  owner: MaleLead | null | undefined,
  doc?: PartnerDocSide | null,
): string {
  const label = partnerLabelOf(owner, doc);
  return label === "女主" ? "她" : label === "男主" ? "他" : "TA";
}

// 主人人设喂给大模型/设定包的统一文本：资料读全局主人身份卡，
// 称呼优先角色 doc.callUser、关系优先角色 doc.relationship；
// 双人场合照此演、照此生成，单人场合不硬塞。主人卡未填写时
// 明说只是占位、不要按占位外貌演。
export function maleLeadLines(
  owner: MaleLead | null | undefined,
  doc?: PartnerDocSide | null,
): string {
  const pron = pronounOf(doc?.gender);
  const label = partnerLabelOf(owner, doc);
  const pPron = partnerPronounOf(owner, doc);
  if (isPlaceholderPartner(owner) || !owner) {
    return [
      `${label}档案还是待填写占位（主人身份卡还没填真实人设）：双人场合不要按占位外貌演、不要生成双人合影；主人问起或要合影时，自然提醒先把主人身份卡填好。`,
      `双人规则：${pron}独处或只是隔屏跟主人聊天时，不要硬把${label}塞进画面或对话。`,
    ].join("\n");
  }
  const m = owner;
  const callName = doc?.callUser || m.callName || m.name;
  const relationship = doc?.relationship || m.relationship;
  return [
    `${label}：${m.name}${m.age ? `，${m.age}` : ""}${m.heightBuild ? `，${m.heightBuild}` : ""}${m.occupation ? `，${m.occupation}` : ""}。${pron}称呼${pPron}「${callName}」。`,
    m.appearance ? `${label}外貌：${m.appearance}` : "",
    m.personality ? `${label}性格：${m.personality}` : "",
    m.outfit ? `${label}常穿/当前穿着：${m.outfit}` : "",
    relationship ? `${pPron}和${pron}的关系：${relationship}` : "",
    m.likes ? `${label}喜欢：${m.likes}` : "",
    m.dislikes ? `${label}雷区：${m.dislikes}` : "",
    m.togetherNote ? `双人同场备注：${m.togetherNote}` : "",
    m.refImageKey
      ? `${label}有参考图（${m.refImageCaption || `${label}参考图`}），双人同框生成时按参考图与上述外貌保持同一张脸。`
      : "",
    `双人规则：场合里两个人同场（支线设定写明${label}在场、主人以${label}身份入戏互动、或明确要合影）时，${pron}和${label}一起出现、一起互动，合影按${label}外貌与穿着生成两个人同框；${pron}独处或只是隔屏跟主人聊天、${label}不在场时，不要硬把${label}塞进画面或对话。`,
  ].filter(Boolean).join("\n");
}

// v1.5.0 深度人格画像（母版 v2.1 七节结构化）：旧档案无此字段时
// 缺省 undefined，零迁移报错；关系阶段只作定性边界，不打分。
export const relationshipStageOut = z.object({
  stage: z.string(), interaction: z.string(), boundary: z.string(),
});
export const sampleDialogOut = z.object({
  scenario: z.string(), user: z.string(), reply: z.string(),
});
export const personaProfileOut = z.object({
  schemaVersion: z.number().default(2),
  cardId: z.string().default(""),
  ageGroup: z.string().default(""),
  relationMode: z.enum(["romantic", "companion"]).default("romantic"),
  nickname: z.array(z.string()).default([]),
  archetype: z.string().default(""),
  mbti: z.string().default(""),
  attachmentStyle: z.string().default(""),
  personaBlock: z.string().default(""),
  emotionModel: z.object({
    happy: z.string().default(""), tired: z.string().default(""),
    sensitive: z.string().default(""), coreNeed: z.string().default(""),
  }).default({ happy: "", tired: "", sensitive: "", coreNeed: "" }),
  speakingGuide: z.object({
    tone: z.string().default(""), punctuation: z.string().default(""),
    rhythm: z.string().default(""), catchphrases: z.string().default(""),
  }).default({ tone: "", punctuation: "", rhythm: "", catchphrases: "" }),
  antiPatterns: z.array(z.string()).default([]),
  relationshipStages: z.array(relationshipStageOut).default([]),
  triggers: z.array(z.string()).default([]),
  comfortGuide: z.array(z.string()).default([]),
  sampleDialogs: z.array(sampleDialogOut).default([]),
  // v1.5.1 P2-3：实例化元数据随画像走，复制/导入的深度卡不丢
  // 身高/生日/主动时段（旧画像无此三字段时缺省 undefined）。
  height: z.string().optional(),
  // v1.6.0 商城特征扩展位：新卡可显式写穿着契合/避开特征
  outfitTraits: z.object({
    fit: z.array(z.string()).default([]),
    avoid: z.array(z.string()).default([]),
  }).optional(),
  birthday: z.string().optional(),
  proactiveHours: z.tuple([z.number(), z.number()]).optional(),
});
export type PersonaProfile = z.infer<typeof personaProfileOut>;

// 深度人格提示词统一渲染（story/gaps 共用）：{ownerAddress} 动态替换
// 为当前称呼；story 约 750–1100 字，proactive 约 350–500 字；
// 无 personaBlock 时返回空串，调用方回退原精简拼接。
export function renderPersonaPrompt(
  doc: {
    callUser?: string; gender?: string; name?: string;
    personaProfile?: PersonaProfile;
  } | null | undefined,
  mode: "story" | "proactive",
): string {
  const p = doc?.personaProfile;
  if (!p?.personaBlock?.trim()) return "";
  const addr = doc?.callUser || "主人";
  const fill = (s: string) => s.split("{ownerAddress}").join(addr);
  const lines: string[] = [`【核心人格内核】\n${fill(p.personaBlock.trim())}`];
  if (p.relationshipStages.length) {
    lines.push(mode === "story"
      ? `【关系定位与阶段边界】${p.relationMode === "companion" ? "知己搭子定位" : "浪漫陪伴定位"}；阶段只作定性指引、不打分：\n${p.relationshipStages.map((s) => `- ${s.stage}：${s.interaction}（边界：${s.boundary}）`).join("\n")}`
      : `【关系定位】${p.relationMode === "companion" ? "知己搭子" : "浪漫陪伴"}，按当前关系阶段的边界自然互动，不打分。`);
  }
  const em = p.emotionModel;
  if (mode === "story" && (em.happy || em.tired || em.sensitive || em.coreNeed)) {
    lines.push(`【情绪触发与相处指南】开心时：${em.happy}；疲惫或委屈时：${em.tired}；在意或介意时：${em.sensitive}；核心心理需求：${em.coreNeed}。`
      + (p.triggers.length ? ` 雷区：${p.triggers.join("；")}。` : "")
      + (p.comfortGuide.length ? ` 有效安抚：${p.comfortGuide.join("；")}。` : ""));
  } else if (mode === "proactive" && p.comfortGuide.length) {
    lines.push(`【相处指南】${p.comfortGuide.join("；")}。语感：${p.speakingGuide.tone}${p.speakingGuide.rhythm ? `；节奏：${p.speakingGuide.rhythm}` : ""}`);
  }
  if (p.antiPatterns.length) {
    lines.push(`【绝对反模式】${p.antiPatterns.join("；")}`);
  }
  if (mode === "story" && p.sampleDialogs.length) {
    lines.push(`【对话语感范例】（学语感不照抄）\n${p.sampleDialogs.slice(0, 2).map((d) => `${d.scenario}——对方：「${fill(d.user)}」${pronounOf(doc?.gender)}：「${fill(d.reply)}」`).join("\n")}`);
  }
  return lines.join("\n");
}

export const characterDocOut = z.object({
  name: z.string(), gender: z.string(), age: z.number(), height: z.string(),
  birthday: z.string(), city: z.string(), timezone: z.string(), role: z.string(),
  callUser: z.string(), personality: z.string(), appearance: z.string(),
  defaultOutfit: z.string(), outfit: z.string(), voice: z.string(),
  speakingStyle: z.string(), likes: z.string(), dislikes: z.string(),
  relationship: z.string(), statusNote: z.string(), location: z.string(),
  mood: z.string(), activity: z.string(), expression: z.string(),
  statusUpdatedAt: z.string(),
  // v1.7.0 时间感知：manual 同 时段覆盖自动推导，跨时段过期
  statusSource: z.string().default(""),
  statusPeriod: z.string().default(""),
  traits: z.array(z.object({ label: z.string(), value: z.number() })),
  proactiveEnabled: z.boolean(), proactiveLevel: z.number(),
  proactiveStartHour: z.number(), proactiveEndHour: z.number(),
  proactiveVoice: z.boolean(), proactiveSelfie: z.boolean(),
  proactiveDailyShare: z.boolean(), proactiveAffection: z.boolean(),
  proactiveNote: z.string(), lastProactiveAt: z.string(), nextProactiveAt: z.string(),
  firstPersonView: z.boolean(), nsfwMode: z.boolean(), autoSync: z.boolean(),
  rules: z.array(z.object({
    id: z.string(), label: z.string(), detail: z.string(), enabled: z.boolean(),
  })),
  // 主人信息不在角色 doc（全局主人身份卡唯一真源）；旧 doc 里的
  // legacy maleLead 解析时自动剥离，迁移见 ensureOwnerPartner。
  personaProfile: personaProfileOut.optional(),
  updatedAt: z.string(),
});

export type Doc = z.infer<typeof characterDocOut>;

// 档案 doc 读取唯一出处（v1.7.2 去重：原 mall.loadDocFor 与
// gaps.loadDoc 两份实现合并到这里，查询口径不再漂移）。
async function queryDoc(ctx: Ctx, characterId: string) {
  const db = ctx.db<typeof schema>();
  const [profile] = await db.select().from(schema.characterProfile)
    .where(and(eq(schema.characterProfile.migrationId, MIGRATION_ID),
      eq(schema.characterProfile.characterId, characterId)));
  if (!profile) return { profile: null, doc: null as Doc | null };
  const parsed = characterDocOut.safeParse(
    safeJsonParse<unknown>(profile.docJson, null));
  return { profile, doc: parsed.success ? parsed.data : null };
}

// 宽容读：无档案/格式异常回 doc=null（商城推荐等只读场景）。
// 一并走 ensureOwnerPartner 触发主人卡 lazy 迁移并回主人卡；
// readonly=true（访客路径）只读不迁、不写库，主人资料不进访客
// 指令、调用方不得把 ownerPartner 透传给访客。
export async function loadDocFor(
  ctx: Ctx, characterId: string, opts?: { readonly?: boolean },
): Promise<{
  doc: Doc | null; name: string;
  ownerPartner: MaleLead | null; ownerFilled: boolean;
}> {
  const { doc } = await queryDoc(ctx, characterId);
  const ownerPartner = await ensureOwnerPartner(ctx, opts);
  return {
    doc, name: doc?.name ?? "角色",
    ownerPartner, ownerFilled: !isPlaceholderPartner(ownerPartner),
  };
}

// 严格读：无档案/格式异常直接报错（写路径，防覆盖坏数据）。
// 写回 doc 前先 ensureOwnerPartner：旧 doc 的 legacy maleLead
// 先迁入全局卡，之后解析剥离/写回不再带主人信息也不丢资料。
export async function loadDoc(ctx: Ctx, characterId?: string): Promise<{
  profileId: number; sourceId: number; doc: Doc; cid: string;
  ownerPartner: MaleLead | null; ownerFilled: boolean;
}> {
  const cid = characterId ?? await activeCharacterId(ctx);
  const { profile, doc } = await queryDoc(ctx, cid);
  if (!profile) throw new Error("角色档案尚未就绪，请先在档案页补齐资料");
  if (!doc) throw new Error("角色档案格式异常，未做任何修改");
  const ownerPartner = await ensureOwnerPartner(ctx);
  return {
    profileId: profile.id, sourceId: profile.sourceId, doc, cid,
    ownerPartner, ownerFilled: !isPlaceholderPartner(ownerPartner),
  };
}



// v2.0.21 统一 docJson 并发写：基于 source_updated_at 乐观锁
// CAS（条件 UPDATE + 复读确认），冲突重试 3 次重新读最新 doc
// 再套 mutator，防并发丢更新。mutator 返回 null 表示无变化。
export async function patchCharacterDoc(
  ctx: Ctx, characterId: string,
  mutator: (doc: Doc) => Partial<Doc> | null,
  opts?: { markStale?: boolean },
): Promise<Doc> {
  const db = ctx.db<typeof schema>();
  await ensureOwnerPartner(ctx);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { profile, doc } = await queryDoc(ctx, characterId);
    if (!profile) throw new Error("角色档案尚未就绪，请先在档案页补齐资料");
    if (!doc) throw new Error("角色档案格式异常，未做任何修改");
    const patch = mutator(doc);
    if (!patch) return doc;
    const now = Math.max(Date.now(), profile.sourceUpdatedAt + 1);
    const next: Doc = { ...doc, ...patch, updatedAt: new Date(now).toISOString() };
    const docJson = JSON.stringify(next);
    const docSha256 = await sha256Hex(docJson);
    // v2.0.23 CAS 不再依赖 UPDATE...RETURNING：条件 UPDATE 后
    // 复读 fresh，比对 docSha256+sourceUpdatedAt 与本次写入一致
    // 才算命中；不一致（CAS 未命中或已被并发写覆盖）重读重试。
    await db.update(schema.characterProfile)
      .set({ docJson, docSha256, sourceUpdatedAt: now })
      .where(and(eq(schema.characterProfile.id, profile.id),
        eq(schema.characterProfile.sourceUpdatedAt, profile.sourceUpdatedAt)));
    const [fresh] = await db.select().from(schema.characterProfile)
      .where(eq(schema.characterProfile.id, profile.id));
    if (!fresh || fresh.docSha256 !== docSha256
      || fresh.sourceUpdatedAt !== now) {
      continue; // CAS 冲突：重读最新 doc 再套 mutator
    }
    // 清单按最新库行向前同步（syncManifestMutable 另有
    // sourceUpdatedAt 向前守卫防乱序回退）
    await syncManifestMutable(ctx, "profile", profile.sourceId, {
      docJson: fresh?.docJson ?? docJson,
      docSha256: fresh?.docSha256 ?? docSha256,
      sourceUpdatedAt: fresh?.sourceUpdatedAt ?? now,
    }, characterId);
    if (opts?.markStale !== false) await markStale(ctx, ["core"]);
    ctx.invalidateQueries();
    return next;
  }
  throw new Error("角色档案同时被多处修改，请稍后再试");
}

export type CharacterDoc = {
  name?: string; location?: string;
  rules?: { id: string; label: string; detail: string; enabled: boolean }[];
};
export function parseDoc(json: string | undefined): CharacterDoc {
  if (!json) return {};
  try { return JSON.parse(json) as CharacterDoc; } catch { return {}; }
}

// ---- 全局主人身份卡（唯一真源）----
// 完整主人档案（内部结构名 MaleLead，历史名）存空间级 app_state
// 键 owner_default_partner，零表迁移；随 Backup v4 appState 导出
// 恢复（fullsnapshot 白名单含此键与迁移标记键、媒体收集含
// refImageKey，crud countBlobRefs 引用计数含此键，删光角色也
// 不误回收主人参考图）。角色 doc 不再存主人信息、不再互相
// 回填/同步；称呼/关系只在读取时优先取角色 doc.callUser /
// doc.relationship。
export const OWNER_PARTNER_KEY = "owner_default_partner";
// legacy 迁移完成标记（v2=逐字段合并口径）：合并过（或扫过无
// 可迁）后不再扫描角色 doc，防主人清字段/删参考图后旧 doc
// 资料复活。标记随备份白名单走；旧备份无此键，恢复时清掉
// 标记、lazy 迁移重新认领旧 doc 的 legacy maleLead（见
// fullsnapshot 恢复段）。
export const OWNER_PARTNER_MIGRATED_KEY = "owner_partner_migrated_v2";
const PLACEHOLDER_RE = /待填写|示例占位/;
export function isPlaceholderPartner(m: MaleLead | null | undefined): boolean {
  if (!m) return true;
  return m.isExample || PLACEHOLDER_RE.test(m.name) || PLACEHOLDER_RE.test(m.appearance)
    || !m.name.trim() || !m.appearance.trim();
}
export async function loadOwnerPartner(ctx: Ctx): Promise<MaleLead | null> {
  const raw = await getState(ctx, OWNER_PARTNER_KEY);
  if (!raw) return null;
  const parsed = maleLeadOut.safeParse(safeJsonParse<unknown>(raw, null));
  return parsed.success ? parsed.data : null;
}
// 显式保存主人卡（主人编辑/传图/删图或迁移落盘）：同批写迁移
// 标记，之后 ensure 不再拿旧 doc 覆盖主人刚改的结果。
async function saveOwnerPartner(ctx: Ctx, partner: MaleLead): Promise<MaleLead> {
  const next = { ...partner, isExample: isPlaceholderPartner(partner) };
  await setStates(ctx, [
    [OWNER_PARTNER_KEY, JSON.stringify(next)],
    [OWNER_PARTNER_MIGRATED_KEY, "1"],
  ]);
  return next;
}
// 迁移时清掉残留占位字段（部分填写不把「待填写」带进主人卡）
function cleanPartnerFields(m: MaleLead): MaleLead {
  const clean = (v: string) => PLACEHOLDER_RE.test(v) ? "" : v;
  return {
    ...m, name: clean(m.name), callName: clean(m.callName),
    age: clean(m.age), heightBuild: clean(m.heightBuild),
    appearance: clean(m.appearance), personality: clean(m.personality),
    occupation: clean(m.occupation), outfit: clean(m.outfit),
    likes: clean(m.likes), dislikes: clean(m.dislikes),
    relationship: clean(m.relationship), togetherNote: clean(m.togetherNote),
    isExample: false,
  };
}

// 逐字段合并 legacy 主人资料进全局卡：全局非空字段保留、为空
// （含占位文案）用 legacy 补；legacy 占位字段先清掉不写入。
// 参考图全局已有则保留全局图（说明只在同图时才用 legacy 的），
// 全局无图才认领 legacy 图与说明。
function mergeLegacyPartner(
  existing: MaleLead | null, legacyRaw: MaleLead,
): MaleLead {
  const legacy = cleanPartnerFields(legacyRaw);
  const base = existing ?? maleLeadExample;
  const pick = (cur: string, leg: string) =>
    cur.trim() && !PLACEHOLDER_RE.test(cur) ? cur : leg;
  const merged: MaleLead = {
    name: pick(base.name, legacy.name),
    callName: pick(base.callName, legacy.callName),
    age: pick(base.age, legacy.age),
    heightBuild: pick(base.heightBuild, legacy.heightBuild),
    appearance: pick(base.appearance, legacy.appearance),
    personality: pick(base.personality, legacy.personality),
    occupation: pick(base.occupation, legacy.occupation),
    outfit: pick(base.outfit, legacy.outfit),
    likes: pick(base.likes, legacy.likes),
    dislikes: pick(base.dislikes, legacy.dislikes),
    relationship: pick(base.relationship, legacy.relationship),
    togetherNote: pick(base.togetherNote, legacy.togetherNote),
    gender: base.gender || legacy.gender,
    refImageKey: base.refImageKey ?? legacy.refImageKey,
    refImageCaption: base.refImageCaption
      || (base.refImageKey && base.refImageKey !== legacy.refImageKey
        ? "" : legacy.refImageCaption),
    isExample: false,
  };
  merged.isExample = isPlaceholderPartner(merged);
  return merged;
}

// 主人卡 lazy 迁移（唯一迁移入口）：未迁过时扫描全部
// character_profile 原始 docJson 的 legacy maleLead（仅此处兼容
// 旧字段），以默认角色（林知遥）那份真实资料为准、没有再取
// 第一份真实资料，逐字段合并进全局卡——全局卡为空/占位整份
// 迁入，全局已填但有空字段也用 legacy 补齐，全局非空不覆盖、
// 不覆盖为空。没有真实资料时退而认领带参考图/部分真实字段的
// 旧 doc（占位字段不写入），不丢图。合并只跑一次（标记），
// 之后主人清字段/删图不被旧 doc 复活；迁完不回写角色 doc，
// 旧字段靠解析剥离自然退役。readonly=true（访客路径）只读
// 不迁：内存合并结果可用，但不写库、不写标记；写路径迁移写
// 失败吞掉不阻断读取，内存结果本轮可用、下次再试。
export async function ensureOwnerPartner(
  ctx: Ctx, opts?: { readonly?: boolean },
): Promise<MaleLead | null> {
  const existing = await loadOwnerPartner(ctx);
  if (await getState(ctx, OWNER_PARTNER_MIGRATED_KEY)) return existing;
  const db = ctx.db<typeof schema>();
  const profiles = await db.select({
    characterId: schema.characterProfile.characterId,
    docJson: schema.characterProfile.docJson,
  }).from(schema.characterProfile)
    .where(eq(schema.characterProfile.migrationId, MIGRATION_ID))
    .orderBy(asc(schema.characterProfile.id));
  let defaultReal: MaleLead | null = null;
  let firstReal: MaleLead | null = null;
  let defaultAny: MaleLead | null = null;
  let firstAny: MaleLead | null = null;
  for (const profile of profiles) {
    // legacy 兼容扫描：旧角色 doc 的 maleLead，仅迁移认领用
    const raw = safeJsonParse<{ maleLead?: unknown } | null>(
      profile.docJson, null);
    if (!raw?.maleLead) continue;
    const parsed = maleLeadOut.safeParse(raw.maleLead);
    if (!parsed.success) continue;
    const isDefault = profile.characterId === "default";
    if (!isPlaceholderPartner(parsed.data)) {
      firstReal ??= parsed.data;
      if (isDefault) defaultReal ??= parsed.data;
    } else {
      const cleaned = cleanPartnerFields(parsed.data);
      const usable = !!cleaned.refImageKey
        || Object.values(cleaned).some(
          (v) => typeof v === "string" && v.trim());
      if (!usable) continue;
      firstAny ??= parsed.data;
      if (isDefault) defaultAny ??= parsed.data;
    }
  }
  const candidate = defaultReal ?? firstReal ?? defaultAny ?? firstAny;
  const merged = candidate ? mergeLegacyPartner(existing, candidate) : existing;
  if (opts?.readonly) return merged;
  try {
    if (merged && JSON.stringify(merged) !== JSON.stringify(existing)) {
      return await saveOwnerPartner(ctx, merged);
    }
    await setState(ctx, OWNER_PARTNER_MIGRATED_KEY, "1");
  } catch { /* 迁移写失败不阻断读取，下次再试 */ }
  return merged;
}

export const roleActions = {
  character_get: defineAction({
    description: "返回角色档案、关联记忆、状态足迹、参考图与全局主人身份卡（ownerPartner/ownerFilled），并只读引用衣橱当前穿着与声音当前声线。",
    request: z.object({}),
    response: z.object({
      doc: characterDocOut.nullable(),
      ownerPartner: maleLeadOut.nullable(),
      ownerFilled: z.boolean(),
      memories: z.array(z.object({
        id: z.number(), sourceId: z.number(), category: z.string(),
        text: z.string(), sourceUpdatedAt: z.number(),
      })),
      history: z.array(z.object({
        id: z.number(), sourceId: z.number(), location: z.string(), mood: z.string(),
        activity: z.string(), outfit: z.string(), note: z.string(),
        sourceCreatedAt: z.number(),
      })),
      refImages: z.array(z.object({
        id: z.number(), sourceId: z.number(), scope: z.string(), kind: z.string(),
        assetKey: z.string().nullable(), caption: z.string(), sourceCreatedAt: z.number(),
      })),
      currentOutfit: z.object({
        id: z.number(), sourceId: z.number(), name: z.string(),
      }).nullable(),
      currentVoice: z.object({
        id: z.number(), sourceId: z.number(), title: z.string(),
        service: z.string(), refId: z.string(),
      }).nullable(),
    }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const [profile] = await db.select().from(schema.characterProfile)
        .where(and(eq(schema.characterProfile.migrationId, MIGRATION_ID),
          eq(schema.characterProfile.characterId, cid)));
      const memories = await db.select().from(schema.characterMemories)
        .where(and(eq(schema.characterMemories.migrationId, MIGRATION_ID),
          eq(schema.characterMemories.characterId, cid)))
        .orderBy(asc(schema.characterMemories.sourceId));
      const history = await db.select().from(schema.characterHistory)
        .where(and(eq(schema.characterHistory.migrationId, MIGRATION_ID),
          eq(schema.characterHistory.characterId, cid)))
        .orderBy(desc(schema.characterHistory.sourceCreatedAt));
      const refs = await db.select().from(schema.characterRefImages)
        .where(and(eq(schema.characterRefImages.migrationId, MIGRATION_ID),
          eq(schema.characterRefImages.characterId, cid)))
        .orderBy(asc(schema.characterRefImages.sourceId));
      const [currentOutfit] = await db.select().from(schema.outfits)
        .where(and(eq(schema.outfits.migrationId, MIGRATION_ID), eq(schema.outfits.characterId, cid), eq(schema.outfits.isCurrent, true)));
      const [currentVoice] = await db.select().from(schema.voices)
        .where(and(eq(schema.voices.migrationId, MIGRATION_ID), eq(schema.voices.characterId, cid), eq(schema.voices.isCurrent, true)));
      let doc: z.infer<typeof characterDocOut> | null = null;
      if (profile) {
        const parsed = characterDocOut.safeParse(safeJsonParse<unknown>(profile.docJson, null));
        doc = parsed.success ? parsed.data : null;
      }
      const ownerPartner = await ensureOwnerPartner(ctx);
      return {
        doc,
        ownerPartner,
        ownerFilled: !isPlaceholderPartner(ownerPartner),
        memories: memories.map((m) => ({
          id: m.id, sourceId: m.sourceId, category: m.category,
          text: m.text, sourceUpdatedAt: m.sourceUpdatedAt,
        })),
        history: history.map((h) => ({
          id: h.id, sourceId: h.sourceId, location: h.location, mood: h.mood,
          activity: h.activity, outfit: h.outfit, note: h.note,
          sourceCreatedAt: h.sourceCreatedAt,
        })),
        refImages: refs.map((r) => ({
          id: r.id, sourceId: r.sourceId, scope: r.scope, kind: r.kind,
          assetKey: r.assetKey, caption: r.caption, sourceCreatedAt: r.sourceCreatedAt,
        })),
        currentOutfit: currentOutfit
          ? { id: currentOutfit.id, sourceId: currentOutfit.sourceId, name: currentOutfit.name }
          : null,
        currentVoice: currentVoice
          ? {
              id: currentVoice.id, sourceId: currentVoice.sourceId,
              title: currentVoice.title, service: currentVoice.service, refId: currentVoice.refId,
            }
          : null,
      };
    },
  }),

  // 首屏唯一请求：封面 + 角色概要（不含规则全文）+ 当前穿着/声线 + 八页签计数。
  // 规则/记忆/足迹/参考图改 character_section 按需分页拉取，首屏不再一次全拉。
  home_summary: defineAction({
    description: "首屏概要（单请求）：相册封面、角色概要（不含规则全文）、全局主人身份卡（ownerPartner/ownerFilled/ownerRefImageUrl）、当前穿着/声线、八页签计数与缩略图齐全标志。",
    request: z.object({}),
    response: z.object({
      doc: characterDocOut.nullable(),
      ownerPartner: maleLeadOut.nullable(),
      ownerFilled: z.boolean(),
      ownerRefImageUrl: z.string().nullable(),
      cover: photoOut.nullable(),
      currentOutfit: z.object({ id: z.number(), name: z.string() }).nullable(),
      currentVoice: z.object({
        id: z.number(), title: z.string(), service: z.string(),
      }).nullable(),
      counts: z.object({
        scenes: z.number(), photos: z.number(), outfits: z.number(),
        stories: z.number(), voices: z.number(), memories: z.number(),
        history: z.number(), refImages: z.number(), rules: z.number(),
        rulesEnabled: z.number(), library: z.number(), clips: z.number(),
        favorites: z.number(), coverCount: z.number(),
      }),
      thumbsComplete: z.boolean(),
      timeState: timeStateOut.nullable(),
      // 首屏合并：角色列表概要 + 主人身份代词，冷启动不再多发请求
      characters: z.array(z.object({
        characterId: z.string(), displayName: z.string(),
        gender: z.string(), isActive: z.boolean(), archived: z.boolean(),
      })),
      owner: z.object({
        ownerGender: z.string(), ownerAddress: z.string(),
        preferredCompanionGender: z.string(), partnerGender: z.string(),
        includePartner: z.boolean(), confirmedAt: z.number().nullable(),
        companionPronoun: z.string(), partnerLabel: z.string(),
        partnerPronoun: z.string(),
      }),
    }),
    async handler(ctx: Ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await cleanupGhostDefault(ctx);
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      // 单 SQL 计数 + 并行查询，首屏概要不串行打十几次库
      const countSql = sql`SELECT
        (SELECT count(*) FROM scenes WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}) AS scenes,
        (SELECT count(*) FROM outfits WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}) AS outfits,
        (SELECT count(*) FROM stories WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}) AS stories,
        (SELECT count(*) FROM voices WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}) AS voices,
        (SELECT count(*) FROM character_memories WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}) AS memories,
        (SELECT count(*) FROM character_history WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}) AS history,
        (SELECT count(*) FROM character_ref_images WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}) AS refImages,
        (SELECT count(*) FROM wardrobe_library WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}) AS library,
        (SELECT count(*) FROM voice_clips WHERE migration_id = ${MIGRATION_ID} AND character_id = ${cid}) AS clips`;
      const [countRows, profileRows, photoRows, outfitRows, voiceRows] =
        await Promise.all([
          db.all<Record<string, number>>(countSql),
          db.select().from(schema.characterProfile)
            .where(and(eq(schema.characterProfile.migrationId, MIGRATION_ID),
              eq(schema.characterProfile.characterId, cid))),
          db.select().from(schema.photos)
            .where(and(eq(schema.photos.migrationId, MIGRATION_ID), eq(schema.photos.characterId, cid), eq(schema.photos.trashed, 0)))
            .orderBy(asc(schema.photos.sourceId)),
          db.select().from(schema.outfits)
            .where(and(eq(schema.outfits.migrationId, MIGRATION_ID), eq(schema.outfits.characterId, cid), eq(schema.outfits.isCurrent, true))),
          db.select().from(schema.voices)
            .where(and(eq(schema.voices.migrationId, MIGRATION_ID), eq(schema.voices.characterId, cid), eq(schema.voices.isCurrent, true))),
        ]);
      const c = countRows[0] ?? {};
      const profile = profileRows[0];
      const currentOutfit = outfitRows[0];
      const currentVoice = voiceRows[0];
      let doc: z.infer<typeof characterDocOut> | null = null;
      let rulesTotal = 0;
      let rulesEnabled = 0;
      if (profile) {
        const parsed = characterDocOut.safeParse(safeJsonParse<unknown>(profile.docJson, null));
        if (parsed.success) {
          rulesTotal = parsed.data.rules.length;
          rulesEnabled = parsed.data.rules.filter((r) => r.enabled).length;
          doc = {
            ...parsed.data, rules: [],
            ...(parsed.data.personaProfile
              ? { personaProfile: { ...parsed.data.personaProfile, sampleDialogs: [] } }
              : {}),
          };
        }
      }
      const coverRow = photoRows.find((r) => r.isCover) ?? photoRows[0];
      const [charRows, ownerRows, ownerPartner] = await Promise.all([
        db.select().from(schema.characters).orderBy(asc(schema.characters.id)),
        db.select().from(schema.ownerProfile).where(eq(schema.ownerProfile.id, 1)),
        ensureOwnerPartner(ctx),
      ]);
      const owner = ownerRows[0];
      const preferred = owner?.preferredCompanionGender ?? "undisclosed";
      const partner = owner?.partnerGender ?? "undisclosed";
      return {
        characters: charRows.map((r) => ({
          characterId: r.characterId,
          displayName: r.displayName || (r.characterId === cid ? doc?.name ?? "当前角色" : "角色"),
          gender: r.gender, isActive: r.isActive, archived: r.archived,
        })),
        owner: {
          ownerGender: owner?.ownerGender ?? "undisclosed",
          ownerAddress: owner?.ownerAddress ?? "主人",
          preferredCompanionGender: preferred, partnerGender: partner,
          includePartner: owner?.includePartner ?? true,
          confirmedAt: owner?.confirmedAt ?? null,
          companionPronoun: preferred === "male" ? "他" : preferred === "female" ? "她" : "TA",
          partnerLabel: partner === "female" ? "女主" : partner === "male" ? "男主" : "重要他人",
          partnerPronoun: partner === "female" ? "她" : partner === "male" ? "他" : "TA",
        },
        doc,
        ownerPartner,
        ownerFilled: !isPlaceholderPartner(ownerPartner),
        ownerRefImageUrl: ownerPartner?.refImageKey
          ? await ctx.blobs.getUrl(ownerPartner.refImageKey).catch(() => null)
          : null,
        cover: coverRow ? await photoToOut(ctx, coverRow) : null,
        currentOutfit: currentOutfit
          ? { id: currentOutfit.id, name: currentOutfit.name } : null,
        currentVoice: currentVoice
          ? { id: currentVoice.id, title: currentVoice.title, service: currentVoice.service }
          : null,
        counts: {
          scenes: Number(c.scenes ?? 0),
          photos: photoRows.length,
          outfits: Number(c.outfits ?? 0),
          stories: Number(c.stories ?? 0),
          voices: Number(c.voices ?? 0),
          memories: Number(c.memories ?? 0),
          history: Number(c.history ?? 0),
          refImages: Number(c.refImages ?? 0),
          rules: rulesTotal,
          rulesEnabled,
          library: Number(c.library ?? 0),
          clips: Number(c.clips ?? 0),
          favorites: photoRows.filter((r) => r.isFavorite).length,
          coverCount: photoRows.filter((r) => r.isCover).length,
        },
        thumbsComplete: photoRows.filter((r) => r.mediaType !== "video").every((r) => !!r.thumbBlobKey && ((r.thumbWidth ?? 0) >= 480 || r.thumbBlobKey.endsWith("-480.jpg"))),
        timeState: doc ? deriveTimeState(doc) : null,
      };
    },
  }),

  // 角色面板分层内容按需分页：规则/记忆/足迹/参考图展开时才拉。
  character_section: defineAction({
    description: "按需分页返回角色面板分层内容（附加规则/关联记忆/状态足迹/参考图），展开折叠区时才请求。",
    request: z.object({
      section: z.enum(["rules", "memories", "history", "refs"]),
      offset: z.number().int().min(0).default(0),
      // v2.0.22 上限 50→200：规则可达 60 条、记忆/足迹/参考图
      // 超 50 条点「显示更多」不再撞校验报错（前端另按 offset 分页累加）
      limit: z.number().int().min(1).max(200).default(10),
    }),
    response: z.object({
      total: z.number(), offset: z.number(), limit: z.number(),
      rules: z.array(z.object({
        id: z.string(), label: z.string(), detail: z.string(), enabled: z.boolean(),
      })),
      memories: z.array(z.object({
        id: z.number(), category: z.string(), text: z.string(),
      })),
      history: z.array(z.object({
        id: z.number(), location: z.string(), mood: z.string(),
        activity: z.string(), outfit: z.string(), note: z.string(),
        sourceCreatedAt: z.number(),
      })),
      refs: z.array(z.object({
        id: z.number(), scope: z.string(), kind: z.string(),
        assetKey: z.string().nullable(), caption: z.string(),
        imageUrl: z.string().nullable(), thumbUrl: z.string().nullable(),
      })),
    }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const empty = { rules: [], memories: [], history: [], refs: [] };
      const page = <T,>(rows: T[]) => rows.slice(args.offset, args.offset + args.limit);
      if (args.section === "rules") {
        const [profile] = await db.select().from(schema.characterProfile)
          .where(and(eq(schema.characterProfile.migrationId, MIGRATION_ID),
            eq(schema.characterProfile.characterId, cid)));
        const parsed = profile
          ? characterDocOut.safeParse(safeJsonParse<unknown>(profile.docJson, null)) : null;
        const rules = parsed?.success ? parsed.data.rules : [];
        return {
          ...empty, total: rules.length, offset: args.offset, limit: args.limit,
          rules: page(rules),
        };
      }
      if (args.section === "memories") {
        const where = and(eq(schema.characterMemories.migrationId, MIGRATION_ID),
          eq(schema.characterMemories.characterId, cid));
        const [c] = await db.select({ n: sql<number>`count(*)` })
          .from(schema.characterMemories).where(where);
        const rows = await db.select().from(schema.characterMemories).where(where)
          .orderBy(asc(schema.characterMemories.sourceId))
          .limit(args.limit).offset(args.offset);
        return {
          ...empty, total: Number(c?.n ?? 0), offset: args.offset, limit: args.limit,
          memories: rows.map((m) => ({ id: m.id, category: m.category, text: m.text })),
        };
      }
      if (args.section === "history") {
        const where = and(eq(schema.characterHistory.migrationId, MIGRATION_ID),
          eq(schema.characterHistory.characterId, cid));
        const [c] = await db.select({ n: sql<number>`count(*)` })
          .from(schema.characterHistory).where(where);
        const rows = await db.select().from(schema.characterHistory).where(where)
          .orderBy(desc(schema.characterHistory.sourceCreatedAt))
          .limit(args.limit).offset(args.offset);
        return {
          ...empty, total: Number(c?.n ?? 0), offset: args.offset, limit: args.limit,
          history: rows.map((h) => ({
            id: h.id, location: h.location, mood: h.mood, activity: h.activity,
            outfit: h.outfit, note: h.note, sourceCreatedAt: h.sourceCreatedAt,
          })),
        };
      }
      const where = and(eq(schema.characterRefImages.migrationId, MIGRATION_ID),
        eq(schema.characterRefImages.characterId, cid));
      const [c] = await db.select({ n: sql<number>`count(*)` })
        .from(schema.characterRefImages).where(where);
      const rows = await db.select().from(schema.characterRefImages).where(where)
        .orderBy(asc(schema.characterRefImages.sourceId))
        .limit(args.limit).offset(args.offset);
      return {
        ...empty, total: Number(c?.n ?? 0), offset: args.offset, limit: args.limit,
        refs: await Promise.all(rows.map(async (r) => ({
          id: r.id, scope: r.scope, kind: r.kind, assetKey: r.assetKey,
          caption: r.caption,
          imageUrl: r.blobKey ? await ctx.blobs.getUrl(r.blobKey).catch(() => null) : null,
          thumbUrl: r.thumbBlobKey ? await ctx.blobs.getUrl(r.thumbBlobKey).catch(() => null) : null,
        }))),
      };
    },
  }),

  // 主人自改角色资料与开关：只更新白名单字段，合并进现有 doc，
  // 规则/记忆/足迹/当前穿着声线/状态字段一律不动；同步清单并标旧核对过期。
  character_update_settings: defineAction({
    description: "主人修改角色核心资料（姓名/身份/城市/性格/关系/喜好/说话方式/称呼/常服等；称呼 callUser 与关系 relationship 是角色侧保留项）与开关（主动找你/程度/时段/NSFW/一人称/自动联动/主动语音自拍等），保存到角色档案并同步清单。主人资料不在角色档案，改主人身份卡走 owner_partner_set。",
    request: z.object({
      // 角色资料
      name: z.string().trim().min(1, "姓名不能为空").max(40).optional(),
      gender: z.enum(["female", "male", "custom", "undisclosed"]).optional(),
      role: z.string().trim().min(1, "身份不能为空").max(60).optional(),
      city: z.string().trim().min(1, "城市不能为空").max(40).optional(),
      age: z.number().int().min(1, "年龄不对").max(150, "年龄不对").optional(),
      height: z.string().trim().min(1, "身高不能为空").max(30).optional(),
      callUser: z.string().trim().min(1, "称呼不能为空").max(40).optional(),
      personality: z.string().trim().min(1, "性格不能为空").max(200).optional(),
      appearance: z.string().trim().min(1, "外貌不能为空").max(500).optional(),
      relationship: z.string().trim().min(1, "关系不能为空").max(200).optional(),
      speakingStyle: z.string().trim().min(1, "说话方式不能为空").max(300).optional(),
      likes: z.string().trim().min(1, "喜欢不能为空").max(300).optional(),
      dislikes: z.string().trim().min(1, "不喜欢不能为空").max(300).optional(),
      defaultOutfit: z.string().trim().min(1, "常服不能为空").max(200).optional(),
      // 开关与主动找你
      proactiveEnabled: z.boolean().optional(),
      proactiveLevel: z.number().int().min(0, "程度要在 0–100 之间").max(100, "程度要在 0–100 之间").optional(),
      proactiveStartHour: z.number().int().min(0).max(23).optional(),
      proactiveEndHour: z.number().int().min(0).max(23).optional(),
      proactiveVoice: z.boolean().optional(),
      proactiveSelfie: z.boolean().optional(),
      proactiveDailyShare: z.boolean().optional(),
      proactiveAffection: z.boolean().optional(),
      proactiveNote: z.string().trim().max(500).optional(),
      firstPersonView: z.boolean().optional(),
      nsfwMode: z.boolean().optional(),
      autoSync: z.boolean().optional(),
      // 她此刻状态
      location: z.string().trim().min(1, "位置不能为空").max(60).optional(),
      mood: z.string().trim().min(1, "心情不能为空").max(60).optional(),
      expression: z.string().trim().max(60).optional(),
      activity: z.string().trim().max(300).optional(),
      statusNote: z.string().trim().max(300).optional(),
      // 性格条与附加规则（整表保存，逐条开关/编辑/增删都走这里）
      traits: z.array(z.object({
        label: z.string().trim().min(1, "性格条名称不能为空").max(20),
        value: z.number().int().min(0).max(100),
      })).max(12).optional(),
      rules: z.array(z.object({
        id: z.string().min(1).max(64),
        label: z.string().trim().min(1, "规则名称不能为空").max(80),
        detail: z.string().trim().max(500),
        enabled: z.boolean(),
      })).max(60).optional(),
      // 深度人格内核微调（只改 personaBlock，其余画像原样保留）
      personaBlock: z.string().trim().min(1, "人格内核不能为空").max(2000).optional(),
    }),
    response: z.object({ doc: characterDocOut }),
    async handler(ctx: Ctx, args): Promise<{ doc: z.infer<typeof characterDocOut> }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      // 只合并白名单字段（args 已由 schema 限定），其余 doc 字段原样保留；
      // patchCharacterDoc CAS 写回（先迁 legacy 主人资料进全局卡）
      const { personaBlock, ...rest } = args;
      const patch = Object.fromEntries(
        Object.entries(rest).filter(([, v]) => v !== undefined),
      ) as Partial<Doc>;
      const statusTouched = ["location", "mood", "expression", "activity", "statusNote"]
        .some((k) => (args as Record<string, unknown>)[k] !== undefined);
      const nextDoc = await patchCharacterDoc(ctx, cid, (current) => {
        if (personaBlock && !current.personaProfile) {
          throw new Error("当前角色没有深度人格档案，不能只写人格内核");
        }
        const merged = { ...current, ...patch };
        if (merged.proactiveStartHour >= merged.proactiveEndHour) {
          throw new Error("主动时段不对：开始时间要早于结束时间（暂不支持跨夜）");
        }
        return {
          ...patch,
          ...(statusTouched ? {
            statusSource: "manual",
            statusPeriod: periodKeyOf(Date.now(), current.timezone || "Asia/Shanghai"),
            statusUpdatedAt: new Date().toISOString(),
          } : {}),
          ...(personaBlock && current.personaProfile
            ? { personaProfile: { ...current.personaProfile, personaBlock } }
            : {}),
        };
      });
      // 改名/改性别双向同步 characters 实例行（v1.6.2）
      if (args.name || args.gender) {
        await db.update(schema.characters).set({
          ...(args.name ? { displayName: args.name } : {}),
          ...(args.gender ? { gender: args.gender } : {}),
          updatedAt: Date.now(),
        }).where(eq(schema.characters.characterId, cid));
      }
      return { doc: nextDoc };
    },
  }),

  // ---- 全局主人身份卡（唯一入口，全角色共用）----
  owner_partner_get: defineAction({
    description: "读取全局主人身份卡完整档案（姓名/年龄/身高体型/外貌/性格/职业/常穿/喜好/雷区/同场备注+参考图），读取时触发旧角色 doc 主人资料 lazy 迁移；filled=false 表示还没填写。",
    request: z.object({}),
    response: z.object({
      partner: maleLeadOut.nullable(), filled: z.boolean(),
      refImageUrl: z.string().nullable(),
    }),
    async handler(ctx: Ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const partner = await ensureOwnerPartner(ctx);
      return {
        partner, filled: !isPlaceholderPartner(partner),
        refImageUrl: partner?.refImageKey
          ? await ctx.blobs.getUrl(partner.refImageKey).catch(() => null)
          : null,
      };
    },
  }),
  owner_partner_set: defineAction({
    description: "保存全局主人身份卡完整档案（参考图走 owner_partner_ref_upload/delete，不在这里传）；全角色共用这一张卡，保存即全角色生效，不再逐角色同步。",
    request: z.object({
      name: z.string().trim().min(1, "主人名字不能为空").max(40),
      callName: z.string().trim().max(40).default(""),
      age: z.string().trim().max(30).default(""),
      heightBuild: z.string().trim().max(120).default(""),
      appearance: z.string().trim().max(500).default(""),
      personality: z.string().trim().max(300).default(""),
      occupation: z.string().trim().max(120).default(""),
      outfit: z.string().trim().max(200).default(""),
      likes: z.string().trim().max(300).default(""),
      dislikes: z.string().trim().max(300).default(""),
      relationship: z.string().trim().max(200).default(""),
      togetherNote: z.string().trim().max(300).default(""),
      gender: z.enum(["female", "male", "custom", "undisclosed"]).optional(),
    }),
    response: z.object({ partner: maleLeadOut, filled: z.boolean() }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const existing = await ensureOwnerPartner(ctx);
      const partner = await saveOwnerPartner(ctx, {
        ...(existing ?? maleLeadExample),
        ...args,
        gender: args.gender ?? existing?.gender ?? "",
        refImageKey: existing?.refImageKey ?? null,
        refImageCaption: existing?.refImageCaption ?? "",
        isExample: false,
      });
      ctx.invalidateQueries();
      return { partner, filled: !isPlaceholderPartner(partner) };
    },
  }),
  owner_partner_ref_upload: defineAction({
    description: "上传或替换全局主人身份卡参考图；全角色共用，不用每个角色重复传图。",
    request: z.object({
      caption: z.string().trim().max(120).default(""),
      image: imageInput,
    }),
    response: z.object({
      partner: maleLeadOut, filled: z.boolean(),
      refImageUrl: z.string().nullable(),
    }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const up = await uploadImage(ctx, "owner-refs", args.image);
      const existing = await ensureOwnerPartner(ctx);
      const partner = await saveOwnerPartner(ctx, {
        ...(existing ?? maleLeadExample),
        refImageKey: up.key,
        refImageCaption: args.caption || "主人参考图",
      });
      ctx.invalidateQueries();
      return {
        partner, filled: !isPlaceholderPartner(partner),
        refImageUrl: await ctx.blobs.getUrl(up.key).catch(() => null),
      };
    },
  }),
  owner_partner_ref_delete: defineAction({
    description: "删除全局主人身份卡参考图引用（图片 blob 保留可恢复）。",
    request: z.object({}),
    response: z.object({ partner: maleLeadOut, filled: z.boolean() }),
    async handler(ctx: Ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const existing = await ensureOwnerPartner(ctx);
      const partner = await saveOwnerPartner(ctx, {
        ...(existing ?? maleLeadExample),
        refImageKey: null, refImageCaption: "",
      });
      ctx.invalidateQueries();
      return { partner, filled: !isPlaceholderPartner(partner) };
    },
  }),
};
