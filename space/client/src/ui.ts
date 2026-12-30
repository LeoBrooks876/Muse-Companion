// 内部识别版本号：只在备份页页脚与 index.html meta 里，不进空间名称/标题。
// 发版时改这里 + index.html 的 app-version meta，两处保持一致。
export const APP_VERSION = "v2.0.23";

// 共享样式常量（v1.8.0-P1 四级按钮规范，主色/表面走 theme.css 变量）。
// 所有按钮统一：cursor-pointer / hover / active:scale / focus-visible 环 /
// disabled 态。只读徽标用 chipReadonly（小圆角），可点胶囊用 chipAction
// （全圆角），一眼区分「能点」和「只读」。
const btnBase =
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 py-2 text-sm transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 disabled:cursor-not-allowed disabled:opacity-45";
export const btnPrimary =
  `${btnBase} bg-[var(--accent)] font-medium text-[var(--on-accent)] hover:bg-[var(--accent-hover)]`;
// 紧凑工具栏按钮（v1.8.0-P2 2.0）：列表顶栏操作专用，浅描边小药丸，
// 不与选中分段胶囊抢焦点；实心 btnPrimary 只留弹窗保存/发送/立即备份。
export const btnCompact =
  "inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-medium transition hover:bg-[var(--surface-subtle)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 disabled:cursor-not-allowed disabled:opacity-45";
export const btnSecondary =
  `${btnBase} border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]`;
// 旧名别名兼容存量调用点，阶段二逐步换新名
export const btnGhost = btnSecondary;
export const btnQuiet =
  `${btnBase} text-[var(--dim)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]`;
export const btnDanger =
  `${btnBase} text-[var(--bad)] hover:bg-[var(--bad-soft)]`;

export const chipReadonly =
  "inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-md bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] text-[var(--dim)]";
export const chipAction =
  "inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium transition hover:bg-[var(--surface-subtle)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 disabled:cursor-not-allowed disabled:opacity-45";

export const h2 = "font-serif-d text-lg font-semibold";
export const h3 = "font-serif-d text-base font-semibold";

// 主题色（v1.8.0-P1）：warm 暖陶 / slate 雾蓝 / rose 玫瑰，
// 存 localStorage，index.html 启动脚本同步读取防首屏闪色。
export type AccentKey = "warm" | "slate" | "rose";
export const ACCENT_STORAGE_KEY = "mp-theme-accent";
export const ACCENTS: { key: AccentKey; label: string; swatch: string }[] = [
  { key: "warm", label: "暖陶", swatch: "#b46444" },
  { key: "slate", label: "雾蓝", swatch: "#3e6b89" },
  { key: "rose", label: "玫瑰", swatch: "#c94d6e" },
];
export function currentAccent(): AccentKey {
  const v = document.documentElement.dataset.accent;
  return v === "slate" || v === "rose" ? v : "warm";
}
export function applyAccent(key: AccentKey) {
  document.documentElement.dataset.accent = key;
  try { localStorage.setItem(ACCENT_STORAGE_KEY, key); } catch { /* 隐私模式下仅本次生效 */ }
}

// 提示语气判定：不再只靠「已」开头，错误红、成功绿、进行中中性
export function noticeTone(msg: string): "ok" | "bad" | "info" {
  if (/失败|错误|没.*出来|没打开|不一致|拒绝|过期|不对|无法|异常|未通过|不能为空|先填|先选|先切换|校验|超时|等太久|格式不对|不存在|不能.*删除|最后一个/.test(msg)) return "bad";
  if (/^(已|完成|生成完成|核对全部通过)/.test(msg) || /全部通过|已保存|已生成|已添加|已删除|已彻底删除|已切换|已创建|已收进|已换上|已开启|已同步|已覆盖|已按.*刷新/.test(msg)) return "ok";
  return "info";
}
export const noticeColor = (msg: string) =>
  noticeTone(msg) === "bad" ? "var(--bad)"
  : noticeTone(msg) === "ok" ? "var(--ok)" : "var(--dim)";
