// 出游房间两端（主人观战 / 访客门户）共用：图片压缩、增量消息
// 合并、角色语音条。v2.0.9 主人发图入口与知遥语音条落地。

// v2.0.13 主人端当前房间持久化：房间号写 URL hash（&room=）+
// localStorage 兜底，页面被宿主重载/刷新后自动回到原房间，
// 不再跳回档案主页（此前房间号只存内存，重载即丢）。
const ROOM_KEY = "mp-visit-room";
export function storedVisitRoom(): string | null {
  const fromHash = window.location.hash.match(/room=([A-Za-z0-9_-]+)/)?.[1];
  if (fromHash) return fromHash;
  try { return localStorage.getItem(ROOM_KEY); } catch { return null; }
}
export function persistVisitRoom(roomId: string | null) {
  try {
    if (roomId) localStorage.setItem(ROOM_KEY, roomId);
    else localStorage.removeItem(ROOM_KEY);
  } catch { /* 隐私模式下只靠 hash */ }
  const base = window.location.hash.replace(/&?room=[A-Za-z0-9_-]+/, "");
  const next = roomId
    ? `${base || "#tab=visit"}&room=${roomId}`
    : (base || "#tab=visit");
  window.history.replaceState(null, "", next);
}
export type VisitMsg = {
  id: number; senderName: string; kind: string; text: string;
  imageUrl: string | null; thumbUrl: string | null;
  audioUrl?: string | null; voiceStatus?: string; voiceError?: string;
  createdAt: number;
};

// 图片自动压到长边 ≤1024px / ≤250KB JPEG（服务端再校验文件头与大小）
export async function compressVisitImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    // v2.0.13 先试 createImageBitmap（WebP/HEIC 等 Image 标签解不了
    // 的格式靠它），不行再退回 Image 标签。
    const bitmap = await createImageBitmap(file).catch(() => null);
    const img = bitmap ?? await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片读不出来，换一张试试"));
      el.src = url;
    });
    const scale = Math.min(1, 1024 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const g = canvas.getContext("2d");
    if (!g) throw new Error("图片处理失败");
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    bitmap?.close();
    // 压缩只为发得快，压不小也不拦（v2.0.13 发图大小不限）
    let base64 = "";
    for (const q of [0.82, 0.7, 0.55, 0.4]) {
      base64 = canvas.toDataURL("image/jpeg", q).split(",")[1] ?? "";
      if (base64.length * 0.75 <= 250_000) break;
    }
    if (!base64) throw new Error("图片处理失败，换一张试试");
    return base64;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// 增量合并：新消息追加，已有消息用新版替换（语音条生成完成后
// 同一条消息带 audioUrl 重拉，必须能覆盖旧版而不是被去重吞掉）。
export function mergeVisitMessages<T extends VisitMsg>(
  prev: T[], incoming: T[],
): T[] {
  if (incoming.length === 0) return prev;
  const byId = new Map(prev.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

// 轮询游标回退点：有语音生成中的消息时，下次轮询从它之前拉，
// 语音好了能把更新版带回来。v2.0.12 服务端超时自动补生成并
// 最多 3 次后标 failed，pending 不会永久挂着，故不再按消息
// 年龄截断（旧的卡死条补好后也能刷出来）。
export function fmtMsgTime(ms: number): string {
  if (!ms) return "";
  const d = new Date(ms); const now = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const sameDay = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? `${hh}:${mm}`
    : `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${hh}:${mm}`;
}
export function pendingVoiceIds(messages: VisitMsg[]): number[] {
  return messages.filter((m) => m.voiceStatus === "pending")
    .map((m) => m.id).slice(0, 50);
}

// 角色语音条：生成中/失败明说，可播时原生播放器（访客端无
// PlayerProvider 上下文，两端统一用 audio 元素最稳）。
export function VisitVoiceBar({ message, showError }: {
  message: VisitMsg; showError?: boolean;
}) {
  if (message.audioUrl) {
    return (
      <audio key={message.audioUrl} controls preload="none" src={message.audioUrl}
        aria-label={`播放${message.senderName}这条回复的语音`}
        className="mt-1.5 block h-10 w-full max-w-[280px]" />
    );
  }
  if (message.voiceStatus === "pending") {
    return (
      <p role="status" className="mt-1 text-xs text-[var(--dim)]">
        语音生成中…
      </p>
    );
  }
  if (message.voiceStatus === "failed") {
    return (
      <p role="status" className="mt-1 text-xs text-[var(--dim)]">
        语音没生成出来{showError && message.voiceError
          ? `（${message.voiceError}）` : ""}，文字照常看。
      </p>
    );
  }
  return null;
}
