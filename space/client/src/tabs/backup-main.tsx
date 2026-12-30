import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();
import { fmtTime, shallowEqual } from "../types";
import { btnGhost, btnPrimary, chipReadonly, h3 } from "../ui";
import { useToast } from "../toast";
import { Skeleton } from "../shared-ui";
import {
  ConfirmButton, SaveBar, SwitchRow, TextField, errMsg, inputCls, labelCls,
} from "../edit-ui";

// 备份页日常层（v1.7.2 重构）：
// 第 1 层首屏主卡「数据备份」——唯一主按钮「现在备份一次」+ 就近反馈；
// 第 2 层「备份记录」与「自动备份与云端设置」。
// 迁移/自测/诊断在 backup-advanced.tsx 的「高级维护」里默认收起。

type BackupSettings = {
  autoEnabled: boolean; driveEnabled: boolean;
  destination: "drive" | "local";
  folder: string; time: string; retentionDays: number;
};

export function BackupMain() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: ["backup-settings"],
    queryFn: () => api.backup_settings_get({}),
  });
  const [form, setForm] = useState<BackupSettings | null>(null);
  const [manualNote, setManualNote] = useState("");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNote, setEditingNote] = useState("");
  const [manualNoteError, setManualNoteError] = useState("");
  const [editingNoteError, setEditingNoteError] = useState("");
  // v1.8.0-P2：onSuccess/onError 直接 toast，不再 feedback state 中转
  const current = form ?? q.data?.settings ?? null;
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["backup-settings"] });
    void queryClient.invalidateQueries({ queryKey: ["backup-detail"] });
  };
  const save = useMutation({
    mutationFn: (settings: BackupSettings) => api.backup_settings_save(settings),
    onSuccess: (r) => { setForm(null); toast.success(r.settings.autoEnabled
      ? `已保存，自动备份已开：每天 ${r.settings.time}`
      : "已保存备份设置，自动备份关着"); },
    onError: (e) => toast.error(errMsg(e, "保存失败")),
    onSettled: invalidate,
  });
  const runNow = useMutation({
    mutationFn: () => api.backup_run_now({}),
    onSuccess: (r) => toast.success(
      `已完成本地增量备份（图片单独存）：${r.record.rows} 行、本次新增媒体 ${r.record.mediaUploaded} / 总引用媒体 ${r.record.mediaIncluded} 个、`
      + `清单 ${Math.max(1, Math.round(r.record.sizeBytes / 1024))} KB`
      + (r.pruned ? `，清掉过期旧备份 ${r.pruned} 份` : "")),
    onError: (e) => toast.error(errMsg(e, "备份失败")),
    onSettled: invalidate,
  });
  const driveCheck = useMutation({
    mutationFn: () => api.backup_drive_status({}),
    onSuccess: (r) => r.connected
      ? toast.success("Google Drive 已连接，可以开通 Drive 备份")
      : toast.info("Google Drive 还没连接，点下方链接授权后回来再检测"),
    onError: (e) => toast.error(errMsg(e, "Drive 检测失败")),
    onSettled: invalidate,
  });
  const recordAct = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onError: (e) => toast.error(errMsg(e, "记录操作失败")),
    onSettled: invalidate,
  });
  if (q.isPending) return <Skeleton label="加载备份设置" />;
  if (q.error || !current) {
    return (
      <p role="alert" className="pt-3 text-sm" style={{ color: "var(--bad)" }}>
        备份设置加载失败：{errMsg(q.error, "未知错误")}
      </p>
    );
  }
  const dirty = !shallowEqual(current, q.data.settings);
  const set = <K extends keyof BackupSettings>(k: K, v: BackupSettings[K]) => {
    setForm({ ...current, [k]: v });
  };
  const last = q.data.lastRun;
  const driveBadge = q.data.driveConnected
    ? "Drive 已连接"
    : q.data.driveCheckedAt ? "Drive 未连接" : "Drive 未检测";

  return (
    <>
      {/* 第 1 层 · 首屏主卡 */}
      <div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-soft)]">
        <h3 className={h3}>数据备份</h3>
        <p className="mt-2 text-sm leading-relaxed">
          {last
            ? <>上次备份 <strong>{fmtTime(last.at)}</strong>
              （{last.trigger === "auto" ? "自动" : "手动"}）· {last.rows} 行 ·{" "}
              {last.verified ? "已核实" : "未核实"} · {last.note}</>
            : "还没备份过。"}
        </p>
        <p className="mt-2 flex flex-wrap gap-1.5 text-xs">
          <span className={`${chipReadonly} bg-[var(--accent-soft)] font-medium text-[var(--accent)]`}>
            自动备份{current.autoEnabled ? `开 · 每天 ${current.time}` : "关"}
          </span>
          <span className={chipReadonly}>
            目的地：{current.driveEnabled && current.destination === "drive" ? "Google Drive" : "本地"}
          </span>
          <span className={chipReadonly}>
            {driveBadge}
          </span>
        </p>
        <button type="button" disabled={runNow.isPending}
          onClick={() => runNow.mutate()} className={`${btnPrimary} mt-4 px-6 py-2.5`}>
          {runNow.isPending ? "备份中…" : "现在备份一次"}
        </button>
      </div>

      {/* 第 2 层 · 备份记录 */}
      <h3 className={`${h3} mt-7`}>备份记录</h3>
      <details className="mt-3 rounded-[var(--radius)] bg-[var(--surface-subtle)] p-4">
        <summary className="cursor-pointer text-sm font-semibold">手动补录空间外的备份</summary>
        <p className="mt-2 text-sm text-[var(--dim)]">
          补录只是记一笔（未核实、无快照文件），不能从它恢复。
        </p>
        <div className="mt-2.5 flex flex-wrap items-end gap-2">
          <div className="min-w-[220px] flex-1">
            <TextField label="补录备注" value={manualNote}
              onChange={(v) => { setManualNote(v); setManualNoteError(""); }}
              placeholder="如：旧空间导出包已存移动硬盘" />
            {manualNoteError && (
              <p role="alert" className="mt-1 text-xs" style={{ color: "var(--bad)" }}>
                {manualNoteError}
              </p>
            )}
          </div>
          <button type="button" disabled={recordAct.isPending} className={btnGhost}
            onClick={() => {
              if (!manualNote.trim()) { setManualNoteError("先填补录备注"); return; }
              recordAct.mutate(
                () => api.backup_record_add_manual({ note: manualNote.trim() }),
                { onSuccess: () => { toast.success("已手动补录一条备份记录（未核实）"); setManualNote(""); } },
              );
            }}>
            手动补录
          </button>
        </div>
      </details>
      {q.data.history.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--dim)]">暂无备份记录。</p>
      ) : (
        <ul className="mt-3 space-y-2.5 text-sm" aria-label="备份历史">
          {q.data.history.map((r) => (
            <li key={r.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3.5">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <strong>{fmtTime(r.at)}</strong>
                <span className={`${chipReadonly} bg-[var(--accent-soft)] text-[var(--accent)]`}>
                  {r.manualEntry ? "补录" : r.trigger === "auto" ? "自动" : "手动"}
                </span>
                <span className="text-[var(--dim)]">
                  {r.rows ? `${r.rows} 行 · 本次新增媒体 ${r.mediaUploaded ?? 0} / 总引用媒体 ${r.mediaIncluded}` : ""}
                  {r.sizeBytes ? ` · ${Math.max(1, Math.round(r.sizeBytes / 1024))} KB` : ""}
                  {" · "}{r.verified ? "已核实" : "未核实"}
                  {r.driveStatus === "uploading" ? " · 备份进行中"
                    : r.driveStatus === "uploaded" ? " · 已传 Drive"
                    : r.driveStatus === "failed" ? " · Drive 失败已本地"
                    : r.destinationRequested === "drive" ? " · Drive 未开通已本地" : " · 本地"}
                </span>
              </p>
              {editingNoteId === r.id ? (
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <div className="min-w-[200px] flex-1">
                    <TextField label="备份备注" value={editingNote}
                      onChange={(v) => { setEditingNote(v); setEditingNoteError(""); }} />
                    {editingNoteError && (
                      <p role="alert" className="mt-1 text-xs" style={{ color: "var(--bad)" }}>
                        {editingNoteError}
                      </p>
                    )}
                  </div>
                  <button type="button" disabled={recordAct.isPending} className={btnPrimary}
                    onClick={() => {
                      if (!editingNote.trim()) { setEditingNoteError("备注不能为空"); return; }
                      recordAct.mutate(
                        () => api.backup_record_update_note({ id: r.id, note: editingNote.trim() }),
                        { onSuccess: () => { toast.success("已改备份备注"); setEditingNoteId(null); } },
                      );
                    }}>
                    保存备注
                  </button>
                  <button type="button" className={btnGhost}
                    onClick={() => setEditingNoteId(null)}>取消</button>
                </div>
              ) : (
                <>
                  <p className="mt-1 break-words text-[var(--dim)]">{r.note}
                    {r.driveLink && (
                      <>{" "}<a href={r.driveLink} target="_blank" rel="noreferrer"
                        className="font-medium text-[var(--accent)] underline">在 Drive 打开</a></>
                    )}
                  </p>
                  {((r.mediaPackageSha256 || r.sha256) || r.slimSnapshotSha256) && (
                    <details className="mt-1.5">
                      <summary className="cursor-pointer text-xs text-[var(--dim)]">校验详情</summary>
                      <p className="mt-1 break-all text-xs text-[var(--dim)]">
                        本次新增媒体 {r.mediaUploaded ?? 0} / 总引用媒体 {r.mediaIncluded}<br />
                        {(r.mediaPackageSha256 || r.sha256)
                          && <>mediaPackageSha256（Merkle 校验根）{r.mediaPackageSha256 || r.sha256}<br /></>}
                        {r.slimSnapshotSha256
                          && <>瘦身快照哈希 slimSnapshotSha256 {r.slimSnapshotSha256}</>}
                      </p>
                    </details>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {!r.manualEntry && r.blobKey && (
                      <ConfirmButton label="从此恢复" confirmLabel="确认从此备份恢复"
                        disabled={recordAct.isPending}
                        onConfirm={() => recordAct.mutate(
                          () => api.backup_restore({ id: r.id }),
                          { onSuccess: (res: unknown) => {
                            const x = res as { mediaRestored: number; mediaInPackage: number; corePassed: boolean; mediaPassed: boolean };
                            toast.success(`已从备份恢复：媒体补回 ${x.mediaRestored} 个（引用 ${x.mediaInPackage} 个）· 核对${x.corePassed && x.mediaPassed ? "全部通过" : "有未通过项"}`);
                            void queryClient.invalidateQueries();
                          } },
                        )} />
                    )}
                    <button type="button" className={btnGhost}
                      onClick={() => { setEditingNoteId(r.id); setEditingNote(r.note); }}>
                      改备注
                    </button>
                    <button type="button" disabled={recordAct.isPending} className={btnGhost}
                      aria-label={`把备份记录移入回收站${fmtTime(r.at)}`}
                      onClick={() => recordAct.mutate(
                        () => api.backup_record_trash({ id: r.id, trashed: true }),
                        { onSuccess: () => toast.success("已把备份记录移入回收站，可恢复") },
                      )}>
                      移回收站
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {q.data.trash.length > 0 && (
        <details className="mt-3 rounded-[var(--radius)] bg-[var(--surface-subtle)] p-4">
          <summary className="cursor-pointer text-sm font-semibold">
            备份回收站（{q.data.trash.length} 条）
          </summary>
          <ul className="mt-2 space-y-2.5 text-sm" aria-label="备份回收站">
            {q.data.trash.map((r) => (
              <li key={r.id} className="rounded-[var(--radius)] bg-[var(--surface)] p-3">
                <p className="text-[var(--dim)]">{fmtTime(r.at)} · {r.manualEntry ? "手动补录" : r.trigger === "auto" ? "自动" : "手动"}</p>
                <p className="mt-1 break-words">{r.note}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" disabled={recordAct.isPending} className={btnGhost}
                    onClick={() => recordAct.mutate(
                      () => api.backup_record_trash({ id: r.id, trashed: false }),
                      { onSuccess: () => toast.success("已恢复备份记录") },
                    )}>
                    恢复记录
                  </button>
                  <ConfirmButton label="彻底删除" confirmLabel="确认彻底删除·不可恢复"
                    disabled={recordAct.isPending}
                    onConfirm={() => recordAct.mutate(
                      () => api.backup_record_delete({ id: r.id, confirm: "delete-backup" as const }),
                      { onSuccess: () => toast.success("已彻底删除备份记录") },
                    )} />
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* 第 2 层 · 自动备份与云端设置 */}
      <h3 className={`${h3} mt-7`}>自动备份与云端设置</h3>
      <div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-sm leading-relaxed text-[var(--dim)]">
          开通 Drive 后清单与媒体会增量上传，失败保留本地清单与媒体库。
        </p>
        <div className="mt-1 divide-y divide-[var(--border)]">
          <SwitchRow label="自动备份" desc="打开后每天到设定时间自动备份；关着就不自动跑（手动备份不受影响）"
            checked={current.autoEnabled} onChange={(v) => set("autoEnabled", v)} />
          <SwitchRow label="开通 Drive 备份"
            desc={q.data.driveConnected
              ? "Drive 已连接；开通后目的地可选 Drive，清单与 media/ 媒体增量上传到下方文件夹"
              : "Drive 未连接；开通前先检测并点链接授权，连接后才能上传"}
            checked={current.driveEnabled} onChange={(v) => set("driveEnabled", v)} />
        </div>
        <div className="mt-2 grid gap-3.5 sm:grid-cols-2">
          <div>
            <span className={labelCls}>每天备份时间（24 小时制）</span>
            <div className="mt-1 flex items-center gap-2">
              <select id="backup-time-hour" aria-label="每天备份时间小时（24 小时制）"
                value={(current.time || "00:00").slice(0, 2)}
                onChange={(e) => set("time", `${e.target.value}:${(current.time || "00:00").slice(3, 5)}`)}
                className={inputCls}>
                {Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"))
                  .map((h) => <option key={h} value={h}>{h} 时</option>)}
              </select>
              <span aria-hidden="true">:</span>
              <select id="backup-time-minute" aria-label="每天备份时间分钟"
                value={(current.time || "00:00").slice(3, 5)}
                onChange={(e) => set("time", `${(current.time || "00:00").slice(0, 2)}:${e.target.value}`)}
                className={inputCls}>
                {Array.from({ length: 60 }, (_, m) => String(m).padStart(2, "0"))
                  .map((m) => <option key={m} value={m}>{m} 分</option>)}
              </select>
            </div>
          </div>
          <TextField label="保留天数" value={String(current.retentionDays)} type="number"
            onChange={(v) => set("retentionDays", Number(v) || 0)} />
          {current.driveEnabled && (
            <>
              <div>
                <label className={labelCls} htmlFor="backup-destination">备份目的地</label>
                <select id="backup-destination" aria-label="备份目的地" value={current.destination}
                  onChange={(e) => set("destination", e.target.value as "drive" | "local")}
                  className={`${inputCls} mt-1`}>
                  <option value="local">本地增量备份（图片单独存）</option>
                  <option value="drive">Google Drive（需开通并连接）</option>
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="backup-drive-folder">Drive 文件夹</label>
                <input {...FIELDS.backup_settings_save.folder} id="backup-drive-folder" aria-label="Drive 文件夹" value={current.folder}
                  onChange={(e) => set("folder", e.target.value)}
                  placeholder="如：角色陪伴备份" className={`${inputCls} mt-1`} />
              </div>
            </>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <button type="button" disabled={driveCheck.isPending} className={btnGhost}
            onClick={() => driveCheck.mutate()}>
            {driveCheck.isPending ? "检测中…" : "检测 Drive 连接"}
          </button>
          <span className="text-[var(--dim)]">{driveBadge}</span>
          {!q.data.driveConnected && q.data.driveConnectUrl && (
            <a href={q.data.driveConnectUrl} target="_blank" rel="noreferrer"
              className="font-medium text-[var(--accent)] underline">
              连接 Google Drive
            </a>
          )}
        </div>
        <SaveBar dirty={dirty} saving={save.isPending} feedback=""
          saveLabel="保存备份设置"
          onSave={() => {
            if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(current.time)) {
              toast.error("备份时间要选一个有效时间");
              return;
            }
            if (!Number.isInteger(current.retentionDays)
              || current.retentionDays < 1 || current.retentionDays > 365) {
              toast.error("保留天数要填 1–365 的整数");
              return;
            }
            save.mutate(current);
          }} />
      </div>
    </>
  );
}
