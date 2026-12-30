// Drive 备份输入校验纯函数（v1.4.3 P1-1，v1.9.0 扩 .bin）：
// privileged.ts 与单测共用。文件名强校验：拒绝 . / .. / 前导 . /
// 路径分隔符；只放行合法 .json 清单或 ^[0-9a-f]{64}\.bin$
// 内容寻址媒体文件名，其它后缀一律拒绝。
export function isSafeBackupFileName(fileName: string): boolean {
  if (fileName.includes("..") || fileName.includes("/")
    || fileName.includes("\\")) {
    return false;
  }
  return /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(fileName)
    || /^[0-9a-f]{64}\.bin$/.test(fileName);
}
// Drive 搜索语法 q 转义：先反斜杠、再单引号，顺序不可换。
export function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}
