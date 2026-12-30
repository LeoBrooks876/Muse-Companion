import { defineAction, z, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import * as schema from "./schema";
import { MIGRATION_ID, generateMediaFriendly, getState, markStale, safeJsonParse, scopedStateKey, setState, activeCharacterId } from "./shared";
import { syncManifestMutable } from "./manifest";
import { parseTags } from "./wardrobe";
import {
  characterDocOut, ensureOwnerPartner, isPlaceholderPartner,
  maleLeadLines, parseDoc, partnerLabelOf, partnerPronounOf,
  pronounOf, renderPersonaPrompt, type MaleLead,
} from "./role";
import { loadVoiceJob, startVoiceJob, voiceReplyEnabled } from "./voice";
import { insertRow, registerManifestMedia } from "./crud";
import { ensureThumbnails, thumbPrivileged } from "./thumbs";
import { currentOutfitLine, mallRecommendLines } from "./mall";
import { deriveTimeState, timeStateLines } from "./timeaware";
import { buildStoryPhotoPrompt } from "./image-prompt";

// 故事支线两个入口并存（主人定）：
// 1) 开启支线·另开旁聊：专属私密旁聊，去掉全局设定、只带这条支线
//    设定和角色本身，由主人自己的 Muse（主聊大脑）亲自聊并主动
//    开场打招呼。空间无法直接建旁聊：story_branch_open 备好设定包
//    记 pending；每分钟定时只发现 pending 并报告项目窗口（定时 worker
//    无建旁聊能力、不取单锁单），主代理取包建旁聊发开场再回报；
//    界面如实显示等待主代理开/已开好/没开成，不假装定时能建旁聊。
// 2) 空间内聊：就在空间里聊，由空间内大模型按角色档案+记忆+规则+
//    支线设定回复（界面明说这是空间内聊）；记进行状态往前推、
//    防复读、只有明确要新照片才真生成发图、语音开关开时附语音条。

export const storyOut = z.object({
  id: z.number(), sourceId: z.number(), title: z.string(), scene: z.string(),
  time: z.string(), outfit: z.string(), mood: z.string(), setting: z.string(),
  opening: z.string(), preferences: z.string(), tags: z.array(z.string()),
  status: z.string(), isFavorite: z.boolean(), openCount: z.number(),
  lastOpenedAt: z.string().nullable(), sideChatTitle: z.string().nullable(),
  sourceCreatedAt: z.number(),
});

type StoryRow = typeof schema.stories.$inferSelect;
function storyToOut(r: StoryRow): z.infer<typeof storyOut> {
  return {
    id: r.id, sourceId: r.sourceId, title: r.title, scene: r.scene, time: r.time,
    outfit: r.outfit, mood: r.mood, setting: r.setting, opening: r.opening,
    preferences: r.preferences, tags: parseTags(r.tagsJson), status: r.status,
    isFavorite: r.isFavorite, openCount: r.openCount, lastOpenedAt: r.lastOpenedAt,
    sideChatTitle: r.sideChatTitle, sourceCreatedAt: r.sourceCreatedAt,
  };
}

// 支线旁聊状态存 app_state（旧 pilot_state 兼容读）（不进迁移清单）：pending 等主聊建旁聊回报，
// opened 已开好（带旁聊标题/ID），failed 没开成（带原因，可重试）。
const branchOut = z.object({
  status: z.enum(["none", "pending", "opened", "failed"]),
  sideChatTitle: z.string().nullable(),
  chatId: z.string().nullable(),
  requestedAt: z.number().nullable(),
  openedAt: z.number().nullable(),
  error: z.string().nullable(),
  // 超时可见（v1.3.0）：pending 已等待秒数；超过 3 分钟未开成标
  // timedOut，界面提示自动检查可能没在运行并给重试/空间内聊入口。
  waitingSec: z.number().nullable().default(null),
  timedOut: z.boolean().default(false),
});
type BranchState = z.infer<typeof branchOut>;
const NO_BRANCH: BranchState = {
  status: "none", sideChatTitle: null, chatId: null,
  requestedAt: null, openedAt: null, error: null,
  waitingSec: null, timedOut: false,
};
export const BRANCH_TIMEOUT_MS = 3 * 60 * 1000;
function withWait(branch: BranchState): BranchState {
  if (branch.status !== "pending" || !branch.requestedAt) {
    return { ...branch, waitingSec: null, timedOut: false };
  }
  const waited = Date.now() - branch.requestedAt;
  return {
    ...branch,
    waitingSec: Math.max(0, Math.floor(waited / 1000)),
    timedOut: waited > BRANCH_TIMEOUT_MS,
  };
}

// 支线运行态键按支线所属角色 scoped，跨角色不串 pending/对话/状态；
// 非 default 角色不回读无前缀键（那是 default 的状态，v1.6.1 P0-4）。
async function storyCid(ctx: Ctx, storyId: number): Promise<string> {
  const [row] = await ctx.db<typeof schema>().select()
    .from(schema.stories).where(eq(schema.stories.id, storyId));
  return row?.characterId ?? await activeCharacterId(ctx);
}
// 归属校验：界面接口只认当前角色自己的支线（v1.6.1 P0-6）
async function assertStoryOwner(ctx: Ctx, storyId: number) {
  const cid = await activeCharacterId(ctx);
  const [row] = await ctx.db<typeof schema>().select()
    .from(schema.stories)
    .where(and(eq(schema.stories.id, storyId),
      eq(schema.stories.characterId, cid)));
  if (!row) throw new Error("故事不存在（或不属于当前角色）");
  return row;
}
async function getStoryState(ctx: Ctx, storyId: number, kind: string) {
  const cid = await storyCid(ctx, storyId);
  return await getState(ctx, scopedStateKey(cid, `${kind}:${storyId}`));
}
async function setStoryState(ctx: Ctx, storyId: number, kind: string, value: string) {
  const cid = await storyCid(ctx, storyId);
  await setState(ctx, scopedStateKey(cid, `${kind}:${storyId}`), value);
}
async function loadBranch(ctx: Ctx, storyId: number): Promise<BranchState> {
  const raw = await getStoryState(ctx, storyId, "story_branch");
  if (!raw) return NO_BRANCH;
  try {
    const p = branchOut.safeParse(JSON.parse(raw) as unknown);
    return p.success ? withWait(p.data) : NO_BRANCH;
  } catch { return NO_BRANCH; }
}
async function saveBranch(ctx: Ctx, storyId: number, branch: BranchState) {
  await setStoryState(ctx, storyId, "story_branch", JSON.stringify(branch));
}

// ---- 空间内聊：对话与进行状态存 app_state（旧 pilot_state 兼容读），不进迁移清单 ----
type ChatMsg = {
  id: string; role: "user" | "her"; text: string; at: number;
  replyTo?: string; // v2.0.21 her 回复对应的 clientMsgId（幂等短路）
  photoId?: number; photoKey?: string; photoError?: string;
  voiceJobId?: string; clipId?: number; voiceError?: string;
};
type StoryState = {
  location: string; time: string; outfit: string; mood: string;
  activity: string; progress: string; pending: string;
  // 双人场合：主人是否同场、穿什么（字段名历史保留；旧状态没有
  // 这两项时按单人）
  withMaleLead?: boolean; maleOutfit?: string;
};

const chatMsgOut = z.object({
  id: z.string(), role: z.enum(["user", "her"]), text: z.string(), at: z.number(),
  imageUrl: z.string().nullable(), photoId: z.number().nullable(),
  photoError: z.string().nullable(), audioUrl: z.string().nullable(),
  voicePending: z.boolean(), voiceError: z.string().nullable(),
});

async function loadChat(ctx: Ctx, storyId: number): Promise<ChatMsg[]> {
  const raw = await getStoryState(ctx, storyId, "story_chat");
  if (!raw) return [];
  try {
    const p = JSON.parse(raw) as unknown;
    return Array.isArray(p) ? p as ChatMsg[] : [];
  } catch { return []; }
}
async function saveChat(ctx: Ctx, storyId: number, msgs: ChatMsg[]) {
  await setStoryState(ctx, storyId, "story_chat", JSON.stringify(msgs.slice(-200)));
}
async function loadStoryState(ctx: Ctx, storyId: number): Promise<StoryState | null> {
  const raw = await getStoryState(ctx, storyId, "story_state");
  if (!raw) return null;
  try { return JSON.parse(raw) as StoryState; } catch { return null; }
}

async function chatToOut(ctx: Ctx, msgs: ChatMsg[]) {
  const db = ctx.db<typeof schema>();
  const clipIds = [...new Set(msgs.map((m) => m.clipId).filter((x): x is number => !!x))];
  const clips = clipIds.length
    ? await db.select().from(schema.voiceClips)
      .where(inArray(schema.voiceClips.id, clipIds)) : [];
  const clipById = new Map(clips.map((c) => [c.id, c]));
  return Promise.all(msgs.map(async (m) => {
    let audioUrl: string | null = null;
    if (m.voiceJobId && !m.clipId && !m.voiceError) {
      const job = await loadVoiceJob(ctx, m.voiceJobId).catch(() => null);
      if (job?.status === "done" && job.clipId) m.clipId = job.clipId;
      else if (job?.status === "failed") m.voiceError = job.error || "语音生成失败";
      if (m.clipId && !clipById.has(m.clipId)) {
        const [c] = await db.select().from(schema.voiceClips)
          .where(eq(schema.voiceClips.id, m.clipId));
        if (c) clipById.set(c.id, c);
      }
    }
    const clip = m.clipId ? clipById.get(m.clipId) : undefined;
    if (clip?.blobKey) audioUrl = await ctx.blobs.getUrl(clip.blobKey).catch(() => null);
    return {
      id: m.id, role: m.role, text: m.text, at: m.at,
      imageUrl: m.photoKey
        ? await ctx.blobs.getUrl(m.photoKey).catch(() => null) : null,
      photoId: m.photoId ?? null,
      photoError: m.photoError ?? null,
      audioUrl,
      voicePending: !!m.voiceJobId && !m.clipId && !m.voiceError,
      voiceError: m.voiceError ?? null,
    };
  }));
}

async function loadCharacter(ctx: Ctx, cid?: string) {
  const db = ctx.db<typeof schema>();
  const characterId = cid ?? await activeCharacterId(ctx);
  const [profile] = await db.select().from(schema.characterProfile)
    .where(and(eq(schema.characterProfile.migrationId, MIGRATION_ID),
      eq(schema.characterProfile.characterId, characterId)));
  const parsed = profile
    ? characterDocOut.safeParse(safeJsonParse<unknown>(profile.docJson, null)) : null;
  const doc = parsed?.success ? parsed.data : null;
  const memories = await db.select().from(schema.characterMemories)
    .where(and(eq(schema.characterMemories.migrationId, MIGRATION_ID),
      eq(schema.characterMemories.characterId, characterId)))
    .orderBy(asc(schema.characterMemories.sourceId));
  // 主人资料读全局主人身份卡（触发 lazy 迁移），不读角色 doc
  const ownerPartner = await ensureOwnerPartner(ctx);
  return {
    doc, memories, ownerPartner,
    name: doc?.name ?? parseDoc(profile?.docJson).name ?? "角色",
  };
}

function characterLines(
  doc: z.infer<typeof characterDocOut> | null, name: string,
  ownerPartner: MaleLead | null,
): string {
  if (!doc) return `名字：${name}（档案未导入，按支线设定演）。`;
  return [
    `名字：${doc.name}，${doc.age}岁，${doc.height}，在${doc.city}，${doc.role}。`,
    `性格：${doc.personality}`,
    `说话方式：${doc.speakingStyle}`,
    `外貌：${doc.appearance}`,
    `喜欢：${doc.likes}；不喜欢：${doc.dislikes}`,
    `和主人的关系：${doc.relationship}。称呼对方为「${doc.callUser || "主人"}」。`,
    renderPersonaPrompt(doc, "story"),
    doc.traits.length
      ? `性格刻度：${doc.traits.map((t) => `${t.label}${t.value}`).join("、")}` : "",
    doc.rules.some((r) => r.enabled)
      ? `必须遵守的规则：\n${doc.rules.filter((r) => r.enabled)
          .map((r) => `- ${r.label}：${r.detail}`).join("\n")}` : "",
    doc.nsfwMode ? "亲密模式：开。" : "亲密模式：关。",
    doc.personaProfile?.relationMode === "companion"
      && isPlaceholderPartner(ownerPartner)
      ? "重要他人档案待填写：知己定位下不按占位演双人场合、不生成双人合影。"
      : `【${partnerLabelOf(ownerPartner, doc)}（双人场合）】\n${maleLeadLines(ownerPartner, doc)}`,
  ].filter(Boolean).join("\n");
}

// 真生成一张照片并收进相册：视角按情景定，地点/时间光线/穿着与
// 当前进行状态逐项对齐；失败抛错由调用方明说，绝不文字冒充发图。
async function generateStoryPhoto(
  ctx: Ctx, story: StoryRow,
  doc: z.infer<typeof characterDocOut> | null,
  ownerPartner: MaleLead | null,
  state: StoryState | null, view: "selfie" | "full" | "scene" | "together",
): Promise<{ photoId: number; photoKey: string }> {
  // 主人身份卡还是待填写占位时不生成双人合影（不用占位外貌冒充真人）
  const label = partnerLabelOf(ownerPartner, doc);
  if (view === "together" && isPlaceholderPartner(ownerPartner)) {
    throw new Error(`${label}资料还是待填写占位，先把主人身份卡填好，再发双人合影`);
  }
  const together = view === "together";
  const m = ownerPartner;
  // v1.6.0 全链路穿着一致：优先当前穿着完整描述，不退回默认常服
  const currentLine = await currentOutfitLine(ctx, story.characterId);
  const ts = deriveTimeState(doc);
  // v1.7.0 支线设定/进行状态时间优先；都没有才用真实时段光线
  const storyTime = state?.time || story.time;
  const outfitText = state?.outfit
    || (currentLine ? currentLine.replace(/^当前穿着/, "") : "")
    || story.outfit || doc?.defaultOutfit || "日常衣服";
  const prompt = buildStoryPhotoPrompt({
    subject: doc ? { gender: doc.gender, age: doc.age, height: doc.height, appearance: doc.appearance } : undefined,
    outfit: outfitText,
    together,
    partner: together && m ? {
      label, gender: m.gender, age: m.age, heightBuild: m.heightBuild,
      appearance: m.appearance, outfit: state?.maleOutfit || m.outfit || "日常衣服",
      hasRef: Boolean(m.refImageKey), togetherNote: m.togetherNote,
    } : undefined,
    scene: state?.location || story.scene || ts.location,
    time: storyTime || `${ts.periodLabel} ${ts.localTime}，${ts.lighting}`,
    mood: state?.mood || story.mood || "",
    activity: state?.activity,
    view,
  });
  const media = await generateMediaFriendly(ctx, prompt, {
    orientation: "portrait",
    key: `album/story-${story.id}-${Date.now().toString(36)}.jpg`,
  });
  const head = await ctx.blobs.head(media.blobKey).catch(() => null);
  // v2.0.21 按支线所属角色作用域登记清单（不再硬编码 default）
  await registerManifestMedia(
    ctx, story.characterId, media.blobKey, head?.etag ?? null, media.contentType);
  const inserted = await insertRow(ctx, "photos", {
    sourcePhotoKey: `story-${story.id}-${Date.now()}`,
    title: together
      ? `支线《${story.title}》的双人合影`
      : `支线《${story.title}》的照片`,
    note: `空间内聊支线《${story.title}》${together ? "· 双人合影" : ""} · ${state?.location || story.scene} · ${state?.outfit || story.outfit}${together && m ? ` · ${label}${m.name}穿${state?.maleOutfit || m.outfit}` : ""}`,
    category: "daily", mediaType: "photo", mimeType: media.contentType,
    blobKey: media.blobKey, blobSha256: head?.etag ?? null,
    trashed: 0, isFavorite: false, isCover: false,
    sourceCreatedAt: Date.now(),
  }, story.characterId);
  await ensureThumbnails(ctx, story.characterId).catch(() => { /* 缩略图首启补齐兜底 */ });
  await markStale(ctx, ["core", "media"]);
  return { photoId: inserted.id, photoKey: media.blobKey };
}

const replySchema = z.object({
  reply: z.string().min(1).max(1200),
  wantsPhoto: z.boolean(),
  photoView: z.enum(["selfie", "full", "scene", "together"]),
  state: z.object({
    location: z.string().max(80), time: z.string().max(80),
    outfit: z.string().max(120), mood: z.string().max(80),
    activity: z.string().max(160), progress: z.string().max(200),
    pending: z.string().max(200),
    withMaleLead: z.boolean(), maleOutfit: z.string().max(120),
  }),
});

// 与最近回复的相似度（bigram Dice）：防复读死循环
function similarity(a: string, b: string): number {
  const grams = (s: string) => {
    const t = s.replace(/[\s，。！？、…·「」『』（）]/g, "");
    const set = new Set<string>();
    for (let i = 0; i + 1 < t.length; i += 1) set.add(t.slice(i, i + 2));
    return set;
  };
  const ga = grams(a); const gb = grams(b);
  if (!ga.size || !gb.size) return 0;
  let hit = 0;
  for (const g of ga) if (gb.has(g)) hit += 1;
  return (2 * hit) / (ga.size + gb.size);
}
const FAKE_PHOTO_CLAIM = /(发你啦|发给你了|照片发了|给你发了|刚发了|发过去了|发到你|照片来了)/;

// 设定包：只带角色本身 + 这条支线，不带全局设定/主记忆/其他工作线。
async function buildSettingPackage(
  ctx: Ctx, story: StoryRow, sideChatTitle: string,
): Promise<string> {
  const db = ctx.db<typeof schema>();
  const { doc, memories, name, ownerPartner } =
    await loadCharacter(ctx, story.characterId);
  const voiceRows = await db.select().from(schema.voices)
    .where(and(eq(schema.voices.migrationId, MIGRATION_ID),
      eq(schema.voices.characterId, story.characterId)));
  const currentVoice = voiceRows.find((r) => r.isCurrent);
  const voiceOn = await voiceReplyEnabled(ctx, story.characterId);
  // 中场开旁聊：空间内已聊的记录与当前情节状态一并打包，接着聊不从头
  const chat = await loadChat(ctx, story.id);
  const state = await loadStoryState(ctx, story.id);
  const continuing = chat.length > 0;
  const chatLines = chat.slice(-40).map((m) =>
    `${m.role === "user" ? "主人" : name}：${m.text}${m.photoKey ? "（附了一张照片）" : ""}`);
  const pron = pronounOf(doc?.gender);
  const label = partnerLabelOf(ownerPartner, doc);
  const pPron = partnerPronounOf(ownerPartner, doc);
  const stateLines = state ? [
    `地点：${state.location}；时间：${state.time}；${pron}穿着：${state.outfit}；情绪氛围：${state.mood}${state.withMaleLead ? `；${label}同场，${pPron}穿着：${state.maleOutfit || ownerPartner?.outfit || "日常得体的衣服"}` : `；${pron}一个人，${label}不在场`}`,
    `${pron}正在：${state.activity}`,
    `进行到哪一步：${state.progress}`,
    state.pending ? `待接事项：${state.pending}` : "",
  ].filter(Boolean).join("\n") : "";

  const currentLine = await currentOutfitLine(ctx, story.characterId);
  const recommendLines = await mallRecommendLines(ctx, story.characterId);
  return [
    continuing
      ? `主人刚在角色陪伴系统的空间内聊里点了「在已聊基础上开旁聊」。这条支线已经在空间里聊到中场（记录和当前状态在设定包里），请你（主人自己的 Muse，主聊大脑）亲自另开一个专属私密旁聊，接着当前情节往下聊，不要从头重演开场、不要复读已聊内容。不要等主人再去主聊说一声——你直接开好、主动打招呼。`
      : `主人刚在角色陪伴系统点了「开启这条支线·另开旁聊」。请你（主人自己的 Muse，主聊大脑）亲自另开一个专属私密旁聊和主人聊这条支线，主动开场打招呼。不要等主人再去主聊说一声——你直接开好。`,
    [
      "怎么做（主聊大脑亲自执行）：",
      `1. 新建一个旁聊，标题 exactly 用「${sideChatTitle}」。`,
      "2. 这是专属私密空间：去掉全局设定——不要把主记忆、其他旁聊、其他工作线的设定和状态带进来，只带下面这份设定包（角色本身 + 这条支线）。把设定包原文写进该旁聊的专属记忆（~/side-chats/<chat_id>/MEMORY.md），保证以后进这个旁聊只读这份设定。",
      continuing
        ? "3. 在新旁聊里以角色身份主动发第一句：自然地接上空间里聊到的地方（像换了个地方继续聊同一场戏），顺着当前地点/穿着/情绪和待接事项往前推一小步，不要重演开场、不要复述已聊记录，不要解释系统、设定包、旁聊机制，不要提全局设定。"
        : "3. 在新旁聊里以角色身份主动发出开场第一句打招呼：按下面「开场」自然演出来，像真人发消息，不要解释系统、设定包、旁聊机制，不要提全局设定。",
      `4. 之后主人在那个旁聊里说话，由你亲自以角色身份续聊：先回应主人刚说的，再往前推进一小步；记住进行状态（地点/时间/${pron}穿着/${label}是否同场及${pPron}穿着/情绪/进行到哪一步）往前走，不复读、不重演开场；主人质问或吐槽照片时只回答、不再发图；只有主人明确要新照片才真生成发图，视角按具体情景定（${pron}一个人独处发给主人默认第一人称自拍近景，主人要全身看穿搭才全身；两个人同场或主人明确要合影/两个人的照片时，按${label}档案的外貌与穿着生成${pron}和${label}双人同框合影，exactly 两个人；${pron}独处时单人照不硬塞${label}），地点/时间光线/两人穿着与当前状态逐项对齐，绝不文字冒充发图；生成的照片收进本空间相册（本空间 album_save 动作，标题备注关联这条支线）。`,
      voiceOn
        ? `5. 对话语音开关开着：回复先文字，再附当前声线${currentVoice ? `「${currentVoice.title}」（${currentVoice.service}）` : ""}真生成的语音；生成失败明说，不假装。`
        : "5. 对话语音开关关着：只出文字，不生成语音、不耗额度；主人之后在旁聊里明确要语音再生成。",
      `6. 旁聊开好、开场发出后，调用本空间动作 story_branch_report，参数 {"id": ${story.id}, "status": "opened", "chatId": "<新旁聊ID>", "sideChatTitle": "${sideChatTitle}"}。若开不了，调用 {"id": ${story.id}, "status": "failed", "error": "失败原因一句话"}，不要假装开好。`,
    ].join("\n"),
    [
      "—— 设定包（只带这些，不带全局设定）——",
      "【角色本身】",
      characterLines(doc, name, ownerPartner),
      `【时间感知】\n${timeStateLines(doc, pron)}\n支线设定时间优先：支线写明的时间（${story.time || "未写明"}）不被真实时段冲掉；没写明时按真实时段说话与发图。`,
      memories.length
        ? `【${pron}记得的事】（自然地用，不要逐条背诵）\n${memories.map((m) => `- [${m.category}] ${m.text}`).join("\n")}`
        : "",
      currentLine ? `【${pron}的穿着】${currentLine}` : "",
      recommendLines,
      "【这条支线】",
      `标题：《${story.title}》`,
      `场景：${story.scene}；时间：${story.time}；${pron}穿着：${story.outfit}；氛围：${story.mood}`,
      `设定：${story.setting}`,
      `开场：${story.opening}`,
      story.preferences ? `偏好：${story.preferences}` : "",
      story.tagsJson && parseTags(story.tagsJson).length
        ? `标签：${parseTags(story.tagsJson).join("、")}` : "",
      continuing
        ? `【空间内已聊到这里】（接着聊，不要从头、不要复读）\n${stateLines ? `当前情节状态：\n${stateLines}\n` : ""}最近对话：\n${chatLines.join("\n")}`
        : "",
      "这条支线是独立的一场戏：主线关系和其他旁聊不受影响，支线里发生的事不串回主线；聊完关掉这个旁聊即可。",
    ].filter(Boolean).join("\n"),
  ].join("\n\n");
}

export const storyActions = {
  story_list: defineAction({
    description: "列出故事元数据（收藏优先）、每条支线的旁聊开启状态与空间内聊条数、对话语音开关与当前声线，供故事页签使用。",
    request: z.object({}),
    response: z.object({
      stories: z.array(storyOut.extend({
        branch: branchOut, chatCount: z.number(),
      })),
      voiceReplyEnabled: z.boolean(),
      currentVoice: z.object({ title: z.string(), service: z.string() }).nullable(),
    }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const rows = await db.select().from(schema.stories)
        .where(and(eq(schema.stories.migrationId, MIGRATION_ID),
          eq(schema.stories.characterId, cid)))
        .orderBy(desc(schema.stories.isFavorite), asc(schema.stories.sourceId));
      const voiceRows = await db.select().from(schema.voices)
        .where(and(eq(schema.voices.migrationId, MIGRATION_ID),
          eq(schema.voices.characterId, cid)));
      const current = voiceRows.find((r) => r.isCurrent);
      // 批量读本角色全部 branch/chat 状态键（app_state + pilot 回退）
      const branchKey = (id: number) => scopedStateKey(cid, `story_branch:${id}`);
      const chatKey = (id: number) => scopedStateKey(cid, `story_chat:${id}`);
      const wanted = rows.flatMap((r) => [branchKey(r.id), chatKey(r.id)]);
      const stateMap = new Map<string, string>();
      if (wanted.length) {
        const appRows = await db.select().from(schema.appState)
          .where(inArray(schema.appState.key, wanted));
        for (const r of appRows) stateMap.set(r.key, r.value);
        const missing = wanted.filter((k) => !stateMap.has(k));
        if (missing.length) {
          const legacy = await db.select().from(schema.pilotState)
            .where(inArray(schema.pilotState.key, missing));
          for (const r of legacy) stateMap.set(r.key, r.value);
        }
      }
      const stories = rows.map((r) => {
        let branch = NO_BRANCH;
        try {
          const raw = stateMap.get(branchKey(r.id));
          if (raw) {
            const p = branchOut.safeParse(JSON.parse(raw) as unknown);
            if (p.success) branch = withWait(p.data);
          }
        } catch { /* 坏状态按未开 */ }
        let chatCount = 0;
        try {
          const raw = stateMap.get(chatKey(r.id));
          const p = raw ? JSON.parse(raw) as unknown : null;
          if (Array.isArray(p)) chatCount = p.length;
        } catch { /* 同上 */ }
        return { ...storyToOut(r), branch, chatCount };
      });
      return {
        stories,
        voiceReplyEnabled: await voiceReplyEnabled(ctx),
        currentVoice: current
          ? { title: current.title, service: current.service } : null,
      };
    },
  }),

  story_toggle_favorite: defineAction({
    description: "切换一条故事的收藏（story 域）；同步清单并标记旧核对过期。",
    request: z.object({ id: z.number().int() }),
    response: z.object({ id: z.number(), isFavorite: z.boolean() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const [row] = await db.select().from(schema.stories)
        .where(and(eq(schema.stories.id, args.id), eq(schema.stories.characterId, cid)));
      if (!row) throw new Error("故事不存在（或不属于当前角色）");
      const next = !row.isFavorite;
      await db.update(schema.stories).set({ isFavorite: next }).where(eq(schema.stories.id, args.id));
      await syncManifestMutable(ctx, "stories", row.sourceId, { isFavorite: next }, row.characterId);
      await markStale(ctx, ["core"]);
      ctx.invalidateQueries();
      return { id: args.id, isFavorite: next };
    },
  }),

  // 开启支线·另开旁聊：备好完整设定包（含空间内已聊上下文与当前
  // 状态）记 pending；定时只发现报告，主代理取包建专属私密旁聊、
  // 主动开场打招呼再回报。回报后变
  // opened/failed，界面据实显示，不假装已开。
  story_branch_open: defineAction({
    description: "开启一条故事支线另开旁聊：备好设定包（角色本身+支线设定+空间内已聊上下文与当前情节状态）记 pending；每分钟定时只发现并报告项目窗口，主代理另开专属私密旁聊（去掉全局设定）由 Muse 本人亲自聊并主动打招呼，中场开则接着已聊情节不从头。",
    request: z.object({
      id: z.number().int(), force: z.boolean().default(false),
    }),
    response: z.object({ story: storyOut, branch: branchOut }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const row = await assertStoryOwner(ctx, args.id);
      const existing = await loadBranch(ctx, args.id);
      // v2.0.21 已 opened 默认拒绝覆写（显式 force 才重开）
      if (existing.status === "opened" && !args.force) {
        return { story: storyToOut(row), branch: existing };
      }
      if (existing.status === "pending"
        && existing.requestedAt && Date.now() - existing.requestedAt < BRANCH_TIMEOUT_MS) {
        // 已在开：把设定包刷新到最新已聊上下文，旁聊接着最新情节
        const title = existing.sideChatTitle ?? row.sideChatTitle ?? `支线·《${row.title}》`;
        await setStoryState(ctx, args.id, "story_branch_package",
          await buildSettingPackage(ctx, row, title));
        return { story: storyToOut(row), branch: existing };
      }
      const [profile] = await db.select().from(schema.characterProfile)
        .where(and(eq(schema.characterProfile.migrationId, MIGRATION_ID),
          eq(schema.characterProfile.characterId, row.characterId)));
      const name = parseDoc(profile?.docJson).name ?? "角色";
      const sideChatTitle = `支线·《${row.title}》·${name}`;
      const branch: BranchState = {
        status: "pending", sideChatTitle, chatId: null,
        requestedAt: Date.now(), openedAt: null, error: null,
        waitingSec: 0, timedOut: false,
      };
      await saveBranch(ctx, args.id, branch);
      const patch = {
        status: "ongoing", openCount: row.openCount + 1,
        lastOpenedAt: new Date().toISOString(), sideChatTitle,
      };
      await db.update(schema.stories).set(patch).where(eq(schema.stories.id, args.id));
      await syncManifestMutable(ctx, "stories", row.sourceId, patch, row.characterId);
      await markStale(ctx, ["core"]);
      // 设定包备好存下，定时发现报告后由主代理取走建旁聊；
      // 这里只记 pending，不假装旁聊已开。
      const message = await buildSettingPackage(ctx, row, sideChatTitle);
      await setStoryState(ctx, args.id, "story_branch_package", message);
      ctx.invalidateQueries();
      return { story: storyToOut({ ...row, ...patch }), branch };
    },
  }),

  story_branch_package: defineAction({
    description: "主代理专用：取一条已点开启的支线的完整设定包（含空间内已聊上下文与当前状态），按包内步骤另开专属私密旁聊（去掉全局设定、只带支线设定和角色）、写旁聊专属记忆、以角色身份主动开场打招呼（中场开则接着已聊情节），再调用 story_branch_report 回报 opened+chatId 或 failed+error。定时任务不要调用本动作取单/锁单，只发现 pending 并报告项目窗口。",
    request: z.object({ id: z.number().int() }),
    response: z.object({
      branch: branchOut,
      sideChatTitle: z.string().nullable(),
      packageText: z.string(),
    }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.stories).where(eq(schema.stories.id, args.id));
      if (!row) throw new Error("故事不存在");
      const branch = await loadBranch(ctx, args.id);
      const sideChatTitle = branch.sideChatTitle ?? row.sideChatTitle
        ?? `支线·《${row.title}》`;
      // 每次取包都按最新已聊上下文重组，中场开旁聊接着最新情节
      const packageText = await buildSettingPackage(ctx, row, sideChatTitle);
      await setStoryState(ctx, args.id, "story_branch_package", packageText);
      return { branch, sideChatTitle, packageText };
    },
  }),

  story_branch_status: defineAction({
    description: "查询一条支线旁聊的开启状态（开启中/已开好带旁聊标题/没开成带原因）。界面内轮询走 story_list 带出的 branch，本动作保留给主代理/定时任务/技能等外部调用方查单条状态（v1.7.2 核查后保留，不下线）。",
    request: z.object({ id: z.number().int() }),
    response: z.object({ branch: branchOut }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await assertStoryOwner(ctx, args.id);
      return { branch: await loadBranch(ctx, args.id) };
    },
  }),

  // 主聊大脑建好旁聊后的回报（后台任务回调）：只接受对应故事的
  // opened/failed 结果，写回状态供界面显示去哪个旁聊聊。
  story_branch_report: defineAction({
    description: "回报支线旁聊开启结果：主聊大脑另开专属旁聊并发出开场后以 opened+chatId+sideChatTitle 回报，开不了以 failed+error 回报；界面据此显示去旁聊聊或重试。",
    request: z.object({
      id: z.number().int(),
      status: z.enum(["opened", "failed"]),
      chatId: z.string().trim().max(120).optional(),
      sideChatTitle: z.string().trim().max(160).optional(),
      error: z.string().trim().max(500).optional(),
    }),
    response: z.object({ branch: branchOut }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.stories).where(eq(schema.stories.id, args.id));
      if (!row) throw new Error("故事不存在");
      const prev = await loadBranch(ctx, args.id);
      // v2.0.21 只接受 pending 的回报，迟到 failed 不覆盖 opened
      if (prev.status !== "pending") return { branch: prev };
      const branch: BranchState = args.status === "opened"
        ? {
            status: "opened",
            sideChatTitle: args.sideChatTitle ?? prev.sideChatTitle ?? row.sideChatTitle,
            chatId: args.chatId ?? null,
            requestedAt: prev.requestedAt,
            openedAt: Date.now(),
            error: null, waitingSec: null, timedOut: false,
          }
        : {
            ...prev, status: "failed" as const,
            error: args.error ?? "旁聊没开成，原因未回报",
            waitingSec: null, timedOut: false,
          };
      await saveBranch(ctx, args.id, branch);
      if (branch.sideChatTitle && branch.sideChatTitle !== row.sideChatTitle) {
        await db.update(schema.stories)
          .set({ sideChatTitle: branch.sideChatTitle })
          .where(eq(schema.stories.id, args.id));
        await syncManifestMutable(ctx, "stories", row.sourceId, {
          sideChatTitle: branch.sideChatTitle,
        }, row.characterId);
        await markStale(ctx, ["core"]);
      }
      ctx.invalidateQueries();
      return { branch };
    },
  }),

  // ---- 空间内聊（与另开旁聊并存，界面明说这是空间内聊）----
  story_chat_get: defineAction({
    description: "取一条支线的空间内聊对话记录（含照片与语音条状态）与对话语音开关。",
    request: z.object({ id: z.number().int() }),
    response: z.object({
      messages: z.array(chatMsgOut),
      voiceReplyEnabled: z.boolean(),
    }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const row = await assertStoryOwner(ctx, args.id);
      return {
        messages: await chatToOut(ctx, await loadChat(ctx, args.id)),
        voiceReplyEnabled: await voiceReplyEnabled(ctx, row.characterId),
      };
    },
  }),

  story_reply: defineAction({
    privileged: thumbPrivileged,
    description: "空间内聊：主人发一句话，空间内大模型读角色档案、记忆、规则、支线设定、进行状态与最近对话后以角色身份回复并往前推进；只有明确要新照片才真生成发图并收进相册；对话语音开时附当前声线语音条。",
    request: z.object({
      id: z.number().int(),
      text: z.string().trim().min(1, "先写一句话再发").max(1000),
      clientMsgId: z.string().min(1).max(80),
    }),
    response: z.object({ messages: z.array(chatMsgOut) }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const [row] = await db.select().from(schema.stories)
        .where(and(eq(schema.stories.id, args.id), eq(schema.stories.characterId, cid)));
      if (!row) throw new Error("故事不存在（或不属于当前角色）");
      const msgs = await loadChat(ctx, args.id);
      // v2.0.21 幂等：已有 replyTo=clientMsgId 的 her 直接短路；
      // 短期互斥键防并发重试双生成（90 秒过期自愈）。
      if (msgs.some((m) => m.role === "her" && m.replyTo === args.clientMsgId)) {
        return { messages: await chatToOut(ctx, msgs) };
      }
      const dupIdx = msgs.findIndex((m) => m.id === args.clientMsgId);
      if (dupIdx >= 0 && msgs.slice(dupIdx + 1).some((m) => m.role === "her"
        && !m.replyTo)) {
        return { messages: await chatToOut(ctx, msgs) };
      }
      // v2.0.22 单条条件 upsert 原子抢锁（TTL 90s）+ 复读确认
      // holder；顺带清理过期锁键。旧值（纯时间戳）json_extract
      // 取不到 until，按已过期可抢，兼容升级。
      const lockKey = `story_reply_lock:${args.id}:${args.clientMsgId}`;
      const lockHolder = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      {
        const nowMs = Date.now();
        await db.run(sql`
          DELETE FROM app_state
          WHERE key LIKE 'story_reply_lock:%'
            AND updated_at < ${nowMs - 90_000}`).catch(() => null);
        const lockValue = JSON.stringify({ holder: lockHolder, until: nowMs + 90_000 });
        await db.run(sql`
          INSERT INTO app_state (key, value, updated_at)
          VALUES (${lockKey}, ${lockValue}, ${nowMs})
          ON CONFLICT(key) DO UPDATE SET value = excluded.value,
            updated_at = excluded.updated_at
          WHERE NOT json_valid(app_state.value)
             OR COALESCE(json_extract(app_state.value, '$.until'), 0) <= ${nowMs}
             OR json_extract(app_state.value, '$.holder') = ${lockHolder}`);
        const cur = safeJsonParse<{ holder?: string }>(
          await getState(ctx, lockKey), {});
        if (cur.holder !== lockHolder) {
          throw new Error("这条正在回复中，稍等一下再看");
        }
      }
      try {
      const firstChat = msgs.length === 0;
      if (!msgs.some((m) => m.id === args.clientMsgId)) {
        msgs.push({
          id: args.clientMsgId, role: "user", text: args.text, at: Date.now(),
        });
        await saveChat(ctx, args.id, msgs);
      }
      const { doc, memories, name, ownerPartner } =
        await loadCharacter(ctx, cid);
      const pron = pronounOf(doc?.gender);
      const label = partnerLabelOf(ownerPartner, doc);
      const pPron = partnerPronounOf(ownerPartner, doc);
      const state = await loadStoryState(ctx, args.id);
      const currentLine = await currentOutfitLine(ctx, cid);
      const recommendLines = await mallRecommendLines(ctx, cid);
      const history = msgs.slice(-16).map((m) =>
        `${m.role === "user" ? "主人" : name}：${m.text}${m.photoKey ? "（附了一张照片）" : ""}`);
      const promptFor = (problem: string) => [
        `你就是${name}本人，正在和主人聊一条故事支线。只以${pron}的身份说话，像真人发消息：先回应主人刚说的，再把情节往前推进一小步。不要解释系统、设定、模型，不要旁白腔，不要复读或重演已经发生过的内容。`,
        `【角色本身】\n${characterLines(doc, name, ownerPartner)}`,
        `【时间感知】\n${timeStateLines(doc, pron)}\n支线设定时间优先：这条支线写明的时间（${row.time || "未写明"}）与进行状态时间不被真实时段冲掉；支线没写明时间时，按真实时段说话、活动与光线对齐。`,
        memories.length
          ? `【${pron}记得的事】（自然地用，不要逐条背诵）\n${memories.map((m) => `- [${m.category}] ${m.text}`).join("\n")}`
          : "",
        `【这条支线】标题《${row.title}》；场景：${row.scene}；时间：${row.time}；${pron}穿着：${row.outfit}；氛围：${row.mood}\n设定：${row.setting}${row.preferences ? `\n偏好：${row.preferences}` : ""}`,
        currentLine ? `【${pron}的穿着】${currentLine}；主人问想穿哪套时可参考商城推荐回答。` : "",
        recommendLines,
        state
          ? `【当前进行状态】地点：${state.location}；时间：${state.time}；${pron}穿着：${state.outfit}；情绪：${state.mood}；正在：${state.activity}；进行到：${state.progress}${state.pending ? `；待接：${state.pending}` : ""}；${state.withMaleLead ? `${label}同场，${pPron}穿着：${state.maleOutfit || ownerPartner?.outfit || "日常得体的衣服"}` : `${pron}一个人，${label}不在场`}\n从这个状态往前推，不要回到开场。`
          : `【开场】${row.opening}\n这是这条支线刚开始，按开场自然接下去，不要把开场原文复述一遍。`,
        `【最近对话】\n${history.join("\n")}`,
        `主人刚说：「${args.text}」`,
        [
          "判断照片：只有主人明确要一张新照片（比如「发张照片」「拍一张给我看」「自拍一张」「发张合影」「来张两个人的」）时 wantsPhoto 才为 true；他质问、吐槽、讨论刚才的照片，或只是提到照片，一律 false，只用文字回答。",
          `photoView：两个人同场、或主人明确要合影/两个人的照片，用 together（${pron}和${label}双人同框，按${label}档案外貌与穿着生成）；${pron}一个人独处发给主人默认 selfie（第一人称自拍近景，单人照不硬塞${label}）；主人要看全身穿搭才 full；主人明确要场景里做事的样子才 scene（${label}同场时 scene 也要带上${pPron}、改用 together）。`,
          `判断双人：支线设定写明${label}在场、主人以${label}身份入戏互动、或对话表明两个人正一起时，state.withMaleLead=true 并写${pPron}当前穿着 maleOutfit（没写就用${label}档案的常穿），回复里自然带上${pPron}的在场与互动；${pron}独处或只是隔屏跟主人聊天、${label}不在场时 withMaleLead=false、maleOutfit 空着，不要硬把${label}塞进对话。`,
          `回复长度像真人聊天，1-4 句，不要长篇独白。state 写回复之后更新的进行状态（地点/时间/${pron}穿着/情绪/活动/进度/待接事项/${label}是否同场及${pPron}穿着），没有变化的项照抄当前值。`,
          problem,
        ].filter(Boolean).join("\n"),
      ].filter(Boolean).join("\n\n");

      let out = await ctx.inference.complete(promptFor(""), { schema: replySchema });
      const recentHer = msgs.filter((m) => m.role === "her").slice(-3);
      const repeated = recentHer.some((m) => similarity(out.reply, m.text) > 0.45);
      const fakePhoto = !out.wantsPhoto && FAKE_PHOTO_CLAIM.test(out.reply);
      if (repeated || fakePhoto) {
        out = await ctx.inference.complete(promptFor([
          repeated ? "注意：你刚才的回复和前面说过的话太像了，换个说法、往前推进新的一步，不要复读。" : "",
          fakePhoto ? "注意：这一轮不发照片，不要说已经发了照片，只用文字回答主人。" : "",
        ].filter(Boolean).join(" ")), { schema: replySchema });
        if (!out.wantsPhoto && FAKE_PHOTO_CLAIM.test(out.reply)) {
          out = { ...out, reply: "嗯，我听着呢。你刚说的我记下了，咱们接着刚才的往下聊。" };
        }
      }

      const her: ChatMsg = {
        id: `her-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        role: "her", text: out.reply.trim(), at: Date.now(),
        replyTo: args.clientMsgId,
      };
      if (out.wantsPhoto) {
        try {
          const photo = await generateStoryPhoto(
            ctx, row, doc, ownerPartner, out.state, out.photoView);
          her.photoId = photo.photoId;
          her.photoKey = photo.photoKey;
        } catch (e) {
          her.photoError = e instanceof Error ? e.message : "照片生成失败";
          if (FAKE_PHOTO_CLAIM.test(her.text)) {
            her.text = "照片刚才没拍成功，咱们先接着聊吧。";
          }
        }
      }
      // 先落 her 再启语音，回调极速完成也不被覆盖（竞态消除）
      const mergeSave = async () => {
        const fresh = await loadChat(ctx, args.id);
        const merged = [...fresh];
        for (const m of msgs) {
          if (!merged.some((x) => x.id === m.id)) merged.push(m);
        }
        const idx = merged.findIndex((x) => x.id === her.id);
        if (idx >= 0) merged[idx] = { ...merged[idx], ...her };
        else merged.push(her);
        merged.sort((a, b) => a.at - b.at);
        await saveChat(ctx, args.id, merged);
        return merged;
      };
      let merged = await mergeSave();
      if (await voiceReplyEnabled(ctx, cid)) {
        try {
          const job = await startVoiceJob(ctx, {
            text: her.text, storyId: args.id, characterId: cid,
          });
          her.voiceJobId = job.jobId;
        } catch (e) {
          her.voiceError = e instanceof Error ? e.message : "语音生成没启动起来";
        }
        merged = await mergeSave();
      }
      await setStoryState(ctx, args.id, "story_state", JSON.stringify(out.state));
      if (firstChat || row.status !== "ongoing") {
        const patch = {
          status: "ongoing",
          openCount: firstChat ? row.openCount + 1 : row.openCount,
          lastOpenedAt: new Date().toISOString(),
        };
        await db.update(schema.stories).set(patch).where(eq(schema.stories.id, args.id));
        await syncManifestMutable(ctx, "stories", row.sourceId, patch, row.characterId);
        await markStale(ctx, ["core"]);
      }
      ctx.invalidateQueries();
      return { messages: await chatToOut(ctx, merged) };
      } finally {
        // v2.0.22 仅 holder 匹配时删锁：异常也释放，不硬锁 90 秒；
        // 超时被他人抢走时不误删他人的锁。
        await db.run(sql`
          DELETE FROM app_state WHERE key = ${lockKey}
            AND json_valid(value)
            AND json_extract(value, '$.holder') = ${lockHolder}`)
          .catch(() => null);
      }
    },
  }),

  story_send_photo: defineAction({
    privileged: thumbPrivileged,
    description: "空间内聊里让角色发一张照片：按当前情节状态（地点/时间光线/穿着/情绪）真生成，mode=auto 时重要他人同场就发双人合影、角色独处就发单人自拍，mode=together 明确发角色和重要他人的双人合影（按重要他人档案外貌穿着生成），mode=solo 明确单人；图片进对话并收进相册，失败明说原因。",
    request: z.object({
      id: z.number().int(),
      mode: z.enum(["auto", "solo", "together"]).default("auto"),
    }),
    response: z.object({ messages: z.array(chatMsgOut) }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const [row] = await db.select().from(schema.stories)
        .where(and(eq(schema.stories.id, args.id), eq(schema.stories.characterId, cid)));
      if (!row) throw new Error("故事不存在（或不属于当前角色）");
      const { doc, ownerPartner } = await loadCharacter(ctx, cid);
      const state = await loadStoryState(ctx, args.id);
      const together = args.mode === "together"
        || (args.mode === "auto" && state?.withMaleLead === true);
      const photo = await generateStoryPhoto(
        ctx, row, doc, ownerPartner, state, together ? "together" : "selfie");
      const msgs = await loadChat(ctx, args.id);
      msgs.push({
        id: `her-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        role: "her",
        text: together
          ? `喏，我和${doc?.callUser || ownerPartner?.callName || ownerPartner?.name || partnerPronounOf(ownerPartner, doc)}的合影，刚拍的。`
          : state?.location ? `喏，刚拍的。我还在${state.location}。` : "喏，刚拍的。",
        at: Date.now(), photoId: photo.photoId, photoKey: photo.photoKey,
      });
      await saveChat(ctx, args.id, msgs);
      ctx.invalidateQueries();
      return { messages: await chatToOut(ctx, msgs) };
    },
  }),

  story_voice_retry: defineAction({
    description: "空间内聊里给一条回复重新生成语音（当前声线真生成，完成后附到这条回复上）。",
    request: z.object({ id: z.number().int(), messageId: z.string().min(1).max(80) }),
    response: z.object({ messages: z.array(chatMsgOut) }),
    async handler(ctx: Ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const row = await assertStoryOwner(ctx, args.id);
      const msgs = await loadChat(ctx, args.id);
      const msg = msgs.find((m) => m.id === args.messageId && m.role === "her");
      if (!msg) throw new Error("这条回复不存在");
      const job = await startVoiceJob(ctx, {
        text: msg.text, storyId: args.id, characterId: row.characterId,
      });
      const fresh = await loadChat(ctx, args.id);
      const target = fresh.find((m) => m.id === args.messageId) ?? msg;
      target.voiceJobId = job.jobId;
      delete target.voiceError;
      const merged = fresh.some((m) => m.id === target.id)
        ? fresh : [...fresh, target];
      await saveChat(ctx, args.id, merged);
      ctx.invalidateQueries();
      return { messages: await chatToOut(ctx, merged) };
    },
  }),

  story_chat_clear: defineAction({
    description: "清空一条支线的空间内聊记录与进行状态（旁聊与相册照片不动）。",
    request: z.object({ id: z.number().int() }),
    response: z.object({ messages: z.array(chatMsgOut) }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await assertStoryOwner(ctx, args.id);
      await saveChat(ctx, args.id, []);
      await setStoryState(ctx, args.id, "story_state", "");
      ctx.invalidateQueries();
      return { messages: [] };
    },
  }),
};
