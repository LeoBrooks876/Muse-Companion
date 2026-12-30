// 声线标签纯函数与常量（v1.9.3 自 voice-segments.tsx 抽离瘦身）：
// 英文风格标签翻译、非风格元数据过滤、作者显示清理，零组件依赖。

// 声线标签显示清理：英文风格标签翻译成中文显示（存储与筛选仍认原 tag 值，
// 筛选按翻译后的同义标签等价匹配，如 female 与女声）；服务商名、模型串、
// 语言/免注册等非风格元数据不进风格筛选、也不在卡片上显示；
// 未知英文标签原样保留，不猜译。
export const TAG_LABEL: Record<string, string> = {
  female: "女声", male: "男声", neutral: "中性",
  young: "年轻", "young-adult": "青年", teenager: "青少年",
  adult: "成年", "middle-aged": "中年", mature: "成熟",
  old: "老年", elderly: "老年", senior: "老年",
  "character-voice": "角色音", entertainment: "娱乐",
  "social-media": "社交媒体", soft: "柔和", warm: "温暖",
  breathy: "气声", husky: "沙哑", gentle: "温柔", playful: "俏皮",
  intimate: "亲密", medium: "中音", smooth: "顺滑",
  expressive: "富表现力", dramatic: "戏剧感", animated: "活泼",
  confident: "自信", calm: "沉稳", soothing: "舒缓", sweet: "甜美",
  cute: "可爱", elegant: "优雅", professional: "专业",
  friendly: "亲切", cheerful: "开朗", energetic: "有活力",
  bright: "明亮", clear: "清亮", deep: "低沉", serious: "严肃",
  funny: "幽默", humorous: "幽默", sad: "忧伤", sexy: "性感",
  whisper: "耳语", whispering: "耳语", raspy: "粗粝", nasal: "鼻音",
  conversational: "对话感", narration: "旁白", narrator: "旁白",
  storytelling: "讲故事", audiobook: "有声书", podcast: "播客",
  news: "新闻", commercial: "广告", education: "教育",
  gaming: "游戏", anime: "动漫", cartoon: "卡通",
  documentary: "纪录片", trailer: "预告片", meditation: "冥想",
  "high-pitched": "高音", "low-pitched": "低音",
  soprano: "女高音", alto: "女低音", tenor: "男高音",
  baritone: "男中音", bass: "男低音",
};
// 非风格标签（小写比对）：服务商、语言、注册/额度等元数据
export const NON_STYLE_TAGS = new Set([
  "fish", "fish audio", "fish-audio", "speechify", "inworld",
  "gemini", "edge", "edge-tts", "edge tts", "openai", "elevenlabs",
  "中文", "chinese", "mandarin", "cantonese", "english", "英语",
  "japanese", "日语", "korean", "韩语",
  "免注册", "预置", "免费", "零密钥", "官方", "默认",
  "free", "official", "default", "preset",
]);
// 性别标签单独有筛选行，不重复进风格行（卡片上仍显示）
export const GENDER_LABELS = new Set(["女声", "男声", "中性"]);

export function tagLabel(tag: string): string {
  return TAG_LABEL[tag.trim().toLowerCase()] ?? tag.trim();
}
// 模型串（simba-3.5 / inworld-tts-2 / gemini-3.8-flash-lite-tts 等）：
// 带数字或模型关键词的一律不是风格词
export function isStyleTag(tag: string): boolean {
  const t = tag.trim();
  if (!t || /^\d+$/.test(t) || /\d/.test(t)) return false;
  if (NON_STYLE_TAGS.has(t.toLowerCase())) return false;
  if (/(tts|simba|flash|preview|model)/i.test(t)) return false;
  return true;
}
// 卡片/搜索结果上显示的标签：翻译 + 去非风格 + 同义去重
export function displayTags(tags: string[]): string[] {
  return [...new Set(tags.filter(isStyleTag).map(tagLabel))];
}
// 纯数字作者是平台内部 ID、服务商名当作者也是重复信息，都不显示；
// 正常名字才显示
export function displayAuthor(author: string): string {
  const a = author.trim();
  if (!a || /^\d+$/.test(a)) return "";
  if (NON_STYLE_TAGS.has(a.toLowerCase())) return "";
  return a;
}
