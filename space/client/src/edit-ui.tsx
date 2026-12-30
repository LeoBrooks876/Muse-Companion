import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { fileToBase64 } from "@hatch/space-sdk/client";
import { btnDanger, btnGhost, btnPrimary, btnSecondary, noticeColor, noticeTone } from "./ui";
import { IconClose, IconTrash } from "./icons";
import { useToast } from "./toast";
import { useOverlay } from "./shared-ui";

// 全站编辑控件：真开关、表单字段、两步确认删除、保存条、选图。
// 全站所有“设置/选项”都走这里，不再用只读药丸冒充可改。

export const inputCls =
  "w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] transition focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30";
export const labelCls = "block text-xs font-medium text-[var(--dim)]";

export function Toggle({ label, checked, onChange, disabled, small = false }: {
  label: string; checked: boolean;
  onChange: (v: boolean) => void; disabled?: boolean; small?: boolean;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked}
      aria-label={`${label}开关，当前${checked ? "开" : "关"}`}
      disabled={disabled} onClick={() => onChange(!checked)}
      className={`relative ${small ? "h-7 w-12" : "h-8 w-14"} shrink-0 cursor-pointer rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 disabled:cursor-not-allowed disabled:opacity-40`}
      style={{ backgroundColor: checked ? "var(--accent)" : "var(--border)" }}>
      <span aria-hidden
        className={`absolute ${small ? "top-0.5" : "top-1"} h-6 w-6 rounded-full bg-white shadow transition-all`}
        style={{ left: checked ? (small ? "22px" : "26px") : (small ? "2px" : "4px") }} />
      <span className="sr-only">{checked ? "开" : "关"}</span>
    </button>
  );
}

export function SwitchRow({ label, desc, checked, onChange, disabled }: {
  label: string; desc?: string; checked: boolean;
  onChange: (v: boolean) => void; disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-[7rem] flex-1">
        <p className="whitespace-nowrap text-sm font-medium">{label}</p>
        {desc && <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">{desc}</p>}
      </div>
      <Toggle label={label} checked={checked} onChange={onChange} disabled={disabled} />
    </div>
  );
}

export function TextField({ label, value, onChange, textarea, rows = 3, placeholder, type }: {
  label: string; value: string; onChange: (v: string) => void;
  textarea?: boolean; rows?: number; placeholder?: string; type?: string;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label className={labelCls} htmlFor={id}>{label}</label>
      {textarea ? (
        <textarea id={id} aria-label={label} value={value} rows={rows} placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)} className={`${inputCls} mt-1`} />
      ) : (
        <input id={id} aria-label={label} type={type ?? "text"} value={value} placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)} className={`${inputCls} mt-1`} />
      )}
    </div>
  );
}

export function SaveBar({ dirty, saving, onSave, feedback, saveLabel = "保存" }: {
  dirty: boolean; saving: boolean; onSave: () => void;
  feedback: string; saveLabel?: string;
}) {
  // v1.8.0-P1：保存成功反馈同步弹全局 Toast（就近文字阶段二再收）
  const toast = useToast();
  const prevFeedback = useRef(feedback);
  useEffect(() => {
    if (feedback && feedback !== prevFeedback.current
      && noticeTone(feedback) === "ok") {
      toast.success(feedback);
    }
    prevFeedback.current = feedback;
  }, [feedback, toast]);
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <button type="button" disabled={!dirty || saving} onClick={onSave}
        className={btnPrimary}>
        {saving ? "保存中…" : dirty ? saveLabel : "已保存"}
      </button>
      {dirty && !saving && <span className="text-xs text-[var(--dim)]">有未保存的修改</span>}
      {feedback && (
        <span role="status" className="text-sm"
          style={{ color: noticeColor(feedback) }}>
          {feedback}
        </span>
      )}
    </div>
  );
}

// 两步确认：先点删除，再点确认删除，避免误删也避免弹窗被沙箱拦。
export function ConfirmButton({ label, confirmLabel, onConfirm, disabled, showTrashIcon }: {
  label: string; confirmLabel: string; onConfirm: () => void; disabled?: boolean;
  // 默认仅删除/清空类挂垃圾桶图标（如「归档」「一键停」「从此恢复」不挂）
  showTrashIcon?: boolean;
}) {
  const trash = showTrashIcon ?? /删|清空/.test(label);
  const [arming, setArming] = useState(false);
  if (!arming) {
    return (
      <button type="button" disabled={disabled} onClick={() => setArming(true)}
        className={`${btnDanger} px-3.5 py-1.5`}>
        {trash && <IconTrash size={16} />} {label}
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap gap-2">
      <button type="button" disabled={disabled}
        onClick={() => { setArming(false); onConfirm(); }}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--bad)] px-3.5 py-1.5 text-sm font-medium text-white transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--bad)]/50 disabled:cursor-not-allowed disabled:opacity-45">
        {confirmLabel}
      </button>
      <button type="button" disabled={disabled} onClick={() => setArming(false)}
        className={`${btnSecondary} px-3.5 py-1.5`}>
        取消
      </button>
    </span>
  );
}

export type PickedImage = { dataBase64: string; mimeType: string; previewUrl: string };

// 选图：本地预览 + 转 base64 交服务端落 blob；不选则保持原图。
export function ImagePick({ label, picked, onPick, currentUrl }: {
  label: string; picked: PickedImage | null;
  onPick: (img: PickedImage | null) => void; currentUrl?: string | null;
}) {
  const [error, setError] = useState("");
  const prevPreview = useRef<string | null>(null);
  useEffect(() => {
    const url = picked?.previewUrl ?? null;
    if (prevPreview.current && prevPreview.current !== url) {
      URL.revokeObjectURL(prevPreview.current);
    }
    prevPreview.current = url;
  }, [picked?.previewUrl]);
  useEffect(() => () => {
    if (prevPreview.current) URL.revokeObjectURL(prevPreview.current);
  }, []);
  return (
    <div>
      <span className={labelCls}>{label}</span>
      <div className="mt-1.5 flex flex-wrap items-center gap-3">
        {(picked?.previewUrl || currentUrl) && (
          <img src={picked?.previewUrl ?? currentUrl ?? ""} alt={`${label}预览`}
            className="h-20 w-16 rounded-lg border border-[var(--border)] object-contain bg-[var(--bg)]" />
        )}
        <label className={`${btnGhost} cursor-pointer`}>
          {picked ? "换一张" : currentUrl ? "替换图片" : "选择图片"}
          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif"
            aria-label={label} className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (file.size > 6_500_000) {
                setError("图片太大（上限约 6MB），换一张小一点的");
                return;
              }
              try {
                const r = await fileToBase64(file);
                setError("");
                onPick({
                  dataBase64: r.dataBase64, mimeType: r.mimeType,
                  previewUrl: URL.createObjectURL(file),
                });
              } catch {
                setError("读图失败，换一张试试");
              }
            }} />
        </label>
        {picked && (
          <button type="button" onClick={() => onPick(null)}
            className="text-sm text-[var(--dim)]">不用新图</button>
        )}
      </div>
      {error && <p role="alert" className="mt-1 text-xs" style={{ color: "var(--bad)" }}>{error}</p>}
    </div>
  );
}

export function FormShell({ title, children, onClose }: {
  title: string; children: ReactNode; onClose: () => void;
}) {
  // v1.8.0-P1：Esc 关闭 + 锁底滚 + 桌面弹窗/手机底部 Sheet 动效
  useOverlay(onClose);
  return (
    <div role="dialog" aria-modal="true" aria-label={title}
      className="anim-fade fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center sm:p-6"
      onClick={onClose}>
      <div
        className="anim-sheet max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-[var(--radius)] bg-[var(--surface)] p-5 pb-safe shadow-[var(--shadow-card)] sm:rounded-[var(--radius)]"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-serif-d text-lg font-semibold">{title}</h3>
          <button type="button" aria-label={`关闭${title}`} onClick={onClose}
            className="shrink-0 cursor-pointer rounded-full p-1.5 text-[var(--dim)] transition hover:bg-[var(--surface-subtle)] hover:text-[var(--text)] active:scale-[0.98]">
            <IconClose size={18} /></button>
        </div>
        <div className="mt-4 space-y-3.5">{children}</div>
      </div>
    </div>
  );
}

// 弹出菜单关闭 hook：点击菜单容器外部或按 Esc 时关闭。
// 用法：const ref = useDismissMenu(open, () => setOpen(false));
// 把 ref 挂到包住触发按钮+菜单的 relative 容器上。
export function useDismissMenu<T extends HTMLElement = HTMLSpanElement>(
  open: boolean, onClose: () => void,
) {
  const ref = useRef<T | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return ref;
}

export const errMsg = (e: unknown, fallback: string) =>
  e instanceof Error ? e.message : fallback;
