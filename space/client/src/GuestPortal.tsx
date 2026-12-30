import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { api } from "./api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();
import { btnGhost, btnPrimary, btnSecondary, chipReadonly, h2 } from "./ui";
import { errMsg } from "./edit-ui";
import { mallCover } from "./mall-ui";
import { builtinSceneCover } from "./scene-covers";
import {
  compressVisitImage, fmtMsgTime, mergeVisitMessages, pendingVoiceIds, VisitVoiceBar,
} from "./visit-shared";

// v2.0.0 纯访客门户：只调用 guest_* 接口，零私密请求。
// 令牌只存 sessionStorage（关标签页即失效），不落 localStorage。
const TOKEN_KEY = "visit-token";
const SESSION_KEY = "visit-session";
const PID_KEY = "visit-participant-id";

function sessionId(): string {
  let id = sessionStorage.getItem(SESSION_KEY);
  if (!id) {
    id = `s-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem(SESSION_KEY, id);
  }
  return id;
}

export default function GuestPortal() {
  const queryClient = useQueryClient();
  const [token, setToken] = useState<string | null>(
    () => sessionStorage.getItem(TOKEN_KEY));
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [age, setAge] = useState("25");
  const [human, setHuman] = useState(false);
  const [intro, setIntro] = useState("");
  const [draft, setDraft] = useState("");
  const [imgError, setImgError] = useState("");
  const [drawer, setDrawer] = useState<"scenes" | "mall" | null>(null);
  const [notice, setNotice] = useState("");
  const [bigImg, setBigImg] = useState<string | null>(null);
  const sinceIdRef = useRef(0);
  const pendingIdsRef = useRef<number[]>([]);
  const [myPid, setMyPid] = useState<number | null>(
    () => Number(sessionStorage.getItem(PID_KEY)) || null);
  const [pendingImg, setPendingImg] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [detail, setDetail] = useState<{ title: string; body: string } | null>(null);
  const [messages, setMessages] = useState<
    { id: number; participantId: number | null; senderName: string; kind: string; text: string;
      imageUrl: string | null; thumbUrl: string | null;
      audioUrl: string | null; voiceStatus: string; voiceError: string;
      createdAt: number }[]
  >([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLElement>(null);
  const stickRef = useRef(true);

  const resetRoomState = () => {
    sessionStorage.removeItem(PID_KEY);
    setMyPid(null);
    pendingIdsRef.current = [];
    sinceIdRef.current = 0;
    setMessages([]);
  };
  const info = useQuery({
    queryKey: ["guest-info", token],
    enabled: !!token,
    refetchInterval: 5000,
    queryFn: () => api.guest_info({ token: token ?? "" }),
  });
  const list = useQuery({
    queryKey: ["guest-list", token],
    enabled: !!token,
    refetchInterval: 2500,
    queryFn: () => api.guest_list({ token: token ?? "",
      sinceId: sinceIdRef.current, refreshIds: pendingIdsRef.current,
      limit: 100 }),
    placeholderData: (previousData) => previousData,
  });
  useEffect(() => {
    if (!list.data || list.isPlaceholderData) return;
    if (list.data.messages.length > 0) {
      setMessages((prev) => mergeVisitMessages(prev, list.data.messages));
      sinceIdRef.current = Math.max(sinceIdRef.current, list.data.nextSinceId);
    }
  }, [list.data, list.isPlaceholderData]);
  useEffect(() => {
    pendingIdsRef.current = pendingVoiceIds(messages);
  }, [messages]);
  useEffect(() => {
    // sinceId 增量追加保留滚动位置：贴着底部才跟随新消息
    if (stickRef.current) bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);
  // 详情弹窗 / 大图支持 Esc 关闭
  useEffect(() => {
    if (!detail && !bigImg) return;
    const onKey = (e: KeyboardEvent) => {
      // v2.0.21 每次只关最顶层：大图在详情之上，先关大图
      if (e.key !== "Escape") return;
      if (bigImg) setBigImg(null);
      else setDetail(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, bigImg]);
  // 失效令牌死循环修复（审计 P0）：通行证被撤销/过期/房间关闭时
  // guest_info / guest_list 统一报「通行证无效或已过期」，此时自动
  // 清 sessionStorage 旧令牌、停轮询（token 置空即停用两条查询）、
  // 退回输码页并给明确提示；普通网络错误不踢人，轮询自愈。
  useEffect(() => {
    const err = info.error ?? list.error;
    if (!token || !err) return;
    const msg = errMsg(err, "");
    // v2.0.21 鉴权类错误（无效/区域未开放/权限不足）停轮询退回输码页
    const authFailed = ["通行证无效", "没有开放这个区域", "只有主人能用",
      "仅空间主人", "权限不足", "无权"].some((k) => msg.includes(k));
    if (!authFailed) return;
    sessionStorage.removeItem(TOKEN_KEY);
    setToken(null);
    resetRoomState();
    setDrawer(null);
    setNotice(msg.includes("通行证无效")
      ? "通行证已失效或房间已关闭，请重新输入授权码进门。"
      : `${msg}，请重新输入授权码进门。`);
    queryClient.removeQueries({ queryKey: ["guest-info"] });
    queryClient.removeQueries({ queryKey: ["guest-list"] });
  }, [info.error, list.error, token, queryClient]);

  const enter = useMutation({
    mutationFn: () => api.guest_enter({
      code: code.trim(), sessionId: sessionId(),
      displayName: name.trim(),
      roleKind: human ? "guest_human" as const : "guest_char" as const,
      age: Number(age) || 0, avatarUrl: "", intro: intro.trim(),
    }),
    onError: () => { /* 只留表单内一份中文错 */ },
    onSuccess: (r) => {
      sessionStorage.setItem(TOKEN_KEY, r.token);
      setNotice("");
      resetRoomState();
      sessionStorage.setItem(PID_KEY, String(r.participantId));
      setMyPid(r.participantId);
      setToken(r.token);
    },
  });
  const post = useMutation({
    mutationFn: (args: { text: string; imageBase64?: string; requestHostPhoto?: boolean }) =>
      api.guest_post({ token: token ?? "", text: args.text,
        imageBase64: args.imageBase64,
        requestHostPhoto: args.requestHostPhoto ?? false }),
    onError: () => { /* 只留内联一份错 */ },
    onSuccess: (_r, vars) => {
      if (vars.text) setDraft("");
      setPendingImg(null);
      void queryClient.invalidateQueries({ queryKey: ["guest-list"] });
      void queryClient.invalidateQueries({ queryKey: ["guest-info"] });
    },
  });
  const leave = useMutation({
    mutationFn: () => api.guest_leave({ token: token ?? "" }),
    onError: () => {},
    onSettled: () => {
      sessionStorage.removeItem(TOKEN_KEY);
      setConfirmLeave(false);
      setToken(null);
      resetRoomState();
      // v2.0.21 主动离场清访客缓存，防下次进房串旧房间数据
      queryClient.removeQueries({ queryKey: ["guest-info"] });
      queryClient.removeQueries({ queryKey: ["guest-list"] });
      queryClient.removeQueries({ queryKey: ["guest-scenes"] });
      queryClient.removeQueries({ queryKey: ["guest-mall"] });
    },
  });
  const scenes = useQuery({
    queryKey: ["guest-scenes", token],
    enabled: !!token && drawer === "scenes",
    queryFn: () => api.guest_scenes({ token: token ?? "" }),
  });
  const mall = useQuery({
    queryKey: ["guest-mall", token],
    enabled: !!token && drawer === "mall",
    queryFn: () => api.guest_mall({ token: token ?? "", offset: 0, limit: 24 }),
  });

  if (!token) {
    return (
      <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <main className="mx-auto w-full max-w-md px-5 py-10">
          <h1 className={h2}>来串门</h1>
          <p className="mt-2 text-sm text-[var(--dim)]">
            输入主人给你的 12 位通行证授权码，就能进开放区域一起玩。
          </p>
          {notice && (
            <p role="alert" className="mt-3 rounded-xl bg-[var(--accent-soft)] p-3 text-sm">
              {notice}
            </p>
          )}
          <form className="mt-6 space-y-3" onSubmit={(e) => {
            e.preventDefault();
            if (!human && (Number(age) || 0) < 18) {
              setNotice("访客角色须满 18 岁，请填写 18 岁或以上的年龄。");
              return;
            }
            setNotice("");
            if (code.trim() && name.trim()) enter.mutate();
          }}>
            <label className="block text-sm">通行证授权码
              <input {...FIELDS.guest_enter.code} aria-label="通行证授权码" value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="XXXX-XXXX-XXXX" autoComplete="off"
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5" />
            </label>
            <label className="block text-sm">你的名字（角色名）
              <input {...FIELDS.guest_enter.displayName} aria-label="你的名字" value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5" />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={human} aria-label="我是本人来聊"
                className="h-[22px] w-[22px] shrink-0 accent-[var(--accent)]"
                onChange={(e) => setHuman(e.target.checked)} />
              我是本人来聊（不是角色串门）
            </label>
            {!human && (
              <label className="block text-sm">角色年龄（须 18+）
                <input {...FIELDS.guest_enter.age} aria-label="角色年龄" type="number"
                  value={age} onChange={(e) => setAge(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5" />
              </label>
            )}
            <label className="block text-sm">自我介绍（可选）
              <input {...FIELDS.guest_enter.intro} aria-label="自我介绍" value={intro}
                onChange={(e) => setIntro(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5" />
            </label>
            {enter.isError && (
              <p role="alert" className="text-sm" style={{ color: "var(--bad)" }}>
                {errMsg(enter.error, "通行证无效或已过期")}
              </p>
            )}
            <button type="submit" disabled={enter.isPending || !code.trim() || !name.trim() || (!human && (Number(age) || 0) < 18)}
              className={`${btnPrimary} w-full py-3`}>
              {enter.isPending ? "正在进门…" : "进门串门"}
            </button>
            {(!code.trim() || !name.trim() || (!human && (Number(age) || 0) < 18)) && (
              <p className="text-center text-xs text-[var(--dim)]">
                还缺：{[
                  !code.trim() ? "通行证授权码" : "",
                  !name.trim() ? "你的名字" : "",
                  !human && (Number(age) || 0) < 18 ? "18 岁或以上的角色年龄" : "",
                ].filter(Boolean).join("、")}
              </p>
            )}
          </form>
        </main>
      </div>
    );
  }

  const room = info.data?.snapshot.room;
  const scopes = info.data?.scopes ?? [];
  const participants = list.data?.participants
    ?? info.data?.snapshot.participants ?? [];
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col px-4 py-4">
        <header className="flex flex-wrap items-center gap-2">
          <h1 className={h2}>{room?.title || "串门房间"}</h1>
          {room?.sceneName && <span className={chipReadonly}>{room.sceneName}</span>}
          <span className={chipReadonly}>
            在场 {participants.filter((p) => p.status === "joined").length} 人
          </span>
          <span className="ml-auto flex gap-1">
            {scopes.includes("scenes") && (
              <button type="button" className={btnSecondary}
                onClick={() => setDrawer(drawer === "scenes" ? null : "scenes")}>场景</button>
            )}
            {scopes.includes("mall") && (
              <button type="button" className={btnSecondary}
                onClick={() => setDrawer(drawer === "mall" ? null : "mall")}>商城</button>
            )}
            {confirmLeave ? (
              <>
                <button type="button" className={btnGhost}
                  disabled={leave.isPending} onClick={() => leave.mutate()}>确认离开房间</button>
                <button type="button" className={btnGhost}
                  onClick={() => setConfirmLeave(false)}>再待会儿</button>
              </>
            ) : (
              <button type="button" className={btnGhost}
                onClick={() => setConfirmLeave(true)}>离开房间</button>
            )}
          </span>
        </header>
        <p className="mt-1 text-xs text-[var(--dim)]">
          {participants.filter((p) => p.status === "joined")
            .map((p) => p.displayName).join("、")}
          {room ? ` · 已聊 ${room.roundMsgCount} 条` : ""}
        </p>
        {drawer === "scenes" && (
          <section aria-label="开放场景" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {(scenes.data?.scenes ?? []).map((s) => {
              const cover = builtinSceneCover(s.sceneId);
              return (
                <button type="button" key={s.sceneId} aria-label={`查看场景${s.name}详情（仅浏览展示）`}
                  onClick={() => setDetail({ title: s.name, body: `${s.category} · ${s.timeOfDay}。访客端仅浏览展示，不能改动主人场景。` })}
                  className="overflow-hidden rounded-xl bg-[var(--surface)] text-left shadow-[var(--shadow-card)]">
                  {cover
                    ? <img src={cover} alt={s.name} loading="lazy"
                        className="aspect-[4/3] w-full object-cover" />
                    : <div aria-hidden className="aspect-[4/3] w-full bg-[var(--surface-subtle)]" />}
                  <p className="p-2 pb-0 text-sm font-medium">{s.name}</p>
                  <p className="px-2 pb-2 text-xs text-[var(--dim)]">{s.category} · {s.timeOfDay} · 仅浏览</p>
                </button>
              );
            })}
            {scenes.isPending && <p className="text-sm text-[var(--dim)]">加载场景…</p>}
          </section>
        )}
        {drawer === "mall" && (
          <section aria-label="开放商城" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {(mall.data?.items ?? []).map((i) => {
              const cover = i.imageUrl ?? mallCover(i.itemId);
              return (
                <button type="button" key={i.itemId} aria-label={`查看服装${i.name}详情（仅浏览展示）`}
                  onClick={() => setDetail({ title: i.name, body: `${i.occasion} · ${i.season}。访客端仅浏览展示，不能收进主人衣橱。` })}
                  className="overflow-hidden rounded-xl bg-[var(--surface)] text-left shadow-[var(--shadow-card)]">
                  {cover
                    ? <img src={cover} alt={i.name} loading="lazy"
                        className="aspect-[3/4] w-full object-cover" />
                    : <div aria-hidden className="aspect-[3/4] w-full bg-[var(--surface-subtle)]" />}
                  <p className="p-2 pb-0 text-sm font-medium">{i.name}</p>
                  <p className="px-2 pb-2 text-xs text-[var(--dim)]">{i.occasion} · {i.season} · 仅浏览</p>
                </button>
              );
            })}
            {mall.isPending && <p className="text-sm text-[var(--dim)]">加载商城…</p>}
          </section>
        )}
        <section ref={scrollRef} aria-label="房间消息" className="mt-4 flex-1 space-y-3 overflow-y-auto pb-4"
          onScroll={(e) => {
            const el = e.currentTarget;
            stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}>
          {messages.map((m) => {
            const mine = myPid != null && m.participantId === myPid;
            return (
            <div key={m.id} className={m.kind === "system" || m.kind === "leave"
              ? "text-center text-xs text-[var(--dim)]"
              : `flex flex-col ${mine ? "items-end" : "items-start"}`}>
              {m.kind === "system" || m.kind === "leave" ? <>{m.text}{m.createdAt ? <span className="ml-2">{fmtMsgTime(m.createdAt)}</span> : null}</> : (
                <div className={`max-w-[85%] rounded-2xl px-3 py-2 ${mine
                  ? "rounded-br-md bg-[var(--accent-soft)]"
                  : "rounded-bl-md bg-[var(--surface)] shadow-[var(--shadow-card)]"}`}>
                  <p className="text-xs font-medium text-[var(--dim)]">{mine ? "我" : m.senderName}{m.createdAt ? <span className="ml-2 font-normal">{fmtMsgTime(m.createdAt)}</span> : null}</p>
                  {m.text && <p className="mt-0.5 whitespace-pre-wrap text-sm">{m.text}</p>}
                  {(m.thumbUrl || m.imageUrl) && (
                    <button type="button" aria-label={`查看${m.senderName}发的照片大图`}
                      className="mt-1 block cursor-zoom-in"
                      onClick={() => setBigImg(m.imageUrl ?? m.thumbUrl)}>
                      <img src={m.thumbUrl ?? m.imageUrl ?? ""} alt={`${m.senderName}发的照片`}
                        className="max-w-[240px] rounded-xl" />
                    </button>
                  )}
                  <VisitVoiceBar message={m} />
                </div>
              )}
            </div>
            );
          })}
          <div ref={bottomRef} />
        </section>
        {imgError && (
          <p role="alert" className="pb-2 text-sm" style={{ color: "var(--bad)" }}>{imgError}</p>
        )}
        {post.isError && (
          <p role="alert" className="pb-2 text-sm" style={{ color: "var(--bad)" }}>
            {errMsg(post.error, "发送失败")}
          </p>
        )}
        {pendingImg && (
          <div className="flex items-center gap-3 pb-2" role="status">
            <img src={`data:image/jpeg;base64,${pendingImg}`} alt="待发送图片预览"
              className="h-16 w-16 rounded-xl object-cover" />
            <span className="text-sm text-[var(--dim)]">
              确认发送这张图？{draft.trim() ? "输入框里的文字会作配文一起发。" : "也可以先在输入框写一句配文。"}
            </span>
            <button type="button" className={btnPrimary} disabled={post.isPending}
              onClick={() => post.mutate({ text: draft.trim(), imageBase64: pendingImg })}>发送图片</button>
            <button type="button" className={btnGhost}
              onClick={() => setPendingImg(null)}>取消</button>
          </div>
        )}
        <form className="flex flex-wrap items-end gap-2 pb-safe" onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) post.mutate({ text: draft.trim() });
        }}>
          <label className={`${btnSecondary} shrink-0 cursor-pointer`}>
            发图
            <input type="file" accept="image/*" className="hidden" aria-label="发送图片"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                void compressVisitImage(file)
                  .then((imageBase64) => { setImgError(""); setPendingImg(imageBase64); })
                  .catch((err: unknown) => setImgError(errMsg(err, "图片处理失败")));
              }} />
          </label>
          {/* v2.0.13 拍照无开关无上限，请拍照常显 */}
          <button type="button" className={`${btnSecondary} shrink-0`}
            disabled={post.isPending}
            onClick={() => post.mutate({ text: "", requestHostPhoto: true })}>
            请拍照
          </button>
          <input {...FIELDS.guest_post.text} aria-label="说点什么" value={draft}
            onChange={(e) => setDraft(e.target.value)} placeholder="说点什么…"
            className="order-first min-w-0 basis-full rounded-full sm:order-none sm:basis-auto sm:flex-1 border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5" />
          <button type="submit" disabled={post.isPending || !draft.trim()}
            className={`${btnPrimary} shrink-0`}>发送</button>
        </form>
      </main>
      {detail && (
        <div role="dialog" aria-modal="true" aria-label={`${detail.title}详情`}
          className="anim-fade fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-4 sm:items-center"
          onClick={() => setDetail(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-[var(--surface)] p-5"
            onClick={(e) => e.stopPropagation()}>
            <h2 className="break-words text-base font-semibold">{detail.title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{detail.body}</p>
            <button type="button" className={`${btnPrimary} mt-4 w-full`}
              onClick={() => setDetail(null)}>知道了</button>
          </div>
        </div>
      )}
      {bigImg && (
        <div role="dialog" aria-label="照片大图"
          className="anim-fade fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          onClick={() => setBigImg(null)}>
          <img src={bigImg} alt="聊天照片大图"
            className="max-h-full max-w-full rounded-xl object-contain" />
          <button type="button" aria-label="关闭大图"
            className="absolute right-4 top-4 rounded-full bg-white/15 px-3 py-1.5 text-sm text-white"
            onClick={() => setBigImg(null)}>关闭</button>
        </div>
      )}
    </div>
  );
}
