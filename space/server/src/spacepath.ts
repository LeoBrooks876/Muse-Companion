// 特权路径校验（纯函数，无 SDK 依赖，可独立单测）：spaceDir 必须
// realpath 规范化后位于本空间目录（ts-spaces/<slug>）之下。符号链接、..、编码变体、
// Windows 分隔符都先统一处理再校验；越界直接拒绝，不静默兜底。
// 只有 privileged.ts 引用本文件，动作代码不引用。
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";

export function tsSpacesRoot(): string {
  return join(homedir(), "workspace", "ts-spaces");
}

function normalizeInput(p: string): string {
  let s = p.trim();
  // 编码变体（%2e%2e%2f 等）先解码再校验，解码失败按原样走后续拒绝
  try { s = decodeURIComponent(s); } catch { /* 保持原样 */ }
  // 两种分隔符统一成当前平台分隔符（Windows 上 / 也要切段校验）
  s = s.replace(/[\\/]/g, sep);
  return s;
}

export function isUnder(child: string, root: string): boolean {
  let c = resolve(child);
  let r = resolve(root);
  if (process.platform === "win32") { c = c.toLowerCase(); r = r.toLowerCase(); }
  return c === r || c.startsWith(r + sep);
}

// 校验并返回规范化后的 spaceDir；未提供时返回默认目录；
// 提供了但越界/不存在/含穿越段时抛错拒绝。
export function validateSpaceDir(
  slug: string, spaceDir?: string, rootOverride?: string,
): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    throw new Error("slug 格式不对");
  }
  const root = rootOverride ?? tsSpacesRoot();
  // 未提供 spaceDir 时默认目录同样走 realpath 强绑校验（防默认目录
  // 本身是指向外部的符号链接），不短路返回。
  const normalized = normalizeInput(spaceDir ?? join(root, slug));
  if (normalized.split(sep).includes("..")) {
    throw new Error("spaceDir 含路径穿越段，已拒绝");
  }
  let realRoot: string;
  let realDir: string;
  try {
    realRoot = realpathSync(root);
  } catch {
    throw new Error("ts-spaces 根目录不存在，已拒绝");
  }
  try {
    realDir = realpathSync(normalized);
  } catch {
    throw new Error("spaceDir 不存在或无法规范化，已拒绝");
  }
  // 强绑 slug：只允许本空间目录本身或其子目录（沙箱数据工作区在
  // 本空间 .space-build/ 之下）；根目录本身与同级其他空间一律拒绝。
  // expectedDir 不解析末段符号链接：默认目录本身若是指向外部的
  // 符号链接，realDir 落在 realRoot/<slug> 之外，必然被拒。
  const expectedDir = join(realRoot, slug);
  if (!isUnder(realDir, expectedDir)) {
    throw new Error("spaceDir 越界（不属于本空间目录），已拒绝");
  }
  return realDir;
}
