import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import { api, type ApiResponse } from "../api";
import type { Actions } from "../../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();
import { fmtDate } from "../types";
import { btnCompact, btnGhost, btnPrimary, btnQuiet, chipReadonly, h2 } from "../ui";
import { IconEdit, IconHeart, IconPlus, IconSparkles } from "../icons";
import { useNoticeToast } from "../toast";
import { EmptyState, FitImage, Lightbox, PlayButton, SideDrawer, Skeleton, useActiveCharacterId } from "../shared-ui";
import {
  ConfirmButton, FormShell, SwitchRow, TextField, errMsg, inputCls, labelCls,
  useDismissMenu,
} from "../edit-ui";

import { SERVICE_LABEL } from "../types";

type Story = ApiResponse<typeof api, "story_list">["stories"][number];

function StoryForm({ story, onClose, onDone }: {
  story: Story | null; onClose: () => void; onDone: (msg: string) => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(story?.title ?? "");
  const [scene, setScene] = useState(story?.scene ?? "");
  const [time, setTime] = useState(story?.time ?? "");
  const [outfit, setOutfit] = useState(story?.outfit ?? "");
  const [mood, setMood] = useState(story?.mood ?? "");
  const [setting, setSetting] = useState(story?.setting ?? "");
  const [opening, setOpening] = useState(story?.opening ?? "");
  const [preferences, setPreferences] = useState(story?.preferences ?? "");
  const [tags, setTags] = useState((story?.tags ?? []).join("、"));
  const [status, setStatus] = useState<"ready" | "ongoing" | "done">(
    (story?.status as "ready" | "ongoing" | "done") ?? "ready");
  const setFeedback = useNoticeToast();
  const save = useMutation({
    mutationFn: () => api.story_save({
      ...(story ? { id: story.id } : {}),
      title: title.trim(), scene: scene.trim(), time: time.trim(),
      outfit: outfit.trim(), mood: mood.trim(), setting: setting.trim(),
      opening: opening.trim(), preferences: preferences.trim(),
      tags: tags.split(/[、,，/]/).map((t) => t.trim()).filter(Boolean),
      status,
    }),
    onSuccess: () => {
      onDone(story ? `已保存故事《${title.trim()}》` : `已新增故事《${title.trim()}》`);
      onClose();
    },
    onError: (e) => setFeedback(errMsg(e, "保存失败")),
    onSettled: () => {
      for (const key of ["story-list", "home-summary", "backup-detail", "character-list"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
  });
  return (
    <FormShell title={story ? `编辑故事${story.title}` : "新增一条故事支线"} onClose={onClose}>
      <TextField label="标题" value={title} onChange={setTitle} />
      <div className="grid gap-3.5 sm:grid-cols-2">
        <TextField label="场景" value={scene} onChange={setScene} />
        <TextField label="时间" value={time} onChange={setTime} />
        <TextField label="TA穿着" value={outfit} onChange={setOutfit} />
        <TextField label="氛围" value={mood} onChange={setMood} />
      </div>
      <TextField label="设定" value={setting} onChange={setSetting} textarea rows={3}
        placeholder="写清TA一个人还是和主人同场；同场时主人在做什么、穿什么（主人外貌性格读全局唯一的「主人身份卡」，不用在这里重写）" />
      <TextField label="开场" value={opening} onChange={setOpening} textarea rows={2} />
      <TextField label="偏好" value={preferences} onChange={setPreferences} textarea rows={2}
        placeholder="比如：想要双人同场、合影时主人站在TA身侧；或这条只写TA一个人" />
      <TextField label="标签（用、分隔）" value={tags} onChange={setTags} />
      <div>
        <label className={labelCls} htmlFor="story-status">状态</label>
        <select id="story-status" value={status}
          onChange={(e) => setStatus(e.target.value as "ready" | "ongoing" | "done")}
          className={`${inputCls} mt-1`}>
          <option value="ready">待开启</option>
          <option value="ongoing">进行中</option>
          <option value="done">已完结</option>
        </select>
      </div>
      <button type="button" disabled={save.isPending} className={btnPrimary}
        onClick={() => {
          if (!title.trim()) { setFeedback("先填故事标题"); return; }
          save.mutate();
        }}>
        {save.isPending ? "保存中…" : story ? "保存故事" : "新增故事"}
      </button>
    </FormShell>
  );
}

const STATUS_LABEL: Record<string, string> = {
  ongoing: "进行中",
  ready: "待开启",
  done: "已完结",
};

type Branch = Story["branch"];
// 开旁聊按钮全站统一文案（三处共用，不再各写一份）
function branchButtonLabel(branch: Branch, chatCount: number): string {
  if (branch.status === "pending") return "正在开旁聊…";
  if (branch.status === "opened") return "再开一条旁聊";
  if (branch.status === "failed") return "重新开旁聊";
  return chatCount > 0 ? "带记录转旁聊" : "一键开旁聊";
}

function branchLine(branch: Branch, charName = "角色"): string | null {
  if (branch.status === "pending" && branch.timedOut) {
    return `开旁聊超时（已等 ${branch.waitingSec ?? 180} 秒）：定时发现报告或主代理建旁聊可能没在运行。可以再点一次「开启支线」重试，或先在下面空间内聊。`;
  }
  if (branch.status === "pending") {
    return `已记下待开旁聊「${branch.sideChatTitle ?? ""}」${branch.waitingSec != null ? `（已等 ${branch.waitingSec} 秒）` : ""}：定时发现后报告主代理，由主代理建旁聊，${charName}会在新旁聊主动跟你打招呼。开好后这里会显示已开好。`;
  }
  if (branch.status === "opened") {
    return `旁聊已开好：去旁聊「${branch.sideChatTitle ?? ""}」聊，${charName}已经在那边主动打招呼了。`;
  }
  if (branch.status === "failed") {
    return `旁聊没开成：${branch.error ?? "原因未回报"}。可以再点一次重试。`;
  }
  return null;
}

type ChatMsg = ApiResponse<typeof api, "story_chat_get">["messages"][number];

// 空间内聊：就在空间里聊，由空间内大模型按TA的设定回复（明说）。
// 发送立刻上屏不等回复；照片真生成进气泡；语音开关开时附语音条。
function ChatPanel({ story, charName, voiceOn, currentVoice, onToggleVoice, togglingVoice,
  onOpenBranch, openingBranch }: {
  story: Story;
  charName: string;
  voiceOn: boolean;
  currentVoice: { title: string; service: string } | null;
  onToggleVoice: (v: boolean) => void;
  togglingVoice: boolean;
  onOpenBranch: () => void;
  openingBranch: boolean;
}) {
  const queryClient = useQueryClient();
  const [input, setInput] = useState("");
  const [pendingUser, setPendingUser] = useState<{ id: string; text: string } | null>(null);
  const [failed, setFailed] = useState<{ id: string; text: string; error: string } | null>(null);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const q = useQuery({
    queryKey: ["story-chat", story.id],
    queryFn: () => api.story_chat_get({ id: story.id }),
  });
  const messages: ChatMsg[] = q.data?.messages ?? [];
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["story-chat", story.id] });
    void queryClient.invalidateQueries({ queryKey: ["story-list"] });
    void queryClient.invalidateQueries({ queryKey: ["home-summary"] });
    void queryClient.invalidateQueries({ queryKey: ["album-list"] });
    void queryClient.invalidateQueries({ queryKey: ["character-list"] });
    void queryClient.invalidateQueries({ queryKey: ["backup-detail"] });
  };
  const send = useMutation({
    mutationFn: (args: { id: string; text: string }) =>
      api.story_reply({ id: story.id, text: args.text, clientMsgId: args.id }),
    onSuccess: () => { setFailed(null); },
    onError: (e, args) => setFailed({
      id: args.id, text: args.text, error: errMsg(e, `${charName}没回上来，再发一次`),
    }),
    onSettled: () => { setPendingUser(null); invalidate(); },
  });
  const sendPhoto = useMutation({
    mutationFn: (mode: "auto" | "solo" | "together") =>
      api.story_send_photo({ id: story.id, mode }),
    onError: (e) => setFailed({
      id: "", text: "", error: errMsg(e, "照片没生成成功，再点一次重试"),
    }),
    onSettled: invalidate,
  });
  const voiceRetry = useMutation({
    mutationFn: (messageId: string) =>
      api.story_voice_retry({ id: story.id, messageId }),
    onError: (e) => setFailed({ id: "", text: "", error: errMsg(e, "语音没启动起来") }),
    onSettled: invalidate,
  });
  const clearChat = useMutation({
    mutationFn: () => api.story_chat_clear({ id: story.id }),
    onError: (e) => setFailed({ id: "", text: "", error: errMsg(e, "清空对话失败") }),
    onSettled: invalidate,
  });

  const voicePending = messages.some((m) => m.voicePending);
  useEffect(() => {
    if (!voicePending) return;
    let tries = 0;
    const t = setInterval(() => {
      if (++tries > 45) { clearInterval(t); return; } // v1.7.0 轮询上限约3分钟
      invalidate();
    }, 4000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voicePending]);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, pendingUser]);

  const doSend = (id: string, text: string) => {
    setFailed(null);
    setPendingUser({ id, text });
    send.mutate({ id, text });
  };
  const photos = messages.filter((m) => m.imageUrl);
  const busy = send.isPending || sendPhoto.isPending;

  return (
    <div className="flex min-h-0 flex-1 flex-col px-5 pb-4">
      <div ref={scrollRef} aria-label={`空间内聊对话${story.title}`}
        className="min-h-[38vh] flex-1 space-y-3 overflow-y-auto rounded-[var(--radius)] bg-[var(--surface-subtle)] p-3.5">
        {q.isPending && <p className="text-sm text-[var(--dim)]">加载对话…</p>}
        {!q.isPending && messages.length === 0 && !pendingUser && (
          <p className="text-sm leading-relaxed text-[var(--dim)]">
            还没在空间里聊过这条。开场是：{story.opening || story.setting}
            <br />发一句话，{charName}就按这条支线的设定接话。
          </p>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`flex items-start gap-2 ${m.role === "user" ? "justify-end" : "justify-start"}`}>
            {m.role !== "user" && (
              <span aria-hidden
                className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11px] font-semibold text-[var(--accent)]">
                {charName.slice(0, 1)}
              </span>
            )}
            <div className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
              m.role === "user"
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border)] bg-[var(--surface)]"}`}>
              {m.imageUrl && (
                <button type="button" aria-label={`全屏看${charName}发的照片`}
                  onClick={() => setLightbox(photos.findIndex((p) => p.id === m.id))}
                  className="mb-2 block w-52 max-w-full">
                  <FitImage src={m.imageUrl} alt={`支线《${story.title}》里${charName}发的照片`}
                    fit="cover" position="top"
                    className="aspect-[3/4] w-full rounded-xl" />
                </button>
              )}
              {m.role !== "user" && (
                <p className="mb-1 text-xs font-medium text-[var(--dim)]">{charName}</p>
              )}
              {m.text && <p className="whitespace-pre-wrap">{m.text}</p>}
              {m.audioUrl && (
                <p className="mt-2">
                  <PlayButton label={`播放${charName}这条回复的语音`} playLabel="语音"
                    track={{ id: `story-${m.id}`, title: `${charName}的语音`, src: m.audioUrl }} />
                </p>
              )}
              {m.photoError && (
                <p className="mt-1.5 text-xs" style={{ color: "var(--bad)" }}>
                  照片没生成成功：{m.photoError}。点下面「发张照片」可以重试。
                </p>
              )}
              {m.voicePending && (
                <p className="mt-1.5 text-xs text-[var(--dim)]">语音生成中，好了附在这条下面…</p>
              )}
              {m.voiceError && (
                <p className="mt-1.5 text-xs" style={{ color: "var(--bad)" }}>
                  语音没生成：{m.voiceError}
                  <button type="button" disabled={voiceRetry.isPending}
                    onClick={() => voiceRetry.mutate(m.id)}
                    className="ml-2 underline">重新生成语音</button>
                </p>
              )}
            </div>
          </div>
        ))}
        {pendingUser && !messages.some((m) => m.id === pendingUser.id) && (
          <div className="flex justify-end">
            <div className="max-w-[85%] rounded-2xl bg-[var(--accent)] px-3.5 py-2.5 text-sm leading-relaxed text-[var(--on-accent)]">
              {pendingUser.text}
            </div>
          </div>
        )}
        {send.isPending && (
          <p role="status" className="text-xs text-[var(--dim)]">{charName}正在回…</p>
        )}
        {sendPhoto.isPending && (
          <p role="status" className="text-xs text-[var(--dim)]">{charName}正在拍照片…</p>
        )}
      </div>

      {failed && (
        <p role="alert" className="mt-2 text-sm" style={{ color: "var(--bad)" }}>
          {failed.error}
          {failed.text && (
            <button type="button" className="ml-2 underline"
              onClick={() => doSend(failed.id, failed.text)}>重发这句</button>
          )}
        </p>
      )}

      <form className="mt-3 flex shrink-0 items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const text = input.trim();
          if (!text || busy) return;
          setInput("");
          doSend(`user-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, text);
        }}>
        <label className="sr-only" htmlFor={`story-chat-input-${story.id}`}>
          在空间里跟{charName}说一句话
        </label>
        <textarea id={`story-chat-input-${story.id}`} value={input} rows={2}
          {...FIELDS.story_reply.text}
          onChange={(e) => setInput(e.target.value)}
          placeholder={`在空间里跟${charName}说…`}
          className="min-w-0 flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-sm" />
        <button type="submit" disabled={busy || !input.trim()} className={btnPrimary}>
          发送
        </button>
      </form>

      <div className="mt-2.5 flex shrink-0 flex-wrap gap-1.5">
        <button type="button" disabled={busy} onClick={() => sendPhoto.mutate("auto")}
          className={btnGhost}>
          {sendPhoto.isPending ? `${charName}正在拍…` : `让${charName}发张照片`}
        </button>
        <button type="button" disabled={busy} onClick={() => sendPhoto.mutate("together")}
          className={btnGhost}>
          让{charName}发双人合影
        </button>
        <button type="button" disabled={openingBranch} onClick={onOpenBranch}
          className={btnGhost}>
          {openingBranch ? "正在开旁聊…" : branchButtonLabel(story.branch, messages.length)}
        </button>
        {messages.length > 0 && (
          <ConfirmButton label="清空空间内聊" confirmLabel="确认清空对话"
            disabled={clearChat.isPending}
            onConfirm={() => clearChat.mutate()} />
        )}
      </div>

      <div className="mt-2 shrink-0 rounded-[var(--radius)] bg-[var(--surface-subtle)] px-3.5">
        <SwitchRow label="对话语音"
          desc={voiceOn
            ? `开着：${charName}回复先出文字，再附${currentVoice ? `「${currentVoice.title}」（${SERVICE_LABEL[currentVoice.service] ?? currentVoice.service}）` : "当前声线"}的语音（旁聊里也一样）`
            : "关着：只出文字，不生成语音、不耗额度（旁聊里也一样）"}
          checked={voiceOn} disabled={togglingVoice}
          onChange={onToggleVoice} />
      </div>

      {lightbox != null && photos[lightbox]?.imageUrl && (
        <Lightbox
          items={photos.map((p) => ({
            src: p.imageUrl ?? "", title: `支线《${story.title}》的照片`, note: p.text,
          }))}
          index={lightbox} onIndex={setLightbox} onClose={() => setLightbox(null)} />
      )}
    </div>
  );
}

export default function StoryTab() {
  const queryClient = useQueryClient();
  const setNotice = useNoticeToast();
  const [detailId, setDetailId] = useState<number | null>(null);
  const [storyForm, setStoryForm] = useState<{ story: Story | null } | null>(null);
  const [draftLine, setDraftLine] = useState("");
  const [showDraft, setShowDraft] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const moreMenuRef = useDismissMenu(showMore, () => setShowMore(false));
  const cid = useActiveCharacterId();
  const q = useQuery({ queryKey: ["story-list", cid], queryFn: () => api.story_list({}) });
  const charsQ = useQuery({
    queryKey: ["character-list"],
    queryFn: () => api.character_list({}),
  });
  const charName = (charsQ.data?.characters ?? [])
    .find((c) => c.characterId === charsQ.data?.activeCharacterId)?.displayName
    || (charsQ.data?.characters ?? []).find((c) => !c.archived)?.displayName
    || "角色";
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["story-list"] });
    void queryClient.invalidateQueries({ queryKey: ["home-summary"] });
    void queryClient.invalidateQueries({ queryKey: ["character-list"] });
    void queryClient.invalidateQueries({ queryKey: ["backup-detail"] });
  };
  const toggleFavorite = useMutation({
    mutationFn: (id: number) => api.story_toggle_favorite({ id }),
    onSuccess: (r) => setNotice(r.isFavorite ? "已收藏这条支线" : "已取消收藏"),
    onError: (e) => setNotice(e instanceof Error ? e.message : "收藏切换失败"),
    onSettled: invalidate,
  });
  // 开启支线·另开旁聊：记 pending，定时发现报告后主代理建旁聊
  // 并主动打招呼（只带支线设定和角色本身，去掉全局设定；空间内已聊
  // 的上下文一并带上接着聊）。主人不用去主聊说一声。
  const openBranch = useMutation({
    mutationFn: (args: { id: number; force?: boolean }) =>
      api.story_branch_open({ id: args.id, force: args.force ?? false }),
    onSuccess: (r) => {
      setNotice(branchLine(r.branch)
        ?? `正在为你开旁聊《${r.story.title}》，TA马上主动跟你打招呼`);
    },
    onError: (e) => setNotice(errMsg(e, "开启失败，旁聊还没开，再点一次重试")),
    onSettled: invalidate,
  });
  const setVoiceReply = useMutation({
    mutationFn: (enabled: boolean) => api.voice_reply_setting_set({ enabled }),
    onSuccess: (r) => setNotice(r.voiceReplyEnabled
      ? "对话语音已开：旁聊里TA回复会附语音"
      : "对话语音已关：旁聊里只出文字，不生成语音"),
    onError: (e) => setNotice(errMsg(e, "开关保存失败")),
    onSettled: () => {
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ["voice-state"] });
    },
  });
  const deleteStory = useMutation({
    mutationFn: (id: number) => api.story_delete({ id }),
    onSuccess: () => { setDetailId(null); setNotice("已删除这条故事支线（已开的旁聊不删）"); },
    onError: (e) => setNotice(errMsg(e, "删除失败")),
    onSettled: invalidate,
  });
  const setStatus = useMutation({
    mutationFn: (args: { story: Story; status: "ready" | "ongoing" | "done" }) =>
      api.story_save({
        id: args.story.id, title: args.story.title, scene: args.story.scene,
        time: args.story.time, outfit: args.story.outfit, mood: args.story.mood,
        setting: args.story.setting, opening: args.story.opening,
        preferences: args.story.preferences, tags: args.story.tags,
        status: args.status,
      }),
    onSuccess: (_r, args) => setNotice(
      `已把《${args.story.title}》状态改为${STATUS_LABEL[args.status]}`),
    onError: (e) => setNotice(errMsg(e, "状态切换失败")),
    onSettled: invalidate,
  });

  const draftFromLine = useMutation({
    mutationFn: (line: string) => api.story_draft_from_line({ line }),
    onSuccess: (r) => {
      setNotice(`已拟好草稿《${r.story.title}》，存为待开启支线，点开可编辑`);
      setDraftLine("");
      setShowDraft(false);
      setDetailId(r.story.id);
    },
    onError: (e) => setNotice(errMsg(e, "生成草稿失败，再试一次")),
    onSettled: invalidate,
  });
  const copyStory = useMutation({
    mutationFn: (id: number) => api.story_copy({ id }),
    onSuccess: (r) => setNotice(`已复制支线《${r.title}》，原支线不动`),
    onError: (e) => setNotice(errMsg(e, "复制失败")),
    onSettled: invalidate,
  });

  const stories = q.data?.stories ?? [];
  const detail: Story | undefined = stories.find((s) => s.id === detailId);

  // 旁聊开启中时轮询状态，开好/没开成及时如实显示
  const branchPending = detail?.branch.status === "pending";
  useEffect(() => {
    if (!branchPending) return;
    let tries = 0;
    const t = setInterval(() => {
      if (++tries > 120) { // v1.7.0 轮询上限约10分钟，之后停轮询可手动刷新
        clearInterval(t);
        setNotice("旁聊开启等太久了，先停下自动刷新；稍后重新打开这条支线看状态，或再点一次开启");
        return;
      }
      invalidate();
    }, 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchPending]);

  return (
    <section aria-label="故事" className="min-w-0 px-5 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={h2}>故事</h2>
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-[var(--dim)]">{stories.length} 条支线</span>
          <button type="button" className={btnCompact} onClick={() => setShowDraft(true)}>
            <IconSparkles size={16} /> AI 灵感
          </button>
          <button type="button" className={btnCompact}
            onClick={() => setStoryForm({ story: null })}>
            <IconPlus size={16} /> 新增故事
          </button>
        </span>
      </div>
      {showDraft && (
        <FormShell title="一句话生成草稿" onClose={() => setShowDraft(false)}>
          <p className="text-sm text-[var(--dim)]">
            给一句想法，自动拟成一条待开启支线。
          </p>
          <TextField label="一句话想法" value={draftLine} onChange={setDraftLine}
            placeholder="如：雨夜TA在便利店门口等我，伞只够遮一个人" />
          <button type="button" disabled={draftFromLine.isPending} className={btnPrimary}
            onClick={() => {
              if (draftLine.trim().length < 2) { setNotice("先写一句想法再生成草稿"); return; }
              draftFromLine.mutate(draftLine.trim());
            }}>
            {draftFromLine.isPending ? "生成草稿中…" : "生成草稿"}
          </button>
        </FormShell>
      )}
      {q.isPending && <Skeleton label="加载故事" />}
      {q.error && (
        <p role="alert" className="pt-4 text-sm" style={{ color: "var(--bad)" }}>
          加载失败：{q.error instanceof Error ? q.error.message : "未知错误"}
        </p>
      )}
      {!q.isPending && stories.length === 0 && (
        <EmptyState text="还没有支线，新增一条，或点右上角「AI 灵感」一句话生成草稿。"
          actionLabel="新增故事" onAction={() => setStoryForm({ story: null })} />
      )}

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {stories.map((s) => (
          <article key={s.id}
            className="flex min-w-0 flex-col rounded-[var(--radius)] bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]">
            <div className="flex items-start justify-between gap-2">
              <button type="button" onClick={() => setDetailId(s.id)}
                aria-label={`查看故事详情${s.title}`} className="min-w-0 text-left">
                <h3 className="font-serif-d text-lg font-semibold leading-snug">{s.title}</h3>
              </button>
              <button type="button"
                aria-label={`${s.isFavorite ? "取消收藏" : "收藏"}故事${s.title}`}
                aria-pressed={s.isFavorite}
                disabled={toggleFavorite.isPending}
                onClick={() => toggleFavorite.mutate(s.id)}
                className="shrink-0 cursor-pointer rounded-full p-1.5 transition hover:bg-[var(--surface-subtle)] disabled:opacity-40"
                style={{ color: s.isFavorite ? "var(--accent)" : "var(--dim)" }}>
                <IconHeart size={18} filled={s.isFavorite} />
              </button>
            </div>
            <p className="mt-2 flex flex-wrap gap-1.5 text-xs">
              <span className="whitespace-nowrap rounded-md bg-[var(--accent)] px-2 py-0.5 text-[11px] font-medium text-[var(--on-accent)]">
                {STATUS_LABEL[s.status] ?? s.status}
              </span>
              {[s.scene, s.time, s.outfit, ...s.tags].filter(Boolean).map((t, i) => (
                <span key={`${i}-${t}`}
                  className={`${chipReadonly} max-w-full whitespace-nowrap`}>
                  {t}
                </span>
              ))}
            </p>
            <p className="mt-2.5 line-clamp-3 text-sm leading-relaxed">{s.setting}</p>
            {branchLine(s.branch, charName) && (
              <p role="status" className="mt-2 text-sm leading-relaxed"
                style={{ color: s.branch.status === "failed" || s.branch.timedOut ? "var(--bad)" : "var(--ok)" }}>
                {branchLine(s.branch, charName)}
              </p>
            )}
            <div className="mt-auto flex flex-wrap items-center gap-2 pt-3">
              <button type="button" disabled={openBranch.isPending}
                onClick={() => openBranch.mutate({
                  id: s.id, force: s.branch.status === "opened",
                })} className={btnCompact}>
                {branchButtonLabel(s.branch, s.chatCount)}
              </button>
              <button type="button" onClick={() => setDetailId(s.id)}
                className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm">
                进入对话 / 详情{s.chatCount > 0 ? `（已聊 ${s.chatCount} 条）` : ""}
              </button>
              <button type="button" disabled={copyStory.isPending}
                aria-label={`复制支线${s.title}`}
                onClick={() => copyStory.mutate(s.id)}
                className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm disabled:opacity-40">
                复制支线
              </button>
              <span className="text-xs text-[var(--dim)]">
                已开启 {s.openCount} 次
                {s.lastOpenedAt ? ` · 上次 ${fmtDate(Date.parse(s.lastOpenedAt))}` : ""}
              </span>
            </div>
          </article>
        ))}
      </div>

      {detail && (
        <SideDrawer label={`故事详情${detail.title}`}
          widthClass="sm:w-[680px] sm:max-w-[680px]"
          onClose={() => { setDetailId(null); setShowMore(false); }}>
          <div className="flex h-full min-h-0 flex-col">
            {/* 粘性顶部：标题 + 状态 + 旁聊快捷 + 更多菜单 + 关闭 */}
            <div className="sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--surface)] px-5 pb-3 pt-4">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap gap-1.5 text-xs">
                    <span className="rounded-md bg-[var(--accent)] px-2 py-0.5 text-[11px] font-medium text-[var(--on-accent)]">
                      {STATUS_LABEL[detail.status] ?? detail.status}
                    </span>
                    {[detail.scene, detail.time, detail.outfit, ...detail.tags].filter(Boolean).map((tg, i) => (
                      <span key={`${i}-${tg}`} className={chipReadonly}>{tg}</span>
                    ))}
                  </p>
                </div>
                <button type="button" disabled={openBranch.isPending}
                  onClick={() => openBranch.mutate({
                    id: detail.id,
                    force: detail.branch.status === "opened",
                  })}
                  className={`${btnCompact} shrink-0`}>
                  {openBranch.isPending
                    ? "开旁聊中…"
                    : detail.branch.status === "pending"
                      ? "正在开旁聊…"
                      : detail.branch.status === "opened"
                        ? "再开一条旁聊"
                        : detail.branch.status === "failed"
                          ? "重新开旁聊"
                          : detail.chatCount > 0
                            ? "带记录转旁聊"
                            : "一键开旁聊"}
                </button>
                <span ref={moreMenuRef} className="relative shrink-0">
                  <button type="button" aria-haspopup="menu" aria-expanded={showMore}
                    aria-label={`故事${detail.title}更多操作`}
                    onClick={() => setShowMore((v) => !v)}
                    className={`${btnQuiet} px-2.5 py-1.5 text-base leading-none`}>
                    ⋯
                  </button>
                  {showMore && (
                    <span role="menu" aria-label="故事更多操作"
                      className="anim-modal absolute right-0 top-full z-30 block w-52 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2 shadow-[var(--shadow-card)]">
                      <button type="button" role="menuitem" disabled={toggleFavorite.isPending}
                        aria-pressed={detail.isFavorite}
                        onClick={() => toggleFavorite.mutate(detail.id)}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition hover:bg-[var(--surface-subtle)] disabled:opacity-40">
                        <IconHeart size={16} filled={detail.isFavorite} />
                        {detail.isFavorite ? "取消收藏" : "收藏"}
                      </button>
                      <button type="button" role="menuitem"
                        onClick={() => { setShowMore(false); setStoryForm({ story: detail }); }}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition hover:bg-[var(--surface-subtle)]">
                        <IconEdit size={16} /> 编辑故事
                      </button>
                      <button type="button" role="menuitem" disabled={copyStory.isPending}
                        aria-label={`复制支线${detail.title}`}
                        onClick={() => copyStory.mutate(detail.id)}
                        className="block w-full cursor-pointer rounded-lg px-2.5 py-2 text-left text-sm transition hover:bg-[var(--surface-subtle)] disabled:opacity-40">
                        复制支线
                      </button>
                      <label className="flex items-center justify-between gap-2 px-2.5 py-2 text-sm text-[var(--dim)]">
                        状态
                        <select aria-label={`切换故事${detail.title}状态`}
                          value={detail.status} disabled={setStatus.isPending}
                          onChange={(e) => setStatus.mutate({
                            story: detail,
                            status: e.target.value as "ready" | "ongoing" | "done",
                          })}
                          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]">
                          <option value="ready">待开启</option>
                          <option value="ongoing">进行中</option>
                          <option value="done">已完结</option>
                        </select>
                      </label>
                      <span className="block px-1 pb-1 pt-1">
                        <ConfirmButton label="删除故事" confirmLabel="确认删除这条故事"
                          disabled={deleteStory.isPending}
                          onConfirm={() => deleteStory.mutate(detail.id)} />
                      </span>
                    </span>
                  )}
                </span>
              </div>
              {branchLine(detail.branch, charName) && (
                <p role="status" className="mt-2 text-xs leading-relaxed"
                  style={{ color: detail.branch.status === "failed" || detail.branch.timedOut ? "var(--bad)" : "var(--ok)" }}>
                  {branchLine(detail.branch, charName)}
                  {detail.branch.status === "opened" && detail.branch.openedAt
                    ? `（${fmtDate(detail.branch.openedAt)}开好）` : ""}
                </p>
              )}
            </div>

            {/* 默认折叠的设定条：平时只占 1 行 */}
            <details className="shrink-0 border-b border-[var(--border)] px-5 py-2.5">
              <summary className="cursor-pointer truncate text-sm text-[var(--dim)]">
                故事设定 · {[detail.scene, detail.time, detail.outfit].filter(Boolean).join(" / ") || "点开看设定"}
              </summary>
              <dl className="mt-2.5 space-y-2.5 text-sm leading-relaxed">
                <div><dt className="text-xs text-[var(--dim)]">设定</dt><dd className="mt-0.5">{detail.setting}</dd></div>
                <div><dt className="text-xs text-[var(--dim)]">开场</dt><dd className="mt-0.5 text-[var(--dim)]">{detail.opening}</dd></div>
                <div><dt className="text-xs text-[var(--dim)]">氛围</dt><dd className="mt-0.5">{detail.mood}</dd></div>
                {detail.preferences && (
                  <div><dt className="text-xs text-[var(--dim)]">偏好</dt><dd className="mt-0.5">{detail.preferences}</dd></div>
                )}
                <p className="text-xs leading-relaxed text-[var(--dim)]">
                  另开旁聊时{charName}会主动开场打招呼{detail.chatCount > 0 ? "，已聊记录会带过去接着聊" : ""}；
                  也可以直接在下面空间内聊，按{charName}的档案与这条支线设定回复。
                </p>
              </dl>
            </details>

            <ChatPanel key={detail.id} story={detail} charName={charName}
              voiceOn={q.data?.voiceReplyEnabled ?? false}
              currentVoice={q.data?.currentVoice ?? null}
              onToggleVoice={(v) => setVoiceReply.mutate(v)}
              togglingVoice={setVoiceReply.isPending}
              onOpenBranch={() => openBranch.mutate({
                id: detail.id,
                force: detail.branch.status === "opened",
              })}
              openingBranch={openBranch.isPending} />
          </div>
        </SideDrawer>
      )}

      {storyForm && (
        <StoryForm story={storyForm.story}
          onClose={() => setStoryForm(null)} onDone={setNotice} />
      )}
    </section>
  );
}
