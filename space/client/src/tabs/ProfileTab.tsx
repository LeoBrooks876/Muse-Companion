import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { HomeSummary } from "../types";
import { btnGhost, btnPrimary, btnQuiet, h3 } from "../ui";
import { useToast } from "../toast";
import { IconRefresh } from "../icons";
import { Skeleton, useActiveCharacterId } from "../shared-ui";
import { errMsg } from "../edit-ui";
import {
  Fold, partnerLabelOfDoc, pronounOfDoc, useInvalidateProfile, type TabKey,
} from "./profile-shared";
import { ProactivePanel, ProfileHeader, StatusEditor, SwitchesEditor, VisitingStrip } from "./profile-status";
import {
  PersonaEditor, ProfileEditor, RulesEditor,
} from "./profile-settings";
import { OwnerIdentity } from "../owner-identity";
import { HistoryEditor, MemoriesEditor, RefsEditor } from "./profile-records";

export type { TabKey };

// 档案页主壳（v1.8.0-P2 双栏+四段式）：桌面左粘性名片、右内容；
// 此刻（默认）/ 开关 / 设定 / 记忆与参考。分段走 URL hash
// （#tab=profile&seg=switches|settings|records），切角色保留分段。
export type ProfileSegment = "now" | "switches" | "settings" | "records";

export default function ProfileTab({
  data, loading, onGoTab, seg, onSeg,
}: {
  data: HomeSummary | undefined;
  loading: boolean;
  onGoTab: (tab: TabKey, seg?: string) => void;
  seg: string;
  onSeg: (seg?: string) => void;
}) {
  const [editingStatus, setEditingStatus] = useState(false);
  const doc = data?.doc ?? null;
  const counts = data?.counts;
  const pron = pronounOfDoc(doc);
  // 主人全局只有一张身份卡（data.ownerPartner），角色侧只留称呼与关系
  const ownerPartner = data?.ownerPartner ?? null;
  const ownerFilled = data?.ownerFilled ?? false;
  const partnerLabel = partnerLabelOfDoc(ownerPartner, doc);
  const pPron = partnerLabel === "女主" ? "她" : partnerLabel === "男主" ? "他" : "TA";
  const ts = data?.timeState ?? null;
  const segment: ProfileSegment =
    seg === "switches" ? "switches"
    : seg === "settings" ? "settings"
    : seg === "records" ? "records" : "now";
  const invalidateProfile = useInvalidateProfile();
  const toast = useToast();
  const cid = useActiveCharacterId();
  const proactive = useQuery({
    queryKey: ["proactive-status", cid],
    queryFn: () => api.proactive_status({}),
    staleTime: 30_000,
    enabled: segment === "now" && !!doc,
  });
  const syncTime = useMutation({
    mutationFn: () => api.character_sync_time_state({}),
    onSuccess: (r) => toast.success(
      `已按${r.timeState.periodLabel} ${r.timeState.localTime}同步${pron}此刻状态`),
    onError: (e) => toast.error(errMsg(e, "按时间同步失败")),
    onSettled: invalidateProfile,
  });

  const SEGMENTS: { key: ProfileSegment; label: string; shortLabel?: string; badge?: string }[] = [
    { key: "now", label: "此刻" },
    { key: "switches", label: "开关" },
    { key: "settings", label: "设定" },
    {
      key: "records", label: "记忆与参考", shortLabel: "记忆",
      badge: counts ? `${counts.refImages + counts.memories}` : undefined,
    },
  ];

  return (
    <section aria-label="档案" className="min-w-0">
      {!doc && <ProfileHeader data={data} loading={loading} onGoTab={onGoTab} />}
      {loading && !doc && <div className="px-5"><Skeleton label="加载角色档案" /></div>}
      {!loading && !doc && (
        <div className="px-5 pt-5">
          <p className="text-sm leading-relaxed text-[var(--dim)]">
            还没有角色。去角色大厅确认主人身份，再从人物库挑第一位角色。
          </p>
          <button type="button" className={`${btnPrimary} mt-3`}
            onClick={() => onGoTab("hall")}>
            去角色大厅
          </button>
        </div>
      )}

      {doc && (
        <div className="lg:grid lg:grid-cols-[320px_1fr] lg:gap-6 lg:px-5 lg:pt-5">
          <div className="lg:sticky lg:top-[68px] lg:self-start">
            <ProfileHeader data={data} loading={loading} onGoTab={onGoTab} />
          </div>
          <div className="min-w-0">
          <div className="mx-5 mt-5 flex gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-1 lg:mx-0 lg:mt-0"
            role="tablist" aria-label="档案分段">
            {SEGMENTS.map(({ key, label, shortLabel, badge }) => (
              <button key={key} type="button" role="tab"
                aria-selected={segment === key}
                onClick={() => onSeg(key === "now" ? undefined : key)}
                className={`min-w-0 flex-1 whitespace-nowrap rounded-full px-1 py-2 text-[13px] transition-colors sm:px-3 sm:text-sm ${
                  segment === key
                    ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                    : "text-[var(--dim)]"}`}>
                {shortLabel ? (
                  <>
                    <span className="sm:hidden">{shortLabel}</span>
                    <span className="hidden sm:inline">{label}</span>
                  </>
                ) : label}
                {badge != null && (
                  <span className={`ml-1 hidden text-xs sm:inline ${segment === key ? "text-[var(--on-accent)]/80" : "text-[var(--dim)]"}`}>
                    {badge}
                  </span>
                )}
              </button>
            ))}
          </div>

          {segment === "now" && (
            <>
              <div className="mx-5 mt-4 rounded-[var(--radius)] bg-[var(--surface)] px-4 pb-4 pt-4 shadow-[var(--shadow-card)] lg:mx-0">
                <VisitingStrip />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className={h3}>{pron}此刻</h2>
                  <span className="flex items-center gap-1">
                    <button type="button" disabled={syncTime.isPending}
                      className={`${btnQuiet} px-2.5 py-1.5 text-xs`}
                      aria-label="按现在时间同步状态"
                      onClick={() => syncTime.mutate()}>
                      <IconRefresh size={16} />
                      {syncTime.isPending ? "同步中…" : "按现在时间同步"}
                    </button>
                    <button type="button" className={btnGhost} aria-expanded={editingStatus}
                      onClick={() => setEditingStatus((v) => !v)}>
                      {editingStatus ? "收起编辑" : `编辑${pron}此刻`}
                    </button>
                  </span>
                </div>
                {ts && (
                  <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-[var(--dim)]">
                    <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 font-medium text-[var(--accent)]">
                      {ts.weekday} {ts.localTime} · {ts.periodLabel}{ts.isWeekend ? " · 休息日" : ""}
                    </span>
                    <span>{ts.source === "manual" ? "手动同步（本时段内有效）" : "按时段自动推导"}</span>
                    <span>光线：{ts.lighting}</span>
                  </p>
                )}
                <p className="mt-2 text-[15px] leading-relaxed">
                  {ts?.location ?? doc.location} · {ts?.mood ?? doc.mood}（{ts?.expression ?? doc.expression}）
                </p>
                <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{ts?.activity ?? doc.activity}</p>
                {ts?.stale && (
                  <p role="status" className="mt-1.5 text-sm" style={{ color: "var(--bad)" }}>
                    手动状态（{ts.manualLocation} · {ts.manualMood}）已跨时段过期，
                    上面已按现在时段推导；点右上角同步可写入面板，手动改则本时段内以手动为准。
                  </p>
                )}
                {doc.statusNote && (
                  <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{doc.statusNote}</p>
                )}
                {ownerFilled && ownerPartner ? (
                <p className="mt-2 text-sm leading-relaxed">
                  <span className="text-[var(--dim)]">主人</span>
                  {" "}{ownerPartner.name}
                  <span className="text-[var(--dim)]">
                    {ownerPartner.occupation ? ` · ${ownerPartner.occupation}` : ""}
                    {doc.callUser ? ` · ${pron}称呼${pPron}「${doc.callUser}」` : ""}
                    {doc.relationship ? ` · ${doc.relationship}` : ""}
                    {" "}· 主人资料全局只有一份，在「设定」段的主人身份卡里改，所有角色共用
                  </span>
                </p>
                ) : (
                <p className="mt-2 text-sm leading-relaxed">
                  <span className="text-[var(--dim)]">主人</span>
                  <span className="ml-1.5 rounded-md bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] text-[var(--dim)]">
                    待填写
                  </span>
                  <span className="text-[var(--dim)]">
                    {doc.callUser ? ` · ${pron}称呼${pPron}「${doc.callUser}」` : ""}
                    {" "}· 主人身份卡还没填写，去「设定」段的主人身份卡填一次即可，全局唯一、所有角色共用
                  </span>
                </p>
                )}
                <div className="mt-4 space-y-2">
                  {doc.traits.map((t, i) => (
                    <div key={`${i}-${t.label}`} className="flex items-center gap-3 text-sm">
                      <span className="min-w-14 shrink-0 whitespace-nowrap">{t.label}</span>
                      <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--border)]">
                        <span className="block h-full rounded-full bg-[var(--accent)]"
                          style={{ width: `${Math.min(100, Math.max(0, t.value))}%` }} />
                      </span>
                      <span className="w-8 shrink-0 text-right tabular-nums text-[var(--dim)]">{t.value}</span>
                    </div>
                  ))}
                </div>
                <button type="button" onClick={() => onSeg("switches")}
                  aria-label="主动找你绑定状态"
                  className="mt-4 flex w-full cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-[var(--surface-subtle)] px-3.5 py-2.5 text-left text-sm transition hover:bg-[var(--accent-soft)] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50">
                  <span className="font-medium">主动找你</span>
                  <span className="text-[var(--dim)]">
                    {doc.proactiveEnabled ? `开 · 程度 ${doc.proactiveLevel}` : "关"}
                    {" · "}
                    {proactive.isPending
                      ? "查绑定状态中…"
                      : proactive.data?.companion.companionBound
                        ? `专属旁聊已绑定「${proactive.data.companion.companionChatTitle}」`
                        : proactive.data
                          ? "还没绑定专属旁聊，让 Muse 建好并绑定，你不用操作"
                          : "绑定状态没查到"}
                  </span>
                  {proactive.data?.companion.companionBound && (
                    <span className="ml-auto shrink-0 text-xs font-medium text-[var(--accent)]">
                      开关设置 →
                    </span>
                  )}
                </button>
                {editingStatus && <StatusEditor doc={doc} />}
              </div>
            </>
          )}

          {segment === "switches" && (
            <div className="mx-5 mt-4 rounded-[var(--radius)] bg-[var(--surface)] px-4 pb-4 pt-4 shadow-[var(--shadow-card)] lg:mx-0">
              <h2 className={h3}>开关与主动找你</h2>
              <p className="mt-1 text-xs text-[var(--dim)]">
                主动找你{doc.proactiveEnabled ? "开" : "关"} · 程度 {doc.proactiveLevel}
              </p>
              <div className="mt-2">
                <SwitchesEditor doc={doc} />
                <ProactivePanel pron={pron} />
              </div>
            </div>
          )}

          {segment === "settings" && (
            <div className="mt-2">
              <Fold title="角色资料" hint={doc.personality}>
                <ProfileEditor doc={doc} />
              </Fold>
              {doc.personaProfile && (
                <Fold title="深度人格档案"
                  hint={doc.personaProfile.archetype || doc.personaProfile.ageGroup}>
                  <PersonaEditor doc={doc} />
                </Fold>
              )}
              <Fold title="主人身份卡"
                hint={ownerFilled && ownerPartner
                  ? `${ownerPartner.name} · 全局唯一，所有角色共用`
                  : "待填写 · 全局唯一，所有角色共用"}>
                <OwnerIdentity idPrefix="profile-owner" />
              </Fold>
              <Fold title="附加规则"
                hint={counts ? `${counts.rulesEnabled}/${counts.rules} 启用` : undefined}>
                <RulesEditor />
              </Fold>
            </div>
          )}

          {segment === "records" && (
            <div className="mt-2">
              <Fold title="参考图" hint={counts ? `${counts.refImages} 张` : undefined}>
                <RefsEditor pron={pron} />
              </Fold>
              <Fold title="关联记忆" hint={counts ? `${counts.memories} 条` : undefined}>
                <MemoriesEditor pron={pron} />
              </Fold>
              <Fold title="状态足迹" hint={counts ? `${counts.history} 条` : undefined}>
                <HistoryEditor pron={pron} />
              </Fold>
            </div>
          )}
          </div>
        </div>
      )}
    </section>
  );
}
