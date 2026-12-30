import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { shallowEqual, type HomeSummary } from "../types";
import { btnGhost, btnPrimary, noticeColor } from "../ui";
import { cardVisual } from "../card-visual";
import { IconClose, IconPlus } from "../icons";
import { FitImage, Lightbox, useActiveCharacterId } from "../shared-ui";
import { CharacterSwitcher } from "../multi-ui";
import {
  ConfirmButton, SaveBar, SwitchRow, TextField, errMsg,
} from "../edit-ui";
import {
  cleanVoiceTitle, pronounOfDoc, safeTimeLabel, useInvalidateProfile,
  useSaveDoc, type Doc, type TabKey,
} from "./profile-shared";


// 档案「此刻」段（v1.7.2）：此刻状态编辑 + 开关与主动找你。
export function VisitingStrip() {
  const visitRooms = useQuery({
    queryKey: ["visit-rooms"], refetchInterval: 15000,
    queryFn: () => api.visit_room_list({}),
  });
  const visiting = (visitRooms.data?.rooms ?? [])
    .find((r) => r.status === "visiting");
  if (!visiting) return null;
  return (
    <a href="#tab=visit"
      className="mb-3 block rounded-xl bg-[var(--accent-soft)] px-4 py-2.5 text-sm text-[var(--accent)]">
      正在{visiting.venueName ? `【${visiting.venueName}】` : ""}串门游玩 · 点击直达正在串门
    </a>
  );
}
export function StatusEditor({ doc }: { doc: Doc }) {
  const pron = pronounOfDoc(doc);
  const save = useSaveDoc();
  const invalidateProfile = useInvalidateProfile();
  const [form, setForm] = useState({
    location: doc.location, mood: doc.mood, expression: doc.expression,
    activity: doc.activity, statusNote: doc.statusNote,
  });
  const [traits, setTraits] = useState(doc.traits.map((t) => ({ ...t })));
  const [alsoHistory, setAlsoHistory] = useState(true);
  const [feedback, setFeedback] = useState("");
  // 随 doc.statusUpdatedAt 同步表单（v1.9.3）：自动同步/别处保存后
  // 表单不再残留旧值与实际保存值矛盾；用户正在编辑（与上次同步
  // 快照不一致）时不覆盖已输入内容。
  const syncedRef = useRef({
    updatedAt: doc.statusUpdatedAt,
    snapshot: { form: { ...form }, traits: traits.map((t) => ({ ...t })) },
  });
  useEffect(() => {
    if (doc.statusUpdatedAt === syncedRef.current.updatedAt) return;
    const nextForm = {
      location: doc.location, mood: doc.mood, expression: doc.expression,
      activity: doc.activity, statusNote: doc.statusNote,
    };
    const nextTraits = doc.traits.map((t) => ({ ...t }));
    const snap = syncedRef.current.snapshot;
    const untouched = shallowEqual(form, snap.form)
      && traits.length === snap.traits.length
      && traits.every((t, i) => shallowEqual(t, snap.traits[i]!));
    syncedRef.current = {
      updatedAt: doc.statusUpdatedAt,
      snapshot: { form: { ...nextForm }, traits: nextTraits.map((t) => ({ ...t })) },
    };
    if (untouched) {
      setForm(nextForm);
      setTraits(nextTraits);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.statusUpdatedAt]);
  const dirty = !shallowEqual(form, {
      location: doc.location, mood: doc.mood, expression: doc.expression,
      activity: doc.activity, statusNote: doc.statusNote,
    }) || traits.length !== doc.traits.length
    || traits.some((t, i) => !shallowEqual(t, doc.traits[i]!));
  const set = (k: keyof typeof form) => (v: string) => { setForm({ ...form, [k]: v }); setFeedback(""); };
  return (
    <>
    <div className="mt-4 rounded-[var(--radius)] bg-[var(--surface-subtle)] p-4">
      <p className="text-sm text-[var(--dim)]">改{pron}现在在哪、什么心情、在做什么，保存后首屏立刻同步。</p>
      <div className="mt-3 grid gap-3.5 sm:grid-cols-2">
        <TextField label="位置" value={form.location} onChange={set("location")} />
        <TextField label="心情" value={form.mood} onChange={set("mood")} />
        <TextField label="表情" value={form.expression} onChange={set("expression")} />
        <TextField label="状态备注" value={form.statusNote} onChange={set("statusNote")} />
      </div>
      <div className="mt-3.5">
        <TextField label="正在做什么" value={form.activity} onChange={set("activity")} textarea rows={2} />
      </div>
      <h4 className="mt-5 text-sm font-semibold">性格条（拖动调整 0–100）</h4>
      <div className="mt-2 space-y-3">
        {traits.map((t, i) => (
          <div key={i} className="flex items-center gap-3">
            <input aria-label={`性格条${i + 1}名称`} value={t.label}
              onChange={(e) => {
                const next = [...traits];
                next[i] = { ...t, label: e.target.value };
                setTraits(next); setFeedback("");
              }}
              className="w-20 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm" />
            <input type="range" aria-label={`${t.label}程度`} min={0} max={100} value={t.value}
              onChange={(e) => {
                const next = [...traits];
                next[i] = { ...t, value: Number(e.target.value) };
                setTraits(next); setFeedback("");
              }}
              className="min-w-0 flex-1 accent-[var(--accent)]" />
            <span className="w-8 shrink-0 text-right text-sm tabular-nums text-[var(--dim)]">{t.value}</span>
            <button type="button" aria-label={`删除性格条${t.label}`}
              onClick={() => { setTraits(traits.filter((_, j) => j !== i)); setFeedback(""); }}
              className="shrink-0 rounded-full px-2 py-1 text-[var(--dim)]"><IconClose size={16} /></button>
          </div>
        ))}
      </div>
      {traits.length < 12 && (
        <button type="button" className={`${btnGhost} mt-3`}
          onClick={() => { setTraits([...traits, { label: "新性格", value: 50 }]); setFeedback(""); }}>
          <IconPlus size={16} /> 加一条性格
        </button>
      )}
      <label className="mt-4 flex cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" checked={alsoHistory}
          onChange={(e) => setAlsoHistory(e.target.checked)}
          className="h-4 w-4 accent-[var(--accent)]" />
        同时记入状态足迹
      </label>
      <SaveBar dirty={dirty} saving={save.isPending} feedback={feedback}
        saveLabel="保存此刻"
        onSave={async () => {
          try {
            await save.mutateAsync({ ...form, traits });
            await api.character_sync_current({ ...form });
            if (alsoHistory) {
              await api.character_update_state_history({
                location: form.location, mood: form.mood,
                activity: form.activity, outfit: doc.outfit,
                note: form.statusNote, expression: form.expression,
              });
            }
            invalidateProfile();
            setFeedback(alsoHistory ? "已保存并记入状态足迹" : "已保存");
          } catch (e) { setFeedback(errMsg(e, "保存失败")); }
        }} />
    </div>
    </>
  );
}

// ---- 主动找你执行链面板 ----
export function ProactivePanel({ pron = "TA" }: { pron?: string }) {
  const queryClient = useQueryClient();
  const cid = useActiveCharacterId();
  const [feedback, setFeedback] = useState("");
  const q = useQuery({
    queryKey: ["proactive-status", cid],
    queryFn: () => api.proactive_status({}),
    refetchInterval: 30000,
  });
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["proactive-status"] });
    void queryClient.invalidateQueries({ queryKey: ["home-summary"] });
  };
  const act = useMutation({
    mutationFn: async (fn: () => Promise<{ message: string }>) => fn(),
    onSuccess: (r) => setFeedback(r.message),
    onError: (e) => setFeedback(errMsg(e, "操作失败")),
    onSettled: invalidate,
  });
  const d = q.data;
  const fmt = (ms: number | null) => ms
    ? new Date(ms).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })
    : "—";
  return (
    <div className="mt-4 rounded-[var(--radius)] bg-[var(--surface-subtle)] p-4">
      <h4 className="text-sm font-semibold">主动找你执行链</h4>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        到点{pron}只会在专属陪伴旁聊主动找你，不发其他窗口，送达后记在这里。
      </p>
      {d && (d.companion.companionBound ? (
        <p role="status" className="mt-1 text-sm text-[var(--dim)]">
          专属旁聊已绑定：「{d.companion.companionChatTitle}」
        </p>
      ) : (
        <p role="alert" className="mt-1 text-sm leading-relaxed" style={{ color: "var(--bad)" }}>
          还没绑定专属旁聊，让 Muse 建好并绑定，你不用操作——绑定不是空间里的开关，
          是 Muse 新建「{d.companion.companionChatTitle}」旁聊后回绑；绑定前主动提醒不会投递，也不会发到其他窗口。
        </p>
      ))}
      {q.isPending && <p className="mt-2 text-sm text-[var(--dim)]">刷新状态中…</p>}
      {q.error && (
        <p role="alert" className="mt-2 text-sm" style={{ color: "var(--bad)" }}>
          刷新状态失败：{errMsg(q.error, "未知错误")}
        </p>
      )}
      {d && (
        <>
          <p role="status" className="mt-2 text-sm leading-relaxed">
            {d.stopped ? "已一键停。" : d.pending ? `已触发，正在等${pron}来找你。` : d.reason}
            <span className="text-[var(--dim)]">
              {" "}开关{d.enabled ? "开" : "关"} · 程度 {d.level} · 时段 {d.startHour}:00–{d.endHour}:00
              {d.quiet ? " · 现在安静时段" : " · 现在在主动时段"}
              {" "}· 冷却约 {Math.round(d.cooldownMinutes / 60 * 10) / 10} 小时
              {" "}· 今天已找你 {d.todayCount}/{d.dailyCap} 次
            </span>
          </p>
          <p className="mt-1 text-sm text-[var(--dim)]">
            上次送达 {fmt(d.lastDeliveredAt)} · 下次不早于 {fmt(d.nextAt)}
            {d.snoozeUntil && d.snoozeUntil > Date.now()
              ? ` · 顺延到 ${fmt(d.snoozeUntil)}` : ""}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={act.isPending || d.stopped || !d.companion.companionBound} className={btnPrimary}
              onClick={() => act.mutate(() => api.proactive_now({}))}>
              现在主动找我
            </button>
            {(d.stopped || !d.companion.companionBound) && (
              <span className="self-center text-xs text-[var(--dim)]">
                {d.stopped ? "已一键停，恢复后才能主动找你。" : "先绑定陪伴旁聊才能主动找你。"}
              </span>)}
            <button type="button" disabled={act.isPending} className={btnGhost}
              onClick={() => act.mutate(() => api.proactive_snooze({ minutes: 120 }))}>
              顺延 2 小时
            </button>
            {d.stopped ? (
              <button type="button" disabled={act.isPending} className={btnGhost}
                onClick={() => act.mutate(() => api.proactive_stop({ stopped: false }))}>
                恢复主动找你
              </button>
            ) : (
              <ConfirmButton label="一键停" confirmLabel="确认一键停主动找你"
                disabled={act.isPending}
                onConfirm={() => act.mutate(() => api.proactive_stop({ stopped: true }))} />
            )}
            <button type="button" disabled={q.isFetching} className={btnGhost}
              onClick={() => void q.refetch()}>
              刷新状态
            </button>
          </div>
          {feedback && (
            <p role="status" className="mt-2 text-sm"
              style={{ color: noticeColor(feedback) }}>
              {feedback}
            </p>
          )}
          {d.history.length > 0 && (
            <ul className="mt-3 space-y-1.5 text-sm text-[var(--dim)]" aria-label="主动联系记录">
              {d.history.slice(0, 3).map((h) => (
                <li key={h.id} className="break-words">
                  {fmt(h.at)} · {h.status === "delivered" ? "已送达"
                    : h.status === "pending" ? "待送达"
                    : h.status === "snoozed" ? "已顺延"
                    : h.status === "stopped" ? "已停"
                    : h.status === "resumed" ? "已恢复"
                    : h.status === "expired" ? "已失效"
                    : h.status === "failed" ? "失败" : "已联系"}
                  {h.text ? `：${h.text}` : h.note ? `（${h.note}）` : ""}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

// ---- 角色资料编辑 ----

export function SwitchesEditor({ doc }: { doc: Doc }) {
  const pron = pronounOfDoc(doc);
  const save = useSaveDoc();
  const initial = {
    proactiveEnabled: doc.proactiveEnabled,
    proactiveLevel: doc.proactiveLevel,
    proactiveStartHour: doc.proactiveStartHour,
    proactiveEndHour: doc.proactiveEndHour,
    proactiveVoice: doc.proactiveVoice,
    proactiveSelfie: doc.proactiveSelfie,
    proactiveDailyShare: doc.proactiveDailyShare,
    proactiveAffection: doc.proactiveAffection,
    proactiveNote: doc.proactiveNote,
    firstPersonView: doc.firstPersonView,
    nsfwMode: doc.nsfwMode,
    autoSync: doc.autoSync,
  };
  const [form, setForm] = useState(initial);
  const [feedback, setFeedback] = useState("");
  const dirty = !shallowEqual(form, initial);
  const timeBad = form.proactiveStartHour >= form.proactiveEndHour;
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => {
    setForm({ ...form, [k]: v }); setFeedback("");
  };
  const hourOptions = Array.from({ length: 24 }, (_, h) => h);
  return (
    <div>
      <p className="text-sm text-[var(--dim)]">
        点保存后生效。
      </p>
      {dirty && (
        <p role="alert" className="mt-2 rounded-lg px-3 py-2 text-xs font-medium"
          style={{ backgroundColor: "var(--bad-soft)", color: "var(--bad)" }}>
          开关有未保存修改：切换子段或页签前请先点下方「保存开关」，否则修改会丢失。
        </p>
      )}
      <div className="mt-1 divide-y divide-[var(--border)]">
        <SwitchRow label="主动找你" desc={`${pron}会不会主动来找你说话`}
          checked={form.proactiveEnabled} onChange={(v) => set("proactiveEnabled", v)} />
        <div className="py-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium">主动程度</p>
            <span className="text-sm tabular-nums text-[var(--dim)]">{form.proactiveLevel} / 100</span>
          </div>
          <p className="mt-0.5 text-xs text-[var(--dim)]">越高找你越勤、越黏人</p>
          <input type="range" aria-label="主动程度" min={0} max={100}
            value={form.proactiveLevel}
            onChange={(e) => set("proactiveLevel", Number(e.target.value))}
            className="mt-2 w-full accent-[var(--accent)]" />
        </div>
        <div className="py-3">
          <p className="text-sm font-medium">主动时段</p>
          <p className="mt-0.5 text-xs text-[var(--dim)]">只在这个时间段里主动找你，时段外不打扰</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="text-sm text-[var(--dim)]" htmlFor="proactive-start">开始</label>
            <select id="proactive-start" aria-label="主动时段开始时间"
              value={form.proactiveStartHour}
              onChange={(e) => set("proactiveStartHour", Number(e.target.value))}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm">
              {hourOptions.map((h) => <option key={h} value={h}>{h}:00</option>)}
            </select>
            <span aria-hidden className="text-[var(--dim)]">–</span>
            <label className="text-sm text-[var(--dim)]" htmlFor="proactive-end">结束</label>
            <select id="proactive-end" aria-label="主动时段结束时间"
              value={form.proactiveEndHour}
              onChange={(e) => set("proactiveEndHour", Number(e.target.value))}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm">
              {hourOptions.map((h) => <option key={h} value={h}>{h}:00</option>)}
            </select>
            <span className="text-sm text-[var(--dim)]">
              当前 {form.proactiveStartHour}:00–{form.proactiveEndHour}:00
            </span>
          </div>
          {timeBad && (
            <p role="alert" className="mt-1.5 text-xs" style={{ color: "var(--bad)" }}>
              开始时间要早于结束时间（暂不支持跨夜时段）
            </p>
          )}
        </div>
        <SwitchRow label="主动语音" desc="主动找你时可以发语音"
          checked={form.proactiveVoice} onChange={(v) => set("proactiveVoice", v)} />
        <SwitchRow label="主动自拍" desc="主动找你时可以发自拍照片"
          checked={form.proactiveSelfie} onChange={(v) => set("proactiveSelfie", v)} />
        <SwitchRow label="主动日常分享" desc={`主动分享${pron}当天的日常小事`}
          checked={form.proactiveDailyShare} onChange={(v) => set("proactiveDailyShare", v)} />
        <SwitchRow label="主动亲昵" desc="主动表达想念和亲昵"
          checked={form.proactiveAffection} onChange={(v) => set("proactiveAffection", v)} />
        <SwitchRow label="成人向模式" desc="成人向内容开关"
          checked={form.nsfwMode} onChange={(v) => set("nsfwMode", v)} />
        {/* v2.0.21 firstPersonView/autoSync 为兼容字段，界面隐藏、后端保留 */}
      </div>
      <div className="mt-2">
        <TextField label="主动找你备注" value={form.proactiveNote}
          onChange={(v) => set("proactiveNote", v)} textarea rows={2}
          placeholder="比如：忙的时候先发文字，别连环找；深夜不打扰" />
      </div>
      <SaveBar dirty={dirty && !timeBad} saving={save.isPending} feedback={feedback}
        saveLabel="保存开关"
        onSave={async () => {
          try {
            await save.mutateAsync(form);
            setFeedback("已保存");
          } catch (e) { setFeedback(errMsg(e, "保存失败")); }
        }} />
    </div>
  );
}

// ---- 附加规则逐条开关/编辑/增删 ----

// 档案页头：封面 + 当前穿着/声线/相册三卡（主壳瘦身抽出）
export function ProfileHeader({ data, loading, onGoTab }: {
  data: HomeSummary | undefined;
  loading: boolean;
  onGoTab: (tab: TabKey, seg?: string) => void;
}) {
  const [coverOpen, setCoverOpen] = useState(false);
  const doc = data?.doc ?? null;
  const cover = data?.cover ?? null;
  const counts = data?.counts;
  const pron = pronounOfDoc(doc);
  const ts = data?.timeState ?? null;
  const visual = cardVisual({
    cardId: doc?.name ?? "角色", name: doc?.name ?? "角色",
    gender: doc?.gender,
  });
  // v2.0.2 页头大图质感：上图下白卡，不叠字不加黑块；
  // 点大图在 Lightbox 看封面全貌。
  return (
    <>
    <div className="mx-5 mt-5 overflow-hidden rounded-[var(--radius)] bg-[var(--surface)] shadow-[var(--shadow-card)] lg:mx-0 lg:mt-0">
      {cover?.imageUrl ? (
        <button type="button" aria-label={`全屏查看${doc?.name ?? "角色"}封面全貌`}
          onClick={() => setCoverOpen(true)}
          className="block w-full cursor-pointer transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50">
          <FitImage src={cover.imageUrl} alt="" fit="cover" position="top"
            thumbSrc={cover.thumbUrl} priority
            className="aspect-[4/3] w-full lg:aspect-[4/5]" />
        </button>
      ) : (
        <span aria-hidden
          className="flex aspect-[4/3] w-full items-center justify-center font-serif-d text-6xl font-semibold lg:aspect-[4/5]"
          style={{ background: visual.background, color: visual.ink }}>
          {visual.initial}
        </span>
      )}
      <div className="min-w-0 p-4">
        <h1><CharacterSwitcher variant="name" onGoHall={() => onGoTab("hall")} /></h1>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {doc
            ? `${doc.age} 岁 · ${doc.height} · ${doc.city} · ${doc.role}`
            : loading ? "加载角色档案…" : "还没有角色，去角色大厅挑一位"}
        </p>
        {!cover?.imageUrl && doc && (
          <p className="mt-1 text-xs text-[var(--dim)]">还没有封面，去相册选一张作封面</p>
        )}
        {doc && (
          <p className="mt-2 flex flex-wrap gap-1.5 text-xs">
            <span className="rounded-full bg-[var(--surface-subtle)] px-2.5 py-1 text-[var(--dim)]">
              {doc.city} {ts ? `${ts.weekday} ${ts.localTime} · ${ts.periodLabel}` : safeTimeLabel(doc.timezone)}
            </span>
            <span className="rounded-full bg-[var(--surface-subtle)] px-2.5 py-1 text-[var(--dim)]">
              {ts?.location ?? doc.location} · {ts?.mood ?? doc.mood}
            </span>
          </p>
        )}
      </div>
    </div>
    {coverOpen && cover?.imageUrl && (
      <Lightbox
        items={[{ src: cover.imageUrl, title: cover.title, note: cover.note }]}
        index={0} onIndex={() => {}} onClose={() => setCoverOpen(false)} />
    )}

    <div className="grid grid-cols-3 gap-2 px-5 pt-4 lg:px-0">
      <button type="button" onClick={() => onGoTab("wardrobe")}
        className="h-full min-w-0 cursor-pointer rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-3 text-left transition hover:bg-[var(--accent-soft)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40">
        <span className="block truncate text-sm font-semibold leading-snug">
          {data?.currentOutfit?.name ?? doc?.outfit ?? "—"}
        </span>
        <span className="mt-0.5 block text-xs text-[var(--dim)]">当前穿着</span>
      </button>
      <button type="button" onClick={() => onGoTab("voice")}
        className="h-full min-w-0 cursor-pointer rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-3 text-left transition hover:bg-[var(--accent-soft)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40">
        <span className="block truncate text-sm font-semibold leading-snug" title={data?.currentVoice?.title}>
          {data?.currentVoice ? cleanVoiceTitle(data.currentVoice.title) : "—"}
        </span>
        <span className="mt-0.5 block text-xs text-[var(--dim)]">当前声线</span>
      </button>
      <button type="button" onClick={() => onGoTab("album")}
        className="h-full min-w-0 cursor-pointer rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-3 text-left transition hover:bg-[var(--accent-soft)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40">
        <span className="block truncate text-sm font-semibold leading-snug">
          {counts ? `${counts.photos} 张 · 最爱 ${counts.favorites}` : "—"}
        </span>
        <span className="mt-0.5 block text-xs text-[var(--dim)]">{pron}的相册</span>
      </button>
    </div>

    </>
  );
}
