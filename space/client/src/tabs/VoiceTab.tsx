import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { btnGhost, btnPrimary, h2 } from "../ui";
import { useNoticeToast } from "../toast";
import { Skeleton, useActiveCharacterId } from "../shared-ui";
import { errMsg } from "../edit-ui";

const SERVICE_ORDER = ["fish", "speechify", "inworld", "gemini", "edge"];
import { SERVICE_LABEL, VoiceAddSegment, VoiceLibrarySegment, VoiceNowSegment, type FishVoiceItem } from "./voice-segments";
export default function VoiceTab({ seg, onSeg }: {
  seg: string;
  onSeg: (seg?: string) => void;
}) {
  const queryClient = useQueryClient();
  const setNotice = useNoticeToast();
  const [showParams, setShowParams] = useState(false);
  const [serviceFilter, setServiceFilter] = useState("all");
  const [presetName, setPresetName] = useState("");
  const [presetText, setPresetText] = useState("");
  const [genText, setGenText] = useState("");
  const [genResult, setGenResult] = useState<{
    clipId: number; audioUrl: string | null; voiceTitle: string; service: string;
  } | null>(null);
  const [genJobId, setGenJobId] = useState<string | null>(null);
  const [genError, setGenError] = useState("");
  const [editingPresetId, setEditingPresetId] = useState<number | null>(null);
  const [fishQuery, setFishQuery] = useState("");
  const [fishTag, setFishTag] = useState("");
  const [fishJobId, setFishJobId] = useState<string | null>(null);
  const [fishItems, setFishItems] = useState<FishVoiceItem[]>([]);
  const [manualTitle, setManualTitle] = useState("");
  const [manualRefId, setManualRefId] = useState("");
  const [editPresetName, setEditPresetName] = useState("");
  const [editPresetText, setEditPresetText] = useState("");
  // P2 三段走 URL hash 深链（#tab=voice&seg=library|add），切角色保留分段
  const segment: "now" | "library" | "add" =
    seg === "library" ? "library" : seg === "add" ? "add" : "now";
  const setSegment = (next: "now" | "library" | "add") =>
    onSeg(next === "now" ? undefined : next);
  const [reuseVoiceId, setReuseVoiceId] = useState("");
  const cid = useActiveCharacterId();
  // v2.0.21 切角色重置生成/搜声线临时状态，防串角残留轮询
  useEffect(() => {
    setGenJobId(null); setFishJobId(null);
    setGenResult(null); setFishItems([]);
    setGenError("");
  }, [cid]);
  const q = useQuery({ queryKey: ["voice-state", cid], queryFn: () => api.voice_get_state({}) });
  const invalidate = () => {
    for (const key of ["voice-state", "home-summary", "character-get", "backup-detail", "character-list"]) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
  const setCurrent = useMutation({
    mutationFn: (id: number) => api.voice_set_current({ id }),
    onSuccess: (r) => setNotice(`当前声线已换成「${r.title}」`),
    onError: (e) => setNotice(errMsg(e, "切换失败")),
    onSettled: invalidate,
  });
  const savePreset = useMutation({
    mutationFn: (args: Parameters<typeof api.voice_preset_save>[0]) => api.voice_preset_save(args),
    onSuccess: () => setNotice("已保存声音预设"),
    onError: (e) => setNotice(errMsg(e, "预设保存失败")),
    onSettled: invalidate,
  });
  const deletePreset = useMutation({
    mutationFn: (id: number) => api.voice_preset_delete({ id }),
    onSuccess: () => setNotice("已删除声音预设"),
    onError: (e) => setNotice(errMsg(e, "预设删除失败")),
    onSettled: invalidate,
  });
  const applyPreset = useMutation({
    mutationFn: async (preset: { name: string; text: string;
      params: Record<string, string | number | boolean> }) => {
      const speed = typeof preset.params.speed === "number" ? preset.params.speed : 1;
      const volume = typeof preset.params.volume === "number" ? preset.params.volume : 1;
      await api.voice_params_save({ params: { speed, volume } });
      return preset;
    },
    onSuccess: (preset) => {
      if (preset.text) setGenText(preset.text);
      setGenError("");
      setSegment("now");
      setNotice(`已套用预设「${preset.name}」，在试听台点生成语音即可试听`);
    },
    onError: (e) => setNotice(errMsg(e, "套用预设失败")),
    onSettled: invalidate,
  });
  const setVoiceReply = useMutation({
    mutationFn: (enabled: boolean) => api.voice_reply_setting_set({ enabled }),
    onSuccess: (r) => setNotice(r.voiceReplyEnabled
      ? "已开对话语音：支线里TA回复会附语音播放条"
      : "已关对话语音：支线只出文字，不生成语音"),
    onError: (e) => setNotice(errMsg(e, "开关保存失败")),
    onSettled: () => {
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ["story-list"] });
    },
  });
  const generate = useMutation({
    mutationFn: (text: string) => api.voice_generate({ text }),
    onMutate: () => setGenError(""),
    onSuccess: (r) => {
      setGenError("");
      setGenResult(null);
      setGenJobId(r.jobId);
      setNotice(`语音生成中（${r.voiceTitle} · ${SERVICE_LABEL[r.service] ?? r.service}），生成完这里会出现播放条`);
    },
    onError: (e) => {
      setGenError(errMsg(e, "语音生成失败，请稍后重试"));
    },
    onSettled: () => invalidate(),
  });
  useEffect(() => {
    if (!genJobId) return;
    let cancelled = false;
    let tries = 0; let errors = 0;
    const t = setInterval(() => {
      if (++tries > 75 || errors >= 8) {
        clearInterval(t); setGenJobId(null);
        setNotice("语音仍在后台生成，请稍后刷新看生成记录");
        return;
      }
      void api.voice_job_status({ jobId: genJobId })
        .then((r) => {
          if (cancelled) return;
          if (r.status === "done") {
            setGenJobId(null);
            setGenResult({
              clipId: r.clipId ?? 0, audioUrl: r.audioUrl,
              voiceTitle: r.voiceTitle, service: r.service,
            });
            setNotice(`已生成语音（${r.voiceTitle} · ${SERVICE_LABEL[r.service] ?? r.service}），点播放就能听，已存生成记录`);
            invalidate();
          } else if (r.status === "failed") {
            setGenJobId(null);
            setGenError(r.error || "语音生成失败，请稍后重试");
          }
        })
        .catch(() => { if (!cancelled) errors += 1; });
    }, 4000);
    return () => { cancelled = true; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [genJobId]);
  const deleteClip = useMutation({
    mutationFn: (id: number) => api.voice_clip_delete({ id }),
    onSuccess: () => setNotice("已删除生成记录"),
    onError: (e) => setNotice(errMsg(e, "删除失败")),
    onSettled: invalidate,
  });

  const fishSearch = useMutation({
    mutationFn: () => api.voice_search_fish({
      query: fishQuery.trim(), tag: fishTag.trim(),
    }),
    onSuccess: (r) => {
      setFishItems([]);
      setFishJobId(r.jobId);
      setNotice("正在 Fish Audio 在线搜声线，搜到后这里列出来可添加");
    },
    onError: (e) => setNotice(errMsg(e, "在线搜声线没启动起来，可重试")),
  });
  useEffect(() => {
    if (!fishJobId) return;
    let cancelled = false;
    let tries = 0; let errors = 0;
    const t = setInterval(() => {
      if (++tries > 30 || errors >= 5) {
        clearInterval(t); setFishJobId(null);
        setNotice("Fish 在线搜声线等太久了，先停下轮询，可重新搜索");
        return;
      }
      void api.voice_search_status({ jobId: fishJobId })
        .then((r) => {
          if (cancelled) return;
          if (r.status === "done") {
            setFishJobId(null);
            setFishItems(r.items);
            setNotice(r.items.length
              ? `已在 Fish 搜到 ${r.items.length} 条声线，点「添加」收进列表`
              : "Fish 没搜到符合的声线，换个关键词再搜");
          } else if (r.status === "failed") {
            setFishJobId(null);
            setNotice(`Fish 在线搜声线失败：${r.error}，可重试`);
          }
        })
        .catch(() => { if (!cancelled) errors += 1; });
    }, 4000);
    return () => { cancelled = true; clearInterval(t); };
  }, [fishJobId]);
  const addVoice = useMutation({
    mutationFn: (args: Parameters<typeof api.voice_add>[0]) => api.voice_add(args),
    onSuccess: (r) => {
      setNotice(`已添加声线「${r.title}」进列表`);
      setFishItems((items) => items.map((i) =>
        i.title === r.title ? { ...i, added: true } : i));
    },
    onError: (e) => setNotice(errMsg(e, "添加声线失败")),
    onSettled: invalidate,
  });
  const deleteVoice = useMutation({
    mutationFn: (id: number) => api.voice_delete({ id }),
    onSuccess: (r) => setNotice(r.promoted
      ? `已删除这条声线，当前声线自动换成「${r.promoted}」`
      : "已删除这条声线"),
    onError: (e) => setNotice(errMsg(e, "删除声线失败")),
    onSettled: invalidate,
  });
  const markSync = useMutation({
    mutationFn: () => api.voice_mark_sync({}),
    onSuccess: (r) => setNotice(
      `已标记同步：当前声线「${r.currentTitle}」，共 ${r.services} 家服务`),
    onError: (e) => setNotice(errMsg(e, "标记同步失败")),
    onSettled: invalidate,
  });

  const loadDefaults = useMutation({
    mutationFn: () => api.voice_load_defaults({}),
    onSuccess: (r) => setNotice(r.added.length
      ? `已载入默认音色：${r.added.join("、")}`
      : "默认音色已经在列表里了"),
    onError: (e) => setNotice(errMsg(e, "载入默认音色失败")),
    onSettled: invalidate,
  });
  const reuseQ = useQuery({
    queryKey: ["voice-reuse-list", cid],
    queryFn: () => api.voice_reuse_list({}),
    enabled: segment === "add",
  });
  const reuseCopy = useMutation({
    mutationFn: (sourceVoiceId: number) => api.voice_reuse_copy({ sourceVoiceId }),
    onSuccess: (r) => setNotice(`已从其他角色复用声线「${r.title}」`),
    onError: (e) => setNotice(errMsg(e, "复用声线失败")),
    onSettled: invalidate,
  });

  const hasPendingClip = (q.data?.clips ?? []).some(
    (c) => c.status === "pending" || c.status === "generating");
  useEffect(() => {
    if (!hasPendingClip || genJobId) return;
    let tries = 0;
    const t = setInterval(() => {
      if (++tries > 60) { clearInterval(t); return; }
      void queryClient.invalidateQueries({ queryKey: ["voice-state", cid] });
    }, 4000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPendingClip, genJobId, cid]);
  const voices = q.data?.voices ?? [];
  const current = voices.find((v) => v.isCurrent);
  const params = q.data?.params ?? null;
  const clips = q.data?.clips ?? [];
  const presets = q.data?.presets ?? [];
  const services = SERVICE_ORDER.filter((s) => voices.some((v) => v.service === s));
  const shownServices = serviceFilter === "all" ? services : services.filter((s) => s === serviceFilter);
  const gender = q.data?.characterGender ?? "undisclosed";
  const searchChips = gender === "female" || gender === "女" || gender === "女性"
    ? ["温柔", "清亮", "知性", "元气"]
    : gender === "male" || gender === "男" || gender === "男性"
      ? ["沉稳", "阳光", "磁低", "温润"]
      : ["自然", "温柔", "沉稳", "清亮"];
  const hasUsableVoice = voices.some((v) => v.refId);

  return (
    <section aria-label="声音" className="min-w-0 px-5 pt-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className={h2}>声音</h2>
        <span className="text-xs text-[var(--dim)]">
          {voices.length} 条声线 · 生成记录 {clips.length} 条
        </span>
      </div>
      {q.isPending && <Skeleton label="加载声音" />}
      {q.error && (
        <p role="alert" className="pt-4 text-sm" style={{ color: "var(--bad)" }}>
          加载失败：{errMsg(q.error, "未知错误")}
        </p>
      )}
      {!q.isPending && !hasUsableVoice && (
        <div className="mt-4 rounded-[var(--radius)] bg-[var(--surface-subtle)] p-5 text-center">
          <p className="text-sm leading-relaxed text-[var(--dim)]">
            还没有可用声线。载入零密钥默认音色即可开箱试听，
            也可以去「添加与复用」在线搜或从其他角色复用。
          </p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <button type="button" disabled={loadDefaults.isPending} className={btnPrimary}
              onClick={() => loadDefaults.mutate()}>
              {loadDefaults.isPending ? "载入中…" : "载入默认音色"}
            </button>
            <button type="button" className={btnGhost} onClick={() => setSegment("add")}>
              在线搜声线
            </button>
          </div>
        </div>
      )}
      <div className="mt-3 flex gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-1"
        role="tablist" aria-label="声音分段">
        {([["now", "当前与试听"], ["library", "全部声线"], ["add", "添加与复用"]] as const).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={segment === key}
            onClick={() => setSegment(key)}
            className={`min-w-0 flex-1 whitespace-nowrap rounded-full px-2 py-2 text-sm transition-colors ${
              segment === key
                ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                : "text-[var(--dim)]"}`}>
            {label}
          </button>
        ))}
      </div>

      {segment === "now" && (
        <VoiceNowSegment current={current} voices={voices} params={params}
          showParams={showParams} setShowParams={setShowParams}
          genText={genText} setGenText={setGenText} genResult={genResult}
          genJobId={genJobId} genError={genError}
          syncedRefId={q.data?.syncedRefId}
          voiceReplyEnabled={q.data?.voiceReplyEnabled ?? false}
          setNotice={setNotice} onRefresh={invalidate} setVoiceReply={setVoiceReply}
          generate={generate} markSync={markSync} />
      )}
      {segment === "add" && (
        <VoiceAddSegment fishQuery={fishQuery} setFishQuery={setFishQuery}
          fishTag={fishTag} setFishTag={setFishTag} fishItems={fishItems}
          setFishItems={setFishItems} fishJobId={fishJobId}
          setFishJobId={setFishJobId} manualTitle={manualTitle}
          setManualTitle={setManualTitle} manualRefId={manualRefId}
          setManualRefId={setManualRefId} reuseVoiceId={reuseVoiceId}
          setReuseVoiceId={setReuseVoiceId} reuseQ={reuseQ}
          searchChips={searchChips} setNotice={setNotice}
          fishSearch={fishSearch} addVoice={addVoice}
          loadDefaults={loadDefaults} reuseCopy={reuseCopy} />
      )}
      {segment === "library" && (
        <VoiceLibrarySegment current={current} voices={voices} clips={clips}
          presets={presets} services={services} shownServices={shownServices}
          serviceFilter={serviceFilter} setServiceFilter={setServiceFilter}
          presetName={presetName} setPresetName={setPresetName}
          presetText={presetText} setPresetText={setPresetText}
          editingPresetId={editingPresetId} setEditingPresetId={setEditingPresetId}
          editPresetName={editPresetName} setEditPresetName={setEditPresetName}
          editPresetText={editPresetText} setEditPresetText={setEditPresetText}
          setSegment={setSegment} setNotice={setNotice} onRefresh={invalidate} setCurrent={setCurrent}
          savePreset={savePreset} deletePreset={deletePreset}
          applyPreset={applyPreset}
          deleteClip={deleteClip} deleteVoice={deleteVoice}
          loadDefaults={loadDefaults} />
      )}
    </section>
  );
}
