import { z } from "@hatch/space-sdk";
import { localTimeParts } from "./shared";

// v1.7.0 小诗时间感知：按角色 timezone + 星期几推导时段状态。
// 手动同步（statusSource=manual）在同一时段内覆盖自动推导，
// 跨时段自动过期，面板/支线/主动找你共用同一时间源。
// 支线设定时间（story.time / 进行状态 time）优先，不被真实时段冲掉。

export const timeStateOut = z.object({
  timezone: z.string(),
  localDate: z.string(),
  localTime: z.string(),
  weekday: z.string(),
  isWeekend: z.boolean(),
  periodKey: z.string(),
  periodLabel: z.string(),
  location: z.string(),
  activity: z.string(),
  mood: z.string(),
  expression: z.string(),
  outfitHint: z.string(),
  lighting: z.string(),
  source: z.enum(["auto", "manual"]),
  stale: z.boolean(),
  statusUpdatedAt: z.string(),
  manualLocation: z.string(),
  manualMood: z.string(),
  manualActivity: z.string(),
});
export type TimeState = z.infer<typeof timeStateOut>;

type DocLike = {
  timezone?: string; city?: string; role?: string;
  location?: string; mood?: string; expression?: string;
  activity?: string; statusNote?: string; statusUpdatedAt?: string;
  statusSource?: string; statusPeriod?: string;
  defaultOutfit?: string; outfit?: string;
};

type Period = {
  key: string; label: string;
  work: [string, string, string, string, string, string];
  rest: [string, string, string, string, string, string];
};
// [location, activity, mood, expression, outfitHint, lighting]
const PERIODS: { until: number; p: Period }[] = [
  { until: 5, p: { key: "deep-night", label: "深夜",
    work: ["家里卧室", "已经睡下，手机放在床头", "困倦安静", "睡意朦胧", "睡衣", "床头暖黄小灯与窗外微弱夜色"],
    rest: ["家里卧室", "已经睡下，手机放在床头", "困倦安静", "睡意朦胧", "睡衣", "床头暖黄小灯与窗外微弱夜色"] } },
  { until: 7, p: { key: "dawn", label: "清晨",
    work: ["家里", "刚起床洗漱，准备出门", "清醒带一点惺忪", "揉着眼睛慢慢清醒", "居家服，正准备换出门衣服", "清晨柔和自然光"],
    rest: ["家里", "睡到自然醒，慢悠悠起床", "松弛慵懒", "惺忪又满足", "居家服", "清晨柔和自然光"] } },
  { until: 9, p: { key: "morning", label: "上午",
    work: ["上班路上 / 刚到工位", "通勤路上或刚坐下整理今天的安排", "清醒利落", "专注", "出门通勤装", "上午明亮自然光"],
    rest: ["家里 / 楼下", "吃早餐、散步或处理一点私事", "松弛", "轻松", "休闲日常装", "上午明亮自然光"] } },
  { until: 12, p: { key: "forenoon", label: "上午",
    work: ["办公室", "在工位处理工作、开会或改方案", "专注", "认真", "工作日常装", "写字楼落地窗自然光"],
    rest: ["家里 / 外出", "休息日自己的安排，不赶时间", "松弛", "轻松", "休闲日常装", "上午自然光"] } },
  { until: 14, p: { key: "noon", label: "中午",
    work: ["办公室 / 楼下餐馆", "午休吃饭，顺手回消息", "放松下来", "带一点倦意", "工作日常装", "正午明亮日光"],
    rest: ["家里 / 外面吃饭", "午饭和午休", "松弛", "满足", "休闲日常装", "正午明亮日光"] } },
  { until: 18, p: { key: "afternoon", label: "下午",
    work: ["办公室", "下午继续处理工作，偶尔喝杯咖啡提神", "专注带一点疲惫", "认真", "工作日常装", "下午斜射自然光"],
    rest: ["家里 / 外出", "休息日下午自己的安排", "松弛", "轻松", "休闲日常装", "下午斜射自然光"] } },
  { until: 20, p: { key: "evening", label: "傍晚",
    work: ["下班路上 / 刚到家", "下班回家，路上或刚进门换鞋", "松一口气", "疲惫里带放松", "通勤装，正准备换居家服", "傍晚暮色与初亮的路灯"],
    rest: ["家里 / 外面", "傍晚散步或准备晚饭", "松弛", "轻松", "休闲日常装", "傍晚暮色"] } },
  { until: 23, p: { key: "night", label: "晚上",
    work: ["家里", "在家放松，洗澡、看剧或处理一点私事（除非手动状态写明加班）", "放松", "柔和", "居家服", "室内暖黄灯光与窗外夜色"],
    rest: ["家里", "在家放松，洗澡、看剧或和朋友聊天", "放松", "柔和", "居家服", "室内暖黄灯光与窗外夜色"] } },
  { until: 24, p: { key: "late-night", label: "深夜",
    work: ["家里卧室", "准备睡觉，睡前刷一会儿手机", "困倦", "睡意渐浓", "睡衣", "床头暖黄小灯"],
    rest: ["家里卧室", "准备睡觉，睡前刷一会儿手机", "困倦", "睡意渐浓", "睡衣", "床头暖黄小灯"] } },
];

export function periodKeyOf(at: number, tz: string): string {
  const { date, hour } = localTimeParts(at, tz);
  const p = PERIODS.find((x) => hour < x.until)?.p ?? PERIODS[PERIODS.length - 1]!.p;
  return `${date}:${p.key}`;
}

export function deriveTimeState(doc: DocLike | null | undefined, now = Date.now()): TimeState {
  const tz = doc?.timezone || "Asia/Shanghai";
  const parts = localTimeParts(now, tz);
  const period = PERIODS.find((x) => parts.hour < x.until)?.p
    ?? PERIODS[PERIODS.length - 1]!.p;
  const isWeekend = parts.weekday === "Sat" || parts.weekday === "Sun";
  const [location, activity, mood, expression, outfitHint, lighting] =
    isWeekend ? period.rest : period.work;
  const periodKey = `${parts.date}:${period.key}`;
  const updatedMs = doc?.statusUpdatedAt ? Date.parse(doc.statusUpdatedAt) : NaN;
  const manualFresh = doc?.statusSource === "manual"
    && !!doc?.location
    && (doc?.statusPeriod
      ? doc.statusPeriod === periodKey
      : Number.isFinite(updatedMs) && periodKeyOf(updatedMs, tz) === periodKey);
  const stale = !!doc?.location && !manualFresh
    && (!Number.isFinite(updatedMs) || now - updatedMs > 3 * 3600_000
      || periodKeyOf(updatedMs, tz) !== periodKey);
  const hh = String(parts.hour).padStart(2, "0");
  const mm = String(parts.minute).padStart(2, "0");
  const weekdayCn: Record<string, string> = {
    Mon: "周一", Tue: "周二", Wed: "周三", Thu: "周四",
    Fri: "周五", Sat: "周六", Sun: "周日",
  };
  return {
    timezone: tz,
    localDate: parts.date,
    localTime: `${hh}:${mm}`,
    weekday: weekdayCn[parts.weekday] ?? parts.weekday,
    isWeekend,
    periodKey,
    periodLabel: period.label,
    location: manualFresh ? (doc?.location ?? location) : location,
    activity: manualFresh ? (doc?.activity || activity) : activity,
    mood: manualFresh ? (doc?.mood || mood) : mood,
    expression: manualFresh ? (doc?.expression || expression) : expression,
    outfitHint,
    lighting,
    source: manualFresh ? "manual" : "auto",
    stale,
    statusUpdatedAt: doc?.statusUpdatedAt ?? "",
    manualLocation: doc?.location ?? "",
    manualMood: doc?.mood ?? "",
    manualActivity: doc?.activity ?? "",
  };
}

export function timeStateLines(
  doc: DocLike | null | undefined, pron = "TA", now = Date.now(),
): string {
  const t = deriveTimeState(doc, now);
  return [
    `真实时间（${t.timezone}）：${t.localDate} ${t.weekday} ${t.localTime}，${t.periodLabel}${t.isWeekend ? "（休息日）" : ""}。`,
    `${pron}此刻（${t.source === "manual" ? "手动同步，本时段内有效" : "按时段自动推导"}）：${t.location} · ${t.mood}（${t.expression}）· ${t.activity}。光线：${t.lighting}。穿着提示：${t.outfitHint}（已有当前穿着时以当前穿着为准，不擅自换装）。`,
    t.stale
      ? `注意：面板手动状态（${t.manualLocation} · ${t.manualMood}）已跨时段过期，不要再按旧状态说话或发图。`
      : "",
  ].filter(Boolean).join("\n");
}
