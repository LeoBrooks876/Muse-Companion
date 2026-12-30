// 声音页三段子组件（v1.7.2 返工拆分）：当前与试听 / 添加与复用 /
// 全部声线与预设。状态与 mutation 仍由 VoiceTab 主壳持有，按段精确传参。
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useMutation } from "@tanstack/react-query";
import { api, type ApiResponse } from "../api";
import { fmtTime } from "../types";
import { btnGhost, btnPrimary, h3 } from "../ui";
import { PlayButton, Skeleton, usePlayer } from "../shared-ui";
import { ConfirmButton, SwitchRow, TextField, errMsg, inputCls, labelCls, useDismissMenu } from "../edit-ui";
import { ParamsEditor, type Params } from "./voice-params";
import { GENDER_LABELS, displayAuthor, displayTags } from "./voice-tags";
import { cleanVoiceTitle } from "./profile-shared";

export { SERVICE_LABEL } from "../types";
import { SERVICE_LABEL } from "../types";

// 服务商分组标题行只留模型/免费说明，不进单条声线简介，
// 也不写额度字样（2026-12-26 主人改定）。
export const SERVICE_NOTE: Record<string, string> = {
  edge: "免费 · 零密钥",
  fish: "免费模型 s3-pro-free",
  speechify: "simba-3.5",
  inworld: "inworld-tts-2",
  gemini: "gemini-2.5-flash-preview-tts",
};

type VoiceState = ApiResponse<typeof api, "voice_get_state">;
type Voice = VoiceState["voices"][number];
type Clip = VoiceState["clips"][number];
// 失败原因防御式读取（服务端字段 error/errorMessage/failReason 任一落地都显示中文原因）
function clipErrorText(c: Clip): string {
  const rec: Record<string, unknown> = Object.fromEntries(Object.entries(c));
  for (const key of ["error", "errorMessage", "failReason", "failureReason", "message"]) {
    const v = rec[key];
    if (typeof v === "string" && v.trim()) return `生成失败：${v.trim()}`;
  }
  return "生成失败：原因未回报，可以重新生成一次。";
}
type Preset = VoiceState["presets"][number];
type ReuseItem = ApiResponse<typeof api, "voice_reuse_list">["items"][number];
export interface FishVoiceItem {
  refId: string; title: string; author: string; description: string;
  tags: string[]; likeCount: number; taskCount: number; added: boolean;
}
// 只取三段真正用到的 mutation 表面（isPending + mutate），不绑死具体响应类型
type Mutate<V> = { isPending: boolean; mutate: (vars: V) => void };
type MutateOpt<V> = {
  isPending: boolean;
  mutate: (vars: V, options?: { onSuccess?: () => void }) => void;
};
type SetText = (v: string) => void;

// 统一试听：样音已预生成好，有 sampleUrl 第一次点就直接播（preload）；
// 极少数还在生成中的，点按后轮询，生成完自动播放（点击时先 prime
// 解锁音频元素，生成完不在手势内也不被自动播放策略拦截；真被拦时
// 按钮如实显示「试听」可点，不假装暂停中）；失败中文报错可重试。
export function VoiceSampleButton({ voice, setNotice, onRefresh }: {
  voice: Voice; setNotice: SetText; onRefresh: () => void;
}) {
  const player = usePlayer();
  const playSample = (src: string) => player.play({
    id: `voice-${voice.id}`, title: voice.title,
    subtitle: SERVICE_LABEL[voice.service] ?? voice.service, src,
  });
  const [jobId, setJobId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!jobId) return;
    let tries = 0; let errors = 0;
    const t = setInterval(() => {
      if (++tries > 75 || errors >= 8) {
        clearInterval(t); setJobId(null);
        setNotice("试听仍在后台生成，请稍后刷新再点试听");
        return;
      }
      void api.voice_job_status({ jobId })
        .then((r) => {
          if (r.status === "done") {
            setJobId(null); setError("");
            if (r.audioUrl) playSample(r.audioUrl);
            onRefresh();
            setNotice(`「${voice.title}」试听已生成并缓存，下次秒播`);
          } else if (r.status === "failed") {
            setJobId(null);
            setError(r.error || "试听生成失败，请稍后重试");
          }
        })
        .catch(() => { errors += 1; });
    }, 4000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);
  if (voice.sampleUrl) {
    return (
      <PlayButton preload label={`试听声线${voice.title}`}
        track={{
          id: `voice-${voice.id}`, title: voice.title,
          subtitle: SERVICE_LABEL[voice.service] ?? voice.service,
          src: voice.sampleUrl,
        }} />
    );
  }
  const busy = starting || Boolean(jobId);
  const start = () => {
    // 手势内先解锁音频元素，生成完自动播放不被拦截
    player.prime();
    setError(""); setStarting(true);
    void api.voice_sample_ensure({ voiceId: voice.id })
      .then((r) => {
        if (r.cached) {
          if (r.sampleUrl) playSample(r.sampleUrl);
          onRefresh();
          setNotice(`「${voice.title}」试听已缓存，下次秒播`);
        } else if (r.jobId) {
          setJobId(r.jobId);
        } else {
          setError("试听生成失败，请稍后重试");
        }
      })
      .catch((e) => setError(errMsg(e, "试听生成失败，请稍后重试")))
      .finally(() => setStarting(false));
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" disabled={busy}
        aria-label={error ? `重试生成声线${voice.title}的试听` : `生成并试听声线${voice.title}`}
        onClick={start}
        className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-sm transition active:scale-[0.98] disabled:opacity-50">
        {busy ? "生成试听中…" : error ? "重试试听" : "试听"}
      </button>
      {error && (
        <span role="alert" className="text-xs" style={{ color: "var(--bad)" }}>
          {error}
        </span>
      )}
    </span>
  );
}

// v1.9.2 声线编辑：改名称与简介（voice_update），行内展开表单。
export function VoiceEditForm({ voice, setNotice, onRefresh, onClose }: {
  voice: Voice; setNotice: SetText; onRefresh: () => void; onClose: () => void;
}) {
  const [title, setTitle] = useState(voice.title);
  const [description, setDescription] = useState(voice.description);
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: () => api.voice_update({
      id: voice.id, title: title.trim(), description: description.trim(),
    }),
    onSuccess: (r) => {
      setNotice(`已保存声线「${r.title}」`);
      onRefresh();
      onClose();
    },
    onError: (e) => setError(errMsg(e, "保存失败，请稍后重试")),
  });
  return (
    <div className="mt-3 grid gap-2.5 rounded-[var(--radius)] bg-[var(--surface-subtle)] p-3">
      <TextField label="声线名称" value={title} onChange={setTitle} />
      <TextField label="声线简介" value={description} onChange={setDescription}
        textarea rows={2} placeholder="只写音色描述，模型信息在分组标题行" />
      {error && (
        <p role="alert" className="text-sm" style={{ color: "var(--bad)" }}>{error}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={save.isPending} className={btnPrimary}
          aria-label={`保存声线${voice.title}的编辑`}
          onClick={() => {
            if (!title.trim()) { setError("声线名称不能为空"); return; }
            if (title.trim().length > 80) { setError("声线名称最长 80 字"); return; }
            if (description.trim().length > 300) { setError("声线简介最长 300 字"); return; }
            setError("");
            save.mutate();
          }}>
          {save.isPending ? "保存中…" : "保存"}
        </button>
        <button type="button" className={btnGhost} onClick={onClose}>取消</button>
      </div>
    </div>
  );
}

interface VoiceNowProps {
  current: Voice | undefined;
  voices: Voice[];
  params: Params | null;
  showParams: boolean;
  setShowParams: Dispatch<SetStateAction<boolean>>;
  genText: string;
  setGenText: SetText;
  genResult: { clipId: number; audioUrl: string | null; voiceTitle: string; service: string } | null;
  genJobId: string | null;
  genError: string;
  syncedRefId: string | null | undefined;
  voiceReplyEnabled: boolean;
  setNotice: SetText;
  onRefresh: () => void;
  setVoiceReply: Mutate<boolean>;
  generate: Mutate<string>;
  markSync: Mutate<void>;
}

export function VoiceNowSegment({
  current, voices, params, showParams, setShowParams, genText, setGenText,
  genResult, genJobId, genError, syncedRefId, voiceReplyEnabled, setNotice,
  onRefresh, setVoiceReply, generate, markSync,
}: VoiceNowProps) {
  const [editingCurrent, setEditingCurrent] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const moreMenuRef = useDismissMenu(showMore, () => setShowMore(false));
  return (<div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-5">
      {current && (
        <article className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
          <p className="text-xs font-medium tracking-wide" style={{ color: "var(--accent)" }}>
            当前声线
          </p>
          <h3 className="font-serif-d mt-1 text-xl font-semibold leading-snug">
            {cleanVoiceTitle(current.title)}
            <span className="ml-2 align-middle text-sm font-normal text-[var(--dim)]">
              {SERVICE_LABEL[current.service] ?? current.service}
              {displayAuthor(current.author) ? ` · ${displayAuthor(current.author)}` : ""}
            </span>
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{current.description}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <VoiceSampleButton voice={current} setNotice={setNotice}
              onRefresh={onRefresh} />
            <button type="button" aria-expanded={editingCurrent}
              aria-label={`编辑当前声线${current.title}`}
              onClick={() => setEditingCurrent((v) => !v)}
              className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-sm">
              编辑
            </button>
            <button type="button" aria-expanded={showParams}
              onClick={() => setShowParams((v) => !v)}
              className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-sm">
              {showParams ? "收起声音参数" : "编辑声音参数"}
            </button>
            <span ref={moreMenuRef} className="relative">
              <button type="button" aria-haspopup="menu" aria-expanded={showMore}
                aria-label="当前声线更多操作" onClick={() => setShowMore((v) => !v)}
                className="cursor-pointer rounded-full px-2.5 py-1.5 text-sm text-[var(--dim)] transition hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]">
                ⋯
              </button>
              {showMore && (
                <span role="menu" aria-label="当前声线更多操作"
                  className="anim-modal absolute right-0 top-full z-30 mt-2 block w-44 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[var(--shadow-card)]">
                  <button type="button" role="menuitem" disabled={markSync.isPending}
                    className="block w-full cursor-pointer rounded-lg px-3 py-2 text-left text-sm transition hover:bg-[var(--surface-subtle)] disabled:opacity-40"
                    onClick={() => { setShowMore(false); markSync.mutate(); }}>
                    {markSync.isPending ? "标记中…"
                      : syncedRefId && syncedRefId === current.refId
                        ? "已标记同步" : "标记同步"}
                  </button>
                </span>
              )}
            </span>
          </div>
          {editingCurrent && (
            <VoiceEditForm voice={current} setNotice={setNotice}
              onRefresh={onRefresh} onClose={() => setEditingCurrent(false)} />
          )}
          {showParams && params && <ParamsEditor params={params} />}
          {showParams && !params && (
            <p className="mt-3 text-sm text-[var(--dim)]">声音参数还没保存过，生成时用各服务默认参数；保存一次后这里可逐项改。</p>
          )}
        </article>
      )}

      {voices.length > 0 && (
        <div className="mt-5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-1 lg:mt-4">
          <SwitchRow label="对话语音"
            desc={voiceReplyEnabled
              ? `开着：支线旁聊里TA回复先出文字，再附${current ? `「${cleanVoiceTitle(current.title)}」（${SERVICE_LABEL[current.service] ?? current.service}）` : "当前声线"}的语音`
              : "关着：支线旁聊只出文字"}
            checked={voiceReplyEnabled}
            disabled={setVoiceReply.isPending}
            onChange={(v) => setVoiceReply.mutate(v)} />
        </div>
      )}

      {voices.length > 0 && current && (
        <div className="mt-5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 lg:col-start-2">
          <h3 className="text-sm font-semibold">
            试听台 · 生成新语音
            <span className="ml-2 text-xs font-normal text-[var(--dim)]">
              用当前声线「{cleanVoiceTitle(current.title)}」生成
            </span>
          </h3>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="中性试听预设">
            {["嗨，今天过得怎么样？", "晚点有空的话，要不要聊两句？", "忙了一天了，记得早点休息。"].map((t) => (
              <button key={t} type="button" onClick={() => setGenText(t)}
                className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm">
                {t}
              </button>
            ))}
          </div>
          {genError && (
            <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-sm"
              style={{ backgroundColor: "var(--bad-soft)", color: "var(--bad)" }}>
              <span className="min-w-0 flex-1">{genError}</span>
              <button type="button" disabled={generate.isPending || Boolean(genJobId) || !genText.trim()}
                className="shrink-0 rounded-full border border-current px-3 py-1 text-xs font-medium disabled:opacity-50"
                onClick={() => generate.mutate(genText.trim())}>
                重试
              </button>
            </div>
          )}
          <div className="mt-3">
            <TextField label="要TA说的话" value={genText} onChange={setGenText}
              textarea rows={2} placeholder="输入想试听的一句话…" />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" disabled={generate.isPending || Boolean(genJobId)} className={btnPrimary}
              onClick={() => {
                if (!genText.trim()) { setNotice("先填想试听的话"); return; }
                generate.mutate(genText.trim());
              }}>
              {generate.isPending || genJobId ? "生成中…" : "生成语音"}
            </button>
            {genResult?.audioUrl && (
              <PlayButton label="播放刚生成的语音" playLabel="播放刚生成的语音"
                track={{
                  id: `clip-${genResult.clipId}`,
                  title: `${genResult.voiceTitle} · 刚生成的语音`,
                  subtitle: SERVICE_LABEL[genResult.service] ?? genResult.service,
                  src: genResult.audioUrl,
                }} />
            )}
          </div>
        </div>
      )}

  </div>);
}

interface VoiceAddProps {
  fishQuery: string;
  setFishQuery: SetText;
  fishTag: string;
  setFishTag: SetText;
  fishItems: FishVoiceItem[];
  setFishItems: (items: FishVoiceItem[]) => void;
  fishJobId: string | null;
  setFishJobId: (id: string | null) => void;
  manualTitle: string;
  setManualTitle: SetText;
  manualRefId: string;
  setManualRefId: SetText;
  reuseVoiceId: string;
  setReuseVoiceId: SetText;
  reuseQ: {
    isPending: boolean;
    error: Error | null;
    data: { items: ReuseItem[] } | undefined;
  };
  searchChips: string[];
  setNotice: SetText;
  fishSearch: Mutate<void>;
  addVoice: MutateOpt<Parameters<typeof api.voice_add>[0]>;
  loadDefaults: Mutate<void>;
  reuseCopy: Mutate<number>;
}

export function VoiceAddSegment({
  fishQuery, setFishQuery, fishTag, setFishTag, fishItems, setFishItems,
  fishJobId, setFishJobId, manualTitle, setManualTitle, manualRefId,
  setManualRefId, reuseVoiceId, setReuseVoiceId, reuseQ, searchChips,
  setNotice, fishSearch, addVoice, loadDefaults, reuseCopy,
}: VoiceAddProps) {
  return (<>
      {(
        <div className="mt-5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
          <h3 className="text-sm font-semibold">
            Fish Audio 在线搜声线
            <span className="ml-2 text-xs font-normal text-[var(--dim)]">
              搜到的可一键添加
            </span>
          </h3>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="快捷搜索词">
            {searchChips.map((chip) => (
              <button key={chip} type="button"
                onClick={() => { setFishQuery(chip); setFishItems([]); setFishJobId(null); }}
                className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm">
                {chip}
              </button>
            ))}
            <span className="self-center text-xs text-[var(--dim)]">点词填入，再点在线搜声线</span>
          </div>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            <TextField label="声线关键词" value={fishQuery} onChange={setFishQuery}
              placeholder="如：沉稳 / 温柔 / 清亮 / 幽默" />
            <div>
              <label className={labelCls} htmlFor="fish-gender-tag">声线性别（可选）</label>
              <select id="fish-gender-tag" value={fishTag}
                onChange={(e) => setFishTag(e.target.value)}
                className={`${inputCls} mt-1`}>
                <option value="">全部</option>
                <option value="female">女声</option>
                <option value="male">男声</option>
                <option value="neutral">中性</option>
              </select>
            </div>
          </div>
          <button type="button" disabled={fishSearch.isPending || Boolean(fishJobId)}
            className={`${btnPrimary} mt-3`}
            onClick={() => fishSearch.mutate()}>
            {fishSearch.isPending || fishJobId ? "在线搜索中…" : "在线搜声线"}
          </button>
          {fishItems.length > 0 && (
            <ul className="mt-3 divide-y divide-[var(--border)]" aria-label="Fish 搜到的声线">
              {fishItems.map((i) => (
                <li key={i.refId} className="flex items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{i.title}</p>
                    {i.description && (
                      <p className="mt-0.5 line-clamp-2 text-sm text-[var(--dim)]">{i.description}</p>
                    )}
                    <p className="mt-1 text-xs text-[var(--dim)]">
                      {[displayAuthor(i.author), i.likeCount > 0 ? `喜欢 ${i.likeCount}` : "",
                        i.taskCount > 0 ? `用过 ${i.taskCount} 次` : "",
                        displayTags(i.tags).join(" / ")].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <button type="button" disabled={i.added || addVoice.isPending}
                    aria-label={`添加声线${i.title}进列表`}
                    onClick={() => addVoice.mutate({
                      title: i.title, author: i.author,
                      description: i.description, refId: i.refId,
                      service: "fish", tags: i.tags,
                      likeCount: i.likeCount, taskCount: i.taskCount,
                    })}
                    className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm disabled:opacity-40">
                    {i.added ? "已在列表" : "添加"}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 border-t border-[var(--border)] pt-3">
            <h4 className="text-sm font-semibold">手动添加声线</h4>
            <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
              <TextField label="声线名称" value={manualTitle} onChange={setManualTitle} />
              <TextField label="Fish 音色编号" value={manualRefId} onChange={setManualRefId} />
            </div>
            <button type="button" disabled={addVoice.isPending} className={`${btnGhost} mt-3`}
              onClick={() => {
                if (!manualTitle.trim() || !manualRefId.trim()) {
                  setNotice("声线名称和音色编号都要填");
                  return;
                }
                addVoice.mutate(
                  { title: manualTitle.trim(), refId: manualRefId.trim(), service: "fish" },
                  { onSuccess: () => { setManualTitle(""); setManualRefId(""); } },
                );
              }}>
              添加声线
            </button>
          </div>
        </div>
      )}


      {(
        <div className="mt-5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
          <h3 className="text-sm font-semibold">
            默认音色与跨角色复用
            <span className="ml-2 text-xs font-normal text-[var(--dim)]">
              零密钥预置音色按角色性别载入；复用只复制服务/编号/标签，不复制历史录音
            </span>
          </h3>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={loadDefaults.isPending} className={btnGhost}
              onClick={() => loadDefaults.mutate()}>
              {loadDefaults.isPending ? "载入中…" : "载入默认音色"}
            </button>
          </div>
          <div className="mt-4 border-t border-[var(--border)] pt-3">
            <h4 className="text-sm font-semibold">从其他角色复用声线</h4>
            {reuseQ.isPending && <Skeleton label="加载其他角色声线" />}
            {reuseQ.error && (
              <p role="alert" className="mt-2 text-sm" style={{ color: "var(--bad)" }}>
                加载失败：{errMsg(reuseQ.error, "未知错误")}
              </p>
            )}
            {reuseQ.data && reuseQ.data.items.length === 0 && (
              <p className="mt-2 text-sm text-[var(--dim)]">其他角色还没有可复用的声线。</p>
            )}
            {reuseQ.data && reuseQ.data.items.length > 0 && (
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <div className="min-w-[240px] flex-1">
                  <label className={labelCls} htmlFor="voice-reuse-select">选择要复用的声线</label>
                  <select id="voice-reuse-select" value={reuseVoiceId}
                    onChange={(e) => setReuseVoiceId(e.target.value)}
                    className={`${inputCls} mt-1`}>
                    <option value="">先选一条声线</option>
                    {reuseQ.data.items.map((i) => (
                      <option key={i.voiceId} value={i.voiceId}>
                        {i.characterName} · {i.title}（{SERVICE_LABEL[i.service] ?? i.service}）
                      </option>
                    ))}
                  </select>
                </div>
                <button type="button" disabled={reuseCopy.isPending || !reuseVoiceId}
                  className={btnPrimary}
                  onClick={() => {
                    if (!reuseVoiceId) { setNotice("先选要复用的声线"); return; }
                    reuseCopy.mutate(Number(reuseVoiceId));
                  }}>
                  {reuseCopy.isPending ? "复用中…" : "复用到当前角色"}
                </button>
                {!reuseVoiceId && <span className="self-center text-xs text-[var(--dim)]">先选一条声线。</span>}
              </div>
            )}
          </div>
        </div>
      )}

  </>);
}

interface VoiceLibraryProps {
  current: Voice | undefined;
  voices: Voice[];
  clips: Clip[];
  presets: Preset[];
  services: string[];
  shownServices: string[];
  serviceFilter: string;
  setServiceFilter: SetText;
  presetName: string;
  setPresetName: SetText;
  presetText: string;
  setPresetText: SetText;
  editingPresetId: number | null;
  setEditingPresetId: (id: number | null) => void;
  editPresetName: string;
  setEditPresetName: SetText;
  editPresetText: string;
  setEditPresetText: SetText;
  setSegment: (seg: "now" | "library" | "add") => void;
  setNotice: SetText;
  onRefresh: () => void;
  setCurrent: Mutate<number>;
  savePreset: MutateOpt<Parameters<typeof api.voice_preset_save>[0]>;
  deletePreset: Mutate<number>;
  applyPreset: Mutate<{ name: string; text: string;
    params: Record<string, string | number | boolean> }>;
  deleteClip: Mutate<number>;
  deleteVoice: Mutate<number>;
  loadDefaults: Mutate<void>;
}

export function VoiceLibrarySegment({
  current, voices, clips, presets, services, shownServices, serviceFilter,
  setServiceFilter, presetName, setPresetName, presetText, setPresetText,
  editingPresetId, setEditingPresetId, editPresetName, setEditPresetName,
  editPresetText, setEditPresetText, setSegment, setNotice, onRefresh, setCurrent,
  savePreset, deletePreset, applyPreset, deleteClip, deleteVoice, loadDefaults,
}: VoiceLibraryProps) {
  const [editingVoiceId, setEditingVoiceId] = useState<number | null>(null);
  const [genderFilter, setGenderFilter] = useState<"all" | "女声" | "男声">("all");
  const [styleFilter, setStyleFilter] = useState("");
  // 风格候选只留真风格词的中文显示名（同义去重）；筛选按显示名等价匹配原 tag
  const styleTags = [...new Set(voices.flatMap((v) => displayTags(v.tags))
    .filter((t) => !GENDER_LABELS.has(t)))];
  // 切角色后当前风格在新角色可用列表不再命中则自动重置（v1.9.3），
  // 不留一个筛不出任何声线的幽灵筛选。
  const styleTagsKey = styleTags.join("\u0000");
  useEffect(() => {
    if (styleFilter && !styleTagsKey.split("\u0000").includes(styleFilter)) {
      setStyleFilter("");
    }
  }, [styleFilter, styleTagsKey]);
  const filteredVoices = voices.filter((v) =>
    (genderFilter === "all" || displayTags(v.tags).includes(genderFilter))
    && (!styleFilter || displayTags(v.tags).includes(styleFilter)));
  const shownGroups = shownServices
    .map((service) => ({ service, group: filteredVoices.filter((v) => v.service === service) }))
    .filter(({ group }) => group.length > 0);
  return (<div className="flex flex-col lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-6">
      {voices.length === 0 && (
        <div className="mt-5 rounded-[var(--radius)] bg-[var(--surface-subtle)] p-5 text-center">
          <p className="text-sm leading-relaxed text-[var(--dim)]">
            还没有声线。先载入零密钥默认音色，或去「添加与复用」在线搜、从其他角色复用，添加后这里会列出全部声线与预设。
          </p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <button type="button" disabled={loadDefaults.isPending} className={btnPrimary}
              onClick={() => loadDefaults.mutate()}>
              {loadDefaults.isPending ? "载入中…" : "载入默认音色"}
            </button>
            <button type="button" className={btnGhost} onClick={() => setSegment("add")}>
              去添加与复用
            </button>
          </div>
        </div>
      )}
      {voices.length > 0 && (
        <div className="mt-5">
          <h3 className={h3}>全部声线（按服务筛选，一键切换当前）</h3>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="按服务筛选声线">
            {([["all", `全部 ${voices.length}`],
              ...services.map((s): [string, string] =>
                [s, `${SERVICE_LABEL[s] ?? s} ${voices.filter((v) => v.service === s).length}`]),
            ] as [string, string][]).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={serviceFilter === key}
                onClick={() => setServiceFilter(key)}
                className={`rounded-full px-3.5 py-1.5 text-sm transition-colors ${serviceFilter === key
                  ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                  : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="按性别筛选声线">
            {([["all", "全部"], ["女声", "女声"], ["男声", "男声"]] as const).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={genderFilter === key}
                aria-label={`按性别筛选：${label}`}
                onClick={() => setGenderFilter(key)}
                className={`rounded-full px-3.5 py-1.5 text-sm transition-colors ${genderFilter === key
                  ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                  : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"}`}>
                {label}
              </button>
            ))}
          </div>
          {styleTags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="按风格筛选声线">
              <button type="button" aria-pressed={!styleFilter}
                aria-label="按风格筛选：全部风格"
                onClick={() => setStyleFilter("")}
                className={`rounded-full px-3 py-1 text-xs transition-colors ${!styleFilter
                  ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                  : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"}`}>
                全部风格
              </button>
              {styleTags.map((t) => (
                <button key={t} type="button" aria-pressed={styleFilter === t}
                  aria-label={`按风格筛选：${t}`}
                  onClick={() => setStyleFilter(styleFilter === t ? "" : t)}
                  className={`whitespace-nowrap rounded-full px-3 py-1 text-xs transition-colors ${styleFilter === t
                    ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                    : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"}`}>
                  {t}
                </button>
              ))}
            </div>
          )}
          {filteredVoices.length === 0 && (
            <p className="mt-3 text-sm text-[var(--dim)]">
              这个筛选下没有声线，换个性别或风格看看。
            </p>
          )}
        </div>
      )}

      {shownGroups.map(({ service, group }) => {
        return (
          <div key={service} className="mt-7">
            <h3 className={h3}>
              {SERVICE_LABEL[service] ?? service}
              <span className="ml-2 text-xs font-normal text-[var(--dim)]">
                {group.length} 条{SERVICE_NOTE[service] ? ` · ${SERVICE_NOTE[service]}` : ""}
              </span>
            </h3>
            <ul className="mt-2 divide-y divide-[var(--border)]">
              {group.map((v) => (
                <li key={v.id} className="py-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        {cleanVoiceTitle(v.title)}
                        {v.isCurrent && (
                          <span className="ml-2 rounded-md bg-[var(--accent)] px-2 py-0.5 text-[11px] font-medium text-[var(--on-accent)]">当前</span>
                        )}
                      </p>
                      <p className="mt-0.5 text-sm leading-relaxed text-[var(--dim)]">{v.description}</p>
                      <p className="mt-1 text-xs text-[var(--dim)]">
                        {[displayAuthor(v.author), v.likeCount > 0 ? `喜欢 ${v.likeCount}` : "",
                          v.taskCount > 0 ? `用过 ${v.taskCount} 次` : "",
                          displayTags(v.tags).join(" / ")].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <span className="flex shrink-0 flex-col items-end gap-1.5">
                      {!v.isCurrent && (
                        <button type="button" disabled={setCurrent.isPending}
                          aria-label={`把声线${v.title}（${SERVICE_LABEL[v.service] ?? v.service}）设为当前`}
                          onClick={() => setCurrent.mutate(v.id)}
                          className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm disabled:opacity-40">
                          {setCurrent.isPending ? "切换中…" : "设为当前"}
                        </button>
                      )}
                      <button type="button"
                        aria-expanded={editingVoiceId === v.id}
                        aria-label={`编辑声线${v.title}`}
                        onClick={() => setEditingVoiceId(
                          editingVoiceId === v.id ? null : v.id)}
                        className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm">
                        编辑
                      </button>
                      <ConfirmButton label="删除声线" confirmLabel="确认删除这条声线"
                        disabled={deleteVoice.isPending}
                        onConfirm={() => deleteVoice.mutate(v.id)} />
                    </span>
                  </div>
                  <div className="mt-2">
                    <VoiceSampleButton voice={v} setNotice={setNotice}
                      onRefresh={onRefresh} />
                  </div>
                  {editingVoiceId === v.id && (
                    <VoiceEditForm voice={v} setNotice={setNotice}
                      onRefresh={onRefresh}
                      onClose={() => setEditingVoiceId(null)} />
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {voices.length > 0 && (
        <div className="mt-7">
          <h3 className={h3}>
            声音预设
            <span className="ml-2 text-xs font-normal text-[var(--dim)]">{presets.length} 个</span>
          </h3>
          <details className="mt-3 rounded-[var(--radius)] bg-[var(--surface-subtle)] p-4">
            <summary className="cursor-pointer text-sm font-semibold">新增预设（绑定当前声线，参数取当前快照）</summary>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              <TextField label="预设名称" value={presetName} onChange={setPresetName} />
              <TextField label="试听文本" value={presetText} onChange={setPresetText} />
            </div>
            <button type="button" disabled={savePreset.isPending} className={`${btnPrimary} mt-3`}
              onClick={() => {
                if (!presetName.trim()) { setNotice("先填预设名称"); return; }
                savePreset.mutate(
                  { name: presetName.trim(), text: presetText.trim(), voiceId: current?.id },
                  { onSuccess: () => { setPresetName(""); setPresetText(""); } },
                );
              }}>
              新增预设
            </button>
          </details>
          {presets.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--dim)]">暂无预设，用上面表单新增一个。</p>
          ) : (
            <ul className="mt-2 divide-y divide-[var(--border)]">
              {presets.map((p) => (
                <li key={p.id} className="py-3">
                  {editingPresetId === p.id ? (
                    <div className="grid gap-2.5">
                      <TextField label="预设名称" value={editPresetName} onChange={setEditPresetName} />
                      <TextField label="试听文本" value={editPresetText} onChange={setEditPresetText} textarea rows={2} />
                      <div className="flex flex-wrap gap-2">
                        <button type="button" disabled={savePreset.isPending} className={btnPrimary}
                          onClick={() => savePreset.mutate(
                            { id: p.id, name: editPresetName.trim(), text: editPresetText.trim() },
                            { onSuccess: () => setEditingPresetId(null) },
                          )}>
                          保存预设
                        </button>
                        <button type="button" className={btnGhost}
                          onClick={() => setEditingPresetId(null)}>取消</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="text-sm font-medium">
                        {p.name}
                        <span className="ml-2 text-xs font-normal text-[var(--dim)]">
                          {p.voiceTitle || "未绑定声线"} · {fmtTime(p.sourceCreatedAt)}
                        </span>
                      </p>
                      {p.text && <p className="mt-0.5 text-sm text-[var(--dim)]">{p.text}</p>}
                      {(typeof p.params.speed === "number" || typeof p.params.volume === "number") && (
                        <p className="mt-0.5 text-xs text-[var(--dim)]">
                          语速 {typeof p.params.speed === "number" ? p.params.speed : 1}
                          {" · "}音量 {typeof p.params.volume === "number" ? p.params.volume : 1}
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" className={btnPrimary}
                          disabled={applyPreset.isPending}
                          aria-label={`套用预设${p.name}并去试听`}
                          onClick={() => applyPreset.mutate({
                            name: p.name, text: p.text, params: p.params,
                          })}>
                          {applyPreset.isPending ? "套用中…" : "套用并去试听"}
                        </button>
                        <button type="button" className={btnGhost}
                          onClick={() => {
                            setEditingPresetId(p.id);
                            setEditPresetName(p.name);
                            setEditPresetText(p.text);
                          }}>
                          编辑
                        </button>
                        <ConfirmButton label="删除预设" confirmLabel="确认删除这个预设"
                          disabled={deletePreset.isPending}
                          onConfirm={() => deletePreset.mutate(p.id)} />
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {voices.length > 0 && (
        <div className="mt-7">
          <h3 className={h3}>
            生成记录
            <span className="ml-2 text-xs font-normal text-[var(--dim)]">{clips.length} 条</span>
          </h3>
          {clips.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--dim)]">暂无生成记录。</p>
          ) : (
            <ul className="mt-2 divide-y divide-[var(--border)]">
              {clips.map((c) => (
                <li key={c.id} className="py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium">
                      {c.voiceTitle}
                      <span className="ml-2 text-xs font-normal text-[var(--dim)]">
                        {SERVICE_LABEL[c.service] ?? c.service}
                        {c.sizeBytes ? ` · ${(c.sizeBytes / 1024 / 1024).toFixed(2)} MB` : ""}
                        {" · "}{fmtTime(c.sourceCreatedAt)}
                      </span>
                      {(c.status === "pending" || c.status === "generating") && (
                        <span role="status" className="ml-2 rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                          生成中…
                        </span>
                      )}
                      {(c.status === "failed" || c.status === "error") && (
                        <span role="status" className="ml-2 rounded-md px-2 py-0.5 text-[11px] font-medium"
                          style={{ backgroundColor: "var(--bad-soft)", color: "var(--bad)" }}>
                          生成失败
                        </span>
                      )}
                    </p>
                    <span className="flex flex-wrap items-center gap-2">
                      {c.audioUrl && (
                        <PlayButton label={`播放生成记录${c.voiceTitle}`}
                          track={{
                            id: `clip-${c.id}`, title: `${c.voiceTitle} · 生成记录`,
                            subtitle: SERVICE_LABEL[c.service] ?? c.service,
                            src: c.audioUrl,
                          }} />
                      )}
                      <ConfirmButton label="删除记录" confirmLabel="确认删除这条生成记录"
                        disabled={deleteClip.isPending}
                        onConfirm={() => deleteClip.mutate(c.id)} />
                    </span>
                  </div>
                  {(c.status === "failed" || c.status === "error") && (
                    <p role="alert" className="mt-1.5 text-sm" style={{ color: "var(--bad)" }}>
                      {clipErrorText(c)}
                    </p>
                  )}
                  {(c.status === "pending" || c.status === "generating") && (
                    <p role="status" className="mt-1.5 text-sm text-[var(--dim)]">
                      正在生成，好了这里会出现播放条，刷新页面也不会丢。
                    </p>
                  )}
                  <details className="mt-2">
                    <summary className="cursor-pointer text-sm text-[var(--dim)]">
                      生成文本（{c.text.length} 字）
                    </summary>
                    <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{c.text}</p>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

  </div>);
}

