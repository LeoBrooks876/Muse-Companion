import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();
import { fmtTime } from "../types";
import { btnGhost, btnPrimary, h3 } from "../ui";
import { useNoticeToast } from "../toast";
import { Skeleton } from "../shared-ui";
import { ConfirmButton, errMsg } from "../edit-ui";

// 备份页第 3 层「高级维护（迁移与诊断）」（v1.7.2）：
// 旧空间导入/源清单对账/全量快照/清单证据/自测/回归计数/性能/
// 定时清单/ID 映射全部收在这里，日常备份界面不再出现。
// 原 App.tsx 的备份专属 mutation 已下沉到本模块。

export type CoreOp = "core-import" | "core-verify";
export type MediaOp = "media-import" | "media-verify";
export type BackupOp = "capture" | "evidence" | "selftest" | "tamper-selftest" | "full-snapshot" | "full-restore";
export type PerfInfo = {
  coldMs: number | null;
  switches: { tab: string; ms: number }[];
};

const DOMAIN_LABEL: Record<string, string> = {
  scenes: "场景", album: "相册", character: "角色档案",
  character_memory: "记忆", character_history: "足迹", character_ref: "参考图",
  wardrobe: "衣橱", wardrobe_library: "资产库", story: "故事",
  voice: "声线", voice_settings: "声音参数", voice_preset: "声音预设",
  voice_clip: "生成记录",
};

function CheckList({ checks }: { checks: { label: string; ok: boolean; detail: string }[] }) {
  return (
    <ul className="mt-2 divide-y divide-[var(--border)]">
      {checks.map((c) => (
        <li key={c.label} className="flex gap-3 py-3">
          <span aria-hidden className="mt-0.5 text-base leading-none"
            style={{ color: c.ok ? "var(--ok)" : "var(--bad)" }}>
            {c.ok ? "✓" : "✗"}
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium">{c.label}</p>
            <p className="break-words text-sm text-[var(--dim)]">{c.detail}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

function VerifyBadge({ verify }: {
  verify: { passed: boolean; stale: boolean } | null | undefined;
}) {
  return (
    <span>核对{" "}
      {verify ? (verify.stale ? (
        <strong style={{ color: "var(--bad)" }}>已过期（状态已变，请重跑）</strong>
      ) : (
        <strong style={{ color: verify.passed ? "var(--ok)" : "var(--bad)" }}>
          {verify.passed ? "内部核对通过 · 待复审" : "未通过"}
        </strong>
      )) : "未核对"}
    </span>
  );
}


function SchedulesPanel() {
  const q = useQuery({
    queryKey: ["schedules-manifest"],
    queryFn: () => api.schedules_manifest({}),
  });
  if (q.isPending) return <Skeleton label="加载定时清单" />;
  if (q.error || !q.data) {
    return <p role="alert" className="mt-2 text-sm" style={{ color: "var(--bad)" }}>
      定时清单加载失败：{errMsg(q.error, "未知错误")}</p>;
  }
  return (
    <div className="mt-2">
      <ul className="space-y-2.5 text-sm" aria-label="自带定时任务清单">
        {q.data.schedules.map((sc) => (
          <li key={sc.id}>
            <strong>{sc.title}</strong>
            <span className="text-[var(--dim)]">
              {" "}· {sc.id} · {sc.cadence} · {sc.kind} · {sc.action} · {sc.purpose}
            </span>
            <details className="mt-1">
              <summary className="cursor-pointer text-[var(--dim)]">任务正文模板（安装时替换占位符）</summary>
              <p className="mt-1 whitespace-pre-wrap break-words rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 text-sm leading-relaxed">
                {sc.bodyTemplate}
              </p>
            </details>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-[var(--dim)]">{q.data.note}</p>
      <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-sm text-[var(--dim)]">
        {q.data.installSteps.map((s) => <li key={s}>{s.replace(/^\d+\.\s*/, "")}</li>)}
      </ol>
    </div>
  );
}


export function BackupAdvanced({ perf }: { perf: PerfInfo }) {
  const queryClient = useQueryClient();
  const setNotice = useNoticeToast();
  const invalidateAll = () => { void queryClient.invalidateQueries(); };
  const runCore = useMutation({
    mutationFn: async (kind: CoreOp) => {
      if (kind === "core-import") {
        const r = await api.core_import({});
        const total = Object.values(r.created).reduce((a, b) => a + b, 0);
        return `档案数据导入完成：本次新建 ${total} 条（重跑不重复${r.resumed ? "，已续跑上次中断的导入" : ""}）；逐域核对${r.verify.passed ? "全部通过" : "有未通过项"}`;
      }
      const r = await api.core_verify({});
      return `档案数据核对${r.verify.passed ? "全部通过" : "有未通过项"}：衣橱 ${r.verify.counts.outfits} 套、故事 ${r.verify.counts.stories} 条、声线 ${r.verify.counts.voices} 条`;
    },
    onSuccess: (msg) => setNotice(msg),
    onError: (e) => setNotice(errMsg(e, "操作失败")),
    onSettled: invalidateAll,
  });
  const runMedia = useMutation({
    mutationFn: async (kind: MediaOp) => {
      if (kind === "media-import") {
        const r = await api.media_import({});
        return `相册媒体导入完成：本次新建照片 ${r.createdPhotos} 张、生成记录 ${r.createdClips} 条（重跑不重复），缩略图新建 ${r.thumbsCreated}/${r.thumbsTotal} 张${r.thumbsFailed ? `（${r.thumbsFailed} 张失败）` : ""}；逐项核对${r.verify.passed ? "全部通过" : "有未通过项"}`;
      }
      const r = await api.media_verify({});
      return `相册媒体核对${r.verify.passed ? "全部通过" : "有未通过项"}：相册总数 ${r.verify.counts.photos} 张、最爱 ${r.verify.counts.favorites} 张、生成记录 ${r.verify.counts.clips} 条`;
    },
    onSuccess: (msg) => setNotice(msg),
    onError: (e) => setNotice(errMsg(e, "操作失败")),
    onSettled: invalidateAll,
  });
  const runBackup = useMutation({
    mutationFn: async (kind: BackupOp) => {
      if (kind === "capture") {
        const r = await api.manifest_capture({});
        const total = Object.values(r.counts).reduce((a, b) => a + b, 0);
        return `清单已捕获：${total} 条行数据、媒体 ${r.mediaCount} 个（只存数据库，来源 ${r.origin}）`;
      }
      if (kind === "evidence") {
        const r = await api.backup_evidence({});
        const blobs = r.domains.reduce((a, d) => a + d.blobs.length, 0);
        const ok = r.domains.reduce((a, d) => a + d.blobs.filter((b) => b.ok).length, 0);
        return `证据已生成：${r.domains.length} 类数据计数/校验值、媒体文件 ${ok}/${blobs} 回读一致、编号对应 ${r.idMap.length} 条`;
      }
      if (kind === "full-snapshot") {
        const r = await api.full_snapshot({});
        const total = Object.values(r.counts).reduce((a, b) => a + b, 0);
        return `全量快照已生成：${total} 行、媒体文件 ${r.blobs} 个、编号对应 ${r.idMap} 条（瘦身快照不含媒体字节；本地增量备份（图片单独存）在上方「现在备份一次」生成）`;
      }
      if (kind === "full-restore") {
        const r = await api.full_restore({});
        const total = Object.values(r.created).reduce((a, b) => a + b, 0);
        return `全量恢复完成：新建 ${total} 行、缩略图补 ${r.thumbsCreated} 张；核对${r.corePassed && r.mediaPassed ? "全部通过" : "有未通过项"}`;
      }
      if (kind === "tamper-selftest") {
        const r = await api.backup_tamper_selftest({});
        return `完整性防篡改测试${r.passed ? "全部通过" : "有未通过项"}：${r.checks.map((c) => `${c.ok ? "✓" : "✗"}${c.label}`).join("；")}`;
      }
      const r = await api.backup_selftest({ confirm: "run-destructive-selftest" });
      return `自测${r.passed ? "全部通过" : "有未通过项"}${r.insurance ? "（保险包已生成）" : ""}：${r.checks.map((c) => `${c.ok ? "✓" : "✗"}${c.label}`).join("；")}`;
    },
    onSuccess: (msg) => setNotice(msg),
    onError: (e) => setNotice(errMsg(e, "操作失败")),
    onSettled: invalidateAll,
  });
  const busy = runCore.isPending || runMedia.isPending || runBackup.isPending;
  const onCoreRun = (k: CoreOp) => runCore.mutate(k);
  const onMediaRun = (k: MediaOp) => runMedia.mutate(k);
  const onBackupRun = (k: BackupOp) => runBackup.mutate(k);
  const [sourcePayload, setSourcePayload] = useState("");
  const [sourceMsg, setSourceMsg] = useState("");
  const [sourceChecks, setSourceChecks] = useState<
    { label: string; ok: boolean; detail: string }[] | null>(null);
  const [selftestConfirm, setSelftestConfirm] = useState(false);
  // 详情只在备份页拉取（首屏轻量）
  const detail = useQuery({
    queryKey: ["backup-detail"],
    queryFn: () => api.backup_detail({}),
  });
  const importSource = useMutation({
    mutationFn: (payloadJson: string) => api.source_manifest_import({ payloadJson }),
    onSuccess: (r) => {
      setSourceChecks(r.checks);
      setSourceMsg(`源端清单对账${r.passed ? "全部通过" : "有未通过项"}（来源 ${r.origin}）；当前清单未被覆盖`);
      void queryClient.invalidateQueries({ queryKey: ["backup-detail"] });
    },
    onError: (e) => setSourceMsg(e instanceof Error ? e.message : "源清单导入失败"),
  });
  const d = detail.data;
  const coreVerify = d?.coreVerify ?? null;
  const mediaVerify = d?.mediaVerify ?? null;
  const counts = d?.coreCounts;
  const mediaCounts = d?.mediaCounts;
  const idMapAll = d?.idMap ?? [];
  return (
    <div aria-label="高级维护（迁移与诊断）" className="min-w-0">
      <p className="mt-2 text-sm text-[var(--dim)]">
        核对状态：<strong className="text-[var(--text)]">{
          !d ? "核对详情加载中"
          : coreVerify?.passed && mediaVerify?.passed
            ? "档案数据与媒体域核对通过（内部核对，待外部复审）"
            : coreVerify || mediaVerify
              ? "已迁移 · 核对有未通过项（见下方）"
              : "已迁移 · 尚未跑核对"
        }</strong>
      </p>
      {detail.isPending && <Skeleton label="加载核对详情" />}
      {detail.error && (
        <p role="alert" className="pt-3 text-sm" style={{ color: "var(--bad)" }}>
          加载失败：{detail.error instanceof Error ? detail.error.message : "未知错误"}
        </p>
      )}
      <p className="mt-2 text-sm text-[var(--dim)]">
        私有清单来源：{d?.manifestOrigin ?? "无（先捕获或带参数导入）"}
        {d?.evidence ? ` · 证据 ${fmtTime(d.evidence.generatedAt)} 生成` : " · 证据未生成"}
      </p>
      <div className="mt-3 flex flex-wrap gap-2" aria-label="清单与证据操作">
        <button type="button" disabled={busy} onClick={() => onBackupRun("capture")} className={btnGhost}>
          生成校验清单
        </button>
        <button type="button" disabled={busy} onClick={() => onBackupRun("evidence")} className={btnGhost}>
          生成核对报告
        </button>
        <button type="button" disabled={busy} onClick={() => onBackupRun("tamper-selftest")} className={btnGhost}>
          完整性防篡改测试（不删数据）
        </button>
        <button type="button" disabled={busy} onClick={() => setSelftestConfirm(true)}
          className="rounded-full border px-4 py-2 text-sm disabled:opacity-40"
          style={{ borderColor: "var(--bad)", color: "var(--bad)" }}>
          逐项自测（会删数据再恢复，慎用）
        </button>
      </div>
      {selftestConfirm && (
        <div role="alertdialog" aria-label="自测确认"
          className="mt-3 rounded-[var(--radius)] border p-3.5 text-sm leading-relaxed"
          style={{ borderColor: "var(--bad)" }}>
          <p>
            <strong>自测会真实删除再恢复你的数据</strong>（全表删除、删一个媒体再从备份恢复），
            约需几十秒，期间不要关闭页面。开始前会先生成一份本地增量保险备份（图片单独存）并验哈希，
            保险失败自动中止。建议在新建或迁移验收空间运行，<strong>正式空间慎用</strong>。
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={btnPrimary}
              onClick={() => { setSelftestConfirm(false); onBackupRun("selftest"); }}>
              确认运行自测
            </button>
            <button type="button" disabled={busy} className={btnGhost}
              onClick={() => setSelftestConfirm(false)}>
              取消，不跑
            </button>
          </div>
        </div>
      )}
      {d?.evidence && (
        <ul className="mt-3 space-y-1 text-sm text-[var(--dim)]" aria-label="证据概要">
          {d.evidence.domains.map((dom) => (
            <li key={dom.section}>
              {dom.label} {dom.count} 条（第二遍读回 {dom.secondReadbackCount}）·
              校验值 {dom.canonicalSha256.slice(0, 12)}… · 媒体文件 {dom.blobOk}/{dom.blobCount} 一致
            </li>
          ))}
        </ul>
      )}

      {d?.regression && (
        <>
          <h3 className={`${h3} mt-7`}>回归计数</h3>
          <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <span>相册总数 <strong>{d.regression.photos}</strong></span>
            <span>封面照片在册 <strong>{d.regression.coverPhotoPresent ? "是" : "否"}</strong></span>
            <span>封面 <strong>{d.regression.coverCount}</strong></span>
            <span>最爱 <strong>{d.regression.favorites}</strong></span>
            <span>缩略图 <strong>{d.regression.thumbsOk}/{d.regression.thumbsTotal}</strong></span>
            <span>足迹 <strong>{d.regression.history}</strong></span>
            <span>生成记录 <strong>{d.regression.clips}</strong></span>
            <span>声线 <strong>{d.regression.voices}</strong> 条 / {d.regression.services} 家</span>
            <span>当前声线 <strong>{d.regression.currentVoice ?? "无"}</strong></span>
            <span>编号对应 <strong>{d.regression.idMap}</strong></span>
          </p>
          <p className="mt-1 text-sm text-[var(--dim)]">
            清单来源 {d.regression.manifestOrigin ?? "无"}
            {d.regression.sourceManifestOrigin
              ? ` · 源清单已导入（${d.regression.sourceManifestOrigin}）`
              : " · 源清单未导入，生成记录/足迹待源端对账"}
          </p>
        </>
      )}

      <h3 className={`${h3} mt-7`}>全量快照（档案数据 + 相册媒体）</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">
        与上方「现在备份一次」的区别：备份一次生成本地增量备份（图片单独存）（清单 + 内容寻址媒体库，日常用这个）；
        全量快照是空间内瘦身快照（不含图片字节），主要供迁移验收与恢复演练。
      </p>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {d?.fullSnapshot
          ? `${fmtTime(d.fullSnapshot.at)} 生成 · 数据 ${Object.values(d.fullSnapshot.counts).reduce((a, b) => a + b, 0)} 行 · 图片文件 ${d.fullSnapshot.blobs} 个 · 数据校验指纹 ${d.fullSnapshot.slimSnapshotSha256.slice(0, 16)}…${d.fullSnapshot.mediaPackageSha256 ? ` · 图片校验指纹 ${d.fullSnapshot.mediaPackageSha256.slice(0, 16)}…` : " · 本地增量备份（图片单独存）尚未生成（点「现在备份一次」）"}`
          : "尚未生成全量快照"}
        ；删除恢复演练在「逐项自测」内完成（删全表+删媒体后用本地增量备份（图片单独存）按原 ID 恢复并核对）。
      </p>
      <div className="mt-3 flex flex-wrap gap-2" aria-label="全量快照操作">
        <button type="button" disabled={busy} onClick={() => onBackupRun("full-snapshot")} className={btnGhost}>
          生成全量快照
        </button>
        <ConfirmButton label="从全量快照恢复" confirmLabel="确认从全量快照恢复·覆写当前数据"
          disabled={busy || !d?.fullSnapshot}
          onConfirm={() => onBackupRun("full-restore")} />
      </div>

      <h3 className={`${h3} mt-7`}>源端清单对账</h3>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        把旧空间导出的源清单 JSON 粘贴进来逐域对账（生成记录音频哈希、足迹基线都在内）。
        只单独存源清单对账，不覆盖当前清单。
        {d?.sourceManifest
          ? ` 已导入源清单：${fmtTime(d.sourceManifest.capturedAt)} · ${Object.entries(d.sourceManifest.counts).map(([k, v]) => `${k} ${v}`).join(" / ")}`
          : " 当前未导入源清单。"}
      </p>
      <label className="mt-3 block text-sm" htmlFor="source-manifest-input">源清单 JSON</label>
      <textarea id="source-manifest-input" {...FIELDS.source_manifest_import.payloadJson} value={sourcePayload}
        onChange={(e) => setSourcePayload(e.target.value)}
        rows={4} placeholder="粘贴源端清单 JSON…"
        className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm" />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" disabled={importSource.isPending}
          onClick={() => {
            if (!sourcePayload.trim()) {
              setSourceMsg("先粘贴源清单 JSON 再对账");
              return;
            }
            importSource.mutate(sourcePayload.trim());
          }}
          className={btnGhost}>
          {importSource.isPending ? "对账中…" : "导入源清单并对账"}
        </button>
        {sourceMsg && <span role="status" className="text-sm text-[var(--dim)]">{sourceMsg}</span>}
      </div>
      {sourceChecks && <CheckList checks={sourceChecks} />}

      <h3 className={`${h3} mt-7`}>性能实测（本机浏览器）</h3>
      <ul className="mt-1 space-y-1 text-sm text-[var(--dim)]">
        <li>
          首屏动作请求：设计为 <strong className="text-[var(--text)]">1 个</strong>
          （home_summary；缩略图齐全时不再发补齐请求）· 阈值 ≤2 ·{" "}
          {perf.coldMs != null
            ? <strong style={{ color: "var(--ok)" }}>已实测首屏耗时</strong>
            : "NOT_RUN"}
        </li>
        <li>
          首屏数据请求（home_summary）耗时：{perf.coldMs != null ? `${Math.round(perf.coldMs)} ms` : "未测"}
          {" "}· 阈值 ≤3000 ms ·{" "}
          {perf.coldMs != null
            ? <strong style={{ color: perf.coldMs <= 3000 ? "var(--ok)" : "var(--bad)" }}>
                {perf.coldMs <= 3000 ? "PASS" : "FAIL"}
              </strong>
            : "NOT_RUN"}
        </li>
        <li>
          页签切换（点击到新页签挂载，数据骨架先行按需加载）：阈值 ≤500 ms
          {perf.switches.length === 0
            ? " · 尚未切换页签，NOT_RUN"
            : ` · ${perf.switches.map((s) => `${s.tab} ${Math.round(s.ms)}ms`).join(" / ")} · ${
                perf.switches.every((s) => s.ms <= 500) ? "PASS" : "有超阈值"}`}
        </li>
        <li>相册：SQL 分页 24 张/页，网格用 480px 缩略图，全屏才拉原图并跨分页翻全部。</li>
        <li>性能口径：首屏单请求、折叠区展开才拉数据、相册网格用缩略图；冷启动与页签切换实测见上方。</li>
      </ul>

      <h3 className={`${h3} mt-7`}>相册媒体 / 生成记录</h3>
      <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <span>相册总数 <strong>{mediaCounts?.photos ?? "…"}</strong></span>
        <span>最爱 <strong>{mediaCounts?.favorites ?? "…"}</strong></span>
        <span>封面 <strong>{mediaCounts?.coverKey ?? "…"}</strong></span>
        <span>生成记录 <strong>{mediaCounts?.clips ?? "…"}</strong></span>
        <VerifyBadge verify={mediaVerify} />
      </p>
      <div className="mt-3 flex flex-wrap gap-2" aria-label="相册媒体操作">
        <button type="button" disabled={busy} onClick={() => onMediaRun("media-import")} className={btnGhost}>
          导入相册媒体
        </button>
        <button type="button" disabled={busy} onClick={() => onMediaRun("media-verify")} className={btnGhost}>
          重新核对相册媒体
        </button>
      </div>
      {mediaVerify ? (
        <>
          <p className="mt-3 text-sm text-[var(--dim)]">{fmtTime(mediaVerify.checkedAt)} 核对</p>
          <CheckList checks={mediaVerify.checks} />
        </>
      ) : (
        <p className="mt-2 text-sm text-[var(--dim)]">还没有相册媒体核对记录，导入后自动逐项核对。</p>
      )}

      <h3 className={`${h3} mt-7`}>角色 / 衣橱 / 故事 / 声音</h3>
      <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <span>记忆 <strong>{counts?.memories ?? "…"}</strong></span>
        <span>足迹 <strong>{counts?.history ?? "…"}</strong></span>
        <span>衣橱 <strong>{counts?.outfits ?? "…"}</strong></span>
        <span>故事 <strong>{counts?.stories ?? "…"}</strong></span>
        <span>声线 <strong>{counts?.voices ?? "…"}</strong></span>
        <VerifyBadge verify={coreVerify} />
      </p>
      <div className="mt-3 flex flex-wrap gap-2" aria-label="档案数据操作">
        <button type="button" disabled={busy} onClick={() => onCoreRun("core-import")} className={btnGhost}>
          导入档案数据
        </button>
        <button type="button" disabled={busy} onClick={() => onCoreRun("core-verify")} className={btnGhost}>
          重新核对档案数据
        </button>
      </div>
      {coreVerify ? (
        <>
          <p className="mt-3 text-sm text-[var(--dim)]">{fmtTime(coreVerify.checkedAt)} 核对</p>
          <CheckList checks={coreVerify.checks} />
        </>
      ) : (
        <p className="mt-2 text-sm text-[var(--dim)]">还没有档案数据核对记录，导入后自动逐域核对。</p>
      )}

      <h3 className={`${h3} mt-7`}>自带定时任务（安装时按清单建）</h3>
      <SchedulesPanel />
      {idMapAll.length > 0 && (
        <details className="mt-6">
          <summary className="cursor-pointer text-sm font-semibold">
            编号对应（源 → 本空间，共 {idMapAll.length} 条）
          </summary>
          <ul className="mt-2 space-y-1 text-sm text-[var(--dim)]">
            {idMapAll.map((m) => (
              <li key={`${m.domain}-${m.sourceId}`}>
                {DOMAIN_LABEL[m.domain] ?? m.domain} 源#{m.sourceId} → 合并#{m.targetId ?? "—"} · {m.status}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
