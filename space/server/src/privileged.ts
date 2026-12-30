import { definePrivilegedContracts, definePrivilegedHandlers, z } from "@hatch/space-sdk";
import { join, sep } from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { realpathSync, statSync } from "node:fs";
import { isUnder, validateSpaceDir } from "./spacepath";
import { escapeDriveQueryValue, isSafeBackupFileName } from "./driveguard";
import { decodeBase64, encodeBase64 } from "./base64";

// 本机特权处理：WebP 等非 JPEG 原图服务端纯 JS 解不了，交给本机
// GraphicsMagick 缩到目标宽转 JPEG。字节由动作传入；动作取不到字节时
// 传 slug+blobKey+sha256，本机按 blob 对象布局读文件（对象文件名是
// sha256(key)，objects/<前2位>/<sha256(key)>）并验内容哈希。
// 共享副本无本机处理时动作捕获失败、走客户端 canvas 兜底。

export const contracts = definePrivilegedContracts({
  makeThumbnail: {
    request: z.object({
      dataBase64: z.string().max(40_000_000).optional(),
      slug: z.string().max(80).optional(),
      spaceDir: z.string().max(500).optional(),
      blobKey: z.string().max(300).optional(),
      sha256: z.string().length(64).optional(),
      width: z.number().int().min(1).max(480),
    }),
    response: z.object({
      dataBase64: z.string(),
      byteLength: z.number(),
    }),
    timeoutMs: 60_000,
  },
  readBlobBytes: {
    request: z.object({
      slug: z.string().max(80),
      spaceDir: z.string().max(500).optional(),
      blobKey: z.string().max(300),
      sha256: z.string().length(64),
      offset: z.number().int().min(0).default(0),
      length: z.number().int().min(1).max(4_000_000).default(4_000_000),
    }),
    response: z.object({
      dataBase64: z.string(),
      byteLength: z.number(),
    }),
    timeoutMs: 60_000,
  },
  // v1.9.1 内置角色三视图兜底读取：Agent 直接调后端实例化未传图时，
  // 服务端按白名单 cardId 安全读取内置 ref.jpg（防穿越/符号链接越界）。
  readBuiltinCardRef: {
    request: z.object({
      slug: z.string().max(80),
      spaceDir: z.string().max(500).optional(),
      cardId: z.string().max(80),
    }),
    response: z.object({
      dataBase64: z.string(),
      byteLength: z.number(),
    }),
    timeoutMs: 30_000,
  },
  // 初始角色相册种子图读取：按白名单文件名安全读取
  // client/src/assets/album-seed/lin-zhiyao/lzy-NN.(webp|jpg)。
  readBuiltinSeedPhoto: {
    request: z.object({
      slug: z.string().max(80),
      spaceDir: z.string().max(500).optional(),
      file: z.string().max(40),
    }),
    response: z.object({
      dataBase64: z.string(),
      byteLength: z.number(),
    }),
    timeoutMs: 30_000,
  },
  // v1.9.3 预置 Edge 样音静态读取：按白名单 refId 安全读取
  // server/src/assets/voice-samples/<refId>.mp3（防穿越/符号链接越界）。
  // 字节不内嵌进服务端 bundle，避免冷启动包体积膨胀。
  readBuiltinVoiceSample: {
    request: z.object({
      slug: z.string().max(80),
      spaceDir: z.string().max(500).optional(),
      refId: z.string().max(80),
    }),
    response: z.object({
      dataBase64: z.string(),
      byteLength: z.number(),
    }),
    timeoutMs: 30_000,
  },
  // Drive 备份：查连接状态 / 把已验哈希的备份包 blob 上传到用户 Drive
  // 指定文件夹（不存在则建）。只走官方连接器 CLI，不碰任何凭据。
  driveBackup: {
    request: z.object({
      op: z.enum(["status", "upload"]),
      slug: z.string().max(80),
      spaceDir: z.string().max(500).optional(),
      blobKey: z.string().max(300).optional(),
      sha256: z.string().length(64).optional(),
      fileName: z.string().max(160).optional(),
      folderName: z.string().max(160).optional(),
      // v1.9.0 Drive 增量：内容寻址媒体清单，先同步 media/ 子目录
      // （已存在 <sha256>.bin 跳过），全部同步完再上传清单 json。
      mediaItems: z.array(z.object({
        blobKey: z.string().max(300),
        sha256: z.string().length(64),
        fileName: z.string().max(80),
      })).max(5000).optional(),
    }),
    response: z.object({
      connected: z.boolean(),
      connectUrl: z.string(),
      fileId: z.string(),
      webViewLink: z.string(),
      folderId: z.string(),
      error: z.string(),
      mediaUploaded: z.number().default(0),
      mediaSkipped: z.number().default(0),
    }),
    timeoutMs: 300_000,
  },
});


// 正式空间根 + 运行时 spaceDir（沙箱回溯空间根），都强绑本空间
function resolveSpaceRoots(slug: string, spaceDir?: string): Set<string> {
  const roots = new Set<string>();
  roots.add(validateSpaceDir(slug));
  if (spaceDir) {
    const dir = validateSpaceDir(slug, spaceDir);
    const marker = `${sep}.space-build${sep}`;
    const idx = dir.indexOf(marker);
    roots.add(idx >= 0 ? dir.slice(0, idx) : dir);
  }
  return roots;
}

async function blobCandidates(
  slug: string, blobKey: string, sha256: string, spaceDir?: string,
): Promise<{ base: string; candidates: string[] }> {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug) || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error("slug/sha256 格式不对");
  }
  const base = validateSpaceDir(slug, spaceDir);
  const keyDigest = await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(blobKey),
  );
  const keyHash = [...new Uint8Array(keyDigest)]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  const rel = join("blobs", "objects", keyHash.slice(0, 2), keyHash);
  const candidates = [join(base, rel)];
  try {
    const glob = new Bun.Glob(join(".space-build", "data-workspaces", "*", rel));
    for await (const found of glob.scan({ cwd: base })) {
      candidates.push(join(base, found));
    }
  } catch { /* 无沙箱目录则只试正式路径 */ }
  return { base, candidates };
}

// 分片读（v2.0.21 恢复多候选容错）：候选文件先验全文件哈希，
// 不符继续试后续候选（正式目录 → .space-build/data-workspaces/*）；
// 验过的路径按 slug+key+sha 缓存，后续分片不重读全文件。
// v2.0.22 缓存带 mtime/size 并 stat 核验，offset=0 强制重验
// 哈希：同 key 文件被覆写/损坏后不再永久丧失回退其它候选。
const verifiedBlobPaths = new Map<string,
  { path: string; mtimeMs: number; size: number }>();
async function readBlobSlice(
  slug: string, blobKey: string, sha256: string,
  offset: number, length: number, spaceDir?: string,
): Promise<{ slice: Uint8Array; total: number }> {
  const { base, candidates } = await blobCandidates(slug, blobKey, sha256, spaceDir);
  const cacheKey = `${slug}\n${blobKey}\n${sha256}`;
  const cachedEntry = verifiedBlobPaths.get(cacheKey);
  const cached = cachedEntry?.path;
  const ordered = cached && candidates.includes(cached)
    ? [cached, ...candidates.filter((c) => c !== cached)]
    : candidates;
  let lastError: unknown = null;
  for (const path of ordered) {
    try {
      const real = realpathSync(path);
      if (!isUnder(real, base)) continue;
      const file = Bun.file(real);
      // 缓存命中也须 stat 未变且非首片才免验哈希
      let cacheFresh = false;
      if (path === cached && cachedEntry && offset > 0) {
        const st = statSync(real);
        cacheFresh = st.mtimeMs === cachedEntry.mtimeMs
          && st.size === cachedEntry.size;
      }
      if (!cacheFresh) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const view = bytes.buffer.slice(
          bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        const digest = await crypto.subtle.digest("SHA-256", view as ArrayBuffer);
        const hex = [...new Uint8Array(digest)]
          .map((b) => b.toString(16).padStart(2, "0")).join("");
        if (hex !== sha256) {
          lastError = new Error("本机 blob 文件哈希与记录不一致");
          continue;
        }
        if (verifiedBlobPaths.size > 512) verifiedBlobPaths.clear();
        const st = statSync(real);
        verifiedBlobPaths.set(cacheKey,
          { path, mtimeMs: st.mtimeMs, size: st.size });
        return {
          slice: bytes.slice(offset, offset + length), total: bytes.length,
        };
      }
      const slice = new Uint8Array(
        await file.slice(offset, offset + length).arrayBuffer());
      return { slice, total: file.size };
    } catch (e) { lastError = e; }
  }
  verifiedBlobPaths.delete(cacheKey);
  throw lastError instanceof Error ? lastError : new Error("blob 文件不存在");
}

async function readBlobFile(
  slug: string, blobKey: string, sha256: string, spaceDir?: string,
): Promise<Uint8Array> {
  const { base, candidates } = await blobCandidates(slug, blobKey, sha256, spaceDir);
  let bytes: Uint8Array | null = null;
  // 逐个候选验哈希再接受（v1.6.2）：第一个候选哈希不对不早退，
  // 继续试沙箱等其它候选，全部不对才报错。
  let lastError: unknown = null;
  for (const path of candidates) {
    try {
      const real = realpathSync(path);
      if (!isUnder(real, base)) continue;
      const candidate = new Uint8Array(await Bun.file(real).arrayBuffer());
      const view = candidate.buffer.slice(
        candidate.byteOffset, candidate.byteOffset + candidate.byteLength);
      const digest = await crypto.subtle.digest("SHA-256", view as ArrayBuffer);
      const hex = [...new Uint8Array(digest)]
        .map((b) => b.toString(16).padStart(2, "0")).join("");
      if (hex !== sha256) {
        lastError = new Error("本机 blob 文件哈希与记录不一致");
        continue;
      }
      bytes = candidate;
      break;
    } catch (e) { lastError = e; }
  }
  if (!bytes) throw lastError instanceof Error ? lastError : new Error("blob 文件不存在");
  return bytes;
}

export const handlers = definePrivilegedHandlers(contracts, {
  async readBlobBytes(args) {
    const { slice, total } = await readBlobSlice(
      args.slug, args.blobKey, args.sha256, args.offset, args.length, args.spaceDir);
    return { dataBase64: encodeBase64(slice), byteLength: total };
  },
  async makeThumbnail(args) {
    let bytes: Uint8Array;
    if (args.dataBase64) {
      bytes = decodeBase64(args.dataBase64);
    } else if (args.slug && args.blobKey && args.sha256) {
      bytes = await readBlobFile(args.slug, args.blobKey, args.sha256, args.spaceDir);
    } else {
      throw new Error("makeThumbnail 需要 dataBase64 或 slug+blobKey+sha256");
    }
    const proc = Bun.spawn(
      ["gm", "convert", "-", "-resize", `${args.width}x>`, "-quality", "82", "jpg:-"],
      { stdin: "pipe", stdout: "pipe", stderr: "pipe" },
    );
    proc.stdin.write(bytes);
    await proc.stdin.end();
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).arrayBuffer(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code !== 0 || out.byteLength === 0) {
      throw new Error(`gm convert 失败（exit ${code}）：${err.slice(0, 200)}`);
    }
    const thumb = new Uint8Array(out);
    return { dataBase64: encodeBase64(thumb), byteLength: thumb.length };
  },
  async readBuiltinCardRef(args) {
    if (!/^card_[fm]_\d{3}_[a-z][a-z_]*$/.test(args.cardId)) {
      throw new Error("cardId 格式不对，已拒绝读取内置参考图");
    }
    const roots = resolveSpaceRoots(args.slug, args.spaceDir);
    let lastError: unknown = null;
    for (const root of roots) {
      const candidates = [
        join(root, "client", "src", "assets", "card-refs", `${args.cardId}.jpg`),
      ];
      // 构建产物哈希名兜底：.space-build/assets/<cardId>-<hash>.jpg
      try {
        const glob = new Bun.Glob(join(".space-build", "assets", `${args.cardId}-*.jpg`));
        for await (const found of glob.scan({ cwd: root })) {
          candidates.push(join(root, found));
        }
      } catch { /* 无构建目录只试源文件 */ }
      for (const path of candidates) {
        try {
          const real = realpathSync(path);
          if (!isUnder(real, root)) continue;
          const bytes = new Uint8Array(await Bun.file(real).arrayBuffer());
          if (bytes.length === 0 || bytes.length > 1_000_000) continue;
          if (bytes[0] !== 0xff || bytes[1] !== 0xd8) continue; // JPEG 魔数
          return { dataBase64: encodeBase64(bytes), byteLength: bytes.length };
        } catch (e) { lastError = e; }
      }
    }
    throw lastError instanceof Error
      ? lastError : new Error("内置参考图文件不存在");
  },
  async readBuiltinSeedPhoto(args) {
    // 白名单：林知遥初始相册 lzy-NN / 何佳雯海边补图 hjw-NN
    const seedDir = /^lzy-\d{2}\.(webp|jpg)$/.test(args.file)
      ? "lin-zhiyao"
      : /^hjw-\d{2}\.webp$/.test(args.file) ? "he-jiawen" : null;
    if (!seedDir) {
      throw new Error("file 格式不对，已拒绝读取相册种子图");
    }
    const roots = resolveSpaceRoots(args.slug, args.spaceDir);
    let lastError: unknown = null;
    for (const root of roots) {
      const candidates = [
        join(root, "client", "src", "assets", "album-seed", seedDir, args.file),
      ];
      try {
        const stem = args.file.replace(/\.(webp|jpg)$/, "");
        const glob = new Bun.Glob(join(".space-build", "assets", `${stem}-*.@(webp|jpg)`));
        for await (const found of glob.scan({ cwd: root })) {
          candidates.push(join(root, found));
        }
      } catch { /* 无构建目录只试源文件 */ }
      for (const path of candidates) {
        try {
          const real = realpathSync(path);
          if (!isUnder(real, root)) continue;
          const bytes = new Uint8Array(await Bun.file(real).arrayBuffer());
          if (bytes.length === 0 || bytes.length > 1_000_000) continue;
          const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
          const isWebp = bytes.length > 12
            && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF"
            && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
          if (!isJpeg && !isWebp) continue;
          return { dataBase64: encodeBase64(bytes), byteLength: bytes.length };
        } catch (e) { lastError = e; }
      }
    }
    throw lastError instanceof Error
      ? lastError : new Error("相册种子图文件不存在");
  },
  async readBuiltinVoiceSample(args) {
    const allowed = new Set([
      "zh-CN-XiaoxiaoNeural", "zh-CN-XiaoyiNeural", "zh-CN-XiaoxuanNeural",
      "zh-CN-XiaobeiNeural", "zh-CN-XiaoniNeural", "zh-TW-HsiaoChenNeural",
      "zh-CN-YunxiNeural", "zh-CN-YunjianNeural", "zh-CN-YunyangNeural",
      "zh-CN-YunxiaNeural", "zh-TW-YunJheNeural", "zh-HK-WanLungNeural",
    ]);
    if (!allowed.has(args.refId)) {
      throw new Error("refId 不在预置样音白名单，已拒绝读取");
    }
    const roots = resolveSpaceRoots(args.slug, args.spaceDir);
    let lastError: unknown = null;
    for (const root of roots) {
      const path = join(root, "server", "src", "assets", "voice-samples",
        `${args.refId}.mp3`);
      try {
        const real = realpathSync(path);
        if (!isUnder(real, root)) continue;
        const bytes = new Uint8Array(await Bun.file(real).arrayBuffer());
        if (bytes.length < 1000 || bytes.length > 60_000) continue;
        const isMp3 = (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33)
          || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0);
        if (!isMp3) continue;
        return { dataBase64: encodeBase64(bytes), byteLength: bytes.length };
      } catch (e) { lastError = e; }
    }
    throw lastError instanceof Error
      ? lastError : new Error("预置样音文件不存在");
  },
  async driveBackup(args) {
    const startedAt = Date.now();
    const empty = { connected: false, connectUrl: "", fileId: "", webViewLink: "", folderId: "", error: "", mediaUploaded: 0, mediaSkipped: 0 };
    const cli = "/opt/hatch/bin/hatch_gws_cli";
    const run = async (argv: string[]) => {
      const proc = Bun.spawn([cli, ...argv], { stdout: "pipe", stderr: "pipe" });
      const [out, err, code] = await Promise.all([
        new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited,
      ]);
      let json: Record<string, unknown> = {};
      try { json = JSON.parse(out) as Record<string, unknown>; } catch { /* 非 JSON 输出 */ }
      return { json, out, err, code };
    };
    const status = await run(["drive", "status"]);
    const connected = status.json.status === "connected" || status.json.connected === true;
    if (!connected) {
      return { ...empty, connectUrl: String(status.json.connect_url ?? ""),
        error: "Google Drive 未连接" };
    }
    if (args.op === "status") return { ...empty, connected: true };
    if (!args.blobKey || !args.sha256 || !args.fileName) {
      return { ...empty, connected: true, error: "上传缺备份包参数" };
    }
    // 文件名强校验（v1.4.3 P1-1）：拒绝 . / .. / 前导 . / 路径分隔符 /
    // 非 .json 后缀，不做宽松替换掩盖非法输入。
    if (!isSafeBackupFileName(args.fileName)) {
      return { ...empty, connected: true, error: "备份文件名格式不合法，已拒绝上传" };
    }
    const safeName = args.fileName;
    // 备份包字节本机读回并验哈希（readBlobFile 内含），写到系统临时
    // 目录的唯一子目录再上传（正式空间目录只读，写空间内会 EROFS），
    // 上传结束（成功/失败/提前返回）整目录清理。
    const bytes = await readBlobFile(args.slug, args.blobKey, args.sha256, args.spaceDir);
    const dir = mkdtempSync(join(tmpdir(), "companion-drive-export-"));
    // 并发上传用唯一临时名，防同名互相覆盖（v1.6.2）
    const path = join(dir,
      `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${safeName}`);
    if (!path.startsWith(dir + sep)) {
      rmSync(dir, { recursive: true, force: true });
      return { ...empty, connected: true, error: "备份文件名格式不合法，已拒绝上传" };
    }
    writeFileSync(path, bytes);
    try {
      let folderId = "";
      const folderName = (args.folderName ?? "").trim();
      if (folderName) {
        // Drive q 转义顺序：先反斜杠、再单引号（v1.4.3 P1-1）
        const escapedFolder = escapeDriveQueryValue(folderName);
        const q = `name = '${escapedFolder}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
        const list = await run(["drive", "files", "list", "--params",
          JSON.stringify({ q, pageSize: 5, fields: "files(id,name)" })]);
        // list 失败不建文件夹，防重复目录（v1.6.2）
        if (list.code !== 0) {
          return { ...empty, connected: true,
            error: `Drive 文件夹查询失败：${(list.err || list.out).slice(0, 160)}` };
        }
        const files = (list.json.files ?? []) as { id?: string }[];
        folderId = files[0]?.id ?? "";
        if (!folderId) {
          const created = await run(["drive", "files", "create",
            "--params", JSON.stringify({ ignoreDefaultVisibility: true }),
            "--json", JSON.stringify({ name: folderName,
              mimeType: "application/vnd.google-apps.folder", parents: ["root"] })]);
          folderId = String(created.json.id ?? "");
          if (!folderId) return { ...empty, connected: true,
            error: `Drive 文件夹创建失败：${(created.err || created.out).slice(0, 160)}` };
        }
      }
      // v1.9.0：先增量同步 media/ 子目录，全部媒体就位再上传清单
      let mediaUploaded = 0;
      let mediaSkipped = 0;
      const mediaItems = args.mediaItems ?? [];
      if (mediaItems.length > 0) {
        if (!folderId) {
          return { ...empty, connected: true,
            error: "Drive 媒体增量上传需要备份文件夹，未同步媒体与清单" };
        }
        for (const item of mediaItems) {
          if (!isSafeBackupFileName(item.fileName)
            || item.fileName !== `${item.sha256}.bin`
            || item.blobKey !== `backups/media/${item.sha256}`) {
            return { ...empty, connected: true, folderId,
              error: "Drive 媒体文件名不合法，已拒绝上传" };
          }
        }
        const findFolder = async (name: string, parent: string) => {
          const q = `name = '${escapeDriveQueryValue(name)}' and mimeType = 'application/vnd.google-apps.folder' and '${parent}' in parents and trashed = false`;
          const list = await run(["drive", "files", "list", "--params",
            JSON.stringify({ q, pageSize: 5, fields: "files(id,name)" })]);
          if (list.code !== 0) return null;
          const files = (list.json.files ?? []) as { id?: string }[];
          return files[0]?.id ?? "";
        };
        let mediaFolderId = await findFolder("media", folderId);
        if (mediaFolderId === null) {
          return { ...empty, connected: true, folderId,
            error: "Drive media 子目录查询失败，未同步媒体与清单" };
        }
        if (!mediaFolderId) {
          const created = await run(["drive", "files", "create",
            "--params", JSON.stringify({ ignoreDefaultVisibility: true }),
            "--json", JSON.stringify({ name: "media",
              mimeType: "application/vnd.google-apps.folder",
              parents: [folderId] })]);
          mediaFolderId = String(created.json.id ?? "");
          if (!mediaFolderId) {
            return { ...empty, connected: true, folderId,
              error: `Drive media 子目录创建失败：${(created.err || created.out).slice(0, 160)}` };
          }
        }
        // 远端已有媒体名集合（分页拉齐）
        const remoteNames = new Set<string>();
        let pageToken = "";
        for (let page = 0; page < 50; page += 1) {
          const q = `'${mediaFolderId}' in parents and trashed = false`;
          const list = await run(["drive", "files", "list", "--params",
            JSON.stringify({ q, pageSize: 1000,
              fields: "nextPageToken,files(id,name)",
              ...(pageToken ? { pageToken } : {}) })]);
          if (list.code !== 0) {
            return { ...empty, connected: true, folderId,
              error: `Drive media 目录列举失败：${(list.err || list.out).slice(0, 160)}` };
          }
          const files = (list.json.files ?? []) as { name?: string }[];
          for (const f of files) if (f.name) remoteNames.add(f.name);
          pageToken = String(list.json.nextPageToken ?? "");
          if (!pageToken) break;
        }
        // 并发上传（4 路）：动作请求有 30 秒墙钟上限，73 个媒体
        // 逐个串行传必然超时；路数太高会撞连接器审批策略。已传
        // 成功的留在 media/，失败重跑只补缺的。
        const pending = mediaItems.filter((item) => {
          if (remoteNames.has(item.fileName)) {
            mediaSkipped += 1;
            return false;
          }
          return true;
        });
        let cursor = 0;
        let uploadError = "";
        const worker = async () => {
          while (!uploadError && cursor < pending.length) {
            // 动作请求 30 秒墙钟上限：留出清单上传与落记录的时间，
            // 到时停下报进度（已同步的保留），下次运行只补缺的。
            if (Date.now() - startedAt > 20_000) {
              uploadError = "Drive media/ 本次还没同步完，清单未上传，再运行一次继续同步";
              return;
            }
            const item = pending[cursor];
            cursor += 1;
            if (!item) break;
            try {
              const mediaBytes = await readBlobFile(
                args.slug, item.blobKey, item.sha256, args.spaceDir);
              const mediaPath = join(dir,
                `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${item.fileName}`);
              writeFileSync(mediaPath, mediaBytes);
              try {
                // 连接器审批偶发拒绝（policy decision）：退避重试，
                // 还不行才报失败，已同步的保留、下次只补缺的。
                let mFileId = "";
                let lastOut = "";
                for (let attempt = 0; attempt < 4 && !mFileId; attempt += 1) {
                  if (attempt > 0) {
                    await new Promise((r) => setTimeout(r, 800 * attempt));
                  }
                  const mUp = await run(["drive", "+upload", mediaPath,
                    "--parent", mediaFolderId, "--name", item.fileName]);
                  mFileId = String(mUp.json.id ?? mUp.json.fileId ?? "");
                  lastOut = mUp.err || mUp.out;
                }
                if (!mFileId) {
                  uploadError = `Drive 媒体 ${item.fileName} 上传失败：${lastOut.slice(0, 160)}，清单未上传`;
                  return;
                }
                mediaUploaded += 1;
                remoteNames.add(item.fileName);
              } finally {
                rmSync(mediaPath, { force: true });
              }
            } catch (e) {
              uploadError = `Drive 媒体 ${item.fileName} 上传失败：${e instanceof Error ? e.message : "未知错误"}，清单未上传`;
              return;
            }
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(4, pending.length) }, () => worker()));
        if (uploadError) {
          return { ...empty, connected: true, folderId,
            mediaUploaded, mediaSkipped, error: uploadError };
        }
      }
      let fileId = "";
      let lastOut = "";
      for (let attempt = 0; attempt < 4 && !fileId; attempt += 1) {
        if (attempt > 0) {
          await new Promise((r) => setTimeout(r, 800 * attempt));
        }
        const up = await run(["drive", "+upload", path,
          ...(folderId ? ["--parent", folderId] : []), "--name", safeName]);
        fileId = String(up.json.id ?? up.json.fileId ?? "");
        lastOut = up.err || up.out;
      }
      if (!fileId) return { ...empty, connected: true, folderId,
        mediaUploaded, mediaSkipped,
        error: `Drive 上传失败：${lastOut.slice(0, 200)}` };
      const meta = await run(["drive", "files", "get", "--params",
        JSON.stringify({ fileId, fields: "id,name,webViewLink,size" })]);
      return { connected: true, connectUrl: "", fileId,
        webViewLink: String(meta.json.webViewLink ?? ""), folderId, error: "",
        mediaUploaded, mediaSkipped };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
});
