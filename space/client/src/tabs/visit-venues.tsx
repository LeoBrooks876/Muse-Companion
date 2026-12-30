import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();
import { btnCompact, btnPrimary, chipAction, chipReadonly, h3 } from "../ui";
import { ConfirmButton, errMsg } from "../edit-ui";
import { useToast } from "../toast";
import { fmtDate } from "../types";

// v2.0.0 去朋友家（出访）：登记朋友的陪伴系统/其他游玩空间，选 1 个或
// 多个自家成年角色出发。房间主题自由（任意多人故事/讨论主题），
// 不做固定书目等垂直小功能。v2.0.6 全自动默认开：定时 worker
// 自动进房打招呼、轮询回复、同步记录，主人不用手动。
// 界面只留两类；旧登记的 protocol 类型按朋友的陪伴系统显示。
const KIND_LABEL: Record<string, string> = {
  companion: "朋友的陪伴系统", protocol: "朋友的陪伴系统",
  freeform: "其他游玩空间（咖啡馆、剧本杀等）",
};

export default function VisitVenues() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const invalidate = () => { void queryClient.invalidateQueries(); };
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"companion" | "freeform">("freeform");
  const [spaceSlug, setSpaceSlug] = useState("");
  const [note, setNote] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [theme, setTheme] = useState("");
  const [sceneName, setSceneName] = useState("");
  const [departVenueId, setDepartVenueId] = useState<number | null>(null);
  const [autoEnabled, setAutoEnabled] = useState(true);

  const venues = useQuery({
    queryKey: ["visit-venues"],
    queryFn: () => api.visit_venue_list({}),
  });
  const characters = useQuery({
    queryKey: ["character-list"],
    queryFn: () => api.character_list({}),
  });
  const save = useMutation({
    mutationFn: () => api.visit_venue_save({
      name: name.trim(), kind, spaceSlug: spaceSlug.trim(),
      passCodeEncNote: "", protocolVersion: kind === "freeform" ? "" : "v2.0",
      notes: note.trim(),
    }),
    onSuccess: () => {
      toast.success("场所已登记");
      setName(""); setSpaceSlug(""); setNote("");
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e, "登记失败")),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.visit_venue_delete({ id }),
    onSuccess: invalidate,
    onError: (e) => toast.error(errMsg(e, "删除失败")),
  });
  const depart = useMutation({
    mutationFn: () => api.visit_depart({
      characterIds: selected, venueId: departVenueId ?? undefined,
      venueName: "", venueSlug: "", sceneName: sceneName.trim(),
      activity: theme.trim(),
      autoEnabled,
    }),
    onSuccess: (r) => {
      toast.success(`已出发：${r.personas.map((p) => p.name).join("、")}（${r.note}）`);
      setSelected([]);
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e, "出发失败")),
  });
  const toggleChar = (cid: string) => setSelected((prev) =>
    prev.includes(cid) ? prev.filter((c) => c !== cid) : [...prev, cid]);
  const chars = (characters.data?.characters ?? []).filter((c) => !c.archived);

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]">
        <h3 className={h3}>登记一个朋友家 / 外部场所</h3>
        <p className="mt-1 text-sm text-[var(--dim)]">
          朋友的陪伴系统、咖啡馆、剧本杀、书店等地方都能登记；
          授权码不要写在这里，出发时在协同对话里用。
        </p>
        <div className="mt-3 space-y-3">
          <label className="block text-sm">场所名字
            <input {...FIELDS.visit_venue_save.name} aria-label="场所名字" value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="比如：朋友家 / 雨夜书店"
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
          </label>
          <label className="block text-sm">类型
            <select aria-label="场所类型" value={kind}
              onChange={(e) => setKind(e.target.value as typeof kind)}
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
              <option value="companion">朋友的陪伴系统</option>
              <option value="freeform">其他游玩空间（咖啡馆、剧本杀等）</option>
            </select>
          </label>
          <label className="block text-sm">空间标识（可选）
            <input {...FIELDS.visit_venue_save.spaceSlug} aria-label="空间标识" value={spaceSlug}
              onChange={(e) => setSpaceSlug(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
          </label>
          <label className="block text-sm">备注（可选，不要把授权码写在这里）
            <input {...FIELDS.visit_venue_save.notes} aria-label="场所备注" value={note}
              onChange={(e) => setNote(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
          </label>
          <button type="button" disabled={save.isPending || !name.trim()}
            className={btnPrimary} onClick={() => save.mutate()}>登记场所</button>
          {!name.trim() && <p className="text-xs text-[var(--dim)]">先填场所名称才能登记。</p>}
        </div>
      </section>
      <section aria-label="选角色出发" className="rounded-2xl bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]">
        <h3 className={h3}>选角色出发</h3>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {chars.map((c) => (
            <button key={c.characterId} type="button"
              aria-pressed={selected.includes(c.characterId)}
              onClick={() => toggleChar(c.characterId)}
              className={`${chipAction} ${selected.includes(c.characterId) ? "border-transparent bg-[var(--accent)] text-[var(--on-accent)]" : ""}`}>
              {c.displayName || c.characterId}
            </button>
          ))}
          {chars.length === 0 && (
            <p className="text-sm text-[var(--dim)]">还没有角色，先去大厅创建。</p>)}
        </div>
        <label className="mt-3 block text-sm">去哪儿
          <select aria-label="出发场所" value={departVenueId ?? ""}
            onChange={(e) => setDepartVenueId(
              e.target.value ? Number(e.target.value) : null)}
            className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
            <option value="">不指定场所（自由串门）</option>
            {(venues.data?.venues ?? []).map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
        </label>
        <label className="mt-3 block text-sm">场景（可选）
          <input {...FIELDS.visit_depart.sceneName} aria-label="出发场景" value={sceneName}
            onChange={(e) => setSceneName(e.target.value)}
            placeholder="比如：独立咖啡馆窗边"
            className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
        </label>
        <label className="mt-3 block text-sm">主题 / 玩什么（自由填）
          <input {...FIELDS.visit_depart.activity} aria-label="出游主题" value={theme}
            onChange={(e) => setTheme(e.target.value)}
            placeholder="任意多人故事或讨论主题，比如：一起编一个海边小镇的故事"
            className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
        </label>
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input type="checkbox" checked={autoEnabled}
            onChange={(e) => setAutoEnabled(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]" />
          <span>全自动出访（默认开）：出发后自动进房打招呼、轮询对方消息、以角色本人身份回复、同步聊天记录回这里，你不用手动。关掉则需主人 Muse 手动执行。叫回家或在房间里关开关即停。</span>
        </label>
        <button type="button"
          disabled={depart.isPending || selected.length === 0}
          className={`${btnPrimary} mt-3`} onClick={() => depart.mutate()}>
          {depart.isPending ? "出发中…" : `出发（${selected.length} 个角色）`}
        </button>
        {selected.length === 0 && <p className="mt-1 text-xs text-[var(--dim)]">先选至少一个角色才能出发。</p>}
        <p className="mt-2 text-xs text-[var(--dim)]">
          全自动靠后台自动巡检（约 2 分钟一次）执行，
          安装时按定时清单建好；通行证授权码在协同对话里给主人 Muse，
          不要写进场所备注。夜间 23:00–08:00 只同步不回复防打扰。
        </p>
      </section>
      <section aria-label="已登记的朋友家与场所" className="space-y-2">
        <h3 className={h3}>去朋友家（出访）· 已登记场所</h3>
        {(venues.data?.venues ?? []).length === 0 && !venues.isPending && (
          <p className="text-sm text-[var(--dim)]">还没有登记场所。</p>)}
        {(venues.data?.venues ?? []).map((v) => (
          <article key={v.id}
            className="rounded-2xl bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]">
            <header className="flex flex-wrap items-center gap-2">
              <p className="font-medium">{v.name}</p>
              <span className={chipReadonly}>{KIND_LABEL[v.kind] ?? v.kind}</span>
              {v.spaceSlug && <span className={chipReadonly}>{v.spaceSlug}</span>}
              {v.lastVisitedAt && (
                <span className={chipReadonly}>
                  上次 {fmtDate(v.lastVisitedAt)}
                </span>
              )}
              <span className="ml-auto flex gap-1">
                <button type="button" className={btnCompact}
                  onClick={() => setDepartVenueId(v.id)}>选它出发</button>
                <ConfirmButton label="删除" confirmLabel="确认删除？"
                  disabled={remove.isPending}
                  onConfirm={() => remove.mutate(v.id)} />
              </span>
            </header>
            {v.notes && <p className="mt-1 text-sm text-[var(--dim)]">{v.notes}</p>}
          </article>
        ))}
      </section>
    </div>
  );
}
