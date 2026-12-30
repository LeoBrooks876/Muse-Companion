// 特权路径校验单测（v1.3.0）：直接测 space/server/src/spacepath.ts
// 纯函数。运行：bun scripts/test-privileged-path.ts
// 覆盖：正常路径放行、.. 穿越拒绝、符号链接越界拒绝、编码变体拒绝、
// Windows 分隔符处理、不存在路径拒绝、slug 格式拒绝。
import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateSpaceDir } from "../space/server/src/spacepath";
import { escapeDriveQueryValue, isSafeBackupFileName } from "../space/server/src/driveguard";

const root = mkdtempSync(join(tmpdir(), "ts-spaces-test-"));
const inside = join(root, "my-space");
mkdirSync(inside);
const outside = mkdtempSync(join(tmpdir(), "outside-"));
const linkType = process.platform === "win32" ? "junction" : "dir";
symlinkSync(outside, join(root, "link-out"), linkType);
mkdirSync(join(root, "other-space"));
symlinkSync(outside, join(root, "link-space"), linkType);

let passed = 0;
let failed = 0;
function expectOk(label: string, fn: () => string) {
  try {
    const r = fn();
    passed += 1;
    console.log(`PASS ${label} -> ${r}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${label}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
function expectReject(label: string, fn: () => string) {
  try {
    const r = fn();
    failed += 1;
    console.log(`FAIL ${label}: 未被拒绝 -> ${r}`);
  } catch (e) {
    passed += 1;
    console.log(`PASS ${label}: 已拒绝（${e instanceof Error ? e.message : String(e)}）`);
  }
}

expectOk("根目录内正常路径", () => validateSpaceDir("my-space", inside, root));
expectOk("未提供 spaceDir 用默认目录", () => validateSpaceDir("my-space", undefined, root));
expectReject(".. 穿越", () => validateSpaceDir("my-space", join(inside, "..", "..", "etc"), root));
expectReject("符号链接越界", () => validateSpaceDir("my-space", join(root, "link-out"), root));
expectReject("编码变体 %2e%2e%2f", () =>
  validateSpaceDir("my-space", `${root}%2f%2e%2e%2fetc`, root));
expectReject("根目录外绝对路径", () => validateSpaceDir("my-space", outside, root));
expectReject("不存在的路径", () => validateSpaceDir("my-space", join(root, "nope"), root));
expectReject("slug 格式不对", () => validateSpaceDir("../evil", inside, root));
// Windows 分隔符：统一处理后仍按越界拒绝（本机为 POSIX 时该路径不存在，同样拒绝）
expectReject("Windows 分隔符越界", () =>
  validateSpaceDir("my-space", `${root}\\..\\etc`, root));

expectReject("同级其他空间目录", () => validateSpaceDir("my-space", join(root, "other-space"), root));
expectReject("ts-spaces 根目录本身", () => validateSpaceDir("my-space", root, root));
expectReject("默认目录是外部符号链接", () => validateSpaceDir("link-space", undefined, root));

// Drive 文件名强校验与 q 转义（v1.4.3 P1-1）
for (const bad of ["..", ".", ".hidden.json", "a..b.json", "evil.sh", "a/b.json", "a\\b.json", ""]) {
  if (isSafeBackupFileName(bad)) { failed += 1; console.log(`FAIL 文件名应拒绝: ${bad}`); }
  else { passed += 1; console.log(`PASS 文件名已拒绝: ${bad || "(空)"}`); }
}
// v1.9.0 备份 v4：Drive media/ 内容寻址文件名 <sha256>.bin 正反例
const sha = "a".repeat(64);
for (const bad of [`${"a".repeat(63)}.bin`, `${"A".repeat(64)}.bin`,
  `${"g".repeat(64)}.bin`, `../${sha}.bin`, `media/${sha}.bin`, `${sha}.bin `]) {
  if (isSafeBackupFileName(bad)) { failed += 1; console.log(`FAIL .bin 文件名应拒绝: ${bad}`); }
  else { passed += 1; console.log(`PASS .bin 文件名已拒绝: ${bad}`); }
}
for (const good of ["backup-123.json", "a.b-c_d.json",
  "backup-1798225674774-ey9fnq.manifest.json", `${sha}.bin`]) {
  if (!isSafeBackupFileName(good)) { failed += 1; console.log(`FAIL 文件名应放行: ${good}`); }
  else { passed += 1; console.log(`PASS 文件名放行: ${good}`); }
}
const esc = escapeDriveQueryValue("a\\b'c");
if (esc === "a\\\\b\\'c") { passed += 1; console.log(`PASS Drive q 转义顺序: ${esc}`); }
else { failed += 1; console.log(`FAIL Drive q 转义: ${esc}`); }

console.log(`\n${passed} passed, ${failed} failed`);
rmSync(root, { recursive: true, force: true });
rmSync(outside, { recursive: true, force: true });
if (failed > 0) process.exit(1);
