import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { fileToBase64 } from "@hatch/space-sdk/client";
import { api } from "../api";
import { fmtDate, fmtTime } from "../types";
import { btnCompact, btnGhost, btnPrimary, chipReadonly, noticeColor } from "../ui";
import { IconEdit, IconPlus } from "../icons";
import { FitImage, Lightbox, Skeleton, useActiveCharacterId } from "../shared-ui";
import { useNoticeToast } from "../toast";
import {
  ConfirmButton, FormShell, ImagePick, TextField, errMsg, inputCls, labelCls,
  type PickedImage,
} from "../edit-ui";
import {
  REF_ASSETS, SectionLoader, fetchCharacterSection, useInvalidateProfile,
} from "./profile-shared";


// 档案「记忆与参考」段（v1.7.2）：参考图/关联记忆/状态足迹。
export function MemoriesEditor({ pron = "TA" }: { pron?: string }) {
  const invalidate = useInvalidateProfile();
  const toastNotice = useNoticeToast();
  const [addError, setAddError] = useState("");
  const [limit, setLimit] = useState(10);
  const [feedback, setFeedback] = useState("");
  const [newCategory, setNewCategory] = useState("");
  const [newText, setNewText] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [editCategory, setEditCategory] = useState("");
  const [editText, setEditText] = useState("");
  const cid = useActiveCharacterId();
  const q = useQuery({
    queryKey: ["character-section", cid, "memories", limit],
    queryFn: () => fetchCharacterSection("memories", limit),
  });
  const saveMemory = useMutation({
    mutationFn: (args: Parameters<typeof api.memory_save>[0]) => api.memory_save(args),
    onSuccess: () => setFeedback("已保存记忆"),
    onError: (e) => setFeedback(errMsg(e, "保存失败")),
    onSettled: invalidate,
  });
  const deleteMemory = useMutation({
    mutationFn: (id: number) => api.memory_delete({ id }),
    onSuccess: () => setFeedback("已删除这条记忆"),
    onError: (e) => setFeedback(errMsg(e, "删除失败")),
    onSettled: invalidate,
  });
  if (q.isPending) return <Skeleton label="加载记忆" />;
  if (q.error) {
    return <p role="alert" className="text-sm" style={{ color: "var(--bad)" }}>
      加载失败：{errMsg(q.error, "未知错误")}</p>;
  }
  const busy = saveMemory.isPending || deleteMemory.isPending;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-[var(--dim)]">{pron}记住的事</p>
        <button type="button" className={btnCompact} onClick={() => { setAddError(""); setShowAdd(true); }}>
          <IconPlus size={16} /> 新增
        </button>
      </div>
      {feedback && (
        <p role="status" className="mt-2 text-sm"
          style={{ color: noticeColor(feedback) }}>
          {feedback}
        </p>
      )}
      {showAdd && (
        <FormShell title="新增一条记忆" onClose={() => setShowAdd(false)}>
          <TextField label="分类" value={newCategory} onChange={setNewCategory} placeholder="如：喜好" />
          <TextField label="记忆内容" value={newText} onChange={setNewText} textarea rows={3} />
          {addError && (
            <p role="alert" className="text-sm" style={{ color: "var(--bad)" }}>{addError}</p>
          )}
          <button type="button" disabled={busy} className={btnPrimary}
            onClick={() => {
              if (!newCategory.trim() || !newText.trim()) {
                setAddError("分类和记忆内容都要填");
                toastNotice("分类和记忆内容都要填");
                return;
              }
              saveMemory.mutate(
                { category: newCategory.trim(), text: newText.trim() },
                { onSuccess: () => {
                    setNewCategory(""); setNewText(""); setAddError(""); setShowAdd(false);
                  } },
              );
            }}>
            新增记忆
          </button>
        </FormShell>
      )}
      <ul className="divide-y divide-[var(--border)]">
        {q.data.memories.map((m) => (
          <li key={m.id} className="py-3">
            {editingId === m.id ? (
              <div className="grid gap-2.5">
                <TextField label="分类" value={editCategory} onChange={setEditCategory} />
                <TextField label="记忆内容" value={editText} onChange={setEditText} textarea rows={2} />
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} className={btnPrimary}
                    onClick={() => saveMemory.mutate(
                      { id: m.id, category: editCategory.trim(), text: editText.trim() },
                      { onSuccess: () => setEditingId(null) },
                    )}>
                    保存记忆
                  </button>
                  <button type="button" className={btnGhost} onClick={() => setEditingId(null)}>
                    取消
                  </button>
                </div>
              </div>
            ) : (
              <>
                <p className="text-sm leading-relaxed">
                  <span className={`${chipReadonly} mr-2`}>
                    {m.category}
                  </span>
                  {m.text}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className={btnGhost}
                    onClick={() => {
                      setEditingId(m.id); setEditCategory(m.category); setEditText(m.text);
                    }}>
                    <IconEdit size={16} /> 编辑
                  </button>
                  <ConfirmButton label="删除" confirmLabel="确认删除这条记忆"
                    disabled={busy} onConfirm={() => deleteMemory.mutate(m.id)} />
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      {q.data.total > limit && (
        <button type="button" onClick={() => setLimit((v) => v + 10)}
          className="mt-3 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm">
          显示更多（已显示 {Math.min(limit, q.data.total)} / {q.data.total}）
        </button>
      )}
    </div>
  );
}

// ---- 状态足迹查看/删除/清理 ----
export function HistoryEditor({ pron = "TA" }: { pron?: string }) {
  const invalidate = useInvalidateProfile();
  const [feedback, setFeedback] = useState("");
  const deleteOne = useMutation({
    mutationFn: (id: number) => api.history_delete({ id }),
    onSuccess: () => setFeedback("已删除这条足迹"),
    onError: (e) => setFeedback(errMsg(e, "删除失败")),
    onSettled: invalidate,
  });
  const clearAll = useMutation({
    mutationFn: () => api.history_clear({}),
    onSuccess: (r) => setFeedback(`已清空 ${r.deleted} 条足迹`),
    onError: (e) => setFeedback(errMsg(e, "清空失败")),
    onSettled: invalidate,
  });
  const busy = deleteOne.isPending || clearAll.isPending;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-[var(--dim)]">{pron}的状态变化记录</p>
        <ConfirmButton label="清空足迹" confirmLabel="确认清空全部足迹"
          disabled={busy} onConfirm={() => clearAll.mutate()} />
      </div>
      {feedback && (
        <p role="status" className="mt-2 text-sm"
          style={{ color: noticeColor(feedback) }}>
          {feedback}
        </p>
      )}
      <SectionLoader section="history">
        {(d) => (
          <ol className="divide-y divide-[var(--border)]">
            {d.history.map((h) => (
              <li key={h.id} className="py-2.5">
                <p className="text-sm">
                  <span className="font-medium">{h.location}</span>
                  <span className="text-[var(--dim)]">
                    {" "}· {h.mood} · {h.outfit} · {fmtTime(h.sourceCreatedAt)}
                  </span>
                </p>
                <p className="mt-0.5 break-words text-sm leading-relaxed text-[var(--dim)]">
                  {h.activity}
                </p>
                {h.note && (
                  <p className="mt-0.5 text-xs text-[var(--dim)]">
                    {h.note} · {fmtDate(h.sourceCreatedAt)}
                  </p>
                )}
                <div className="mt-1.5">
                  <ConfirmButton label="删除这条" confirmLabel="确认删除这条足迹"
                    disabled={busy} onConfirm={() => deleteOne.mutate(h.id)} />
                </div>
              </li>
            ))}
          </ol>
        )}
      </SectionLoader>
    </div>
  );
}

// ---- 参考图查看/设当前/替换/删除/新增 ----
export function RefsEditor({ pron = "TA" }: { pron?: string }) {
  const invalidate = useInvalidateProfile();
  const [refId, setRefId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [caption, setCaption] = useState("");
  const [scope, setScope] = useState<"current" | "default">("default");
  const [picked, setPicked] = useState<PickedImage | null>(null);
  const [syncState, setSyncState] = useState(false);
  const act = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onError: (e) => setFeedback(errMsg(e, "操作失败")),
    onSettled: invalidate,
  });
  const run = (fn: () => Promise<unknown>, okText: string) =>
    act.mutate(fn, { onSuccess: () => setFeedback(okText) });
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-[var(--dim)]">点图全屏看</p>
        <button type="button" className={btnGhost} aria-expanded={showAdd}
          onClick={() => setShowAdd((v) => !v)}>
          {showAdd ? "收起新增" : "新增参考图"}
        </button>
      </div>
      {feedback && (
        <p role="status" className="mt-2 text-sm"
          style={{ color: noticeColor(feedback) }}>
          {feedback}
        </p>
      )}
      {showAdd && (
        <div className="mt-3 space-y-3.5 rounded-[var(--radius)] bg-[var(--surface-subtle)] p-4">
          <TextField label="参考图说明" value={caption} onChange={setCaption} />
          <div>
            <label className={labelCls} htmlFor="ref-scope">用途</label>
            <select id="ref-scope" value={scope}
              onChange={(e) => setScope(e.target.value as "current" | "default")}
              className={`${inputCls} mt-1`}>
              <option value="default">常服参考</option>
              <option value="current">当前服装参考</option>
            </select>
          </div>
          <ImagePick label="参考图图片" picked={picked} onPick={setPicked} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={syncState}
              onChange={(e) => setSyncState(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]" />
            同步{pron}此刻状态并设为当前参考图
          </label>
          <button type="button" disabled={act.isPending} className={btnPrimary}
            onClick={() => {
              if (!caption.trim()) { setFeedback("先填参考图说明"); return; }
              if (!picked) { setFeedback("先选一张图片"); return; }
              // v1.7.0 成功才清空关闭，失败保留输入可重试
              act.mutate(
                () => syncState
                  ? api.character_sync_state_ref({
                      caption: caption.trim(),
                      image: { dataBase64: picked.dataBase64, mimeType: picked.mimeType },
                    })
                  : api.ref_add({
                      caption: caption.trim(), scope,
                      image: { dataBase64: picked.dataBase64, mimeType: picked.mimeType },
                    }),
                { onSuccess: () => {
                    setFeedback(syncState ? "已同步状态并新增当前参考图" : "已新增参考图");
                    setCaption(""); setPicked(null); setShowAdd(false);
                  } },
              );
            }}>
            保存参考图
          </button>
        </div>
      )}
      <SectionLoader section="refs">
        {(d) => (
          <>
            {d.refs.length > 0 && !d.refs.some((r) => r.scope === "current") && (
              <p role="alert" className="mt-3 rounded-xl px-3.5 py-3 text-sm font-medium"
                style={{ backgroundColor: "var(--bad-soft)", color: "var(--bad)" }}>
                还没有当前脸锁：生图会缺基准脸。请在下方选一张最像的参考图，点「设为主参考脸」。
              </p>
            )}
            <div className="mt-3 grid grid-cols-2 gap-3">
              {d.refs.map((r) => {
                const src = r.thumbUrl ?? r.imageUrl ?? (r.assetKey ? REF_ASSETS[r.assetKey] : undefined);
                return (
                  <figure key={r.id}
                    className="relative min-w-0 overflow-hidden rounded-[var(--radius)] bg-[var(--surface)] shadow-[var(--shadow-card)]">
                    {r.scope === "current" && (
                      <span className="absolute left-2 top-2 z-10 rounded-md bg-[var(--accent)] px-2 py-0.5 text-[11px] font-semibold text-[var(--on-accent)]">
                        当前脸锁
                      </span>
                    )}
                    {src ? (
                      <button type="button" aria-label={`全屏查看参考图${r.caption}`}
                        onClick={() => setRefId(r.id)} className="block w-full">
                        <FitImage src={src} alt={r.caption} fit="cover" position="top" className="aspect-[3/4] w-full" />
                      </button>
                    ) : (
                      <div className="flex aspect-[3/4] w-full items-center justify-center px-3 text-center text-xs text-[var(--dim)]">
                        暂无参考图
                      </div>
                    )}
                    <figcaption className="px-3 py-2 text-xs text-[var(--dim)]">
                      {r.scope === "current" ? "当前脸锁（生图基准图）"
                        : r.scope === "portrait" ? "三视图基准" : "常服参考"} · {r.caption}
                    </figcaption>
                    <div className="flex flex-wrap gap-1.5 px-3 pb-3">
                      {r.scope !== "current" && (
                        <button type="button" disabled={act.isPending}
                          className="rounded-full border border-[var(--border)] px-2.5 py-1 text-xs"
                          onClick={() => run(() => api.ref_set_current({ id: r.id }),
                            `已把「${r.caption}」设为当前参考`)}>
                          设为主参考脸
                        </button>
                      )}
                      <label className="cursor-pointer rounded-full border border-[var(--border)] px-2.5 py-1 text-xs">
                        替换图片
                        <input type="file" accept="image/jpeg,image/png,image/webp,image/gif"
                          aria-label={`替换参考图${r.caption}`} className="sr-only"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (!file) return;
                            if (file.size > 6_500_000) {
                              setFeedback("图片太大（上限约 6MB），换一张小一点的");
                              return;
                            }
                            let img;
                            try { img = await fileToBase64(file); }
                            catch { setFeedback("图片读不出来，换一张试试"); return; }
                            run(() => api.ref_replace_image({
                              id: r.id,
                              image: { dataBase64: img.dataBase64, mimeType: img.mimeType },
                            }), `已替换参考图「${r.caption}」`);
                          }} />
                      </label>
                      <ConfirmButton label="删除" confirmLabel="确认删除"
                        disabled={act.isPending}
                        onConfirm={() => run(() => api.ref_delete({ id: r.id }),
                          `已删除参考图「${r.caption}」`)} />
                    </div>
                  </figure>
                );
              })}
            </div>
            {refId != null && (() => {
              const withSrc = d.refs
                .map((r) => ({
                  id: r.id,
                  src: r.imageUrl ?? (r.assetKey ? REF_ASSETS[r.assetKey] ?? "" : ""),
                  title: r.caption,
                  note: r.scope === "current" ? "当前脸锁（生图基准图）"
                    : r.scope === "portrait" ? "三视图基准" : "常服参考图",
                })).filter((x) => x.src);
              const idx = withSrc.findIndex((x) => x.id === refId);
              return idx >= 0 ? (
                <Lightbox items={withSrc} index={idx}
                  onIndex={(i) => { const n = withSrc[i]; if (n) setRefId(n.id); }}
                  onClose={() => setRefId(null)} />
              ) : null;
            })()}
          </>
        )}
      </SectionLoader>
    </div>
  );
}


// ---- 深度人格档案（v1.5.0，仅深度卡实例化角色显示） ----
