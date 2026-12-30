// Base64 编解码唯一出处：shared / thumbs / privileged 共用。
// v2.0.20 发布修：分享包（Cloudflare）无 Buffer 类型/运行时，
// 改用标准 btoa/atob 分块编解码，行为与原 Buffer 版一致，
// 解码先剥空白。

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function decodeBase64(b64: string): Uint8Array {
  // 与原 Buffer 版同等宽容：剥空白、URL-safe 字符还原、补齐填充
  let s = b64.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const rem = s.length % 4;
  if (rem) s += "=".repeat(4 - rem);
  const binary = atob(s);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
