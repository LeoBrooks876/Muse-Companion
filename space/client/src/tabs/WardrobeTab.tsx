import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "../api";
import { btnCompact, btnGhost, btnPrimary, chipReadonly, h2 } from "../ui";
import { IconClose, IconHeart, IconPlus } from "../icons";
import { useNoticeToast } from "../toast";
import { EmptyState, FitImage, Lightbox, PaginationBar, Skeleton, useActiveCharacterId } from "../shared-ui";
import {
  ConfirmButton, FormShell, ImagePick, SwitchRow, TextField, errMsg,
  type PickedImage,
} from "../edit-ui";
import { MallSegment, mallCover } from "../mall-ui";

// 商城收进的服装无实拍时用货架封面兜底显示
const outfitImg = (o: Outfit) => o.imageUrl ?? mallCover(o.mallItemId);
// 网格缩略图吃 480px thumbUrl，详情/Lightbox 用原图（v1.9.0）
const outfitThumb = (o: Outfit) => o.thumbUrl ?? outfitImg(o);

type Outfit = ApiResponse<typeof api, "wardrobe_list">["outfits"][number];

function Tags({ outfit, max = 4 }: { outfit: Outfit; max?: number }) {
  const tags = [
    ...(outfit.isCurrent ? ["当前穿着"] : []),
    ...(outfit.isDefault ? ["常服"] : []),
    ...(outfit.praised ? ["主人夸过"] : []),
    ...(outfit.occasion ? [outfit.occasion] : []),
  ].slice(0, max);
  return (
    <p className="flex flex-wrap gap-1.5 text-xs">
      {tags.map((t) => (
        <span key={t}
          className={t === "当前穿着"
            ? "rounded-md bg-[var(--accent)] px-2 py-0.5 text-[11px] font-medium text-[var(--on-accent)]"
            : chipReadonly}>
          {t}
        </span>
      ))}
    </p>
  );
}

function FavButton({ active, label, disabled, onClick }: {
  active: boolean; label: string; disabled: boolean; onClick: () => void;
}) {
  return (
    <button type="button" aria-label={label} aria-pressed={active} disabled={disabled}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className="shrink-0 cursor-pointer rounded-full p-1.5 transition hover:bg-[var(--surface-subtle)] disabled:opacity-40"
      style={{ color: active ? "var(--accent)" : "var(--dim)" }}>
      <IconHeart size={18} filled={active} />
    </button>
  );
}


function OutfitForm({ outfit, onClose, onDone }: {
  outfit: Outfit | null; onClose: () => void; onDone: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(outfit?.name ?? "");
  const [pieces, setPieces] = useState(outfit?.pieces ?? "");
  const [occasion, setOccasion] = useState(outfit?.occasion ?? "");
  const [note, setNote] = useState(outfit?.note ?? "");
  const [praised, setPraised] = useState(outfit?.praised ?? false);
  const [isDefault, setIsDefault] = useState(outfit?.isDefault ?? false);
  const [picked, setPicked] = useState<PickedImage | null>(null);
  const setFeedback = useNoticeToast();
  const save = useMutation({
    mutationFn: () => api.outfit_save({
      ...(outfit ? { id: outfit.id } : {}),
      name: name.trim(), pieces: pieces.trim(), occasion: occasion.trim(),
      note: note.trim(), praised, isDefault,
      ...(picked ? { image: { dataBase64: picked.dataBase64, mimeType: picked.mimeType } } : {}),
    }),
    onSuccess: () => {
      onDone(outfit ? `已保存服装「${name.trim()}」` : `已收录服装「${name.trim()}」`);
      onClose();
    },
    onError: (e) => setFeedback(errMsg(e, "保存失败")),
    onSettled: () => {
      for (const key of ["wardrobe-list", "home-summary", "backup-detail", "character-list"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
  });
  return (
    <FormShell title={outfit ? `编辑服装${outfit.name}` : "收录一套服装"} onClose={onClose}>
      <TextField label="服装名称" value={name} onChange={setName} />
      <TextField label="穿搭组成" value={pieces} onChange={setPieces} textarea rows={2} />
      <TextField label="适合场景 / 标签" value={occasion} onChange={setOccasion} placeholder="如：日常 / 约会 / 工作" />
      <TextField label="氛围备注" value={note} onChange={setNote} textarea rows={2} />
      <div className="divide-y divide-[var(--border)]">
        <SwitchRow label="主人夸过" checked={praised} onChange={setPraised} />
        <SwitchRow label="常服" desc="设为常服后原来的常服自动取消" checked={isDefault} onChange={setIsDefault} />
      </div>
      <ImagePick label="服装图片（完整显示不裁）" picked={picked} onPick={setPicked}
        currentUrl={outfit?.imageUrl} />
      <button type="button" disabled={save.isPending} className={btnPrimary}
        onClick={() => {
          if (!name.trim()) { setFeedback("先填服装名称"); return; }
          save.mutate();
        }}>
        {save.isPending ? "保存中…" : outfit ? "保存服装" : "收录这套服装"}
      </button>
    </FormShell>
  );
}


export default function WardrobeTab({ seg, onSeg }: {
  seg: string; onSeg: (next?: string) => void;
}) {
  const queryClient = useQueryClient();
  const setNotice = useNoticeToast();
  const segment = seg === "mall" ? "mall" : "outfits";
  const setSegment = (key: "outfits" | "mall") =>
    onSeg(key === "outfits" ? undefined : key);
  const [fittingSignal, setFittingSignal] = useState(0);
  const [genView, setGenView] = useState<"full" | "half" | "selfie">("full");
  const [filter, setFilter] = useState("全部");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(24);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [lightbox, setLightbox] = useState<{ id: number } | null>(null);
  const [outfitForm, setOutfitForm] = useState<{ outfit: Outfit | null } | null>(null);
  const filterArgs = {
    occasion: filter !== "全部" && filter !== "收藏" && filter !== "主人夸过" ? filter : "",
    favoriteOnly: filter === "收藏",
    praisedOnly: filter === "主人夸过",
  };
  const cid = useActiveCharacterId();
  const q = useQuery({
    queryKey: ["wardrobe-list", cid, "outfits", filter, page, pageSize],
    queryFn: () => api.wardrobe_list({
      outfitsOffset: (page - 1) * pageSize, outfitsLimit: pageSize,
      libraryLimit: 1, ...filterArgs,
    }),
  });
  const invalidate = () => {
    for (const key of ["wardrobe-list", "home-summary", "character-get", "character-list"]) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
  const setCurrent = useMutation({
    mutationFn: (id: number) => api.wardrobe_set_current({ id }),
    onSuccess: (r) => setNotice(`当前穿着已换成「${r.name}」，首屏与网格徽标已同步`),
    onError: (e) => setNotice(e instanceof Error ? e.message : "切换失败"),
    onSettled: invalidate,
  });
  const toggleFavorite = useMutation({
    mutationFn: (id: number) => api.wardrobe_toggle_favorite({ id }),
    onSuccess: (r) => setNotice(r.isFavorite ? "已收藏这一套" : "已取消收藏"),
    onError: (e) => setNotice(e instanceof Error ? e.message : "收藏切换失败"),
    onSettled: invalidate,
  });

  const deleteOutfit = useMutation({
    mutationFn: (id: number) => api.outfit_delete({ id }),
    onSuccess: (r) => {
      setDetailId(null);
      setNotice(r.promoted
        ? `已删除这套服装，当前穿着自动换成「${r.promoted}」`
        : "已删除这套服装");
    },
    onError: (e) => setNotice(errMsg(e, "删除失败")),
    onSettled: invalidate,
  });
  const generateOutfit = useMutation({
    mutationFn: (id: number) => api.outfit_generate_image({ outfitId: id, view: genView }),
    onSuccess: (r) => {
      setDetailId(null);
      setNotice(`已生成「${r.itemName}」上身照并放进试衣间预览，满意再收进相册/衣橱`);
      setFittingSignal((v) => v + 1);
      setSegment("mall");
    },
    onError: (e) => setNotice(errMsg(e, "补拍生图失败，再试一次")),
    onSettled: () => { void queryClient.invalidateQueries(); },
  });

  const outfits = q.data?.outfits ?? [];
  const firstPage = q.data;
  const outfitsTotal = firstPage?.outfitsTotal ?? 0;
  const current = firstPage?.currentOutfit ?? outfits[0];
  const detail = outfits.find((o) => o.id === detailId)
    ?? (current?.id === detailId ? current : undefined);
  const busy = setCurrent.isPending || toggleFavorite.isPending;

  const filters = useMemo(() => {
    const occasions = firstPage?.occasions ?? [];
    return ["全部", "收藏", "主人夸过", ...occasions];
  }, [firstPage?.occasions]);
  // 下方网格不重复当前穿着（主卡已展示）
  const shown = outfits.filter((o) => o.id !== current?.id);

  const lightboxPool = [current, ...outfits]
    .filter((o, i, arr) => o != null && outfitImg(o)
      && arr.findIndex((x) => x?.id === o.id) === i)
    .filter((o): o is Outfit => o != null);
  const lightboxItems = lightboxPool.map((o) => ({
    src: outfitImg(o) ?? "", title: o.name,
    note: `${o.pieces}${o.note ? ` · ${o.note}` : ""}`,
  }));
  const lightboxIndex = lightbox == null ? -1
    : lightboxPool.findIndex((o) => o.id === lightbox.id);

  return (
    <section aria-label="衣橱" className="min-w-0 px-5 pt-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className={h2}>衣橱</h2>
        <span className="text-xs text-[var(--dim)]">
          {filter === "全部" ? outfitsTotal : `${outfitsTotal}（筛选后）`} 套
          {" "}· 收藏 {firstPage?.favoriteCount ?? 0}
          {" "}· 夸过 {firstPage?.praisedCount ?? 0}
        </span>
        {segment === "outfits" && (
          <button type="button" className={`${btnCompact} ml-auto shrink-0`}
            onClick={() => setOutfitForm({ outfit: null })}>
            <IconPlus size={16} /> 收录服装
          </button>
        )}
      </div>
      <div className="mt-3 flex w-full gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-1.5"
        role="group" aria-label="衣橱与商城切换">
        {([["outfits", `我的衣橱${filter === "全部" ? ` ${outfitsTotal} 套` : ""}`], ["mall", "服装商城"]] as const)
          .map(([key, label]) => (
            <button key={key} type="button" aria-pressed={segment === key}
              onClick={() => setSegment(key)}
              className={`min-w-0 flex-1 rounded-[calc(var(--radius)-4px)] px-4 py-3 text-base transition-colors ${segment === key
                ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
                : "text-[var(--dim)] hover:bg-[var(--surface-subtle)]"}`}>
              {label}
            </button>
          ))}
      </div>

      {q.isPending && <Skeleton label="加载衣橱" />}
      {q.error && (
        <p role="alert" className="pt-4 text-sm" style={{ color: "var(--bad)" }}>
          加载失败：{q.error instanceof Error ? q.error.message : "未知错误"}
        </p>
      )}

      {segment === "mall" && (
        <div className="mt-4">
          <MallSegment onNotice={setNotice} fittingSignal={fittingSignal}
            onFittingConsumed={() => setFittingSignal(0)} />
        </div>
      )}

      {segment === "outfits" && (
        <>
          {!q.isPending && outfitsTotal === 0 && filter === "全部" && (
            <EmptyState text="衣橱还空着，去服装商城挑一套试穿收进衣橱。"
              actionLabel="去服装商城" onAction={() => setSegment("mall")} />
          )}

          {current && (
            <article aria-label="当前穿着"
              className="mt-4 grid overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] md:max-h-[300px] md:grid-cols-[42%_58%]">
              <button type="button" aria-label={`全屏查看当前穿着${current.name}`}
                onClick={() => outfitImg(current) && setLightbox({ id: current.id })}
                className="block min-w-0">
                {outfitImg(current) ? (
                  <FitImage src={outfitImg(current) ?? ""} alt={`穿着${current.name}（头到脚完整）`}
                    className="aspect-[4/5] max-h-[52vh] w-full md:aspect-auto md:h-[300px] md:max-h-[300px]" />
                ) : (
                  <span className="flex aspect-[4/5] w-full items-center justify-center text-sm text-[var(--dim)]">暂无图片</span>
                )}
              </button>
              <div className="flex min-w-0 flex-col p-5 md:max-h-[300px] md:overflow-y-auto">
                <p className="text-xs font-medium tracking-wide" style={{ color: "var(--accent)" }}>
                  当前穿着
                </p>
                <div className="mt-1 flex items-start justify-between gap-2">
                  <h3 className="font-serif-d text-xl font-semibold leading-snug">{current.name}</h3>
                  <FavButton active={current.isFavorite} disabled={busy}
                    label={`${current.isFavorite ? "取消收藏" : "收藏"}服装${current.name}`}
                    onClick={() => toggleFavorite.mutate(current.id)} />
                </div>
                <div className="mt-2.5"><Tags outfit={current} /></div>
                <dl className="mt-4 space-y-3 text-sm leading-relaxed">
                  <div>
                    <dt className="text-xs text-[var(--dim)]">穿搭组成</dt>
                    <dd className="mt-0.5">{current.pieces || "—"}</dd>
                  </div>
                  {current.note && (
                    <div>
                      <dt className="text-xs text-[var(--dim)]">氛围备注</dt>
                      <dd className="mt-0.5 text-[var(--dim)]">{current.note}</dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-xs text-[var(--dim)]">适合场景 / 状态</dt>
                    <dd className="mt-0.5">
                      {current.occasion || "日常"}
                      {current.isDefault ? " · 常服" : ""}
                      {current.praised ? " · 主人夸过" : ""}
                      {current.isFavorite ? " · 已收藏" : ""}
                    </dd>
                  </div>
                </dl>
                <div className="mt-auto flex flex-wrap gap-2 pt-5">
                  <button type="button"
                    onClick={() => outfitImg(current) && setLightbox({ id: current.id })}
                    className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm">
                    查看大图
                  </button>
                  <button type="button" onClick={() => setDetailId(current.id)}
                    className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm">
                    查看详情
                  </button>
                </div>
              </div>
            </article>
          )}

          {outfits.length > 0 && (
            <>
              <div className="mt-7 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-serif-d text-base font-semibold">其他服装</h3>
                <span className="text-xs text-[var(--dim)]">本页 {shown.length} 套 · 共 {outfitsTotal} 套（含当前穿着）</span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="服装筛选">
                {filters.map((f) => (
                  <button key={f} type="button" aria-pressed={filter === f}
                    onClick={() => { setFilter(f); setPage(1); }}
                    className={`rounded-full px-3.5 py-1.5 text-sm transition-colors ${filter === f
                      ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                      : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"}`}>
                    {f}
                  </button>
                ))}
              </div>
              {shown.length === 0 ? (
                <EmptyState text="这个筛选下暂无服装，换个筛选看看。" />
              ) : (
                <ul className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3" aria-label="全部服装">
                  {shown.map((o) => (
                    <li key={o.id} className="min-w-0">
                      <article
                        className="overflow-hidden rounded-[var(--radius)] border bg-[var(--surface)]"
                        style={{ borderColor: o.isCurrent ? "var(--accent)" : "var(--border)" }}>
                        <button type="button" onClick={() => setDetailId(o.id)}
                          aria-label={`查看服装详情${o.name}${o.isCurrent ? "（当前穿着）" : ""}`}
                          aria-pressed={detailId === o.id}
                          className="relative block w-full text-left">
                          {outfitThumb(o) ? (
                            <FitImage src={outfitThumb(o) ?? ""} alt={`穿着${o.name}`}
                              fit="cover" position="top" className="aspect-[4/5] w-full" />
                          ) : (
                            <span className="flex aspect-[4/5] w-full items-center justify-center text-xs text-[var(--dim)]">无图</span>
                          )}
                          {o.isCurrent && (
                            <span className="absolute left-2 top-2 rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-medium text-[var(--on-accent)]">
                              当前穿着
                            </span>
                          )}
                        </button>
                        <div className="p-3">
                          <div className="flex items-start justify-between gap-1">
                            <p className="min-w-0 truncate text-sm font-medium" title={o.name}>{o.name}</p>
                            <FavButton active={o.isFavorite} disabled={busy}
                              label={`${o.isFavorite ? "取消收藏" : "收藏"}服装${o.name}`}
                              onClick={() => toggleFavorite.mutate(o.id)} />
                          </div>
                          <div className="mt-1.5"><Tags outfit={o} max={2} /></div>
                        </div>
                      </article>
                    </li>
                  ))}
                </ul>
              )}
              <PaginationBar page={page} pageSize={pageSize} total={outfitsTotal}
                onPage={setPage}
                onPageSize={(n) => { setPageSize(n); setPage(1); }} />
            </>
          )}
        </>
      )}

      {/* 服装详情抽屉 */}
      {detail && (
        <div role="dialog" aria-modal="true" aria-label={`服装详情${detail.name}`}
          className="fixed inset-0 z-30 flex items-end justify-center bg-black/55 sm:items-stretch sm:justify-end"
          onClick={() => setDetailId(null)}>
          <article
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-[var(--radius)] bg-[var(--surface)] pb-safe sm:h-full sm:max-h-none sm:w-[440px] sm:rounded-none"
            onClick={(e) => e.stopPropagation()}>
            {outfitImg(detail) && (
              <button type="button" aria-label={`全屏查看服装${detail.name}`}
                onClick={() => setLightbox({ id: detail.id })}
                className="block w-full">
                <FitImage src={outfitImg(detail) ?? ""} alt={`穿着${detail.name}（完整）`}
                  className="aspect-[4/5] max-h-[56vh] w-full" />
              </button>
            )}
            <div className="p-5">
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-serif-d text-lg font-semibold leading-snug">{detail.name}</h3>
                <button type="button" aria-label="关闭服装详情" onClick={() => setDetailId(null)}
                  className="shrink-0 cursor-pointer rounded-full p-1.5 text-[var(--dim)] transition hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"><IconClose size={18} /></button>
              </div>
              <div className="mt-2.5"><Tags outfit={detail} /></div>
              {detail.photoUrls.length > 1 && (
                <div className="mt-3">
                  <p className="text-xs text-[var(--dim)]">同款多视角试穿图（{detail.photoUrls.length}）</p>
                  <div className="mt-1.5 grid grid-cols-3 gap-2">
                    {detail.photoUrls.map((u, i) => (
                      <FitImage key={u} src={u} alt={`${detail.name}试穿图${i + 1}`}
                        className="aspect-[4/5] w-full rounded-lg border border-[var(--border)]" />
                    ))}
                  </div>
                </div>
              )}
              <dl className="mt-4 space-y-3 text-sm leading-relaxed">
                <div><dt className="text-xs text-[var(--dim)]">穿搭组成</dt><dd className="mt-0.5">{detail.pieces || "—"}</dd></div>
                {detail.note && (
                  <div><dt className="text-xs text-[var(--dim)]">氛围备注</dt><dd className="mt-0.5 text-[var(--dim)]">{detail.note}</dd></div>
                )}
                <div><dt className="text-xs text-[var(--dim)]">适合场景</dt><dd className="mt-0.5">{detail.occasion || "日常"}</dd></div>
              </dl>
              <div className="mt-5 flex flex-wrap gap-2">
                {!detail.isCurrent && (
                  <button type="button" disabled={busy}
                    onClick={() => setCurrent.mutate(detail.id)} className={btnPrimary}>
                    {setCurrent.isPending ? "换装中…" : "换上这一套"}
                  </button>
                )}
                {detail.isCurrent && (
                  <span className="rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--on-accent)]">
                    正在穿着
                  </span>
                )}
                <button type="button" disabled={busy} aria-pressed={detail.isFavorite}
                  onClick={() => toggleFavorite.mutate(detail.id)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm">
                  <IconHeart size={16} filled={detail.isFavorite} /> {detail.isFavorite ? "已收藏" : "收藏"}
                </button>
                {outfitImg(detail) && (
                  <button type="button"
                    onClick={() => setLightbox({ id: detail.id })}
                    className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm">
                    全屏大图
                  </button>
                )}
                <button type="button" className={btnGhost}
                  onClick={() => setOutfitForm({ outfit: detail })}>
                  编辑服装
                </button>
                <span className="flex items-center gap-1.5">
                  <select aria-label="补拍视角" value={genView}
                    onChange={(e) => setGenView(e.target.value as typeof genView)}
                    className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm">
                    <option value="full">全身照</option>
                    <option value="selfie">对镜自拍</option>
                    <option value="half">半身</option>
                  </select>
                  <button type="button" className={btnGhost}
                    disabled={generateOutfit.isPending}
                    onClick={() => generateOutfit.mutate(detail.id)}>
                    {generateOutfit.isPending ? "补拍生图中…" : "让 TA 穿上拍一张（先预览）"}
                  </button>
                </span>
                <ConfirmButton label="删除服装" confirmLabel="确认删除这套服装"
                  disabled={deleteOutfit.isPending}
                  onConfirm={() => deleteOutfit.mutate(detail.id)} />
              </div>
            </div>
          </article>
        </div>
      )}

      {outfitForm && (
        <OutfitForm outfit={outfitForm.outfit}
          onClose={() => setOutfitForm(null)} onDone={setNotice} />
      )}

      {lightbox && lightboxIndex >= 0 && (
        <Lightbox items={lightboxItems} index={lightboxIndex}
          onIndex={(i) => {
            const next = lightboxPool[i];
            if (next) setLightbox({ id: next.id });
          }}
          onClose={() => setLightbox(null)} />
      )}
    </section>
  );
}

