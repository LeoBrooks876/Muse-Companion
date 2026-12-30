import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();
import { btnCompact, btnPrimary, chipReadonly, h3 } from "../ui";
import { ConfirmButton, errMsg } from "../edit-ui";
import { useToast } from "../toast";
import {
  compressVisitImage, fmtMsgTime, mergeVisitMessages, pendingVoiceIds, persistVisitRoom,
  storedVisitRoom, VisitVoiceBar,
} from "../visit-shared";
// 最近唤醒状态中文小字（服务端 wakeProbe）
function wakeProbeText(wp: {
  at: number; ok: boolean; error: string | null; skipped: string | null;
  repliedMessageId: number | null; dayCount: number;
} | null | undefined): string {
  if (!wp) return "";
  const when = wp.at ? fmtMsgTime(wp.at) : "";
  if (wp.repliedMessageId) return `最近唤醒 ${when}：已自动回复`;
  if (wp.ok) return `最近唤醒 ${when}：已叫醒角色，回复生成中（今日第 ${wp.dayCount} 次）`;
  if (wp.skipped === "cooldown_queued") return `最近唤醒 ${when}：冷却内已排队，到点自动补回`;
  if (wp.skipped === "retry_queued") return `最近唤醒 ${when}：生成失败，已排队自动重试`;
  if (wp.skipped === "cooldown") return `最近唤醒 ${when}：跳过（60 秒冷却内）`;
  if (wp.skipped === "daily_limit") return `最近唤醒 ${when}：跳过（已达每日上限）`;
  if (wp.skipped === "no_host") return `最近唤醒 ${when}：跳过（房间里没有东道主角色）`;
  if (wp.skipped) return `最近唤醒 ${when}：跳过（${wp.skipped}）`;
  if (wp.error) return `最近唤醒 ${when}：失败（${wp.error}）`;
  return `最近唤醒 ${when}：未成功`;
}
// v2.0.12 轮次上限取消：只计数显示，不拦截
const countLabel = (count: number) => `已聊 ${count} 条`;
const AUTO_STATE_LABEL: Record<string, string> = {
  pending_enter: "等待进房", polling: "自动互动中", replied: "已回复",
  stopped: "已停止", idle: "待命", visiting: "串门中", closed: "已结束",
  entered: "已进房", off: "未开启",
  error: "出错待重试", waiting: "等待中",
};
const autoStateLabel = (v: string) => AUTO_STATE_LABEL[v] ?? "自动互动中";

// 最近消息预览防御式读取（服务端字段落地前后都兼容）
function roomPreview(r: object): string {
  const rec: Record<string, unknown> = Object.fromEntries(Object.entries(r));
  for (const key of ["lastMessageText", "lastMessagePreview", "lastMessage", "recentMessageText", "preview"]) {
    const v = rec[key];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (v && typeof v === "object") {
      const t = Object.fromEntries(Object.entries(v)).text;
      if (typeof t === "string" && t.trim()) return t.trim();
    }
  }
  return "";
}


// 正在串门：活跃房间卡片 + 2–3 秒游标增量对话流（sinceId 追加不重绘）+
// 主人插话/代角色发言 + 收藏照片 + 一键叫回家。
export default function VisitWatch() {
  const queryClient = useQueryClient();
  const toast = useToast();
  // v2.0.13 房间号从 hash/localStorage 恢复，重载后回原房间
  const [roomId, setRoomId] = useState<string | null>(() => storedVisitRoom());
  const sinceIdRef = useRef(0);
  const [messages, setMessages] = useState<
    { id: number; senderName: string; kind: string; text: string; remoteId?: string;
      imageUrl: string | null; thumbUrl: string | null;
      audioUrl: string | null; voiceStatus: string; voiceError: string;
      createdAt: number }[]>([]);
  const [draft, setDraft] = useState("");
  const [pendingImg, setPendingImg] = useState<string | null>(null);
  const [imgError, setImgError] = useState("");
  const pendingIdsRef = useRef<number[]>([]);
  const [asChar, setAsChar] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["visit-rooms"] });
    void queryClient.invalidateQueries({ queryKey: ["visit-room-detail", roomId] });
  };
  const openRoom = (id: string) => {
    queryClient.removeQueries({ queryKey: ["visit-room-detail"] });
    setRoomId(id); setMessages([]); sinceIdRef.current = 0;
    pendingIdsRef.current = []; setPendingImg(null);
    stickRef.current = true; setRenaming(false);
    persistVisitRoom(id);
  };

  const rooms = useQuery({
    queryKey: ["visit-rooms"], refetchInterval: 5000,
    queryFn: () => api.visit_room_list({}),
  });
  const detail = useQuery({
    queryKey: ["visit-room-detail", roomId],
    enabled: !!roomId, refetchInterval: 2500,
    queryFn: () => api.visit_room_detail({
      roomId: roomId ?? "",
      sinceId: sinceIdRef.current, refreshIds: pendingIdsRef.current,
      limit: 100 }),
    placeholderData: (previousData) => previousData,
  });
  useEffect(() => {
    if (detail.isPlaceholderData || !detail.data || detail.data.room.roomId !== roomId) return;
    if (detail.data.messages.length === 0) return;
    setMessages((prev) => mergeVisitMessages(prev, detail.data.messages));
    sinceIdRef.current = Math.max(sinceIdRef.current, detail.data.nextSinceId);
  }, [detail.data, roomId, detail.isPlaceholderData]);
  useEffect(() => {
    // 恢复的房间已被删（或换了库）就清掉持久化，不卡在不存在的房间
    if (!rooms.data || !roomId) return;
    if (!rooms.data.rooms.some((r) => r.roomId === roomId)) {
      setRoomId(null); setMessages([]); sinceIdRef.current = 0;
      persistVisitRoom(null);
    }
  }, [rooms.data, roomId]);
  useEffect(() => {
    pendingIdsRef.current = pendingVoiceIds(messages);
  }, [messages]);
  useEffect(() => {
    // 增量追加保留滚动位置：只有原本贴着底部时才跟随新消息
    if (stickRef.current) bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const post = useMutation({
    mutationFn: (args: { imageBase64?: string }) =>
      api.visit_owner_post({
        roomId: roomId ?? "", text: draft.trim(),
        imageBase64: args.imageBase64,
        asCharacterId: asChar || undefined }),
    onSuccess: () => { setDraft(""); setPendingImg(null); invalidate(); },
    onError: (e) => toast.error(errMsg(e, "发送失败")),
  });
  const collect = useMutation({
    mutationFn: (messageId: number) => api.visit_photo_collect({ messageId }),
    onSuccess: () => { toast.success("已收藏进相册"); invalidate(); },
    onError: (e) => toast.error(errMsg(e, "收藏失败")),
  });
  const toggleAuto = useMutation({
    mutationFn: (on: boolean) => api.visit_auto_update({
      roomId: roomId ?? "", autoEnabled: on }),
    onSuccess: (_r, on) => {
      toast.success(on ? "全自动已开，后台自动巡检会进房回复同步" : "全自动已关");
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e, "开关失败")),
  });
  const goHome = useMutation({
    mutationFn: () => api.visit_return({
      roomId: roomId ?? "",
      collectMessageIds: messages.filter((m) => m.imageUrl).map((m) => m.id).slice(-20),
    }),
    onSuccess: (r) => {
      toast.success(`已叫回家，写入 ${r.memoryCount} 条社交记忆，收藏 ${r.collected} 张照片`);
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e, "叫回家失败")),
  });

  const deleteRoom = useMutation({
    mutationFn: (id: string) => api.visit_room_delete({
      roomId: id, confirm: "delete-room" }),
    onSuccess: (r, id) => {
      toast.success(`房间已删除：消息 ${r.deletedMessages} 条、参与者 ${r.deletedParticipants} 人、通行证 ${r.deletedPasses} 张；已收藏照片与社交记忆保留`);
      if (roomId === id) {
        setRoomId(null); setMessages([]); sinceIdRef.current = 0;
        persistVisitRoom(null);
        queryClient.removeQueries({ queryKey: ["visit-room-detail"] });
      }
      void queryClient.invalidateQueries({ queryKey: ["visit-rooms"] });
      void queryClient.invalidateQueries({ queryKey: ["visit-passes"] });
    },
    onError: (e) => toast.error(errMsg(e, "删除房间失败")),
  });
  const room = detail.data?.room;
  const renameRoom = useMutation({
    mutationFn: (title: string) => api.visit_room_update({
      roomId: roomId ?? "", title }),
    onSuccess: () => { setRenaming(false); toast.success("房间名已改，访客端会同步显示"); invalidate(); },
    onError: (e) => toast.error(errMsg(e, "改名失败")),
  });
  const active = (rooms.data?.rooms ?? []).filter((r) => r.status !== "closed");
  const closed = (rooms.data?.rooms ?? []).filter((r) => r.status === "closed");
  const hostChars = (detail.data?.participants ?? [])
    .filter((p) => p.roleKind === "host_char" && p.status === "joined");

  return (
    <div className="space-y-4">
      <section aria-label="活跃房间">
        <h3 className={h3}>正在串门的房间</h3>
        {rooms.isPending && <p className="mt-2 text-sm text-[var(--dim)]">加载中…</p>}
        {active.length === 0 && !rooms.isPending && (
          <p className="mt-2 text-sm text-[var(--dim)]">
            还没有活跃房间。去「请朋友来（迎客）」发一张通行证，或去「去朋友家（出访）」选角色出发。
          </p>
        )}
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {active.map((r) => (
            <div key={r.roomId}
              className={`rounded-2xl bg-[var(--surface)] p-4 text-left shadow-[var(--shadow-card)] ${roomId === r.roomId ? "ring-2 ring-[var(--accent)]/60" : ""}`}>
              <button type="button" className="block w-full text-left"
                onClick={() => openRoom(r.roomId)}>
              <p className="font-medium">{r.title || "串门房间"}</p>
              <p className="mt-1 flex flex-wrap gap-1 text-xs text-[var(--dim)]">
                <span className={chipReadonly}>{r.mode === "host" ? "迎客" : "出访"}</span>
                {r.venueName && <span className={chipReadonly}>{r.venueName}</span>}
                {r.sceneName && <span className={chipReadonly}>{r.sceneName}</span>}
                <span className={chipReadonly}>在场 {r.joinedCount} 人</span>
                <span className={chipReadonly}>{countLabel(r.roundMsgCount)}</span>
                {r.mode === "explore" && (
                  <span className={chipReadonly}>
                    {r.autoEnabled ? `全自动·${autoStateLabel(r.autoState)}` : "全自动关"}
                  </span>)}
              </p>
              {(roomPreview(r) || (roomId === r.roomId && messages.length > 0) || r.lastMessageAt) && (
                <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[var(--dim)]">
                  {roomPreview(r)
                    || (roomId === r.roomId && messages.length > 0
                      ? `${messages[messages.length - 1]?.senderName}：${messages[messages.length - 1]?.text || "（照片）"}`
                      : "点开看最近消息")}
                  {r.lastMessageAt ? ` · ${fmtMsgTime(r.lastMessageAt)}` : ""}
                </p>
              )}
              </button>
              <p className="mt-2 flex justify-end">
                <ConfirmButton label="删除房间"
                  confirmLabel="确认删除？消息与通行证一并删，不可恢复"
                  disabled={deleteRoom.isPending}
                  onConfirm={() => deleteRoom.mutate(r.roomId)} />
              </p>
            </div>
          ))}
        </div>
        {closed.length > 0 && (
          <>
            <p className="mt-3 text-xs text-[var(--dim)]">
              已结束 {closed.length} 个房间（社交记忆已写入档案，删除房间不删记忆与已收藏照片）
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {closed.map((r) => (
                <div key={r.roomId}
                  className="rounded-2xl bg-[var(--surface)] p-4 text-left opacity-80 shadow-[var(--shadow-card)]">
                  <button type="button" className="block w-full text-left"
                    onClick={() => openRoom(r.roomId)}>
                    <p className="font-medium">{r.title || "串门房间"}</p>
                    <p className="mt-1 flex flex-wrap gap-1 text-xs text-[var(--dim)]">
                      <span className={chipReadonly}>{r.mode === "host" ? "迎客" : "出访"}</span>
                      <span className={chipReadonly}>已结束</span>
                      <span className={chipReadonly}>{countLabel(r.roundMsgCount)}</span>
                    </p>
                  </button>
                  <p className="mt-2 flex justify-end">
                    <ConfirmButton label="删除房间"
                      confirmLabel="确认删除？消息与通行证一并删，不可恢复"
                      disabled={deleteRoom.isPending}
                      onConfirm={() => deleteRoom.mutate(r.roomId)} />
                  </p>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
      {roomId && room && (
        <section aria-label="正在串门对话" className="rounded-2xl bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]">
          <header className="flex flex-wrap items-center gap-2">
            <h3 className={h3}>{room.title || "串门房间"}</h3>
            <span className={chipReadonly}>
              {(detail.data?.participants ?? [])
                .filter((p) => p.status === "joined")
                .map((p) => p.displayName).join("、") || "暂无在场"}
            </span>
            {renaming ? (
              <span className="flex flex-wrap items-center gap-1.5">
                <input {...FIELDS.visit_room_update.title} aria-label="房间名称" value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-sm" />
                <button type="button" className={btnCompact} disabled={renameRoom.isPending || !titleDraft.trim()}
                  onClick={() => renameRoom.mutate(titleDraft.trim())}>保存房间名</button>
                <button type="button" className={btnCompact}
                  onClick={() => setRenaming(false)}>取消</button>
              </span>
            ) : (
              <button type="button" className={btnCompact}
                onClick={() => { setTitleDraft(room.title || ""); setRenaming(true); }}>
                改房间名
              </button>
            )}
            <span className={chipReadonly}>{countLabel(room.roundMsgCount)}</span>
            {room.mode === "explore" && (
              <button type="button" className={btnCompact}
                disabled={toggleAuto.isPending}
                onClick={() => toggleAuto.mutate(!room.autoEnabled)}>
                {room.autoEnabled ? `全自动开·${autoStateLabel(room.autoState)}（点关）` : "全自动关（点开）"}
              </button>)}
            <span className="ml-auto flex flex-wrap gap-2">
              {room.status !== "closed" && (
              <ConfirmButton label="叫回家" confirmLabel="确认叫回家？"
                disabled={goHome.isPending}
                onConfirm={() => goHome.mutate()} />)}
              <ConfirmButton label="删除房间"
                confirmLabel="确认删除？消息与通行证一并删，不可恢复"
                disabled={deleteRoom.isPending}
                onConfirm={() => deleteRoom.mutate(room.roomId)} />
            </span>
          </header>
          <div ref={scrollRef} className="mt-3 max-h-[50vh] space-y-3 overflow-y-auto pr-1"
            onScroll={(e) => {
              const el = e.currentTarget;
              stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            }}>
            {messages.map((m) => (
              <div key={m.id} className={m.kind === "system" || m.kind === "leave"
                ? "text-center text-xs text-[var(--dim)]" : ""}>
                {m.kind === "system" || m.kind === "leave" ? <>{m.text}{m.createdAt ? <span className="ml-2">{fmtMsgTime(m.createdAt)}</span> : null}</> : (
                  <>
                    <p className="text-xs font-medium text-[var(--dim)]">{m.senderName}{m.remoteId ? <span className="ml-2 font-normal">· 已同步</span> : null}{m.createdAt ? <span className="ml-2 font-normal">{fmtMsgTime(m.createdAt)}</span> : null}</p>
                    {m.text && <p className="mt-0.5 whitespace-pre-wrap text-sm">{m.text}</p>}
                    {(m.thumbUrl || m.imageUrl) && (
                      <span className="mt-1 block">
                        <img src={m.thumbUrl ?? m.imageUrl ?? ""}
                          alt={`${m.senderName}发的照片`}
                          className="max-w-[260px] rounded-xl" />
                        <button type="button" className={`${btnCompact} mt-1`}
                          disabled={collect.isPending}
                          onClick={() => collect.mutate(m.id)}>收藏进相册</button>
                      </span>
                    )}
                    <VisitVoiceBar message={m} showError />
                  </>
                )}
              </div>
            ))}
            <div ref={bottomRef} />
          </div>
          {imgError && (
            <p role="alert" className="mt-2 text-sm" style={{ color: "var(--bad)" }}>{imgError}</p>
          )}
          {pendingImg && (
            <div className="mt-3 flex flex-wrap items-center gap-3" role="status">
              <img src={`data:image/jpeg;base64,${pendingImg}`} alt="待发送图片预览"
                className="h-16 w-16 rounded-xl object-cover" />
              <span className="text-sm text-[var(--dim)]">
                确认发送这张图？{draft.trim() ? "输入框里的文字会作配文一起发。" : "也可以先在输入框写一句配文。"}
              </span>
              <button type="button" className={btnPrimary} disabled={post.isPending}
                onClick={() => post.mutate({ imageBase64: pendingImg })}>
                发送图片
              </button>
              <button type="button" className={btnCompact}
                onClick={() => setPendingImg(null)}>取消</button>
            </div>
          )}
          {room.status === "closed" ? (
            <p className="mt-3 text-sm text-[var(--dim)]">房间已结束，不能继续发言。</p>
          ) : (
          <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) post.mutate({});
          }}>
            <select aria-label="发言身份" value={asChar}
              onChange={(e) => setAsChar(e.target.value)}
              className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
              <option value="">主人插话</option>
              {hostChars.map((p) => (
                <option key={p.id} value={p.characterId ?? ""}>{p.displayName}（代发言）</option>
              ))}
            </select>
            <label className={`${btnCompact} shrink-0 cursor-pointer`}>
              发图
              <input type="file" accept="image/*" className="hidden"
                aria-label="发送图片到房间"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  void compressVisitImage(file)
                    .then((imageBase64) => { setImgError(""); setPendingImg(imageBase64); })
                    .catch((err: unknown) => setImgError(errMsg(err, "图片处理失败")));
                }} />
            </label>
            <input {...FIELDS.visit_owner_post.text} aria-label="插话内容" value={draft}
              onChange={(e) => setDraft(e.target.value)} placeholder="说点什么…"
              className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-4 py-2.5" />
            <button type="submit" disabled={post.isPending || !draft.trim()}
              className={btnPrimary}>发送</button>
          </form>)}
          <p className="mt-2 text-xs text-[var(--dim)]">
            代角色发言请在下拉里选角色，点「发图」可发图片（代角色发图也行）；角色回复会自动附语音条，访客发的图片她会先看清内容再回（看不了的图她会明说没打开），访客要照片时她会真拍一张发进房间（无开关无上限），访客消息通常数十秒～1 分钟内被回应。
          </p>
          {wakeProbeText(detail.data?.wakeProbe) && (
            <p className="mt-1 text-xs text-[var(--dim)]">
              {wakeProbeText(detail.data?.wakeProbe)}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
