// v1.8.0 全局浮动 Toast（P1 建、P2 api 加 useMemo）：取代各页挤压版面的 feedback 文字条。
// success/info 3.2 秒自动淡出（最多堆叠 3 条）；error 驻留带关闭，
// 防错过报错。桌面右下角（常驻播放器打开时上抬）；手机下移到顶栏
// （全局角色栏+页签）之下居中，驻留报错不挡切人与操作按钮（v1.9.3）。
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from "react";
import { IconCheck, IconClose } from "./icons";
import { noticeTone } from "./ui";
import { usePlayer } from "./shared-ui";

type ToastKind = "success" | "error" | "info";
type ToastItem = { id: number; kind: ToastKind; text: string };
type ToastApi = {
  success: (text: string) => void;
  error: (text: string) => void;
  info: (text: string) => void;
};

const ToastContext = createContext<ToastApi>({
  success: () => {}, error: () => {}, info: () => {},
});
export const useToast = () => useContext(ToastContext);

// 存量 setNotice/setFeedback 迁移桥（P2）：按语气分流到全局 Toast，
// 调用点签名不变，页面不再留挤压版面的反馈文字条。
export function useNoticeToast(): (msg: string) => void {
  const toast = useToast();
  return useCallback((msg: string) => {
    if (!msg.trim()) return;
    const tone = noticeTone(msg);
    if (tone === "ok") toast.success(msg);
    else if (tone === "bad") toast.error(msg);
    else toast.info(msg);
  }, [toast]);
}

const MAX_STACK = 3;
const AUTO_DISMISS_MS = 3200;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const player = usePlayer();

  useEffect(() => {
    const clear = () => { for (const t of timers.current.values()) window.clearTimeout(t); timers.current.clear(); setItems([]); };
    window.addEventListener("app-tab-change", clear);
    return () => window.removeEventListener("app-tab-change", clear);
  }, []);
  const timers = useRef(new Map<number, number>());
  const dismiss = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t != null) { window.clearTimeout(t); timers.current.delete(id); }
    setItems((prev) => prev.filter((x) => x.id !== id));
  }, []);
  useEffect(() => () => {
    for (const t of timers.current.values()) window.clearTimeout(t);
    timers.current.clear();
  }, []);
  const push = useCallback((kind: ToastKind, text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const id = nextId.current++;
    setItems((prev) => {
      // 同文案不重复堆叠；超上限挤掉最旧的非 error，error 不被挤掉
      const deduped = prev.filter((t) => t.text !== trimmed);
      const next = [...deduped, { id, kind, text: trimmed }];
      while (next.length > MAX_STACK) {
        const idx = next.findIndex((t) => t.kind !== "error");
        if (idx < 0) break;
        next.splice(idx, 1);
      }
      return next;
    });
    if (kind !== "error") {
      timers.current.set(id, window.setTimeout(() => dismiss(id), AUTO_DISMISS_MS));
    }
  }, [dismiss]);

  // useMemo 稳定 api 引用，消费方 useEffect 依赖 toast 时不无谓重跑
  const api = useMemo<ToastApi>(() => ({
    success: (text) => push("success", text),
    error: (text) => push("error", text),
    info: (text) => push("info", text),
  }), [push]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div aria-live="polite"
        className={`pointer-events-none fixed inset-x-0 top-28 z-[60] flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:top-auto sm:right-5 sm:items-end sm:px-0 ${
          player.track ? "sm:bottom-24" : "sm:bottom-5"}`}>
        {items.map((t) => (
          <div key={t.id} role={t.kind === "error" ? "alert" : "status"}
            className="anim-toast pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm shadow-[var(--shadow-card)]">
            <span aria-hidden className="mt-0.5 shrink-0"
              style={{ color: t.kind === "error" ? "var(--bad)" : t.kind === "success" ? "var(--ok)" : "var(--accent)" }}>
              {t.kind === "success" ? <IconCheck size={16} />
                : t.kind === "error" ? <IconClose size={16} />
                : <span className="block h-2 w-2 translate-y-1 rounded-full bg-current" />}
            </span>
            <span className="min-w-0 flex-1 leading-relaxed">{t.text}</span>
            <button type="button" aria-label="关闭提示" onClick={() => dismiss(t.id)}
              className="shrink-0 rounded-full p-1 text-[var(--dim)] transition hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]">
              <IconClose size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
