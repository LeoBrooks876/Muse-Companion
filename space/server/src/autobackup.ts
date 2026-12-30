import { defineAction, z, type Ctx } from "@hatch/space-sdk";
import {
  MIGRATION_ID, activeCharacterId, deleteState, getState, localDateOf, localTimeParts,
  safeJsonParse, setState, sha256Hex, stableStringify, withBackupGcLock,
} from "./shared";
export { withBackupGcLock } from "./shared";
import { and, eq } from "drizzle-orm";
import * as schema from "./schema";
import {
  buildFullSnapshot, mediaPackageHashOf, parseFullSnapshot,
} from "./fullsnapshot";
import { backupSettingsOut, loadBackupSettings } from "./manage";
import { backupDrivePrivileged, drivePrivileged, fetchBlobBytes, thumbPrivileged } from "./thumbs";
import { contracts } from "@space/privileged";

// 自动备份真执行（v1.9.0 备份架构 v4 图数分离）：纯数据清单
// backups/<id>.manifest.json（version 4，严禁 dataBase64）+ 媒体按
// SHA-256 内容寻址增量存 backups/media/<sha256>（已在位跳过，内存
// 恒定 O(单张图)）。超保留天数的旧备份删清单并按引用计数 GC 媒体
// （仍被保留清单引用的不删，清单读失败宁可跳过 GC 不误删）。
// Drive：开通且目的地选 Drive 时先增量同步 media/ 子目录
// （<sha256>.bin 已存在跳过）再上传清单；未开通/未连接/部分失败
// 本地 v4 清单与媒体库完整保留，记录如实说明，绝不假装。
// 旧 v3 单文件包记录继续可恢复（backup_restore 分流）。
// 自动开关默认关；定时每 30 分钟调 backup_auto_tick，到点才真跑。

const backupRecordOut = z.object({
  id: z.string(),
  at: z.number(),
  trigger: z.enum(["manual", "auto"]),
  destinationRequested: z.enum(["drive", "local"]),
  destinationActual: z.enum(["local", "drive"]),
  driveStatus: z.enum(["none", "uploading", "uploaded", "failed"]).default("none"),
  driveFileId: z.string().default(""),
  driveLink: z.string().default(""),
  driveError: z.string().default(""),
  folder: z.string(),
  rows: z.number(),
  blobs: z.number(),
  sha256: z.string(),
  blobKey: z.string(),
  sizeBytes: z.number(),
  verified: z.boolean(),
  note: z.string(),
  // 记录管理：手动补录（无快照文件）/ 移回收站（可恢复，彻底删才真删文件）
  trashed: z.boolean().default(false),
  manualEntry: z.boolean().default(false),
  // 含媒体备份包：包内媒体个数/字节与双哈希（v1.3.0 分名：
  // mediaPackageSha256 含媒体备份包 / slimSnapshotSha256 瘦身快照；
  // packageSha256、sha256 为旧名兼容读，旧记录为 0/空）
  mediaIncluded: z.number().default(0),
  // v1.9.0：本次新增落盘媒体数（增量去重后），旧记录默认 0
  mediaUploaded: z.number().default(0),
  backupVersion: z.number().default(3),
  mediaBytes: z.number().default(0),
  packageSha256: z.string().default(""),
  mediaPackageSha256: z.string().default(""),
  slimSnapshotSha256: z.string().default(""),
});
type BackupRecord = z.infer<typeof backupRecordOut>;

export async function loadBackupHistory(ctx: Ctx): Promise<BackupRecord[]> {
  const raw = await getState(ctx, "backup_history");
  if (!raw) return [];
  try {
    const parsed = z.array(backupRecordOut).safeParse(JSON.parse(raw) as unknown);
    return parsed.success ? parsed.data : [];
  } catch { return []; }
}

const MAX_BACKUP_HISTORY = 60;
// 引用计数 GC（v1.9.0）：删过期/彻底删记录时，先删其 v4 清单
// （确认无其它保留记录共用同一 blobKey），再汇总全部保留记录
// （含回收站）v4 清单引用的 sha256 集合，只删不再被引用且只属于
// 本次清理清单的 backups/media/<sha256>。任一保留清单读取失败
// 宁可跳过本次 GC 也不误删媒体。
type GcRemovedRef = {
  blobKey: string; backupVersion: number; manualEntry: boolean;
  // v2.0.22 历史 pending 清单连续读失败次数（毒丸隔离计数，
  // 旧 pending 无此字段按 0 兼容）
  fails?: number;
};
const GC_POISON_MAX_FAILS = 5;
// v2.0.22 GC 顺序与隔离：
// ① 先全读（removed/keep/保险）再删；keep/保险读失败 = liveSha
//    不完整，零删除防误删仍被引用媒体。
// ② 先删独占媒体（candidate-live）并核实 head==null，全部删净
//    后才删清单；任一媒体/清单删不净，未删净项保留写回 pending
//    并 retryPending，不再静默清空。
// ③ 毒丸隔离：历史 pending 清单读失败只记 fails（达上限后隔离
//    不再反复读、单独告警），不阻塞本次 removedIn 健康备份的
//    删除；skipped 只反映本次 removedIn 是否完成（或无本次任务
//    时整体是否完成），retryPending 表示仍有待重试项。
// ④ candidateSha 为空（纯 v3 删除）不冗余全读 keep/保险清单。
export async function gcBackupMedia(
  ctx: Ctx, removedIn: BackupRecord[], keep: BackupRecord[],
): Promise<{ manifestsDeleted: number; mediaDeleted: number; skipped: boolean; retryPending?: boolean }> {
  type Work = {
    ref: GcRemovedRef; historical: boolean;
    shas: Set<string> | null; done: boolean;
  };
  const freshKeys = new Set(removedIn.map((r) => r.blobKey).filter(Boolean));
  const works: Work[] = removedIn.map((r) => ({
    ref: {
      blobKey: r.blobKey, backupVersion: r.backupVersion,
      manualEntry: r.manualEntry,
    },
    historical: false, shas: null, done: false,
  }));
  try {
    const raw = await getState(ctx, "backup_gc_pending");
    if (raw) {
      const pending = JSON.parse(raw) as { removed?: GcRemovedRef[] };
      for (const r of pending.removed ?? []) {
        if (!r.blobKey) continue;
        const fresh = works.find((w) => w.ref.blobKey === r.blobKey);
        if (fresh) {
          // 同键本次又被点名删除：沿用历史失败计数，不清零
          fresh.ref.fails = r.fails ?? 0;
        } else if (!works.some((w) => w.ref.blobKey === r.blobKey)) {
          works.push({ ref: r, historical: true, shas: null, done: false });
        }
      }
    }
  } catch { /* 待重试清单损坏按无处理，本次 removed 照常 */ }
  const keepKeys = new Set(keep.map((r) => r.blobKey).filter(Boolean));
  const readManifestSha = async (
    blobKey: string, allowMissing = false,
  ): Promise<Set<string> | null> => {
    try {
      // 待删清单已不存在 = 已删完，按空集处理防 pending 永久重试；
      // v2.0.23 head 抛错 ≠ 不存在：抛错按读失败返回 null，
      // 不误判清单已删净（否则独占媒体成孤儿且无从追踪）。
      if (allowMissing) {
        let head: Awaited<ReturnType<typeof ctx.blobs.head>>;
        try {
          head = await ctx.blobs.head(blobKey);
        } catch { return null; }
        if (!head) return new Set();
      }
      const bytes = await fetchBlobBytes(ctx, blobKey);
      const snapshot = parseFullSnapshot(new TextDecoder().decode(bytes));
      if (snapshot.version !== 4) return new Set();
      return new Set(snapshot.blobs
        .map((b) => b.sha256).filter((x): x is string => !!x));
    } catch { return null; }
  };
  const isV4 = (r: GcRemovedRef) =>
    r.backupVersion === 4 || r.blobKey.endsWith(".manifest.json");
  const candidateSha = new Set<string>();
  for (const w of works) {
    if (!w.ref.blobKey || w.ref.manualEntry || keepKeys.has(w.ref.blobKey)) {
      w.done = true; // 无文件/手动补录/仍被保留记录共用：无事可删
      continue;
    }
    if (!isV4(w.ref)) { w.shas = new Set(); continue; }
    if (w.historical && (w.ref.fails ?? 0) >= GC_POISON_MAX_FAILS) {
      // v2.0.23 毒丸自愈：人工已删掉清单时 head 确认不存在即
      // 视为完成、移出 pending，不再永久隔离；head 抛错或仍
      // 存在才继续隔离（抛错不误判已删）。
      let head: Awaited<ReturnType<typeof ctx.blobs.head>> | undefined;
      try { head = await ctx.blobs.head(w.ref.blobKey); }
      catch { head = undefined; }
      if (head === null) { w.done = true; continue; }
      console.warn(
        `gcBackupMedia 毒丸隔离：清单 ${w.ref.blobKey} 连续读失败 `
        + `${w.ref.fails} 次，已隔离待人工处理，不阻塞本次删除`);
      continue; // shas 保持 null：不删清单、不阻塞他人
    }
    w.shas = await readManifestSha(w.ref.blobKey, true);
    if (w.shas === null) {
      w.ref.fails = (w.ref.fails ?? 0) + 1;
      if (w.historical) {
        console.warn(
          `gcBackupMedia 历史 pending 清单读失败（第 ${w.ref.fails} 次）：`
          + `${w.ref.blobKey}，隔离保留不阻塞本次删除`);
      }
    } else {
      for (const sha of w.shas) candidateSha.add(sha);
    }
  }
  const liveSha = new Set<string>();
  let liveReadFailed = false;
  if (candidateSha.size > 0) {
    for (const r of keep) {
      if (!r.blobKey || r.manualEntry) continue;
      if (r.backupVersion !== 4 && !r.blobKey.endsWith(".manifest.json")) continue;
      const shas = await readManifestSha(r.blobKey);
      if (shas === null) { liveReadFailed = true; break; }
      for (const sha of shas) liveSha.add(sha);
    }
  }
  if (!liveReadFailed && candidateSha.size > 0) {
    try {
      const insuranceKey = await getState(ctx, "selftest_insurance_blob_key");
      if (insuranceKey && !keepKeys.has(insuranceKey)
        && !works.some((w) => w.ref.blobKey === insuranceKey)) {
        const shas = await readManifestSha(insuranceKey);
        if (shas === null) liveReadFailed = true;
        else for (const sha of shas) liveSha.add(sha);
      }
    } catch { liveReadFailed = true; }
  }
  const finish = async (
    manifestsDeleted: number, mediaDeleted: number,
  ) => {
    const remaining = works.filter((w) => !w.done);
    if (remaining.length > 0) {
      await setState(ctx, "backup_gc_pending", JSON.stringify({
        at: Date.now(),
        removed: remaining.map((w) => w.ref),
      })).catch(() => null);
    } else {
      await deleteState(ctx, "backup_gc_pending").catch(() => null);
    }
    const freshIncomplete = works.some((w) => !w.historical && !w.done
      && w.ref.blobKey && !w.ref.manualEntry);
    return {
      manifestsDeleted, mediaDeleted,
      skipped: freshIncomplete
        || (freshKeys.size === 0 && remaining.length > 0),
      retryPending: remaining.length > 0,
    };
  };
  if (liveReadFailed) return finish(0, 0); // liveSha 不完整：零删除
  // 先删独占媒体并核实删净。v2.0.23 delete/head 抛错不误判
  // 删净：只有 head 成功且返回 null（确认不存在）才计数；
  // head 抛错按未删净保留 pending 下次重试（delete 抛错但
  // head 确认不存在仍算删净）。
  let mediaDeleted = 0;
  const failedSha = new Set<string>();
  for (const sha of candidateSha) {
    if (liveSha.has(sha)) continue;
    const key = `backups/media/${sha}`;
    await ctx.blobs.delete(key).catch(() => null);
    let head: Awaited<ReturnType<typeof ctx.blobs.head>> | undefined;
    try { head = await ctx.blobs.head(key); }
    catch { head = undefined; }
    if (head === null) mediaDeleted += 1;
    else failedSha.add(sha);
  }
  // 媒体删净（或本无独占媒体）的清单才删；读失败/媒体未删净的
  // 清单保留 pending，下次凭清单重试；清单 head 抛错同样不
  // 误判删净，保留 pending。
  let manifestsDeleted = 0;
  for (const w of works) {
    if (w.done || w.shas === null) continue;
    if ([...w.shas].some((sha) => failedSha.has(sha) && !liveSha.has(sha))) {
      continue;
    }
    await ctx.blobs.delete(w.ref.blobKey).catch(() => null);
    let head: Awaited<ReturnType<typeof ctx.blobs.head>> | undefined;
    try { head = await ctx.blobs.head(w.ref.blobKey); }
    catch { head = undefined; }
    if (head === null) { manifestsDeleted += 1; w.done = true; }
  }
  return finish(manifestsDeleted, mediaDeleted);
}

async function runBackupInner(ctx: Ctx, trigger: "manual" | "auto"): Promise<{
  record: BackupRecord; pruned: number;
}> {
  const settings = await loadBackupSettings(ctx);
  // v4 图数分离：媒体逐张增量落 backups/media/<sha256>，清单纯数据
  const { snapshot, mediaPackageSha256, slimSnapshotSha256, counts, mediaBytes, mediaIncluded, mediaUploaded } =
    await buildFullSnapshot(ctx, { includeMedia: true });
  const hash = mediaPackageSha256 ?? "";
  const json = stableStringify(snapshot);
  if (json.includes("dataBase64")) {
    throw new Error("v4 清单严禁内嵌 dataBase64，备份未生成");
  }
  const bytes = new TextEncoder().encode(json);
  const id = `backup-${snapshot.createdAt}-${Math.random().toString(36).slice(2, 8)}`;
  const blobKey = `backups/${id}.manifest.json`;
  await ctx.blobs.put(blobKey, bytes, { contentType: "application/json" });
  const head = await ctx.blobs.head(blobKey).catch(() => null);
  // 落盘核实：清单 etag 与字节哈希一致、可解析、Merkle 根一致、
  // 每条媒体都有内容寻址 backupBlobKey 且在位
  const fileHash = await sha256Hex(bytes);
  let packageOk = false;
  try {
    const parsed = parseFullSnapshot(json);
    packageOk = parsed.version === 4
      && (await mediaPackageHashOf(parsed, slimSnapshotSha256)) === hash
      && parsed.blobs.every((b) => !!b.sha256
        && b.backupBlobKey === `backups/media/${b.sha256}`);
    if (packageOk) {
      for (const b of parsed.blobs) {
        const mediaHead = await ctx.blobs.head(b.backupBlobKey ?? "")
          .catch(() => null);
        if (!mediaHead || mediaHead.etag !== b.sha256) {
          packageOk = false;
          break;
        }
      }
    }
  } catch { packageOk = false; }
  const verified = !!head && head.etag === fileHash && packageOk
    && mediaIncluded === snapshot.blobs.length;
  if (!verified) {
    await ctx.blobs.delete(blobKey).catch(() => null);
    throw new Error("备份清单落盘后核实不一致，未记为成功备份（孤儿清单已清理，媒体库保留）");
  }
  // v2.0.20 上传前先登记 uploading，防并发 GC 误删新媒体
  {
    const provisional: BackupRecord = {
      id, at: snapshot.createdAt, trigger,
      destinationRequested: settings.destination, destinationActual: "local",
      driveStatus: "uploading", driveFileId: "", driveLink: "", driveError: "",
      folder: settings.folder,
      rows: Object.values(counts).reduce((a, b) => a + b, 0),
      blobs: snapshot.blobs.length, sha256: hash, blobKey,
      sizeBytes: head.sizeBytes ?? bytes.length, verified,
      note: "备份进行中（上传/收尾）", trashed: false, manualEntry: false,
      mediaIncluded, mediaUploaded, backupVersion: 4, mediaBytes,
      packageSha256: hash, mediaPackageSha256: hash, slimSnapshotSha256,
    };
    const prior = (await loadBackupHistory(ctx)).filter((r) => r.id !== id);
    // v2.0.21 临时 uploading 记录不截断：最终落盘统一算 overflow
    // 并 GC 计 pruned，防第 60 条被静默丢弃跳过 GC。
    await setState(ctx, "backup_history",
      JSON.stringify([provisional, ...prior]));
  }
  // Drive 增量上传（开通+选 Drive 才走；失败保留本地并明说）
  let drive: { status: "none" | "uploaded" | "failed"; fileId: string; link: string; error: string } =
    { status: "none", fileId: "", link: "", error: "" };
  let driveMediaNote = "";
  if (settings.destination === "drive" && settings.driveEnabled) {
    try {
      const uniqueMedia = [...new Map(snapshot.blobs
        .filter((b) => b.sha256 && b.backupBlobKey)
        .map((b) => [b.sha256 as string, {
          blobKey: b.backupBlobKey as string,
          sha256: b.sha256 as string,
          fileName: `${b.sha256}.bin`,
        }])).values()];
      const r = await ctx.executePrivileged(contracts.driveBackup, {
        op: "upload", slug: ctx.slug, spaceDir: ctx.spaceDir,
        blobKey, sha256: fileHash, fileName: `${id}.manifest.json`,
        folderName: settings.folder || "角色陪伴备份",
        mediaItems: uniqueMedia,
      });
      drive = r.fileId
        ? { status: "uploaded", fileId: r.fileId, link: r.webViewLink, error: "" }
        : { status: "failed", fileId: "", link: "", error: r.error || "Drive 上传未返回文件" };
      driveMediaNote = `，Drive media/ 新增 ${r.mediaUploaded} 个、跳过已有 ${r.mediaSkipped} 个`;
      if (!r.fileId && (r.mediaUploaded > 0 || r.mediaSkipped > 0)) {
        drive.error = `${drive.error}（本次${driveMediaNote.slice(1)}，已同步的保留，再运行一次只补缺的）`;
      }
      await setState(ctx, "drive_status", JSON.stringify({
        connected: r.connected, connectUrl: r.connectUrl, checkedAt: Date.now(),
      }));
    } catch (e) {
      drive = { status: "failed", fileId: "", link: "",
        error: e instanceof Error ? e.message : "Drive 上传失败" };
    }
  }
  const record: BackupRecord = {
    id, at: snapshot.createdAt, trigger,
    destinationRequested: settings.destination,
    destinationActual: drive.status === "uploaded" ? "drive" : "local",
    driveStatus: drive.status, driveFileId: drive.fileId,
    driveLink: drive.link, driveError: drive.error,
    folder: settings.folder,
    rows: Object.values(counts).reduce((a, b) => a + b, 0),
    blobs: snapshot.blobs.length,
    sha256: hash, blobKey,
    sizeBytes: head.sizeBytes ?? bytes.length,
    verified,
    note: drive.status === "uploaded"
      ? `图数分离增量备份已上传 Google Drive 文件夹「${settings.folder || "角色陪伴备份"}」${driveMediaNote}（本地清单与媒体库同时保留）`
      : settings.destination === "drive" && !settings.driveEnabled
        ? "Drive 备份未开通，已本地图数分离增量备份；在备份页开通后可选 Drive"
        : drive.status === "failed"
          ? `Drive 上传失败（${drive.error}），已本地图数分离增量备份（清单与媒体库完整保留）`
          : "本地图数分离增量备份",
    trashed: false, manualEntry: false,
    mediaIncluded, mediaUploaded, backupVersion: 4, mediaBytes,
    packageSha256: hash,
    mediaPackageSha256: hash, slimSnapshotSha256,
  };
  const history = [record, ...(await loadBackupHistory(ctx)).filter((r) => r.id !== record.id)];
  const cutoff = Date.now() - settings.retentionDays * 24 * 3600 * 1000;
  const keep = history.filter((r, i) => i === 0 || r.at >= cutoff || r.manualEntry || r.trashed);
  const prunedRecords = history.filter((r) => !keep.includes(r));
  const capped = keep.slice(0, MAX_BACKUP_HISTORY);
  const overflow = keep.slice(MAX_BACKUP_HISTORY);
  const removedAll = [...prunedRecords, ...overflow];
  let gcSkipped = false;
  // v2.0.22 无新过期记录时也顺带重试历史 pending（毒丸隔离后
  // 健康 pending 不再等下一次过期才清理）
  if (removedAll.length > 0
    || (await getState(ctx, "backup_gc_pending").catch(() => null))) {
    const gc = await gcBackupMedia(ctx, removedAll, capped)
      .catch((e) => { console.warn("gcBackupMedia failed, retry next time", e); return null; });
    gcSkipped = !gc || gc.skipped;
    if (gcSkipped) console.warn("gcBackupMedia skipped, retry next time");
  }
  await setState(ctx, "backup_history", JSON.stringify(capped));
  ctx.invalidateQueries();
  return { record, pruned: prunedRecords.length + overflow.length };
}

async function runBackup(ctx: Ctx, trigger: "manual" | "auto") {
  return withBackupGcLock(ctx, () => runBackupInner(ctx, trigger));
}

// 备份时间按当前角色档案时区（缺省 Asia/Shanghai，v1.6.2 不再硬编码）
async function backupTimezone(ctx: Ctx): Promise<string> {
  try {
    const cid = await activeCharacterId(ctx);
    const [profile] = await ctx.db<typeof schema>().select()
      .from(schema.characterProfile)
      .where(and(eq(schema.characterProfile.migrationId, MIGRATION_ID),
        eq(schema.characterProfile.characterId, cid)));
    const doc = safeJsonParse<{ timezone?: string }>(profile?.docJson, {});
    return doc.timezone || "Asia/Shanghai";
  } catch { return "Asia/Shanghai"; }
}

const settingsStateOut = z.object({
  settings: backupSettingsOut,
  executionConnected: z.boolean(),
  driveConnected: z.boolean(),
  driveConnectUrl: z.string().default(""),
  driveCheckedAt: z.number().default(0),
  history: z.array(backupRecordOut),
  trash: z.array(backupRecordOut),
  lastRun: backupRecordOut.nullable(),
});

async function settingsState(ctx: Ctx): Promise<z.infer<typeof settingsStateOut>> {
  const history = await loadBackupHistory(ctx);
  let drive = { connected: false, connectUrl: "", checkedAt: 0 };
  try {
    const raw = await getState(ctx, "drive_status");
    if (raw) drive = { ...drive, ...JSON.parse(raw) as typeof drive };
  } catch { /* 缓存坏了按未检测 */ }
  return {
    settings: await loadBackupSettings(ctx),
    executionConnected: true,
    driveConnected: drive.connected,
    driveConnectUrl: drive.connectUrl,
    driveCheckedAt: drive.checkedAt,
    history: history.filter((r) => !r.trashed).slice(0, 20),
    trash: history.filter((r) => r.trashed).slice(0, 20),
    lastRun: history.find((r) => !r.trashed && !r.manualEntry) ?? null,
  };
}

export const autoBackupActions = {
  backup_settings_get: defineAction({
    description: "返回自动备份设置（自动开关/Drive 开通开关默认关/目的地本地或 Drive/文件夹/时间/保留天数）、Drive 连接状态与备份历史。",
    request: z.object({}),
    response: settingsStateOut,
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      return settingsState(ctx);
    },
  }),
  backup_settings_save: defineAction({
    description: "保存自动备份设置；可选择是否开通 Drive 备份，目的地可选本地或 Drive（开通且选 Drive 才上传，未连接/失败保留本地包并明说）。",
    request: backupSettingsOut,
    response: settingsStateOut,
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await setState(ctx, "backup_settings", JSON.stringify(args));
      ctx.invalidateQueries();
      return settingsState(ctx);
    },
  }),
  backup_drive_status: defineAction({
    privileged: drivePrivileged,
    description: "检测 Google Drive 连接状态：已连接可开通 Drive 备份；未连接返回官方连接链接供主人点击授权。",
    request: z.object({}),
    response: z.object({
      connected: z.boolean(), connectUrl: z.string(), error: z.string(),
    }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const r = await ctx.executePrivileged(contracts.driveBackup, {
        op: "status", slug: ctx.slug, spaceDir: ctx.spaceDir,
      });
      await setState(ctx, "drive_status", JSON.stringify({
        connected: r.connected, connectUrl: r.connectUrl, checkedAt: Date.now(),
      }));
      ctx.invalidateQueries();
      return { connected: r.connected, connectUrl: r.connectUrl, error: r.error };
    },
  }),
  backup_run_now: defineAction({
    privileged: backupDrivePrivileged,
    description: "立刻手动备份一次：图数分离增量备份（v4 清单 + 内容寻址媒体库，媒体未变时新增 0）；开通 Drive 且目的地选 Drive 时增量同步 media/ 再上传清单，失败保留本地并明说。",
    request: z.object({}),
    response: z.object({ record: backupRecordOut, pruned: z.number() }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      return runBackup(ctx, "manual");
    },
  }),
  backup_auto_tick: defineAction({
    privileged: backupDrivePrivileged,
    description: "自动备份定时检查：开关开、到设定时间（按当前角色时区）且当天未自动备份才真跑；否则如实返回未执行原因。",
    request: z.object({}),
    response: z.object({
      ran: z.boolean(), reason: z.string(),
      record: backupRecordOut.nullable(),
    }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const settings = await loadBackupSettings(ctx);
      if (!settings.autoEnabled) {
        return { ran: false, reason: "自动备份开关关着，未执行", record: null };
      }
      const tz = await backupTimezone(ctx);
      const now = localTimeParts(Date.now(), tz);
      const [h = 0, m = 0] = settings.time.split(":").map(Number);
      if (now.minutes < h * 60 + m) {
        return { ran: false, reason: `还没到今天 ${settings.time} 的备份时间`, record: null };
      }
      const history = await loadBackupHistory(ctx);
      // 回收站里的自动备份不挡当天再跑（v1.6.2）
      if (history.some((r) => r.trigger === "auto" && !r.trashed
        && localDateOf(r.at, tz) === now.date)) {
        return { ran: false, reason: "今天已经自动备份过了", record: null };
      }
      const { record } = await runBackup(ctx, "auto");
      return { ran: true, reason: "已自动备份并落盘核实", record };
    },
  }),

  backup_record_add_manual: defineAction({
    privileged: thumbPrivileged,
    description: "手动补录一条备份记录（补记空间外/旧备份，备注必填；只补记录不生成快照文件，明说未核实）。",
    request: z.object({
      note: z.string().trim().min(1, "补录备注不能为空").max(300),
      at: z.number().int().min(0).optional(),
      rows: z.number().int().min(0).max(1000000).default(0),
      blobs: z.number().int().min(0).max(1000000).default(0),
      sizeBytes: z.number().int().min(0).default(0),
      folder: z.string().trim().max(160).default(""),
    }),
    response: z.object({ record: backupRecordOut }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      return withBackupGcLock(ctx, async () => {
      const settings = await loadBackupSettings(ctx);
      const record: BackupRecord = {
        id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        at: args.at && args.at > 0 ? args.at : Date.now(),
        trigger: "manual",
        destinationRequested: "local", destinationActual: "local",
        driveStatus: "none", driveFileId: "", driveLink: "", driveError: "",
        folder: args.folder || settings.folder,
        rows: args.rows, blobs: args.blobs,
        sha256: "", blobKey: "", sizeBytes: args.sizeBytes,
        verified: false, note: args.note,
        trashed: false, manualEntry: true, mediaIncluded: 0,
        mediaUploaded: 0, backupVersion: 3, mediaBytes: 0,
        packageSha256: "", mediaPackageSha256: "", slimSnapshotSha256: "",
      };
      const history = [record, ...(await loadBackupHistory(ctx)).filter((r) => r.id !== record.id)];
      const capped = history.slice(0, MAX_BACKUP_HISTORY);
      if (history.length > MAX_BACKUP_HISTORY) {
        const gc = await gcBackupMedia(ctx, history.slice(MAX_BACKUP_HISTORY), capped).catch((e) => { console.warn("gcBackupMedia failed", e); return null; });
        if (!gc || gc.skipped) console.warn("gcBackupMedia skipped, retry next time");
      }
      await setState(ctx, "backup_history", JSON.stringify(capped));
      ctx.invalidateQueries();
      return { record };
      });
    },
  }),
  backup_record_update_note: defineAction({
    description: "修改一条备份记录的备注。",
    request: z.object({
      id: z.string().min(1).max(80),
      note: z.string().trim().min(1, "备注不能为空").max(300),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      return withBackupGcLock(ctx, async () => {
        const history = await loadBackupHistory(ctx);
        const record = history.find((r) => r.id === args.id);
        if (!record) throw new Error("备份记录不存在");
        record.note = args.note;
        await setState(ctx, "backup_history", JSON.stringify(history));
        ctx.invalidateQueries();
        return { ok: true as const };
      });
    },
  }),
  backup_record_trash: defineAction({
    description: "把一条备份记录移入回收站或从回收站恢复（文件保留，彻底删除才真删）。",
    request: z.object({ id: z.string().min(1).max(80), trashed: z.boolean() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      return withBackupGcLock(ctx, async () => {
      const history = await loadBackupHistory(ctx);
      const record = history.find((r) => r.id === args.id);
      if (!record) throw new Error("备份记录不存在");
      record.trashed = args.trashed;
      await setState(ctx, "backup_history", JSON.stringify(history));
      ctx.invalidateQueries();
      return { ok: true };
      });
    },
  }),
  backup_record_delete: defineAction({
    privileged: thumbPrivileged,
    description: "彻底删除一条备份记录（须在回收站且传 confirm=\"delete-backup\"）：记录移除，快照文件真删（仍被其它记录引用的文件保留）；清理未完成不报成功、记待重试。",
    request: z.object({
      id: z.string().min(1).max(80),
      confirm: z.literal("delete-backup"),
    }),
    response: z.object({ ok: z.literal(true), fileDeleted: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; fileDeleted: boolean }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      return withBackupGcLock(ctx, async () => {
      const history = await loadBackupHistory(ctx);
      const record = history.find((r) => r.id === args.id);
      if (!record) throw new Error("备份记录不存在");
      if (record.trashed !== true) {
        throw new Error("这条备份不在回收站，先移入回收站再彻底删除");
      }
      const rest = history.filter((r) => r.id !== args.id);
      let fileDeleted = false;
      if (record.blobKey && !rest.some((r) => r.blobKey === record.blobKey)) {
        // v4：删清单 + 引用计数 GC 独占媒体；v3：删单文件包
        const gc = await gcBackupMedia(ctx, [record], rest);
        if (gc.skipped) {
          throw new Error("记录未删：备份文件清理未完成（清单读取失败），已记入待重试，请稍后再删");
        }
        // v2.0.23 head 抛错不放行：核实不了文件是否删净时
        // 记录保留，请重试，不误报 fileDeleted。
        let head: Awaited<ReturnType<typeof ctx.blobs.head>>;
        try {
          head = await ctx.blobs.head(record.blobKey);
        } catch {
          throw new Error("记录未删：备份文件删除后核实失败，已记入待重试，请稍后再删");
        }
        if (head) throw new Error("记录未删：备份文件删除后仍在，请重试");
        fileDeleted = true;
      }
      await setState(ctx, "backup_history", JSON.stringify(rest));
      ctx.invalidateQueries();
      return { ok: true, fileDeleted };
      });
    },
  }),
};
