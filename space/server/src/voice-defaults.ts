// v1.7.2 零密钥 edge-tts 默认音色池：按角色性别预置，开箱即用。
// 合成链路与 voice.ts spawnInstructions 的 edge 分支一致：
// edge-tts --voice=<refId> --text=… --write-media=…，refId 即音色 ID。
// custom/undisclosed/未填：男女 12 条全给，不强行假设性别。
import { and, eq } from "drizzle-orm";
import type { Ctx } from "@hatch/space-sdk";
import * as schema from "./schema";
import { MIGRATION_ID } from "./shared";
import { insertRow } from "./crud";

export type DefaultVoice = {
  title: string; refId: string; description: string; tags: string[];
};

// v1.9.1 扩充 12 个零密钥官方 Edge 中文音色（6 女 6 男带风格标签）；
// neutral 全给 12 条，幂等按 service+refId 去重，不覆盖已有与当前选择。
// v1.9.3 实测修正：原晓墨/晓秋/晓涵/云泽/云枫 5 条在 edge-tts
// ReadAloud 通道恒被服务端关闭连接（生成不了、样音也备不出），
// 换成同通道实测可用的晓北/晓妮/晓臻/云哲/云龙，12 条全部有
// 静态预置样音（assets/voice-samples/）开箱秒播。老库已有的旧
// 5 条行不删，用户可在声音页自行删除。
const EDGE_FEMALE_VOICES: DefaultVoice[] = [
    { title: "晓晓 · 温柔自然（Edge 预置）", refId: "zh-CN-XiaoxiaoNeural",
      description: "edge-tts 预置女声，温柔自然，零密钥开箱即用，可改名/切换/删除",
      tags: ["预置", "女声", "温柔", "日常"] },
    { title: "晓伊 · 清亮活泼（Edge 预置）", refId: "zh-CN-XiaoyiNeural",
      description: "edge-tts 预置女声，清亮活泼，零密钥开箱即用，可改名/切换/删除",
      tags: ["预置", "女声", "清亮", "元气"] },
    { title: "晓萱 · 知性沉静（Edge 预置）", refId: "zh-CN-XiaoxuanNeural",
      description: "edge-tts 预置女声，知性沉静，零密钥开箱即用，可改名/切换/删除",
      tags: ["预置", "女声", "知性", "沉静"] },
    { title: "晓北 · 东北亲切（Edge 预置）", refId: "zh-CN-XiaobeiNeural",
      description: "edge-tts 预置女声，东北腔亲切爽朗，零密钥开箱即用，可改名/切换/删除",
      tags: ["预置", "女声", "亲切", "东北"] },
    { title: "晓妮 · 陕西乡音（Edge 预置）", refId: "zh-CN-XiaoniNeural",
      description: "edge-tts 预置女声，陕西乡音温润，零密钥开箱即用，可改名/切换/删除",
      tags: ["预置", "女声", "温润", "乡音"] },
    { title: "晓臻 · 台湾温柔（Edge 预置）", refId: "zh-TW-HsiaoChenNeural",
      description: "edge-tts 预置女声，台湾腔温柔柔和，零密钥开箱即用，可改名/切换/删除",
      tags: ["预置", "女声", "温柔", "台湾"] },
];
const EDGE_MALE_VOICES: DefaultVoice[] = [
    { title: "云希 · 清朗自然（Edge 预置）", refId: "zh-CN-YunxiNeural",
      description: "edge-tts 预置男声，清朗自然，零密钥开箱即用，可改名/切换/删除",
      tags: ["预置", "男声", "清朗", "自然"] },
    { title: "云健 · 沉稳磁性（Edge 预置）", refId: "zh-CN-YunjianNeural",
      description: "edge-tts 预置男声，沉稳磁性，零密钥开箱即用，可改名/切换/删除",
      tags: ["预置", "男声", "沉稳", "磁性"] },
    { title: "云扬 · 专业舒缓（Edge 预置）", refId: "zh-CN-YunyangNeural",
      description: "edge-tts 预置男声，专业舒缓，零密钥开箱即用，可改名/切换/删除",
      tags: ["预置", "男声", "舒缓", "叙事"] },
    { title: "云夏 · 少年元气（Edge 预置）", refId: "zh-CN-YunxiaNeural",
      description: "edge-tts 预置男声，少年元气，零密钥开箱即用，可改名/切换/删除",
      tags: ["预置", "男声", "少年", "元气"] },
    { title: "云哲 · 台湾清朗（Edge 预置）", refId: "zh-TW-YunJheNeural",
      description: "edge-tts 预置男声，台湾腔清朗自然，零密钥开箱即用，可改名/切换/删除",
      tags: ["预置", "男声", "清朗", "台湾"] },
    { title: "云龙 · 粤语沉稳（Edge 预置）", refId: "zh-HK-WanLungNeural",
      description: "edge-tts 预置男声，粤语沉稳大气，零密钥开箱即用，可改名/切换/删除",
      tags: ["预置", "男声", "沉稳", "粤语"] },
];
export const EDGE_DEFAULT_VOICES: Record<"female" | "male" | "neutral", DefaultVoice[]> = {
  female: EDGE_FEMALE_VOICES,
  male: EDGE_MALE_VOICES,
  neutral: [...EDGE_FEMALE_VOICES, ...EDGE_MALE_VOICES],
};

// v1.9.1 通用场景参数预设：新角色/载入默认时若该角色预设为 0 幂等预置。
export const DEFAULT_VOICE_PRESETS: {
  name: string; speed: number; volume: number; text: string;
}[] = [
  { name: "日常自然", speed: 1.0, volume: 1.0, text: "嗨，今天过得怎么样？" },
  { name: "温柔轻声", speed: 0.92, volume: 0.95, text: "累的话先歇会儿，我陪你坐一会儿。" },
  { name: "元气轻快", speed: 1.08, volume: 1.0, text: "太好了！快跟我说说刚才发生什么啦。" },
  { name: "深夜低语", speed: 0.86, volume: 0.85, text: "这么晚还没睡呀，早点盖好被子休息吧。" },
  { name: "沉稳叙事", speed: 0.95, volume: 1.0, text: "慢慢来，不着急，把事情一件件理清楚。" },
];

export function defaultVoicesForGender(
  gender: string | null | undefined,
): DefaultVoice[] {
  if (gender === "female" || gender === "女" || gender === "女性") {
    return EDGE_DEFAULT_VOICES.female;
  }
  if (gender === "male" || gender === "男" || gender === "男性") {
    return EDGE_DEFAULT_VOICES.male;
  }
  return EDGE_DEFAULT_VOICES.neutral;
}

// 当前角色性别：characters 行优先，旧 default 角色回落档案 doc.gender。
export async function characterGender(
  ctx: Ctx, characterId: string,
): Promise<string> {
  const db = ctx.db<typeof schema>();
  const [row] = await db.select().from(schema.characters)
    .where(eq(schema.characters.characterId, characterId));
  if (row && row.gender && row.gender !== "undisclosed") return row.gender;
  const [profile] = await db.select().from(schema.characterProfile)
    .where(and(eq(schema.characterProfile.migrationId, MIGRATION_ID),
      eq(schema.characterProfile.characterId, characterId)));
  if (profile) {
    try {
      const doc = JSON.parse(profile.docJson) as { gender?: unknown };
      if (typeof doc.gender === "string" && doc.gender) return doc.gender;
    } catch { /* 档案损坏时按未填处理，不强行假设 */ }
  }
  return row?.gender ?? "undisclosed";
}

// 给指定角色补齐默认音色（幂等：同 service+refId 已有则跳过）。
// 角色尚无可用当前声线时，第一条默认音色设为当前。
export async function ensureDefaultVoices(
  ctx: Ctx, characterId: string, gender?: string | null,
): Promise<{ added: string[]; total: number }> {
  const db = ctx.db<typeof schema>();
  const g = gender ?? await characterGender(ctx, characterId);
  const existing = await db.select().from(schema.voices)
    .where(and(eq(schema.voices.migrationId, MIGRATION_ID),
      eq(schema.voices.characterId, characterId)));
  const hasUsableCurrent = existing.some((v) => v.isCurrent && v.refId);
  const added: string[] = [];
  for (const dv of defaultVoicesForGender(g)) {
    if (existing.some((v) => v.service === "edge" && v.refId === dv.refId)) continue;
    await insertRow(ctx, "voices", {
      title: dv.title, author: "edge-tts 预置", description: dv.description,
      refId: dv.refId, sampleKey: null, sampleSha256: null,
      tagsJson: JSON.stringify(dv.tags), likeCount: 0, taskCount: 0,
      isCurrent: !hasUsableCurrent && added.length === 0,
      service: "edge", sourceCreatedAt: Date.now(),
    }, characterId);
    added.push(dv.title);
  }
  // 预设为 0 才预置 5 套通用场景（已有预设绝不覆盖/追加）
  const existingPresets = await db.select({ id: schema.voicePresets.id })
    .from(schema.voicePresets)
    .where(and(eq(schema.voicePresets.migrationId, MIGRATION_ID),
      eq(schema.voicePresets.characterId, characterId)));
  if (existingPresets.length === 0) {
    const currentTitle = existing.find((v) => v.isCurrent)?.title
      ?? defaultVoicesForGender(g)[0]?.title ?? "";
    for (const preset of DEFAULT_VOICE_PRESETS) {
      await insertRow(ctx, "voicePresets", {
        name: preset.name,
        paramsJson: JSON.stringify({
          language: "zh", speed: preset.speed, volume: preset.volume,
        }),
        voiceSourceId: null, voiceTitle: currentTitle,
        text: preset.text, sourceCreatedAt: Date.now(),
      }, characterId);
    }
  }
  return { added, total: existing.length + added.length };
}
