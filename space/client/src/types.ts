import type { ApiResponse } from "./api";
import type { api } from "./api";

export type HomeSummary = ApiResponse<typeof api, "home_summary">;

export function fmtDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function fmtTime(ms: number): string {
  // v2.0.1 备份等时间按北京时间展示，避免 UTC 环境差 8 小时
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

// 语音服务商显示名（全站唯一真源，edge 统一「微软语音」）
export const SERVICE_LABEL: Record<string, string> = {
  fish: "Fish Audio", speechify: "Speechify", inworld: "Inworld",
  gemini: "Gemini", edge: "微软语音",
};

// 表单脏判断浅比对（替代渲染期 JSON.stringify）
export function shallowEqual(a: object, b: object): boolean {
  const ka = Object.keys(a); const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) =>
    (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
}
