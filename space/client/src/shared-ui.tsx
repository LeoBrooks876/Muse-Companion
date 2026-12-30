import {
  createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState,
  type ReactNode, type RefObject,
} from "react";
import {
  IconChevronLeft, IconChevronRight, IconClose, IconPause, IconPlay, IconPlus,
} from "./icons";
import { btnGhost, btnPrimary } from "./ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

// 全站共享 UI：完整图（不裁主体）、全屏查看器（捏合缩放/平移/左右滑动）、
// App 级常驻播放器（切页签不断播）、骨架与空状态。

// 当前角色 id（queryKey 隔离防切人串缓存）
export function useActiveCharacterId(): string {
  const q = useQuery({
    queryKey: ["character-list"], queryFn: () => api.character_list({}),
    staleTime: 60_000,
  });
  return q.data?.activeCharacterId ?? "default";
}

// 搜索防抖（v1.9.0）：输入停 250ms 才触发服务端筛选分页
export function useInvalidateAll() {
  const qc = useQueryClient();
  return () => { void qc.invalidateQueries(); };
}

export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

// 列表底部「加载更多（已显示 X / Y）」（v1.9.0 真分页累加拼接）
export function LoadMoreButton({ shown, total, hasMore, loading, onClick, label }: {
  shown: number; total: number; hasMore: boolean; loading?: boolean;
  onClick: () => void; label: string;
}) {
  if (!hasMore) return null;
  return (
    <div className="mt-4 flex justify-center">
      <button type="button" className={btnGhost} disabled={loading}
        aria-label={label} onClick={onClick}>
        {loading ? "加载中…" : `加载更多（已显示 ${shown} / ${total}）`}
      </button>
    </div>
  );
}

// 全站标准页码分页（v2.0.2，商城/衣橱/相册/场景共用）：
// page 从 1 开始，total 为筛选后总条数；上一页/页码窗口省略/下一页
// + 跳页输入 + 每页 24/48/96。total=0 时不渲染。
// 调用方负责：切换筛选时把 page 重置为 1，offset=(page-1)*pageSize。
export function PaginationBar({ page, pageSize, total, onPage, onPageSize }: {
  page: number; pageSize: number; total: number;
  onPage: (p: number) => void; onPageSize: (n: number) => void;
}) {
  const [jump, setJump] = useState("");
  const uid = useId();
  if (total <= 0) return null;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const cur = Math.min(Math.max(1, page), pageCount);
  // 页码窗口：首尾页 + 当前页左右各 2 页，中间用省略号
  const windowPages: (number | "…")[] = [];
  for (let p = 1; p <= pageCount; p++) {
    if (p === 1 || p === pageCount || Math.abs(p - cur) <= 2) {
      windowPages.push(p);
    } else if (windowPages[windowPages.length - 1] !== "…") {
      windowPages.push("…");
    }
  }
  const go = (p: number) => {
    const next = Math.min(Math.max(1, Math.trunc(p) || 1), pageCount);
    if (next !== cur) onPage(next);
  };
  const submitJump = () => {
    const n = Number(jump);
    if (jump.trim() && Number.isFinite(n)) go(n);
    setJump("");
  };
  const pageBtn = (active: boolean) =>
    `min-w-9 cursor-pointer rounded-full px-2.5 py-1.5 text-sm tabular-nums transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 disabled:cursor-not-allowed disabled:opacity-40 ${
      active
        ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
        : "border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]"}`;
  const sizeOptions = [24, 48, 96].includes(pageSize)
    ? [24, 48, 96] : [pageSize, 24, 48, 96];
  return (
    <nav aria-label="分页" className="mt-5 flex flex-wrap items-center justify-center gap-1.5">
      <span className="mr-1 text-xs text-[var(--dim)]">共 {total} 条</span>
      <button type="button" aria-label="上一页" disabled={cur <= 1}
        onClick={() => go(cur - 1)} className={pageBtn(false)}>
        上一页
      </button>
      {windowPages.map((p, i) => p === "…" ? (
        <span key={`gap-${i}`} aria-hidden className="px-1 text-sm text-[var(--dim)]">…</span>
      ) : (
        <button key={p} type="button" onClick={() => go(p)}
          aria-label={`第 ${p} 页`} aria-current={p === cur ? "page" : undefined}
          className={pageBtn(p === cur)}>
          {p}
        </button>
      ))}
      <button type="button" aria-label="下一页" disabled={cur >= pageCount}
        onClick={() => go(cur + 1)} className={pageBtn(false)}>
        下一页
      </button>
      <span className="ml-1 flex items-center gap-1 text-sm text-[var(--dim)]">
        <label htmlFor={`${uid}-jump`}>跳到</label>
        <input id={`${uid}-jump`} aria-label="跳到第几页" inputMode="numeric"
          type="number" min={1} max={pageCount} value={jump}
          placeholder={String(cur)}
          onChange={(e) => setJump(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submitJump(); }}
          onBlur={submitJump}
          className="w-16 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-center text-sm tabular-nums text-[var(--text)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30" />
        页
        <button type="button" aria-label="确认跳页" onClick={submitJump}
          className={pageBtn(false)}>
          跳转
        </button>
      </span>
      <span className="ml-1 flex items-center gap-1 text-sm text-[var(--dim)]">
        <label htmlFor={`${uid}-size`}>每页</label>
        <select id={`${uid}-size`} aria-label="每页条数" value={pageSize}
          onChange={(e) => onPageSize(Number(e.target.value))}
          className="cursor-pointer rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm tabular-nums text-[var(--text)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30">
          {sizeOptions.map((n) => (
            <option key={n} value={n}>{n} 条</option>
          ))}
        </select>
      </span>
    </nav>
  );
}

export function FitImage({
  src, alt, className = "", imgClassName = "", ambientBlur = false,
  blurSrc, priority = false, thumbSrc, fit = "contain", position = "center",
}: {
  src: string; alt: string; className?: string; imgClassName?: string;
  // v1.8.0-P1 去灰边：网格卡片显式 fit="cover" 铺满（人像 position="top"
  // 防裁头，场景/物品 "center"）；详情/Lightbox 保持默认 contain 不裁切。
  fit?: "cover" | "contain";
  position?: "top" | "center";
  // 网格缩略图默认关双图模糊（滚动帧率），详情/封面开启柔背景
  ambientBlur?: boolean;
  // 模糊背景优先用缩略图，不跟主图抢首屏带宽
  blurSrc?: string | null;
  // 首屏封面优先加载，不走 lazy
  priority?: boolean;
  // 渐进加载：先显示缩略图占位，原图低优先级后台下载、到齐再换上，
  // 首屏不被原图大文件拖住（冷打开慢/打不开的修复之一）
  thumbSrc?: string | null;
}) {
  const [fullLoaded, setFullLoaded] = useState(false);
  useEffect(() => { setFullLoaded(false); }, [src]);
  const progressive = Boolean(thumbSrc && thumbSrc !== src);
  const fitCls = `${fit === "cover" ? "object-cover" : "object-contain"} ${
    position === "top" ? "object-top" : "object-center"}`;
  return (
    <span className={`relative block overflow-hidden bg-[var(--surface-subtle)] ${className}`}>
      {ambientBlur && (
        <img src={blurSrc ?? src} alt="" aria-hidden loading="lazy"
          className="absolute inset-0 h-full w-full scale-110 object-cover opacity-45 blur-xl" />
      )}
      {progressive && !fullLoaded && (
        // 占位缩略图纯装饰：alt 留空，避免与原图 alt 被读屏重复朗读
        <img src={thumbSrc ?? undefined} alt="" aria-hidden
          loading="eager" fetchPriority="high"
          className={`absolute inset-0 h-full w-full ${fitCls} ${imgClassName}`} />
      )}
      <img src={src} alt={alt}
        loading={progressive ? "lazy" : priority ? "eager" : "lazy"}
        fetchPriority={progressive ? "low" : priority ? "high" : undefined}
        decoding="async"
        onLoad={() => setFullLoaded(true)}
        className={`relative h-full w-full ${fitCls} transition-opacity duration-300 ${
          progressive && !fullLoaded ? "opacity-0" : "opacity-100"} ${imgClassName}`} />
    </span>
  );
}

export function Skeleton({ label = "加载中" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="pt-4">
      <div className="h-44 animate-pulse rounded-[var(--radius)] bg-[var(--border)]/60" />
      <div className="mt-3 h-4 w-2/3 animate-pulse rounded bg-[var(--border)]/60" />
      <div className="mt-2 h-4 w-1/2 animate-pulse rounded bg-[var(--border)]/60" />
      <span className="sr-only">{label}…</span>
    </div>
  );
}

export function EmptyState({ text, actionLabel, onAction }: {
  text: string; actionLabel?: string; onAction?: () => void;
}) {
  return (
    <div className="mt-6 rounded-[var(--radius)] bg-[var(--surface-subtle)] px-5 py-8 text-center">
      <p className="text-sm text-[var(--dim)]">{text}</p>
      {actionLabel && onAction && (
        <button type="button" onClick={onAction} className={`${btnPrimary} mt-3`}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export type LightboxItem = { src: string; title: string; note?: string };

export function Lightbox({
  items, index, onIndex, onClose, footer,
}: {
  items: LightboxItem[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  footer?: (item: LightboxItem, i: number) => ReactNode;
}) {
  const [scale, setScale] = useState(1);
  const [tx, setTx] = useState(0);
  const [ty, setTy] = useState(0);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    startDist: number; startScale: number; startX: number; startY: number;
    startTx: number; startTy: number; moved: boolean;
  } | null>(null);
  const item = items[index];

  const reset = useCallback(() => { setScale(1); setTx(0); setTy(0); }, []);
  useEffect(() => { reset(); }, [index, reset]);

  const step = useCallback((d: number) => {
    const next = index + d;
    if (next >= 0 && next < items.length) onIndex(next);
  }, [index, items.length, onIndex]);

  // v2.0.21 接入弹层栈：Esc 只关栈顶（本层），锁底滚
  useOverlay(onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") step(-1);
      if (e.key === "ArrowRight") step(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  if (!item) return null;

  const dist = () => {
    const pts = [...pointers.current.values()];
    if (pts.length < 2) return 0;
    const [a, b] = pts as [{ x: number; y: number }, { x: number; y: number }];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={`全屏查看${item.title}`}
      className="fixed inset-0 z-[45] flex flex-col bg-black/95 text-white">
      <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-safe">
        <p className="min-w-0 truncate text-sm font-medium">{item.title}</p>
        <span className="shrink-0 text-xs text-white/70">{index + 1} / {items.length}</span>
        <button type="button" aria-label="关闭全屏查看" onClick={onClose}
          className="flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-white/10 px-3 py-1.5 text-sm transition hover:bg-white/20 active:scale-[0.98]">
          关闭 <IconClose size={16} /></button>
      </div>

      <div className="relative min-h-0 flex-1 touch-none overflow-hidden"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          gesture.current = {
            startDist: dist(), startScale: scale,
            startX: e.clientX, startY: e.clientY,
            startTx: tx, startTy: ty, moved: false,
          };
        }}
        onPointerMove={(e) => {
          if (!pointers.current.has(e.pointerId) || !gesture.current) return;
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const g = gesture.current;
          if (pointers.current.size >= 2 && g.startDist > 0) {
            const next = Math.min(4, Math.max(1, g.startScale * dist() / g.startDist));
            setScale(next);
            if (next === 1) { setTx(0); setTy(0); }
            g.moved = true;
          } else if (scale > 1) {
            setTx(g.startTx + e.clientX - g.startX);
            setTy(g.startTy + e.clientY - g.startY);
            g.moved = true;
          }
        }}
        onPointerUp={(e) => {
          const g = gesture.current;
          pointers.current.delete(e.pointerId);
          if (g && scale === 1 && pointers.current.size === 0) {
            const dx = e.clientX - g.startX;
            if (Math.abs(dx) > 56) step(dx < 0 ? 1 : -1);
          }
          if (pointers.current.size === 0) gesture.current = null;
        }}
        onPointerCancel={(e) => {
          pointers.current.delete(e.pointerId);
          if (pointers.current.size === 0) gesture.current = null;
        }}
        onDoubleClick={() => {
          if (scale > 1) reset(); else setScale(2);
        }}
        onWheel={(e) => {
          const next = Math.min(4, Math.max(1, scale - e.deltaY * 0.002));
          setScale(next);
          if (next === 1) { setTx(0); setTy(0); }
        }}>
        <img src={item.src} alt={item.title} draggable={false}
          className="h-full w-full select-none object-contain"
          style={{
            transform: `translate(${tx}px, ${ty}px) scale(${scale})`,
            transition: pointers.current.size ? "none" : "transform .18s ease",
          }} />
        {items.length > 1 && (
          <>
            <button type="button" aria-label="上一张" onDoubleClick={(e) => e.stopPropagation()} disabled={index <= 0}
              onClick={() => step(-1)}
              className="absolute left-2 top-1/2 flex -translate-y-1/2 cursor-pointer items-center rounded-full bg-white/12 p-2.5 transition hover:bg-white/20 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-30"><IconChevronLeft size={20} /></button>
            <button type="button" aria-label="下一张" onDoubleClick={(e) => e.stopPropagation()} disabled={index + 1 >= items.length}
              onClick={() => step(1)}
              className="absolute right-2 top-1/2 flex -translate-y-1/2 cursor-pointer items-center rounded-full bg-white/12 p-2.5 transition hover:bg-white/20 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-30"><IconChevronRight size={20} /></button>
          </>
        )}
      </div>

      <div className="px-4 pb-safe">
        {item.note && (
          <p className="max-h-20 overflow-y-auto pb-2 text-sm leading-relaxed text-white/85">{item.note}</p>
        )}
        {footer?.(item, index)}
        <div className="flex items-center justify-center gap-2 py-3">
          <button type="button" aria-label="缩小图片"
            onClick={() => { const n = Math.max(1, scale - 0.5); setScale(n); if (n === 1) { setTx(0); setTy(0); } }}
            className="cursor-pointer rounded-full bg-white/10 px-3.5 py-1.5 text-sm transition hover:bg-white/20 active:scale-[0.98]">− 缩小</button>
          <span className="min-w-14 text-center text-xs text-white/70">{Math.round(scale * 100)}%</span>
          <button type="button" aria-label="放大图片"
            onClick={() => setScale(Math.min(4, scale + 0.5))}
            className="flex cursor-pointer items-center gap-1 rounded-full bg-white/10 px-3.5 py-1.5 text-sm transition hover:bg-white/20 active:scale-[0.98]"><IconPlus size={16} /> 放大</button>
          <button type="button" aria-label="还原图片大小" onClick={reset}
            className="cursor-pointer rounded-full bg-white/10 px-3.5 py-1.5 text-sm transition hover:bg-white/20 active:scale-[0.98]">还原</button>
        </div>
        <p className="pb-2 text-center text-[11px] text-white/45">
          原图比例完整显示 · 捏合缩放 · 放大后拖动平移 · 左右滑动翻页
        </p>
      </div>
    </div>
  );
}

// ---- App 级常驻播放器 ----
export type Track = { id: string; title: string; subtitle?: string; src: string };
type PlayerCtx = {
  track: Track | null;
  playing: boolean;
  loading: boolean;
  play: (t: Track) => void;
  toggle: (t: Track) => void;
  preload: (src: string) => void;
  prime: () => void;
};
const PlayerContext = createContext<PlayerCtx>({
  track: null, playing: false, loading: false,
  play: () => {}, toggle: () => {}, preload: () => {}, prime: () => {},
});
export const usePlayer = () => useContext(PlayerContext);

function fmtSec(s: number): string {
  if (!Number.isFinite(s) || s < 0) return "0:00";
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

// prime() 静音 WAV 的 Blob URL 模块级单例（v1.9.3）：只造一次复用，
// 避免每次点击重复 URL.createObjectURL 泄漏。
let silentWavUrl: string | null = null;
function getSilentWavUrl(): string {
  if (silentWavUrl) return silentWavUrl;
  const rate = 8000;
  const samples = 800;
  const buf = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF"); view.setUint32(4, 36 + samples * 2, true);
  writeStr(8, "WAVE"); writeStr(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); writeStr(36, "data");
  view.setUint32(40, samples * 2, true);
  silentWavUrl = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  return silentWavUrl;
}

function PlayerProgress({ audioRef, trackId }: {
  audioRef: RefObject<HTMLAudioElement | null>; trackId: string;
}) {
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(0);
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const onTime = () => setCur(a.currentTime);
    const onMeta = () => setDur(Number.isFinite(a.duration) ? a.duration : 0);
    setCur(a.currentTime || 0);
    setDur(Number.isFinite(a.duration) ? a.duration : 0);
    a.addEventListener("timeupdate", onTime);
    a.addEventListener("loadedmetadata", onMeta);
    a.addEventListener("durationchange", onMeta);
    a.addEventListener("ended", onTime);
    return () => {
      a.removeEventListener("timeupdate", onTime);
      a.removeEventListener("loadedmetadata", onMeta);
      a.removeEventListener("durationchange", onMeta);
      a.removeEventListener("ended", onTime);
    };
  }, [audioRef, trackId]);
  return (
    <div className="mt-1 flex items-center gap-2">
      <span className="text-[11px] tabular-nums text-[var(--dim)]">{fmtSec(cur)}</span>
      <input type="range" aria-label="播放进度" min={0}
        max={dur > 0 ? dur : 0} step={0.1} value={Math.min(cur, dur || 0)}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (audioRef.current) audioRef.current.currentTime = v;
          setCur(v);
        }}
        className="h-1 min-w-0 flex-1 accent-[var(--accent)]" />
      <span className="text-[11px] tabular-nums text-[var(--dim)]">{fmtSec(dur)}</span>
    </div>
  );
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  // 每条音频一个常驻 Audio 元素并按 src 缓存：试听按钮出现时先后台
  // 预加载缓冲，点击时直接播已缓冲的元素。旧版单个元素点击才设源下载，
  // 首次点击要等整段缓冲、界面却已切「暂停/播放中」不出声，
  // 二次点击（缓冲完了）才出声（2026-12-26 主人实测，审计复现）。
  const cacheRef = useRef(new Map<string, HTMLAudioElement>());
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // prime() 在点击手势内先播一小段静音解锁的元素：样音生成要等几秒，
  // 生成完不在手势内 play() 会被浏览器自动播放策略拦截；复用已解锁
  // 的同一元素换 src 播放则放行（2026-12-26 主人实测生成完不出声）。
  const primedRef = useRef<HTMLAudioElement | null>(null);
  const playTokenRef = useRef(0);
  const watchdogRef = useRef<number | null>(null);
  // v1.9.0 音频缓存上限 24 条 LRU：淘汰非当前项时 pause + 去 src +
  // load() 释放解码资源；卸载清理全部 Audio 与未触发看门狗。
  const MAX_AUDIO_CACHE = 24;
  const evictCache = useCallback(() => {
    while (cacheRef.current.size > MAX_AUDIO_CACHE) {
      let evicted = false;
      for (const [key, el] of cacheRef.current) {
        if (el === audioRef.current) continue;
        el.pause();
        el.removeAttribute("src");
        el.load();
        cacheRef.current.delete(key);
        evicted = true;
        break;
      }
      if (!evicted) break;
    }
  }, []);
  useEffect(() => () => {
    if (watchdogRef.current != null) {
      window.clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
    for (const el of cacheRef.current.values()) {
      el.pause();
      el.removeAttribute("src");
      el.load();
    }
    cacheRef.current.clear();
    if (primedRef.current) {
      primedRef.current.pause();
      primedRef.current.removeAttribute("src");
      primedRef.current.load();
      primedRef.current = null;
    }
    audioRef.current = null;
  }, []);
  const [track, setTrack] = useState<Track | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);

  const createAudio = useCallback((): HTMLAudioElement => {
    const a = new Audio();
    a.preload = "auto";
    const isCurrent = () => audioRef.current === a;
    // playing 只认 'playing' 事件（真出声），'play' 只是开始加载，
    // 加载期如实显示「加载中」，不再假报「播放中」。
    a.addEventListener("playing", () => {
      if (!isCurrent()) return;
      setPlaying(true);
      setLoading(false);
    });
    a.addEventListener("waiting", () => {
      if (isCurrent() && !a.paused) setLoading(true);
    });
    a.addEventListener("pause", () => {
      if (!isCurrent()) return;
      setPlaying(false);
      setLoading(false);
    });
    a.addEventListener("ended", () => {
      if (!isCurrent()) return;
      setPlaying(false);
      setLoading(false);
    });
    a.addEventListener("error", () => {
      if (!isCurrent()) return;
      setPlaying(false);
      setLoading(false);
    });
    return a;
  }, []);

  // usePrimed 仅 play() 传 true（v1.9.3 竞态修复）：preload() 在样音
  // 生成等待期间若抢走 prime() 解锁的元素，生成完自动播放会被
  // 浏览器拦截；预加载只建普通元素缓冲，解锁元素留给真播放。
  const getAudio = useCallback((src: string, usePrimed = false): HTMLAudioElement => {
    const cached = cacheRef.current.get(src);
    if (cached) {
      // LRU 触摸：移到队尾
      cacheRef.current.delete(src);
      cacheRef.current.set(src, cached);
      return cached;
    }
    // 优先复用 prime() 已解锁的元素，生成完自动播放不被拦截
    let a = usePrimed ? primedRef.current : null;
    if (a && a !== audioRef.current) {
      primedRef.current = null;
      a.pause();
    } else {
      a = createAudio();
    }
    a.src = src;
    cacheRef.current.set(src, a);
    evictCache();
    return a;
  }, [createAudio, evictCache]);

  // 点击手势内同步调用：播 0.1 秒静音解锁一个待用元素，
  // 之后生成完换上样音 src 自动播放。静音不抢当前播放、不显示播放器。
  const prime = useCallback(() => {
    if (primedRef.current) return;
    const a = createAudio();
    primedRef.current = a;
    a.src = getSilentWavUrl();
    void a.play().catch(() => { /* 解锁失败不挡生成，播时按钮如实可点 */ });
  }, [createAudio]);

  const preload = useCallback((src: string) => {
    // 只建元素触发后台下载缓冲，不播放、不抢当前播放
    getAudio(src);
  }, [getAudio]);

  const startPlay = useCallback((a: HTMLAudioElement) => {
    const token = ++playTokenRef.current;
    setLoading(a.readyState < 3);
    void a.play().catch((e: unknown) => {
      // AbortError 多为被 pause/load 打断，不算失败；其余（自动播放
      // 拦截等）如实回到未播放，按钮恢复「试听」可再点。
      if (e instanceof DOMException && e.name === "AbortError") return;
      if (audioRef.current === a) {
        setPlaying(false);
        setLoading(false);
      }
    });
    // 卡死看门狗：3 秒还没出声且进度没动，自动重载重试一次，
    // 不用主人二次点击。
    if (watchdogRef.current != null) {
      window.clearTimeout(watchdogRef.current);
    }
    watchdogRef.current = window.setTimeout(() => {
      watchdogRef.current = null;
      if (playTokenRef.current !== token) return;
      if (audioRef.current !== a || a.paused || a.ended) return;
      if (a.currentTime > 0.05 || a.readyState >= 3) return;
      a.load();
      void a.play().catch(() => {
        if (audioRef.current === a) {
          setPlaying(false);
          setLoading(false);
        }
      });
    }, 3000);
  }, []);

  const play = useCallback((t: Track) => {
    // 必须在点击手势内同步 play()：延到下一帧（rAF）会丢用户激活。
    const a = getAudio(t.src, true);
    const prev = audioRef.current;
    if (prev && prev !== a) {
      prev.pause();
      try { prev.currentTime = 0; } catch { /* 未加载完忽略 */ }
    }
    audioRef.current = a;
    setTrack(t);
    startPlay(a);
  }, [getAudio, startPlay]);

  const toggle = useCallback((t: Track) => {
    const a = audioRef.current;
    // 按 id 认同一条：刷新后签名 URL 可能变，内容没变，仍应暂停/续播
    if (track?.id === t.id && a) {
      if (a.paused) {
        // 播完再点从头播
        if (a.ended) a.currentTime = 0;
        startPlay(a);
      } else {
        playTokenRef.current += 1;
        a.pause();
      }
    } else {
      play(t);
    }
  }, [track, play, startPlay]);

  const playerValue = useMemo(
    () => ({ track, playing, loading, play, toggle, preload, prime }),
    [track, playing, loading, play, toggle, preload, prime]);
  return (
    <PlayerContext.Provider value={playerValue}>
      {children}
      {track && (
        <>
          <div aria-hidden className="h-[76px]" />
          <div role="region" aria-label="常驻播放器"
            className="fixed inset-x-0 bottom-0 z-[25] border-t border-[var(--border)] bg-[var(--surface)]/97 pb-safe backdrop-blur">
            <div className="mx-auto flex w-full max-w-[1120px] items-center gap-3 px-4 py-2.5">
              <button type="button"
                aria-label={playing || loading ? `暂停${track.title}` : `播放${track.title}`}
                aria-pressed={playing || loading}
                onClick={() => toggle(track)}
                className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)] transition hover:bg-[var(--accent-hover)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50">
                {playing || loading ? <IconPause size={20} /> : <IconPlay size={20} />}
              </button>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {track.title}
                  {track.subtitle && (
                    <span className="ml-2 text-xs font-normal text-[var(--dim)]">{track.subtitle}</span>
                  )}
                  <span className="ml-2 text-xs font-normal" style={{ color: "var(--accent)" }}>
                    {loading ? "加载中…" : playing ? "播放中" : "已暂停"}
                  </span>
                </p>
                <PlayerProgress audioRef={audioRef} trackId={track.id} />
              </div>
              <button type="button" aria-label="关闭播放器"
                onClick={() => {
                  playTokenRef.current += 1;
                  audioRef.current?.pause();
                  setTrack(null);
                  setPlaying(false);
                  setLoading(false);
                }}
                className="shrink-0 cursor-pointer rounded-full p-1.5 text-[var(--dim)] transition hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"><IconClose size={18} /></button>
            </div>
          </div>
        </>
      )}
    </PlayerContext.Provider>
  );
}

export function PlayButton({ track, label, playLabel = "试听", preload = false }: {
  track: Track; label: string; playLabel?: string;
  // 声线试听小文件：按钮出现后空闲时后台预加载，点击即出声；
  // 生成记录等大文件不预加载，只在按下时提前起下载。
  preload?: boolean;
}) {
  const player = usePlayer();
  const active = player.track?.id === track.id;
  const src = track.src;
  const preloadFn = player.preload;
  useEffect(() => {
    if (!preload) return;
    const idle = window.requestIdleCallback?.bind(window);
    if (idle) {
      const id = idle(() => preloadFn(src), { timeout: 2000 });
      return () => window.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(() => preloadFn(src), 300);
    return () => window.clearTimeout(id);
  }, [preload, src, preloadFn]);
  return (
    <button type="button" aria-label={label}
      aria-pressed={active && (player.playing || player.loading)}
      onPointerDown={() => player.preload(track.src)}
      onClick={() => player.toggle(track)}
      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 ${active
        ? "bg-[var(--accent)] font-medium text-[var(--on-accent)] hover:bg-[var(--accent-hover)]"
        : "border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]"}`}>
      {active && player.loading
        ? <><IconPause size={16} /> 加载中…</>
        : active && player.playing
          ? <><IconPause size={16} /> 暂停</>
          : <><IconPlay size={16} /> {playLabel}</>}
    </button>
  );
}

// v1.6.0 共享抽屉壳：人物卡预览与商城详情共用。桌面右侧滑出、
// 移动端底部 Sheet；Esc/遮罩关闭、锁底滚、安全区内边距。
// v2.0.2 头部吸顶：标题+关闭× 固定在抽屉顶部（实底背景防透字），
// 内容滚多远都能关；每次打开（或换标题）自动滚回顶部。
// children 内不要再重复放标题/关闭按钮。
// 轻量弹层栈：只栈顶响应 Escape，栈空才恢复 body 滚动
const overlayStack: symbol[] = [];
let savedOverflow = "";
export function useOverlay(onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const id = Symbol("overlay");
    if (overlayStack.length === 0) savedOverflow = document.body.style.overflow;
    overlayStack.push(id);
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && overlayStack[overlayStack.length - 1] === id) {
        closeRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const i = overlayStack.indexOf(id);
      if (i >= 0) overlayStack.splice(i, 1);
      if (overlayStack.length === 0) document.body.style.overflow = savedOverflow;
    };
  }, []);
}

export function SideDrawer({ label, title, onClose, children, footer, widthClass = "sm:w-[460px] sm:max-w-[460px]" }: {
  label: string; onClose: () => void; children: ReactNode;
  // 头部显示标题；不传则从 label 去掉「角色卡预览/服装详情/故事详情」前缀
  title?: string;
  footer?: ReactNode;
  // 桌面抽屉宽度（阶段二故事沉浸聊天传 sm:w-[680px] sm:max-w-[680px]）
  widthClass?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const heading = title
    ?? label.replace(/^(角色卡预览|服装详情|故事详情)/, "");
  useOverlay(onClose);
  // 每次打开/换内容滚回顶部，不停在上次滚动位置
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [label, title]);
  return (
    <div role="dialog" aria-modal="true" aria-label={label}
      className="anim-fade fixed inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-stretch sm:justify-end"
      onClick={onClose}>
      <article
        className={`anim-drawer flex max-h-[92vh] w-full max-w-lg flex-col rounded-t-[var(--radius)] bg-[var(--surface)] pb-safe sm:h-full sm:max-h-none sm:rounded-none ${widthClass}`}
        onClick={(e) => e.stopPropagation()}>
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          <div className="sticky top-0 z-20 flex items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-5 py-3">
            <h3 className="min-w-0 flex-1 truncate font-serif-d text-lg font-semibold leading-snug">
              {heading || label}
            </h3>
            <button type="button" aria-label={`关闭${label}`} onClick={onClose}
              className="shrink-0 cursor-pointer rounded-full p-1.5 text-[var(--dim)] transition hover:bg-[var(--surface-subtle)] hover:text-[var(--text)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50">
              <IconClose size={18} />
            </button>
          </div>
          {children}
        </div>
        {footer && (
          <div className="border-t border-[var(--border)] bg-[var(--surface)] px-5 py-3">
            {footer}
          </div>
        )}
      </article>
    </div>
  );
}
