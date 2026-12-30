import { useEffect, useRef, useState, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { api } from "./api";
import { btnPrimary } from "./ui";
import { ToastProvider, useToast } from "./toast";
import {
  IconBookOpen, IconCompass, IconImage, IconMapPin, IconShirt, IconUser,
  IconUsers,
  IconVolume, type IconProps,
} from "./icons";
import { backfillThumbnailsOnFirstLoad } from "./thumbs";
import { PlayerProvider } from "./shared-ui";
import type { TabKey } from "./tabs/ProfileTab";
import type { PerfInfo } from "./tabs/BackupTab";

// 构建器内联单 bundle（lazy 不分包、实测还略大），静态导入即可；
// 冷打开靠 index.html 加载提示+看门狗、home_summary 自动重试、封面渐进加载兜底。
import ProfileTab from "./tabs/ProfileTab";
import HallTab, { type HallSegment } from "./tabs/HallTab";
import { CharacterSwitcher, TopBarActions } from "./multi-ui";
import VoiceTab from "./tabs/VoiceTab";
import WardrobeTab from "./tabs/WardrobeTab";
import AlbumTab from "./tabs/AlbumTab";
import ScenesTab from "./tabs/ScenesTab";
import StoryTab from "./tabs/StoryTab";
import BackupTab from "./tabs/BackupTab";
import VisitTab from "./tabs/VisitTab";
import GuestPortal from "./GuestPortal";

// v1.8.0 一级导航 7 个带图标高频页签；备份退入右上角齿轮
// （#tab=backup 深链完全保留兼容，TabKey 仍含 backup）。
// P2：手机 < sm 下「角色大厅」简写「大厅」，7 页签均分不挤。
const TABS: {
  key: TabKey; label: string; shortLabel?: string;
  Icon: (p: IconProps) => ReactElement;
}[] = [
  { key: "hall", label: "角色大厅", shortLabel: "大厅", Icon: IconUsers },
  { key: "profile", label: "档案", Icon: IconUser },
  { key: "wardrobe", label: "衣橱", Icon: IconShirt },
  { key: "album", label: "相册", Icon: IconImage },
  { key: "scenes", label: "场景", Icon: IconMapPin },
  { key: "story", label: "故事", Icon: IconBookOpen },
  { key: "voice", label: "声音", Icon: IconVolume },
  { key: "visit", label: "出游", Icon: IconCompass },
];
const TAB_LABEL: Record<TabKey, string> = {
  hall: "角色大厅", profile: "档案", voice: "声音", wardrobe: "衣橱",
  album: "相册", scenes: "场景", story: "故事", backup: "备份", visit: "出游",
};

// 页签+分段写 URL hash（#tab=wardrobe&seg=mall），刷新/重开回到原处。
// v2.0.13 再加 localStorage 兜底：宿主重载 iframe 时可能不带 hash，
// 没有兜底就默认回档案主页（主人反馈「收到消息就跳回主页」的一环）。
const POS_KEY = "mp-position";
function storedPosition(): { tab: TabKey; seg: string } | null {
  try {
    const raw = localStorage.getItem(POS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { tab?: string; seg?: string };
    const key = parsed.tab as TabKey | undefined;
    if (!key || !(key === "backup" || TABS.some((t) => t.key === key))) return null;
    return { tab: key, seg: typeof parsed.seg === "string" ? parsed.seg : "" };
  } catch { return null; }
}
function persistPosition(tab: TabKey, seg: string) {
  try { localStorage.setItem(POS_KEY, JSON.stringify({ tab, seg })); }
  catch { /* 隐私模式下只靠 hash */ }
}
function tabFromHash(): TabKey | null {
  const m = window.location.hash.match(/tab=([a-z]+)/);
  const key = m?.[1] as TabKey | undefined;
  return key && (key === "backup" || TABS.some((t) => t.key === key)) ? key : null;
}
function segFromHash(): string {
  return window.location.hash.match(/seg=([a-z]+)/)?.[1] ?? "";
}

export function App() {
  return (
    <PlayerProvider>
      <ToastProvider>
        <AppGate />
      </ToastProvider>
    </PlayerProvider>
  );
}

// v2.0.0 首屏门卫（M3）：只调 guest_whoami 分流。主人进完整端，
// 非主人直接挂 GuestPortal（零私密请求）；whoami 自动重试，
// 仍失败给重试页，绝不白屏锁死主人（审计风险点 2）。
function AppGate() {
  const whoami = useQuery({
    queryKey: ["guest-whoami"],
    retry: 3,
    retryDelay: (attempt) => Math.min(600 * 2 ** attempt, 3000),
    staleTime: 60_000,
    // v2.0.13 重拉时保留旧身份结果，绝不因一次重拉失败卸载整页
    // （卸载会丢房间等内存状态，看起来像被刷回主页）。
    placeholderData: (previousData) => previousData,
    queryFn: () => api.guest_whoami({}),
  });
  if (whoami.isPending) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] text-[var(--dim)]">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <p className="text-sm">正在开门…</p>
      </div>
    );
  }
  if (whoami.isError && !whoami.data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-5 text-[var(--text)]">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <div className="max-w-sm text-center">
          <p className="text-sm" role="alert">
            没确认身份就先不开门，免得误伤。网络或服务端醒来后重试即可，你的数据没事。
          </p>
          <button type="button" disabled={whoami.isFetching}
            onClick={() => void whoami.refetch()}
            className={`${btnPrimary} mt-4 px-5 py-2.5`}>
            {whoami.isFetching ? "正在重试…" : "重新开门"}
          </button>
        </div>
      </div>
    );
  }
  if (!whoami.data.isOwner) return <GuestPortal />;
  return <Shell />;
}

function Shell() {
  const queryClient = useQueryClient();
  // 首屏单请求：封面+概要+计数（home_summary）；详情各页签按需拉
  const fetchMs = useRef<number | null>(null);
  const state = useQuery({
    queryKey: ["home-summary"],
    // 冷打开时服务端可能还在唤醒：自动重试两次（间隔递增）自愈，
    // 还失败才露出「重新打开」按钮，不长时间转圈像打不开
    retry: 2,
    retryDelay: (attempt) => Math.min(800 * 2 ** attempt, 3000),
    staleTime: 30_000,
    placeholderData: (previousData) => previousData,
    queryFn: async () => {
      const t0 = performance.now();
      const data = await api.home_summary({});
      fetchMs.current = performance.now() - t0;
      return data;
    },
  });
  const [tab, setTab] = useState<TabKey>(
    () => tabFromHash() ?? storedPosition()?.tab ?? "profile");
  const [seg, setSeg] = useState<string>(
    () => segFromHash() || (tabFromHash() ? "" : storedPosition()?.seg ?? ""));
  const toast = useToast();
  const defaultedRef = useRef(false);
  const [perf, setPerf] = useState<PerfInfo>({ coldMs: null, switches: [] });
  const railRef = useRef<HTMLDivElement>(null);
  const switchStart = useRef<number | null>(null);
  const invalidate = () => {
    void queryClient.invalidateQueries();
  };

  useEffect(() => {
    const onHash = () => {
      const t = tabFromHash();
      if (t) { setTab(t); persistPosition(t, segFromHash()); }
      setSeg(segFromHash());
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // 空库首装无角色自动落大厅；有角色老用户默认档案（无 hash 时）
  useEffect(() => {
    if (!state.data || defaultedRef.current) return;
    defaultedRef.current = true;
    if (!tabFromHash() && !storedPosition()
      && state.data.characters.filter((c) => !c.archived).length === 0) {
      setTab("hall");
      window.history.replaceState(null, "", "#tab=hall");
    }
  }, [state.data]);

  useEffect(() => {
    if (state.data && perf.coldMs == null) {
      setPerf((p) => ({ ...p, coldMs: fetchMs.current }));
    }
  }, [state.data, perf.coldMs]);

  // 页签切换耗时：点击 → 新页签挂载后下一帧
  useEffect(() => {
    if (switchStart.current == null) return;
    const start = switchStart.current;
    switchStart.current = null;
    const raf = requestAnimationFrame(() => {
      const ms = performance.now() - start;
      setPerf((p) => ({
        ...p,
        switches: [
          ...p.switches.filter((s) => s.tab !== TAB_LABEL[tab]),
          { tab: TAB_LABEL[tab], ms },
        ],
      }));
    });
    return () => cancelAnimationFrame(raf);
  }, [tab]);

  // 缩略图齐全时首屏不发补齐请求；不齐全才幂等补齐
  const thumbBackfillTried = useRef(false);
  useEffect(() => {
    if (!state.data || state.data.thumbsComplete || thumbBackfillTried.current) return;
    thumbBackfillTried.current = true;
    void backfillThumbnailsOnFirstLoad()
      .then((changed) => { if (changed) invalidate(); })
      .catch(() => { /* 补齐失败不挡首屏，备份页核对会如实显示 */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.data]);

  // 相册补图（何佳雯 v2.0.15-17 共10张 + 林知遥 v2.0.18 背影/仰拍
  // 坐姿他拍2张）：主人打开空间时幂等补一次（服务端按批查缺补缺+
  // 标记，补过/删过都不再塞），补上才提示刷新。
  const hjwSeedTried = useRef("");
  const charSig = state.data?.characters
    .map((c) => `${c.characterId}:${c.displayName}`).join("|") ?? "";
  useEffect(() => {
    if (!state.data || hjwSeedTried.current === charSig) return;
    hjwSeedTried.current = charSig;
    void api.album_seed_he_jiawen_beach({})
      .then((r) => {
        if (r.added > 0) {
          toast.success(`已给何佳雯补上写真 ${r.added} 张，去相册看看`);
          invalidate();
        }
      })
      .catch(() => { /* 补图失败不挡首屏，下次打开再试 */ });
    void api.album_seed_lin_zhiyao_portraits({})
      .then((r) => {
        if (r.added > 0) {
          toast.success(`已给林知遥补上写真 ${r.added} 张，去相册看看`);
          invalidate();
        }
      })
      .catch(() => { /* 补图失败不挡首屏，下次打开再试 */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.data]);

  const toggleScene = useMutation({
    mutationFn: (id: number) => api.scenes_toggle_favorite({ id }),
    onError: (e) => toast.error(e instanceof Error ? e.message : "收藏切换失败"),
    onSettled: invalidate,
  });
  const togglePhoto = useMutation({
    mutationFn: (id: number) => api.album_toggle_favorite({ id }),
    onError: (e) => toast.error(e instanceof Error ? e.message : "最爱切换失败"),
    onSettled: invalidate,
  });

  const goTab = (key: TabKey, nextSeg?: string) => {
    if (key !== tab) {
      switchStart.current = performance.now();
      window.dispatchEvent(new Event("app-tab-change"));
    }
    setTab(key);
    setSeg(nextSeg ?? "");
    persistPosition(key, nextSeg ?? "");
    // 出游页签保留当前房间号（&room=），重载后回原房间
    let roomSuffix = "";
    if (key === "visit") {
      const room = window.location.hash.match(/room=([A-Za-z0-9_-]+)/)?.[1]
        ?? (() => { try { return localStorage.getItem("mp-visit-room"); }
          catch { return null; } })();
      if (room) roomSuffix = `&room=${room}`;
    }
    window.history.replaceState(null, "",
      `${nextSeg ? `#tab=${key}&seg=${nextSeg}` : `#tab=${key}`}${roomSuffix}`);
    // 桌面/移动各一份导航；移动端两行全可见，滚动只对桌面横排生效
    const navBtn = Array.from(document.querySelectorAll<HTMLElement>(`[data-tab="${key}"]`))
      .find((el) => el.offsetParent !== null);
    navBtn?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    window.scrollTo({ top: 0 });
  };

  const data = state.data;
  const counts = data?.counts;
  // v1.8.0 统一版心：顶栏与 main 全部 max-w-[1120px] 左缘对齐；
  // P2 档案改桌面双栏、故事改双列网格，一并纳入宽屏 wide；
  // 声音/备份单栏表单页在内容内部 max-w-3xl 居中，不整页跳宽。
  const wide = tab === "wardrobe" || tab === "hall" || tab === "scenes"
    || tab === "album" || tab === "profile" || tab === "story";

  // 主导航（桌面同行 / 移动第二行共用同一份标记，CSS 控制显隐）
  const renderNav = () => (
    <nav aria-label="角色陪伴系统页签" role="tablist"
      className="grid grid-cols-4 gap-1 px-2 pb-1.5 sm:flex sm:w-max sm:flex-nowrap sm:items-stretch sm:gap-0.5 sm:px-1 sm:pb-0">
      {TABS.map(({ key, label, shortLabel, Icon }) => {
        const active = tab === key;
        const badge =
          key === "scenes" ? counts?.scenes
          : key === "album" ? counts?.photos
          : key === "wardrobe" ? counts?.outfits
          : key === "story" ? counts?.stories
          : key === "voice" ? counts?.voices
          : undefined;
        return (
          <button key={key} type="button" role="tab" data-tab={key}
            aria-selected={active} aria-pressed={active}
            onClick={() => goTab(key)}
            className={`flex cursor-pointer flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-full px-2 py-1 text-[11px] transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 sm:min-w-0 sm:shrink-0 sm:flex-row sm:gap-1 sm:px-2 sm:py-2 sm:text-sm lg:px-2.5 ${
              active
                ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
                : "text-[var(--dim)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"}`}>
            <span className="sm:hidden"><Icon size={16} /></span>
            <span className="hidden sm:inline-flex"><Icon size={18} /></span>
            {shortLabel ? (
              <>
                <span className="sm:hidden">{shortLabel}</span>
                <span className="hidden sm:inline">{label}</span>
              </>
            ) : label}
            {badge != null && <span className="hidden text-xs opacity-70 lg:inline">{badge}</span>}
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen overflow-x-clip bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />

      {/* v2.0.2 顶栏重做：桌面 [34px圆头像] + 8页签 + [主题/备份]
          单行；移动端第一行头像+名字▾，第二行 8 页签 */}
      <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg)]/95 backdrop-blur">
        <div className="mx-auto flex min-h-[52px] w-full max-w-[1120px] items-center gap-2 px-3">
          <CharacterSwitcher onGoHall={() => goTab("hall")} />
          <div ref={railRef}
            className="rail-scroll hidden min-w-0 flex-1 overflow-x-auto sm:block">
            {renderNav()}
          </div>
          <div className="ml-auto sm:ml-0">
            <TopBarActions onGoBackup={() => goTab("backup")}
              backupActive={tab === "backup"} />
          </div>
        </div>
        <div className="mx-auto w-full max-w-[1120px] sm:hidden">
          {renderNav()}
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1120px] min-w-0 pb-10">
        <div className={wide ? undefined : "mx-auto w-full max-w-3xl"}>
        {state.error && (
          <div role="alert" className="px-5 pt-4">
            <p className="text-sm" style={{ color: "var(--bad)" }}>
              没打开成功：{state.error instanceof Error ? state.error.message : "未知错误"}
            </p>
            <button type="button" disabled={state.isFetching}
              onClick={() => void state.refetch()}
              className={`${btnPrimary} mt-3 px-5 py-2.5`}>
              {state.isFetching ? "正在重试…" : "重新打开"}
            </button>
          </div>
        )}
        <div key={`${data?.characters.find((c) => c.isActive)?.characterId ?? "none"}:${tab}`}
          className="tab-enter">
            {tab === "hall" && (
              <HallTab
                segment={(["library", "mine", "owner"].includes(seg) ? seg : "library") as HallSegment}
                onSegment={(next) => goTab("hall", next === "library" ? undefined : next)}
                onCreated={() => {
                  toast.success("已创建并切换，去档案看看");
                  goTab("profile");
                }}
                onGoProfile={() => goTab("profile")} />
            )}
            {tab === "profile" && (
              <ProfileTab data={data} loading={state.isPending} onGoTab={goTab}
                seg={seg} onSeg={(next) => goTab("profile", next)} />
            )}
            {tab === "voice" && <VoiceTab seg={seg} onSeg={(next) => goTab("voice", next)} />}
            {tab === "wardrobe" && <WardrobeTab seg={seg} onSeg={(next) => goTab("wardrobe", next)} />}
            {tab === "album" && (
              <AlbumTab onToggleFavorite={(id) => togglePhoto.mutate(id)}
                toggling={togglePhoto.isPending} />
            )}
            {tab === "scenes" && (
              <ScenesTab onToggleFavorite={(id) => toggleScene.mutate(id)}
                toggling={toggleScene.isPending} />
            )}
            {tab === "story" && <StoryTab />}
            {tab === "visit" && (
              <VisitTab seg={seg} onSeg={(next) => goTab("visit", next)} />
            )}
            {tab === "backup" && (
              <BackupTab perf={perf} />
            )}
        </div>
        </div>
      </main>
    </div>
  );
}
