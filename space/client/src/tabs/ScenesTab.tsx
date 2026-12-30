import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "../api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../../server/src/actions";
const FIELDS = actionFields<typeof Actions>();
import { fmtDate } from "../types";
import { btnCompact, btnGhost, btnPrimary, chipReadonly, h2 } from "../ui";
import { IconCheck, IconClose, IconHeart, IconPlus } from "../icons";
import { useNoticeToast } from "../toast";
import {
  EmptyState, FitImage, Lightbox, PaginationBar, Skeleton, useDebouncedValue, useActiveCharacterId } from "../shared-ui";
import { builtinSceneCover } from "../scene-covers";
import {
  ConfirmButton, FormShell, ImagePick, TextField, errMsg, inputCls, labelCls,
  type PickedImage,
} from "../edit-ui";

type Scene = ApiResponse<typeof api, "scenes_list">["scenes"][number];
// 显示图：用户上传/重新生成图优先，场景库回落到打包原图
const sceneImg = (s: Scene) => s.imageUrl ?? builtinSceneCover(s.builtinSceneId);
// 网格吃 480px thumbUrl，详情/Lightbox 用原图（v1.9.0）
const sceneThumb = (s: Scene) => s.thumbUrl ?? sceneImg(s);
// 卡面只显示人话描述：剥离内部 ID 标记，完整提示词进详情
const cleanSceneDesc = (text: string) => text
  .replace(/【[^】]*scene_[^】]*】/g, "")
  .replace(/\bscene_[a-z0-9_]+\b/gi, "")
  .replace(/统一空镜/g, "")
  .replace(/\s{2,}/g, " ").trim();

type BuiltinScene = ApiResponse<typeof api, "builtin_scene_list">["scenes"][number];
type SceneMood = "all" | "日常明快" | "暗调夜景" | "全身试衣镜";
// 氛围/用途前端过滤（零迁移）：试衣镜看标签，暗调看时段/标签，其余日常
const sceneMoodOf = (b: BuiltinScene): Exclude<SceneMood, "all"> => {
  const tags = b.tags.join(" ");
  if (tags.includes("全身镜") || tags.includes("试衣间")) return "全身试衣镜";
  if (["夜晚", "深夜", "雨夜", "蓝调时刻"].some((k) => b.timeOfDay.includes(k))
    || ["暗调", "夜景", "烛光", "私汤"].some((k) => tags.includes(k))) return "暗调夜景";
  return "日常明快";
};

function SceneForm({ scene, onClose, onDone }: {
  scene: Scene | null; onClose: () => void; onDone: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(scene?.name ?? "");
  const [category, setCategory] = useState<"家里" | "办公室" | "外出">(
    (scene?.category as "家里" | "办公室" | "外出") ?? "家里");
  const [description, setDescription] = useState(scene?.description ?? "");
  const [picked, setPicked] = useState<PickedImage | null>(null);
  const setFeedback = useNoticeToast();
  const save = useMutation({
    mutationFn: () => api.scene_save({
      ...(scene ? { id: scene.id } : {}),
      name: name.trim(), category, description: description.trim(),
      ...(picked ? { image: { dataBase64: picked.dataBase64, mimeType: picked.mimeType } } : {}),
    }),
    onSuccess: () => {
      onDone(scene ? `已保存场景「${name.trim()}」` : `已新增场景「${name.trim()}」`);
      onClose();
    },
    onError: (e) => setFeedback(errMsg(e, "保存失败")),
    onSettled: () => {
      for (const key of ["scenes-list", "home-summary", "backup-detail", "character-list"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
  });
  return (
    <FormShell title={scene ? `编辑场景${scene.name}` : "新增一个场景"} onClose={onClose}>
      <TextField label="场景名称" value={name} onChange={setName} />
      <div>
        <label className={labelCls} htmlFor="scene-category">分类</label>
        <select id="scene-category" value={category}
          onChange={(e) => setCategory(e.target.value as "家里" | "办公室" | "外出")}
          className={`${inputCls} mt-1`}>
          <option value="家里">家里</option>
          <option value="办公室">办公室</option>
          <option value="外出">外出</option>
        </select>
      </div>
      <TextField label="描述 / 氛围" value={description} onChange={setDescription} textarea rows={3} />
      <ImagePick label="场景图（完整显示不裁）" picked={picked} onPick={setPicked}
        currentUrl={scene ? sceneImg(scene) : undefined} />
      <button type="button" disabled={save.isPending} className={btnPrimary}
        onClick={() => {
          if (!name.trim()) { setFeedback("先填场景名称"); return; }
          save.mutate();
        }}>
        {save.isPending ? "保存中…" : scene ? "保存场景" : "新增场景"}
      </button>
    </FormShell>
  );
}

export default function ScenesTab({
  onToggleFavorite, toggling,
}: {
  onToggleFavorite: (id: number) => void;
  toggling: boolean;
}) {
  const queryClient = useQueryClient();
  const [detailId, setDetailId] = useState<number | null>(null);
  const [lightboxId, setLightboxId] = useState<number | null>(null);
  const [builtinLightboxId, setBuiltinLightboxId] = useState<string | null>(null);
  const setNotice = useNoticeToast();
  const [sceneForm, setSceneForm] = useState<{ scene: Scene | null } | null>(null);
  const [segment, setSegment] = useState<"mine" | "builtin">("mine");
  const [builtinCat, setBuiltinCat] = useState<"all" | "家里" | "办公室" | "外出">("all");
  const [builtinKw, setBuiltinKw] = useState("");
  const [builtinMood, setBuiltinMood] = useState<SceneMood>("all");
  const [mineCat, setMineCat] = useState<"all" | "家里" | "办公室" | "外出">("all");
  const [mineKw, setMineKw] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(24);
  const invalidate = () => {
    for (const key of ["scenes-list", "home-summary", "backup-detail", "character-list"]) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
  const deleteScene = useMutation({
    mutationFn: (id: number) => api.scene_delete({ id }),
    onSuccess: () => { setDetailId(null); setNotice("已删除这个场景"); },
    onError: (e) => setNotice(errMsg(e, "删除失败")),
    onSettled: invalidate,
  });
  const setLocation = useMutation({
    mutationFn: (id: number) => api.scene_set_location({ id }),
    onSuccess: (r) => setNotice(`已把TA当前地点设为「${r.location}」，角色面板同步更新`),
    onError: (e) => setNotice(errMsg(e, "设置失败")),
    onSettled: invalidate,
  });
  const generateImage = useMutation({
    mutationFn: (id: number) => api.scene_generate_image({ id }),
    onSuccess: () => setNotice("已按场景描述生成场景图，完整显示不裁"),
    onError: (e) => setNotice(errMsg(e, "场景图生成失败，再点一次重试")),
    onSettled: invalidate,
  });
  const debouncedMineKw = useDebouncedValue(mineKw.trim());
  const debouncedBuiltinKw = useDebouncedValue(builtinKw.trim());
  const cid = useActiveCharacterId();
  const q = useQuery({
    queryKey: ["scenes-list", cid, mineCat, debouncedMineKw, page, pageSize],
    queryFn: () => api.scenes_list({
      offset: (page - 1) * pageSize, limit: pageSize,
      category: mineCat, keyword: debouncedMineKw,
    }),
  });
  const builtinQ = useQuery({
    queryKey: ["builtin-scenes", cid, builtinCat, debouncedBuiltinKw],
    queryFn: () => api.builtin_scene_list({ category: builtinCat, keyword: debouncedBuiltinKw }),
    enabled: segment === "builtin",
  });
  const acquire = useMutation({
    mutationFn: (sceneId: string) => api.builtin_scene_acquire({ sceneId }),
    onSuccess: (r) => setNotice(r.created
      ? `已把「${r.name}」收进我的场景，图片已带上`
      : `「${r.name}」已经在我的场景里了`),
    onError: (e) => setNotice(errMsg(e, "收进场景失败")),
    onSettled: () => { invalidate(); void queryClient.invalidateQueries({ queryKey: ["builtin-scenes"] }); },
  });
  const acquireAll = useMutation({
    mutationFn: () => api.builtin_scene_acquire_all({}),
    onSuccess: (r) => setNotice(`已收进我的场景：新建 ${r.created} 套、已有的 ${r.skipped} 套跳过（共 ${r.total} 套）`),
    onError: (e) => setNotice(errMsg(e, "一键收进失败")),
    onSettled: () => { invalidate(); void queryClient.invalidateQueries({ queryKey: ["builtin-scenes"] }); },
  });
  const scenes = q.data?.scenes ?? [];
  const scenesTotal = q.data?.total ?? 0;
  const shownScenes = scenes;
  const detail = scenes.find((s) => s.id === detailId);
  const withImage = scenes.filter((s) => sceneImg(s));
  const lightboxIndex = withImage.findIndex((s) => s.id === lightboxId);
  const builtinShown = (builtinQ.data?.scenes ?? [])
    .filter((b) => builtinMood === "all" || sceneMoodOf(b) === builtinMood);

  return (
    <section aria-label="场景列表" className="min-w-0 px-5 pt-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className={h2}>场景</h2>
        <span className="text-xs text-[var(--dim)]">共 {scenesTotal} 条</span>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="场景分段">
        <button type="button" role="tab" aria-selected={segment === "mine"}
          onClick={() => setSegment("mine")}
          className={`rounded-full px-4 py-2 text-sm ${segment === "mine" ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}>
          我的场景 {scenesTotal}
        </button>
        <button type="button" role="tab" aria-selected={segment === "builtin"}
          onClick={() => setSegment("builtin")}
          className={`rounded-full px-4 py-2 text-sm ${segment === "builtin" ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}>
          场景库 36 套{builtinQ.data ? ` · 已收 ${builtinQ.data.addedCount}` : ""}
        </button>
      </div>
        <button type="button" className={`${btnCompact} ml-auto`}
          onClick={() => setSceneForm({ scene: null })}>
          <IconPlus size={16} /> 新增场景
        </button>
      </div>
      {segment === "builtin" && (
        <div className="mt-4">
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {(["all", "家里", "办公室", "外出"] as const).map((c) => (
              <button key={c} type="button" aria-pressed={builtinCat === c}
                onClick={() => setBuiltinCat(c)}
                className={`rounded-full px-3.5 py-1.5 text-sm ${builtinCat === c ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}>
                {c === "all" ? "全部" : c}
              </button>
            ))}
            <span className="mx-1 hidden h-5 w-px bg-[var(--border)] sm:block" aria-hidden />
            {(["all", "日常明快", "暗调夜景", "全身试衣镜"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={builtinMood === m}
                onClick={() => setBuiltinMood(m)}
                className={`rounded-full px-3.5 py-1.5 text-sm ${builtinMood === m ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}>
                {m === "all" ? "全部氛围" : m}
              </button>
            ))}
            <input {...FIELDS.builtin_scene_list.keyword} aria-label="搜索场景库" value={builtinKw}
              onChange={(e) => setBuiltinKw(e.target.value)}
              placeholder="搜名称/标签/时段"
              className="min-w-[160px] flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm transition focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30" />
            {builtinQ.data && builtinQ.data.addedCount >= builtinQ.data.total ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--dim)]">
                <IconCheck size={16} /> 已全部收进（{builtinQ.data.addedCount}/{builtinQ.data.total}）
              </span>
            ) : (
              <button type="button" disabled={acquireAll.isPending} className={btnCompact}
                onClick={() => acquireAll.mutate()}>
                {acquireAll.isPending ? "收进中…" : "一键收进全部 36 套"}
              </button>
            )}
          </div>
          {builtinQ.isPending && <Skeleton label="加载场景库" />}
          {builtinQ.error && (
            <p role="alert" className="pt-3 text-sm" style={{ color: "var(--bad)" }}>
              加载失败：{errMsg(builtinQ.error, "未知错误")}
            </p>
          )}
          <div className="mt-4 grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:grid-cols-3">
            {builtinShown.map((b) => (
              <article key={b.sceneId}
                className="min-w-0 overflow-hidden rounded-[var(--radius)] bg-[var(--surface)] shadow-[var(--shadow-card)]">
                <button type="button" aria-label={`全屏查看场景${b.name}`}
                  onClick={() => setBuiltinLightboxId(b.sceneId)}
                  className="block w-full text-left">
                  <FitImage src={builtinSceneCover(b.sceneId) ?? ""} alt={`${b.name}场景图`}
                    fit="cover" position="center" className="aspect-[4/3] w-full" />
                </button>
                <div className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-serif-d text-base font-semibold leading-snug">{b.name}</h3>
                  <span className={`${chipReadonly} shrink-0 bg-[var(--accent-soft)] text-[var(--accent)]`}>
                    {b.timeOfDay} · {b.orientation === "portrait" ? "竖屏" : "横屏"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[var(--dim)]">
                  {b.category} · {b.lighting}
                </p>
                <p className="mt-2 line-clamp-3 text-sm leading-relaxed">{cleanSceneDesc(b.description)}</p>
                <p className="mt-2 flex flex-wrap gap-1.5 text-xs text-[var(--dim)]">
                  {b.tags.map((t, i) => (
                    <span key={`${i}-${t}`} className={chipReadonly}>{t}</span>
                  ))}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {b.added && b.addedSceneId ? (
                    <>
                      <button type="button" className={btnGhost}
                        onClick={() => { setMineCat("all"); setMineKw(""); setPage(1); setSegment("mine"); setDetailId(b.addedSceneId); }}>
                        已收进 · 打开场景
                      </button>
                    </>
                  ) : (
                    <button type="button" disabled={acquire.isPending} className={btnCompact}
                      aria-label={`收进场景${b.name}`}
                      onClick={() => acquire.mutate(b.sceneId)}>
                      收进我的场景
                    </button>
                  )}
                </div>
                </div>
              </article>
            ))}
          </div>
          {builtinQ.data && builtinShown.length === 0 && (
            <p className="pt-4 text-sm text-[var(--dim)]">没有符合的场景，换个筛选或关键词。</p>
          )}
        </div>
      )}
      {segment === "mine" && q.isPending && <Skeleton label="加载场景" />}
      {q.error && (
        <p role="alert" className="pt-4 text-sm" style={{ color: "var(--bad)" }}>
          加载失败：{q.error instanceof Error ? q.error.message : "未知错误"}
        </p>
      )}
      {segment === "mine" && !q.isPending && scenesTotal === 0
        && mineCat === "all" && !debouncedMineKw && (
        <EmptyState text="暂无场景，去场景库（36 套）收几套，或自己新增一个。"
          actionLabel="去场景库（36 套）" onAction={() => setSegment("builtin")} />
      )}
      {segment === "mine" && (scenesTotal > 0 || mineCat !== "all" || debouncedMineKw) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {([["all", "全部"], ["家里", "家里"], ["办公室", "办公室"], ["外出", "外出"]] as const).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={mineCat === key}
              onClick={() => { setMineCat(key); setPage(1); }}
              className={`rounded-full px-3.5 py-1.5 text-sm ${mineCat === key ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}>
              {label}
            </button>
          ))}
          <input aria-label="搜索我的场景" value={mineKw}
            onChange={(e) => { setMineKw(e.target.value); setPage(1); }}
            placeholder="搜场景名称/描述"
            className="min-w-[160px] flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm transition focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30" />
        </div>
      )}
      {segment === "mine" && !q.isPending && shownScenes.length === 0
        && (mineCat !== "all" || debouncedMineKw) && (
        <p className="pt-4 text-sm text-[var(--dim)]">没有符合的场景，换个分类或关键词。</p>
      )}
      {segment === "mine" && (<div className="mt-4 grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:grid-cols-3">
        {shownScenes.map((s) => (
          <article key={s.id}
            className="min-w-0 overflow-hidden rounded-[var(--radius)] bg-[var(--surface)] shadow-[var(--shadow-card)]">
            <button type="button" onClick={() => setDetailId(s.id)}
              aria-label={`查看场景详情${s.name}`} className="relative block w-full text-left">
              {sceneThumb(s) ? (
                <FitImage src={sceneThumb(s) ?? ""} alt={`${s.name}场景图`}
                  fit="cover" position="center" className="aspect-[4/3] w-full" />
              ) : (
                <span className="flex aspect-[4/3] w-full items-center justify-center text-xs text-[var(--dim)]">暂无场景图</span>
              )}
              {s.isFavorite && (
                <span className="absolute right-2 top-2 flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[11px] text-white"><IconHeart size={16} filled /> 已收藏</span>
              )}
            </button>
            <div className="p-4">
              <div className="flex items-start justify-between gap-2">
                <button type="button" onClick={() => setDetailId(s.id)}
                  aria-label={`打开场景${s.name}`}
                  className="min-w-0 text-left">
                  <h3 className="font-serif-d text-base font-semibold leading-snug">{s.name}</h3>
                </button>
                <button type="button"
                  aria-label={`${s.isFavorite ? "取消收藏" : "收藏"}场景${s.name}`}
                  aria-pressed={s.isFavorite}
                  disabled={toggling}
                  onClick={() => onToggleFavorite(s.id)}
                  className="shrink-0 cursor-pointer rounded-full p-1.5 transition hover:bg-[var(--surface-subtle)] disabled:opacity-40"
                  style={{ color: s.isFavorite ? "var(--accent)" : "var(--dim)" }}>
                  <IconHeart size={18} filled={s.isFavorite} />
                </button>
              </div>
              <p className="mt-1 text-xs text-[var(--dim)]">
                {s.category} · {fmtDate(s.sourceCreatedAt)}
              </p>
              <p className="mt-2 line-clamp-3 text-sm leading-relaxed">{cleanSceneDesc(s.description)}</p>
            </div>
          </article>
        ))}
      </div>)}
      {segment === "mine" && scenesTotal > 0 && (
        <PaginationBar page={page} pageSize={pageSize} total={scenesTotal}
          onPage={setPage}
          onPageSize={(n) => { setPageSize(n); setPage(1); }} />
      )}

      {detail && (
        <div role="dialog" aria-modal="true" aria-label={`场景详情${detail.name}`}
          className="fixed inset-0 z-30 flex items-end justify-center bg-black/55 sm:items-center sm:p-6"
          onClick={() => setDetailId(null)}>
          <article
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-[var(--radius)] bg-[var(--surface)] pb-safe sm:rounded-[var(--radius)]"
            onClick={(e) => e.stopPropagation()}>
            {sceneImg(detail) && (
              <button type="button" aria-label={`全屏查看场景${detail.name}`}
                onClick={() => setLightboxId(detail.id)} className="block w-full">
                <FitImage src={sceneImg(detail) ?? ""} alt={`${detail.name}场景图（完整）`}
                  className="aspect-[4/3] max-h-[52vh] w-full" />
              </button>
            )}
            <div className="p-5">
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-serif-d text-lg font-semibold leading-snug">{detail.name}</h3>
                <button type="button" aria-label="关闭场景详情" onClick={() => setDetailId(null)}
                  className="shrink-0 cursor-pointer rounded-full p-1.5 text-[var(--dim)] transition hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"><IconClose size={18} /></button>
              </div>
              <p className="mt-1 text-xs text-[var(--dim)]">
                {detail.category} · {fmtDate(detail.sourceCreatedAt)}
              </p>
              <p className="mt-3 text-sm leading-relaxed">{cleanSceneDesc(detail.description)}</p>
              {detail.description.trim() !== cleanSceneDesc(detail.description) && (
                <details className="mt-3 rounded-[var(--radius)] bg-[var(--surface-subtle)] p-3">
                  <summary className="cursor-pointer text-sm font-medium">完整生图提示词</summary>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[var(--dim)]">{detail.description}</p>
                </details>
              )}
              <div className="mt-5 flex flex-wrap gap-2">
                <button type="button" disabled={toggling} aria-pressed={detail.isFavorite}
                  onClick={() => onToggleFavorite(detail.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm disabled:opacity-50 ${detail.isFavorite
                    ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                    : "border border-[var(--border)] bg-[var(--surface)]"}`}>
                  <IconHeart size={16} filled={detail.isFavorite} /> {detail.isFavorite ? "已收藏" : "收藏场景"}
                </button>
                {sceneImg(detail) && (
                  <button type="button" onClick={() => setLightboxId(detail.id)}
                    className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm">
                    全屏大图
                  </button>
                )}
                <button type="button" disabled={setLocation.isPending} className={btnGhost}
                  onClick={() => setLocation.mutate(detail.id)}>
                  设为TA当前地点
                </button>
                <button type="button" disabled={generateImage.isPending} className={btnGhost}
                  aria-label={`${sceneImg(detail) ? "重新生成" : "自动生成"}场景图${detail.name}`}
                  onClick={() => generateImage.mutate(detail.id)}>
                  {generateImage.isPending ? "生成场景图中…"
                    : sceneImg(detail) ? "重新生成场景图" : "按描述自动生成场景图"}
                </button>
                <button type="button" className={btnGhost}
                  onClick={() => setSceneForm({ scene: detail })}>
                  编辑场景
                </button>
                <ConfirmButton label="删除场景" confirmLabel="确认删除这个场景"
                  disabled={deleteScene.isPending}
                  onConfirm={() => deleteScene.mutate(detail.id)} />
              </div>
            </div>
          </article>
        </div>
      )}

      {sceneForm && (
        <SceneForm scene={sceneForm.scene}
          onClose={() => setSceneForm(null)} onDone={setNotice} />
      )}

      {lightboxId != null && lightboxIndex >= 0 && (
        <Lightbox
          items={withImage.map((s) => ({
            src: sceneImg(s) ?? "", title: s.name, note: cleanSceneDesc(s.description),
          }))}
          index={lightboxIndex}
          onIndex={(i) => {
            const next = withImage[i];
            if (next) setLightboxId(next.id);
          }}
          onClose={() => setLightboxId(null)} />
      )}

      {builtinLightboxId != null && (() => {
        const items = (builtinQ.data?.scenes ?? []).filter((b) => builtinSceneCover(b.sceneId));
        const idx = items.findIndex((b) => b.sceneId === builtinLightboxId);
        if (idx < 0) return null;
        return (
          <Lightbox
            items={items.map((b) => ({
              src: builtinSceneCover(b.sceneId) ?? "", title: b.name, note: cleanSceneDesc(b.description),
            }))}
            index={idx}
            onIndex={(i) => {
              const next = items[i];
              if (next) setBuiltinLightboxId(next.sceneId);
            }}
            onClose={() => setBuiltinLightboxId(null)} />
        );
      })()}
    </section>
  );
}
