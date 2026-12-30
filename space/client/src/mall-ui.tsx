import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, type ApiResponse } from "./api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { btnCompact, btnGhost, btnPrimary, btnQuiet, chipReadonly } from "./ui";
import { IconClose, IconPlus, IconSearch, IconSliders } from "./icons";
import { useNoticeToast } from "./toast";
import { ConfirmButton, FormShell, Toggle, errMsg, inputCls, labelCls } from "./edit-ui";
import {
  FitImage, Lightbox, PaginationBar, SideDrawer, Skeleton, useDebouncedValue, useInvalidateAll } from "./shared-ui";
import { MALL_COVERS } from "./mall-covers";
import { GENDER_LABEL } from "./multi-ui";

const FIELDS = actionFields<typeof Actions>();

// 服装商城 + 试衣间（衣橱页签第三段）。全站只认顶栏全局角色
// 切换器，商城内不再叠放选人下拉（v1.6.1）。成人专区只是分类
// 开关，默认关、每次进入商城重置；试衣间草稿不进备份包，顶部明示。
type MallItem = ApiResponse<typeof api, "mall_list">["items"][number];
type FittingEntry = ApiResponse<typeof api, "mall_fitting_list">["entries"][number];

export const mallCover = (itemId: string | null | undefined) =>
  itemId ? MALL_COVERS[itemId] : undefined;

const FIT_LABEL: Record<string, string> = {
  fit: "契合特征", mild: "轻度反差", far: "跨度大",
};
const VIEW_LABEL: Record<string, string> = {
  full: "全身照", half: "半身", selfie: "对镜自拍",
};

const useInvalidateMall = useInvalidateAll;

export function FittingPanel({ characterId, onNotice, onClose, embedded = false }: {
  characterId: string; onNotice: (msg: string) => void;
  onClose?: () => void; embedded?: boolean;
}) {
  const invalidate = useInvalidateMall();
  const setFeedback = useNoticeToast();
  const [zoomId, setZoomId] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["mall-fitting", characterId],
    queryFn: () => api.mall_fitting_list({ characterId }),
  });
  const act = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onError: (e) => setFeedback(errMsg(e, "操作失败")),
    onSettled: invalidate,
  });
  const entries = q.data?.entries ?? [];
  const keep = (e: FittingEntry, setCurrent: boolean) =>
    act.mutate(
      () => api.mall_fitting_keep({
        tryId: e.tryId, characterId, setCurrent, saveToAlbum: true,
      }),
      { onSuccess: () => onNotice(
        setCurrent ? `已收进衣橱并换上「${e.itemName}」` : `已收进衣橱「${e.itemName}」`) },
    );
  return (
    <div className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!embedded && <h3 className="min-w-0 break-words font-serif-d text-lg font-semibold">试衣间（{entries.length}）</h3>}
        {!embedded && onClose && (
          <button type="button" aria-label="关闭试衣间" title="关闭试衣间（Esc）" onClick={onClose}
            className="ml-auto flex shrink-0 cursor-pointer items-center gap-1 rounded-full px-2 py-1.5 text-sm text-[var(--dim)] transition hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]">
            <IconClose size={18} /><span className="hidden sm:inline">关闭试衣间</span></button>
        )}
        {entries.length > 0 && (
          <ConfirmButton label="清空试衣间" confirmLabel="确认清空全部草稿"
            disabled={act.isPending}
            onConfirm={() => act.mutate(
              () => api.mall_fitting_clear({ characterId }),
              { onSuccess: () => onNotice("试衣间已清空，临时图已清理") })} />
        )}
      </div>
      <p role="note" className="mt-2 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-xs leading-relaxed">
        试衣间只作临时对比（最多留 10 套，<strong>不进备份包，换机或恢复不会带走</strong>）；
        看中请及时点「收进衣橱」永久保存。
      </p>
      {q.isPending && <Skeleton label="加载试衣间" />}
      {!q.isPending && entries.length === 0 && (
        <p className="mt-3 text-sm text-[var(--dim)]">
          还没有试穿草稿。在商城里点一套服装，进试衣间试穿看上身效果。
        </p>
      )}
      <ul className="mt-3 grid grid-cols-2 gap-3" aria-label="试衣间草稿">
        {entries.map((e) => (
          <li key={e.tryId} className="min-w-0 overflow-hidden rounded-[var(--radius)] bg-[var(--surface)] shadow-[var(--shadow-card)]">
            {e.photoUrl ? (
              <button type="button" aria-label={`放大试穿图${e.itemName}`}
                onClick={() => setZoomId(e.tryId)} className="block w-full">
                <FitImage src={e.photoUrl} alt={`试穿${e.itemName}（${VIEW_LABEL[e.view] ?? e.view}）`}
                  fit="cover" position="top" className="aspect-[4/5] w-full" />
              </button>
            ) : (
              <span className="flex aspect-[4/5] w-full items-center justify-center text-xs text-[var(--dim)]">图已不在</span>
            )}
            <div className="p-2.5">
              <p className="break-words text-sm font-medium" title={e.itemName}>{e.itemName}</p>
              <p className="text-xs text-[var(--dim)]">{VIEW_LABEL[e.view] ?? e.view} · {e.sceneName}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button type="button" disabled={act.isPending}
                  className="rounded-full bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-[var(--on-accent)] disabled:opacity-50"
                  onClick={() => keep(e, true)}>收进衣橱并换上</button>
                <button type="button" disabled={act.isPending}
                  className="rounded-full border border-[var(--border)] px-2.5 py-1 text-xs disabled:opacity-50"
                  onClick={() => keep(e, false)}>收进衣橱</button>
                <button type="button" disabled={act.isPending}
                  className="rounded-full border border-[var(--border)] px-2.5 py-1 text-xs disabled:opacity-50"
                  style={{ color: "var(--bad)" }}
                  onClick={() => act.mutate(
                    () => api.mall_fitting_discard({ tryId: e.tryId, characterId }),
                    { onSuccess: () => onNotice(`已丢弃「${e.itemName}」试穿草稿`) })}>
                  不要了
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      {zoomId != null && (() => {
        const withPhoto = entries.filter((e) => e.photoUrl);
        const idx = withPhoto.findIndex((e) => e.tryId === zoomId);
        return idx >= 0 ? (
          <Lightbox
            items={withPhoto.map((e) => ({
              src: e.photoUrl ?? "", title: e.itemName, note: e.sceneName,
            }))}
            index={idx}
            onIndex={(i) => { const n = withPhoto[i]; if (n) setZoomId(n.tryId); }}
            onClose={() => setZoomId(null)} />
        ) : null;
      })()}
    </div>
  );
}

function MallItemDrawer({ item, characterId, adultZone, onClose, onNotice, onOpenFitting }: {
  item: MallItem; characterId: string; adultZone: boolean;
  onClose: () => void; onNotice: (msg: string) => void;
  onOpenFitting: () => void;
}) {
  const invalidate = useInvalidateMall();
  const targetId = characterId;
  const [view, setView] = useState<"full" | "half" | "selfie">("full");
  const [sceneId, setSceneId] = useState("");
  const setFeedback = useNoticeToast();
  const [tryResult, setTryResult] = useState<{ tryId: string; photoUrl: string | null } | null>(null);
  const tryResultRef = useRef<HTMLDivElement>(null);
  // 出图后自动滚动定位到结果区（v1.9.3），不用手动找新图
  useEffect(() => {
    if (tryResult?.photoUrl) {
      tryResultRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [tryResult?.photoUrl]);
  const [tryError, setTryError] = useState("");
  const [exportJson, setExportJson] = useState("");
  const scenesQ = useQuery({
    queryKey: ["scenes-list", characterId, "drawer"],
    queryFn: () => api.scenes_list({ limit: 60 }),
  });
  const cover = item.imageUrl ?? mallCover(item.itemId);
  const act = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onError: (e) => setFeedback(errMsg(e, "操作失败")),
    onSettled: invalidate,
  });
  const tryOn = useMutation({
    mutationFn: () => api.mall_try_on({
      itemId: item.itemId, characterId: targetId, view,
      ...(sceneId ? { sceneId: Number(sceneId) } : {}),
      adultZone,
    }),
    onMutate: () => setTryError(""),
    onSuccess: (r) => {
      setTryError("");
      setTryResult({ tryId: r.tryId, photoUrl: r.photoUrl });
      setFeedback(`已进试衣间（共 ${r.fittingCount} 套草稿），满意再收进衣橱`);
    },
    onError: (e) => {
      const msg = errMsg(e, "试穿生图失败，再试一次");
      setTryError(msg);
      setFeedback(msg);
    },
    onSettled: invalidate,
  });
  const keep = (setCurrent: boolean) => {
    if (!tryResult) return;
    act.mutate(
      () => api.mall_fitting_keep({
        tryId: tryResult.tryId, characterId: targetId, setCurrent, saveToAlbum: true,
      }),
      { onSuccess: () => {
        onNotice(setCurrent ? `已收进衣橱并换上「${item.name}」` : `已收进衣橱「${item.name}」`);
        onClose();
      } },
    );
  };
  return (
    <SideDrawer label={`服装详情${item.name}`} onClose={onClose}
      footer={tryResult ? (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnPrimary} disabled={act.isPending}
              onClick={() => keep(true)}>喜欢，收进衣橱并换上</button>
            <button type="button" className={btnGhost} disabled={act.isPending}
              onClick={() => keep(false)}>喜欢，收进衣橱</button>
            <button type="button" className={btnGhost} disabled={act.isPending}
              style={{ color: "var(--bad)" }}
              onClick={() => act.mutate(
                () => api.mall_fitting_discard({ tryId: tryResult.tryId, characterId: targetId }),
                { onSuccess: () => { setTryResult(null); setFeedback("已丢弃这张试穿图"); } })}>
              不好看，不要了
            </button>
          </div>
          <button type="button" className="text-sm text-[var(--accent)]"
            onClick={() => { onClose(); onOpenFitting(); }}>
            去试衣间对比全部草稿 →
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} disabled={tryOn.isPending}
            onClick={() => tryOn.mutate()}>
            {tryOn.isPending ? "试穿生图中…" : "进试衣间试穿（生成上身照）"}
          </button>
          <button type="button" className={btnGhost} disabled={act.isPending}
            onClick={() => act.mutate(
              () => api.mall_acquire({
                itemId: item.itemId, characterId: targetId,
                setCurrent: item.owned, adultZone,
              }),
              { onSuccess: () => {
                onNotice(item.owned ? `已设为当前穿着「${item.name}」` : `已收进衣橱「${item.name}」`);
                onClose();
              } })}>
            {item.owned ? "设为当前穿着" : "跳过试穿，先收入衣橱"}
          </button>
        </div>
      )}>
      <div className="p-5">
        <p className="flex flex-wrap gap-1.5 text-xs">
          <span className={`${chipReadonly} bg-[var(--accent-soft)] font-medium text-[var(--accent)]`}>
            {FIT_LABEL[item.fitTier]}
          </span>
          {item.owned && <span className={chipReadonly}>已在衣橱</span>}
          {item.rating === "adult" && <span className={chipReadonly}>成人专区</span>}
          <span className={chipReadonly}>
            {GENDER_LABEL[item.gender] ?? item.gender} · {item.season} · {item.occasion}
          </span>
          {item.styleTags.map((t) => (
            <span key={t} className={chipReadonly}>{t}</span>
          ))}
        </p>
        <p className="mt-2 text-sm text-[var(--dim)]">{item.fitReason}</p>
        {tryError && (
          <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-sm"
            style={{ backgroundColor: "var(--bad-soft)", color: "var(--bad)" }}>
            <span className="min-w-0 flex-1">{tryError}</span>
            <button type="button" disabled={tryOn.isPending}
              className="shrink-0 rounded-full border border-current px-3 py-1 text-xs font-medium disabled:opacity-50"
              onClick={() => tryOn.mutate()}>
              {tryOn.isPending ? "重试中…" : "重试"}
            </button>
          </div>
        )}
        {tryOn.isPending && (
          <p role="status" className="mt-3 flex items-center gap-2 rounded-lg bg-[var(--accent-soft)] px-3 py-2.5 text-sm font-medium text-[var(--accent)]">
            <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-current" />
            试穿生图中，正在生成上身照，稍等一下别关抽屉…
          </p>
        )}
        {tryResult?.photoUrl ? (
          <div ref={tryResultRef} className="scroll-mt-4">
            <FitImage src={tryResult.photoUrl} alt={`试穿${item.name}上身效果`}
              className="mt-3 aspect-[4/5] max-h-[52vh] w-full rounded-[var(--radius)] border border-[var(--border)]" />
          </div>
        ) : cover ? (
          <FitImage src={cover} alt={`${item.name}货架图（完整）`} fit="contain"
            className="mt-3 aspect-[16/9] w-full rounded-[var(--radius)] border border-[var(--border)] bg-white" />
        ) : (
          <div className="mt-3 flex aspect-[16/9] w-full flex-col items-center justify-center gap-3 rounded-[var(--radius)] bg-[var(--surface-subtle)] px-4 text-center">
            <span className="text-sm text-[var(--dim)]">暂无货架图，可生成白底图或直接试穿看上身效果</span>
            <button type="button" className={btnGhost} disabled={act.isPending}
              onClick={() => act.mutate(
                () => api.mall_generate_image({ itemId: item.itemId }),
                { onSuccess: () => setFeedback("已生成白底货架图") })}>
              生成白底图
            </button>
          </div>
        )}
        <dl className="mt-4 space-y-3 text-sm leading-relaxed">
          <div><dt className="text-xs text-[var(--dim)]">部件</dt><dd className="whitespace-pre-wrap">{item.pieces}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">配色</dt><dd>{item.colors}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">描述</dt><dd>{item.description}</dd></div>
        </dl>
        <div className="mt-5 space-y-3 border-t border-[var(--border)] pt-4">
          <h4 className="text-sm font-semibold">试穿设置</h4>
          <div className="flex flex-wrap gap-2" role="group" aria-label="试穿视角">
            {(["full", "selfie", "half"] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v}
                onClick={() => setView(v)}
                className={`rounded-full border px-3 py-1.5 text-sm ${view === v
                  ? "border-[var(--accent)] font-semibold text-[var(--accent)]" : "border-[var(--border)]"}`}>
                {VIEW_LABEL[v]}
              </button>
            ))}
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--dim)]" htmlFor="mall-scene">场景（可选，当前角色场景）</label>
            <select id="mall-scene" className={`${inputCls} mt-1`} value={sceneId}
              onChange={(e) => setSceneId(e.target.value)}>
              <option value="">柔和自然光室内</option>
              {(scenesQ.data?.scenes ?? []).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          {tryResult && (
            <button type="button" className={btnGhost} disabled={tryOn.isPending}
              onClick={() => tryOn.mutate()}>
              {tryOn.isPending ? "重新试穿中…" : "换角度/场景再试一次"}
            </button>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" className={btnGhost} disabled={act.isPending}
              onClick={() => act.mutate(async () => {
                const r = await api.mall_export({ itemId: item.itemId });
                setExportJson(r.json);
              }, { onSuccess: () => setFeedback("已导出商品 JSON") })}>导出</button>
            <button type="button" className={btnGhost} disabled={act.isPending}
              onClick={() => act.mutate(
                () => api.mall_delete({ itemId: item.itemId, unhide: item.hidden }),
                { onSuccess: () => { onNotice(item.source === "builtin" ? "已隐藏这件商品" : "已删除这件商品"); onClose(); } })}>
              {item.source === "builtin" ? "隐藏商品" : "删除商品"}
            </button>
          </div>
          {exportJson && (
            <textarea aria-label="导出的商品 JSON" readOnly rows={5}
              className={`${inputCls} font-mono text-xs`} value={exportJson} />
          )}
        </div>
      </div>
    </SideDrawer>
  );
}

export function MallSegment({ onNotice, fittingSignal = 0, onFittingConsumed }: {
  onNotice: (msg: string) => void; fittingSignal?: number;
  onFittingConsumed?: () => void;
}) {
  const invalidate = useInvalidateMall();
  // 成人专区默认关、每次进商场重置：组件卸载即丢弃，不持久化
  const [adultZone, setAdultZone] = useState(false);
  const [onlyFit, setOnlyFit] = useState(false);
  const [gender, setGender] = useState<"all" | "female" | "male" | "unisex">("all");
  const [season, setSeason] = useState("");
  const [occasion, setOccasion] = useState("");
  const [keyword, setKeyword] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [showFitting, setShowFitting] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(24);
  const setFeedback = useNoticeToast();
  useEffect(() => {
    if (fittingSignal > 0) { setShowFitting(true); onFittingConsumed?.(); }
  }, [fittingSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  const charsQ = useQuery({ queryKey: ["character-list"], queryFn: () => api.character_list({}) });
  const chars = (charsQ.data?.characters ?? []).filter((c) => !c.archived);
  const activeId = charsQ.data?.activeCharacterId ?? chars[0]?.characterId ?? "default";
  const cid = activeId;
  const debouncedKeyword = useDebouncedValue(keyword.trim());
  const q = useQuery({
    queryKey: ["mall-list", cid, gender, season, occasion, debouncedKeyword, adultZone, onlyFit, page, pageSize],
    queryFn: () => api.mall_list({
      characterId: cid, gender, season, occasion,
      keyword: debouncedKeyword, adultZone, onlyFit,
      offset: (page - 1) * pageSize, limit: pageSize,
    }),
  });
  const act = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onError: (e) => setFeedback(errMsg(e, "操作失败")),
    onSettled: invalidate,
  });
  const ch = q.data?.character;
  const pron = ch?.gender === "male" || ch?.gender === "男" ? "他"
    : ch?.gender === "female" || ch?.gender === "女" ? "她" : "TA";
  const items = q.data?.items ?? [];
  const itemsTotal = q.data?.total ?? 0;
  // 详情按 id 从最新列表派生（v1.6.2）：生成/收进/隐藏后抽屉刷新或关闭
  const detail = detailId
    ? items.find((i) => i.itemId === detailId) ?? null : null;
  const chip = (active: boolean) =>
    `cursor-pointer rounded-full border px-3 py-1.5 text-sm transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 ${active
      ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
      : "border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]"}`;
  const filterCount = (gender !== "all" ? 1 : 0) + (season ? 1 : 0)
    + (occasion ? 1 : 0) + (adultZone ? 1 : 0);
  return (
    <div>
      <p className="text-sm">
        正在为 <strong>{ch?.name ?? "…"}</strong>
        {ch && <span className="text-[var(--dim)]">
          （{ch.gender !== "undisclosed" && GENDER_LABEL[ch.gender] ? `${GENDER_LABEL[ch.gender]} · ` : ""}{ch.age} 岁
          {ch.archetype && <span className="hidden sm:inline"> · {ch.archetype}</span>}
          ）挑选穿搭
        </span>}
      </p>
      {/* P2 单行工具栏：搜索 + 只看契合 + 筛选 + 试衣间 + 让TA自己挑 */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="relative w-full min-w-[140px] sm:w-auto sm:flex-1">
          <IconSearch size={16}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
          <input {...FIELDS.mall_list.keyword} aria-label="搜索商城" placeholder="搜索服装"
            value={keyword} onChange={(e) => { setKeyword(e.target.value); setPage(1); }}
            className={`${inputCls} rounded-full pl-9`} />
        </span>
        <span className="flex shrink-0 items-center gap-2 text-sm">
          <span>只看契合</span>
          <Toggle small label={`只看契合${pron}特征`} checked={onlyFit}
            onChange={(v) => { setOnlyFit(v); setPage(1); }} />
        </span>
        <button type="button" className={`${btnCompact} relative shrink-0`}
          aria-expanded={showFilters}
          aria-label={`筛选商城${filterCount ? `，已选 ${filterCount} 个条件` : ""}`}
          onClick={() => setShowFilters((v) => !v)}>
          <IconSliders size={16} /> 筛选
          {filterCount > 0 && (
            <span aria-hidden
              className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[11px] font-semibold text-[var(--on-accent)]">
              {filterCount}
            </span>
          )}
        </button>
        <button type="button" className={`${btnCompact} shrink-0`} aria-expanded={showFitting}
          onClick={() => setShowFitting(true)}>
          试衣间 ({q.data?.fittingCount ?? 0})
        </button>
        <button type="button" className={`${btnCompact} shrink-0`} disabled={act.isPending}
          onClick={() => act.mutate(
            async () => {
              const r = await api.mall_self_pick({ characterId: cid, setCurrent: true });
              onNotice(r.picked
                ? `${ch?.name ?? pron}自己挑了「${r.name}」并换上了（${r.reason}）`
                : r.reason);
            })}>
          让{pron}自己挑
        </button>
      </div>
      {showFilters && (
        <div className="anim-fade mt-2 space-y-3 rounded-[var(--radius)] bg-[var(--surface-subtle)] p-3.5">
          <div className="flex flex-wrap gap-2" role="group" aria-label="商城性别筛选">
            {([["all", "全部"], ["female", "女装"], ["male", "男装"], ["unisex", "中性"]] as const).map(([v, label]) => (
              <button key={v} type="button" aria-pressed={gender === v}
                className={chip(gender === v)} onClick={() => { setGender(v); setPage(1); }}>{label}</button>
            ))}
            {["", "春夏", "秋冬", "四季"].map((v) => (
              <button key={v || "all-season"} type="button" aria-pressed={season === v}
                className={chip(season === v)} onClick={() => { setSeason(v); setPage(1); }}>
                {v || "全部季节"}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="商城场景筛选">
            {["", "日常", "居家", "通勤", "职场", "约会", "运动", "节日", "角色扮演"].map((v) => (
              <button key={v || "all-occ"} type="button" aria-pressed={occasion === v}
                className={chip(occasion === v)} onClick={() => { setOccasion(v); setPage(1); }}>
                {v || "全部场景"}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex shrink-0 items-center gap-2 whitespace-nowrap text-sm">
              <span className="min-w-[3.5rem]">成人专区</span>
              <Toggle small label="成人专区" checked={adultZone}
                onChange={(v) => { setAdultZone(v); setPage(1); }} />
              
            </span>
            <button type="button" className={`${btnQuiet} ml-auto px-2.5 py-1.5 text-sm text-[var(--accent)]`}
              onClick={() => setShowAdd(true)}>
              <IconPlus size={16} /> 自加商品
            </button>
          </div>
        </div>
      )}
      {!q.isPending && (
        <p role="status" className="mt-2.5 text-xs text-[var(--dim)]">
          当前筛选 {itemsTotal} 套（内置 51 套常规款，支持自加商品扩展）
          {onlyFit ? ` · 只看契合已开，关掉可逛全部` : ""}
        </p>
      )}
      {showFitting && (
        <SideDrawer label="试衣间" widthClass="sm:w-[540px] sm:max-w-[540px]"
          onClose={() => setShowFitting(false)}>
          <FittingPanel characterId={cid} onNotice={onNotice} embedded />
        </SideDrawer>
      )}

      {q.isPending && <Skeleton label="加载服装商城" />}
      {q.error && (
        <p role="alert" className="mt-3 text-sm" style={{ color: "var(--bad)" }}>
          商城加载失败：{errMsg(q.error, "未知错误")}
        </p>
      )}
      {!q.isPending && items.length === 0 && (
        <p className="mt-4 text-sm text-[var(--dim)]">
          这个筛选下暂无服装{onlyFit ? "，关掉「只看契合」逛全部" : ""}。
        </p>
      )}
      <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="服装商城商品">
        {items.map((item) => {
          const cover = item.thumbUrl ?? item.imageUrl ?? mallCover(item.itemId);
          return (
            <li key={item.itemId} className="min-w-0">
              <article className="cursor-pointer overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
                <button type="button" onClick={() => setDetailId(item.itemId)}
                  aria-label={`查看服装${item.name}，${FIT_LABEL[item.fitTier]}`}
                  className="relative block w-full text-left">
                  {cover ? (
                    <FitImage src={cover} alt={`${item.name}货架图`} fit="contain" className="aspect-[16/9] w-full bg-white" />
                  ) : (
                    <span className="flex aspect-[16/9] w-full items-center justify-center bg-white px-3 text-center text-xs text-[var(--dim)]">
                      暂无货架图，点开试穿或生成白底图
                    </span>
                  )}
                  {item.owned && (
                    <span className="absolute right-2 top-2 rounded-md bg-[var(--accent)] px-2 py-0.5 text-[11px] font-medium text-[var(--on-accent)]">
                      已在衣橱
                    </span>
                  )}
                </button>
                <div className="p-3">
                  <p className="truncate text-sm font-medium" title={item.name}>{item.name}</p>
                  <p className="mt-0.5 flex flex-wrap gap-x-1.5 text-xs text-[var(--dim)]">
                    <span className="whitespace-nowrap">{item.season}</span>
                    <span aria-hidden>·</span>
                    <span className="whitespace-nowrap">{item.occasion}</span>
                    {item.styleTags.map((t) => (
                      <span key={t} className="whitespace-nowrap">· {t}</span>
                    ))}
                  </p>
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--dim)]">
                    {item.fitReason}
                  </p>
                </div>
              </article>
            </li>
          );
        })}
      </ul>
      {itemsTotal > 0 && (
        <PaginationBar page={page} pageSize={pageSize} total={itemsTotal}
          onPage={setPage}
          onPageSize={(n) => { setPageSize(n); setPage(1); }} />
      )}
      {detail && (
        <MallItemDrawer item={detail} characterId={cid} adultZone={adultZone}
          onClose={() => setDetailId(null)} onNotice={onNotice}
          onOpenFitting={() => setShowFitting(true)} />
      )}
      {showAdd && (
        <MallAddForm onClose={() => setShowAdd(false)}
          onDone={(msg) => { setShowAdd(false); onNotice(msg); }} />
      )}
    </div>
  );
}

function MallAddForm({ onClose, onDone }: {
  onClose: () => void; onDone: (msg: string) => void;
}) {
  const invalidate = useInvalidateMall();
  const [name, setName] = useState("");
  const [gender, setGender] = useState<"female" | "male" | "unisex">("female");
  const [occasion, setOccasion] = useState<"日常" | "居家" | "通勤" | "职场" | "约会" | "运动" | "节日" | "角色扮演">("日常");
  const [pieces, setPieces] = useState("");
  const [description, setDescription] = useState("");
  const [importJson, setImportJson] = useState("");
  const setFeedback = useNoticeToast();
  const act = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onError: (e) => setFeedback(errMsg(e, "保存失败")),
    onSettled: invalidate,
  });
  return (
    <FormShell title="自加商城商品" onClose={onClose}>
      <div>
        <label className={labelCls} htmlFor="mall-add-name">商品名称</label>
        <input id="mall-add-name" {...FIELDS.mall_save.name} placeholder="如：米白针织开衫套装"
          className={`${inputCls} mt-1`}
          value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={labelCls} htmlFor="mall-add-gender">商品性别</label>
          <select id="mall-add-gender" className={`${inputCls} mt-1`} value={gender}
            onChange={(e) => setGender(e.target.value as typeof gender)}>
            <option value="female">女装</option>
            <option value="male">男装</option>
            <option value="unisex">中性</option>
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="mall-add-occasion">商品场景</label>
          <select id="mall-add-occasion" className={`${inputCls} mt-1`} value={occasion}
            onChange={(e) => setOccasion(e.target.value as typeof occasion)}>
            {["日常", "居家", "通勤", "职场", "约会", "运动", "节日", "角色扮演"].map((v) => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <label className={labelCls} htmlFor="mall-add-pieces">部件清单（一行一件）</label>
        <textarea id="mall-add-pieces" {...FIELDS.mall_save.pieces}
          placeholder="如：米白针织开衫&#10;浅蓝直筒牛仔裤" rows={3}
          className={`${inputCls} mt-1`} value={pieces} onChange={(e) => setPieces(e.target.value)} />
      </div>
      <div>
        <label className={labelCls} htmlFor="mall-add-desc">服装描述（试穿生图时用）</label>
        <textarea id="mall-add-desc" {...FIELDS.mall_save.description}
          placeholder="写清款式、面料、配色与穿法" rows={3}
          className={`${inputCls} mt-1`} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <button type="button" className={btnPrimary} disabled={act.isPending}
        onClick={() => {
          if (!name.trim()) { setFeedback("先填商品名称"); return; }
          act.mutate(() => api.mall_save({
            name: name.trim(), gender, occasion,
            pieces: pieces.trim(), description: description.trim(),
          }), { onSuccess: () => onDone(`已上架「${name.trim()}」`) });
        }}>上架到商城</button>
      <div className="border-t border-[var(--border)] pt-3">
        <label className={labelCls} htmlFor="mall-import-json">或粘贴导出的商品 JSON 导入</label>
        <textarea id="mall-import-json" {...FIELDS.mall_import.json} placeholder="粘贴商品 JSON" rows={3}
          className={`${inputCls} mt-1 font-mono text-xs`} value={importJson}
          onChange={(e) => setImportJson(e.target.value)} />
        <button type="button" className={`${btnGhost} mt-2`} disabled={act.isPending}
          onClick={() => {
            if (!importJson.trim()) { setFeedback("先粘贴商品 JSON"); return; }
            act.mutate(() => api.mall_import({ json: importJson }),
              { onSuccess: () => onDone("已导入商品到商城") });
          }}>导入 JSON</button>
      </div>
    </FormShell>
  );
}
