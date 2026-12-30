import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { SaveBar, SwitchRow, errMsg, inputCls, labelCls } from "../edit-ui";

// 声音参数编辑器（v1.7.2 从 VoiceTab 拆出）
const PARAM_LABEL: Record<string, string> = {
  language: "语言", model_fish: "Fish 模型", model_speechify: "Speechify 模型",
  model_inworld: "Inworld 模型", model_gemini: "Gemini 模型", model_edge: "Edge 模型",
  speed: "语速", volume: "音量", temperature: "温度",
  format: "格式", top_p: "top_p", repetition_penalty: "重复惩罚",
  mp3_bitrate: "MP3 码率", chunk_length: "分块长度",
  min_chunk_length: "最小分块", max_new_tokens: "最大 token",
  sendMode: "发送模式", emotion: "情绪",
};
export type Params = Record<string, string | number | boolean>;

const PARAM_DEFAULTS: Params = {
  language: "zh", speed: 1, volume: 1,
  model_fish: "", model_speechify: "", model_inworld: "",
  model_gemini: "", model_edge: "",
};
function normalizedParams(p: Params): Params {
  const out: Params = { ...PARAM_DEFAULTS };
  for (const [k, v] of Object.entries(p)) {
    if (k === "model" || k === "service") continue; // 旧键不参与 dirty
    out[k] = v;
  }
  return out;
}
function paramsEqual(a: Params, b: Params): boolean {
  const na = normalizedParams(a); const nb = normalizedParams(b);
  const keys = new Set([...Object.keys(na), ...Object.keys(nb)]);
  for (const k of keys) if (String(na[k] ?? "") !== String(nb[k] ?? "")) return false;
  return true;
}
export function ParamsEditor({ params }: { params: Params }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Params>(() => normalizedParams(params));
  const [feedback, setFeedback] = useState("");
  // v1.7.0 dirty 按键值归一比较：默认键/键序/旧 model+service 不再误报
  const dirty = !paramsEqual(form, params);
  const save = useMutation({
    mutationFn: () => api.voice_params_save({ params: form }),
    onSuccess: (r) => {
      setForm(normalizedParams(r.params as Params));
      setFeedback("已保存声音参数");
    },
    onError: (e) => setFeedback(errMsg(e, "保存失败")),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["voice-state"] }),
  });
  // 语言/语速/音量/五家模型始终展示（空模型=服务端默认）；旧 model/service 不重复展示
  const ALWAYS = ["language", "speed", "volume", "model_fish", "model_speechify",
    "model_inworld", "model_gemini", "model_edge"];
  const keys = [...ALWAYS, ...Object.keys(params).filter(
    (k) => PARAM_LABEL[k] && !ALWAYS.includes(k) && k !== "model" && k !== "service")];
  return (
    <div className="mt-4 border-t border-[var(--border)] pt-3">
      <p className="text-sm text-[var(--dim)]">
        保存后下次生成按新参数走。
      </p>
      <div className="mt-3 grid gap-3.5 sm:grid-cols-2">
        {keys.map((k) => {
          const v = form[k];
          if (typeof v === "boolean") {
            return (
              <SwitchRow key={k} label={PARAM_LABEL[k] ?? k} checked={v}
                onChange={(next) => { setForm({ ...form, [k]: next }); setFeedback(""); }} />
            );
          }
          return (
            <div key={k} className="min-w-0">
              <label className={labelCls} htmlFor={`param-${k}`}>{PARAM_LABEL[k] ?? k}</label>
              <input id={`param-${k}`}
                type={typeof form[k] === "number" ? "number" : "text"}
                step="any" value={String(v ?? "")}
                onChange={(e) => {
                  const raw = e.target.value;
                  setForm({
                    ...form,
                    [k]: typeof form[k] === "number"
                      ? (raw === "" ? 0 : Number(raw)) : raw,
                  });
                  setFeedback("");
                }}
                className={`${inputCls} mt-1`} />
            </div>
          );
        })}
      </div>
      <SaveBar dirty={dirty} saving={save.isPending} feedback={feedback}
        saveLabel="保存声音参数" onSave={() => save.mutate()} />
    </div>
  );
}

