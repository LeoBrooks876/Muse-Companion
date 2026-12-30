import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
const FIELDS = actionFields<typeof Actions>();
import { btnGhost, btnPrimary } from "./ui";
import { useNoticeToast } from "./toast";
import {
  ConfirmButton, ImagePick, TextField, errMsg, inputCls,
  labelCls, type PickedImage,
} from "./edit-ui";
import { FitImage, useInvalidateAll } from "./shared-ui";

// 主人身份（全局唯一）：主人就是账号使用者，全空间只有一张主人身份卡，
// 所有角色共用，不用同步到每个角色；角色侧只保留各自的称呼与关系
// （档案「设定 → 角色资料」里的称呼主人 / 关系）。
// 大厅「主人身份」段与档案「设定 → 主人身份卡」共用本组件，
// idPrefix 区分两处表单 id，避免同页重复。
export function OwnerIdentity({ idPrefix = "owner" }: { idPrefix?: string }) {
  const invalidate = useInvalidateAll();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["owner-profile"], queryFn: () => api.owner_profile_get({}), staleTime: 60_000,
    placeholderData: () => {
      const home = qc.getQueryData<Awaited<ReturnType<typeof api.home_summary>>>(["home-summary"]);
      return home?.owner ? { owner: { ...home.owner, ownerRole: "master" } } : undefined;
    },
  });
  const owner = q.data?.owner;
  const [gender, setGender] = useState<string | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [preferred, setPreferred] = useState<string | null>(null);
  const setFeedback = useNoticeToast();
  const save = useMutation({
    mutationFn: () => api.owner_profile_set({
      ownerGender: (gender ?? owner?.ownerGender ?? "undisclosed") as "male" | "female" | "other" | "undisclosed",
      ownerAddress: (address ?? owner?.ownerAddress ?? "主人").trim() || "主人",
      ownerRole: "master",
      ...(preferred ? { preferredCompanionGender: preferred as "female" | "male" | "custom" | "undisclosed" } : {}),
      includePartner: true,
    }),
    onSuccess: (r) => setFeedback(
      `已保存：默认对象${r.owner.preferredCompanionGender === "male" ? "男性（他）" : r.owner.preferredCompanionGender === "female" ? "女性（她）" : "未推断"}，称呼「${r.owner.ownerAddress}」。主人资料全局只有一份，所有角色共用。`),
    onError: (e) => setFeedback(errMsg(e, "保存失败")),
    onSettled: invalidate,
  });
  if (!owner) return <p className="text-sm text-[var(--dim)]">加载主人身份…</p>;
  return (
    <div className="space-y-3.5">
      <p className="text-sm text-[var(--dim)]">
        主人就是你本人：全局只有一份主人资料，所有角色共用，不用逐个角色填写、不用同步。
        每个角色只保留自己的称呼与关系，在该角色「设定 → 角色资料」里改。
      </p>
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
      <div>
        <label className={labelCls} htmlFor={`${idPrefix}-gender`}>主人性别</label>
        <select id={`${idPrefix}-gender`} aria-label="主人性别" className={`${inputCls} mt-1`}
          value={gender ?? owner.ownerGender} onChange={(e) => setGender(e.target.value)}>
          <option value="male">男生（默认女性对象）</option>
          <option value="female">女生（默认男性对象）</option>
          <option value="other">其他（不自动推断）</option>
          <option value="undisclosed">不透露（不自动推断）</option>
        </select>
      </div>
      <div>
        <label className={labelCls} htmlFor={`${idPrefix}-address`}>希望角色怎么称呼你</label>
        <input id={`${idPrefix}-address`} aria-label="希望角色怎么称呼你" className={`${inputCls} mt-1`} {...FIELDS.owner_profile_set.ownerAddress}
          value={address ?? owner.ownerAddress} onChange={(e) => setAddress(e.target.value)} />
      </div>
      <div>
        <label className={labelCls} htmlFor={`${idPrefix}-preferred`}>默认对象性别（可覆盖推断）</label>
        <select id={`${idPrefix}-preferred`} aria-label="默认对象性别" className={`${inputCls} mt-1`}
          value={preferred ?? owner.preferredCompanionGender}
          onChange={(e) => setPreferred(e.target.value)}>
          <option value="undisclosed">按主人性别自动推断</option>
          <option value="female">女性</option>
          <option value="male">男性</option>
          <option value="custom">自定义</option>
        </select>
      </div>
      </div>
      <button type="button" className={btnPrimary} disabled={save.isPending}
        onClick={() => save.mutate()}>
        保存主人身份
      </button>
      <OwnerPartnerCard defaultGender={owner.partnerGender} idPrefix={idPrefix} />
    </div>
  );
}

// 主人身份卡（全局唯一一份）：完整资料 + 参考图只填一次，所有角色
// 直接共用这一份；不再有角色侧副本，也不需要任何同步操作。
function OwnerPartnerCard({ defaultGender, idPrefix }: {
  defaultGender: string; idPrefix: string;
}) {
  const invalidate = useInvalidateAll();
  const q = useQuery({
    queryKey: ["owner-partner"], queryFn: () => api.owner_partner_get({}),
    staleTime: 30_000,
  });
  const partner = q.data?.partner ?? null;
  const strip = (v: string | undefined) =>
    !v || /待填写|示例占位/.test(v) ? "" : v;
  const [form, setForm] = useState<null | {
    name: string; callName: string; age: string; heightBuild: string;
    occupation: string; relationship: string; personality: string;
    outfit: string; likes: string; dislikes: string; appearance: string;
    togetherNote: string; gender: string;
  }>(null);
  const [feedback, setFeedback] = useState("");
  const [picked, setPicked] = useState<PickedImage | null>(null);
  const [caption, setCaption] = useState("");
  const loadedRef = useRef(0);
  useEffect(() => {
    if (!q.data || loadedRef.current === q.dataUpdatedAt) return;
    loadedRef.current = q.dataUpdatedAt;
    const p = q.data.partner;
    setForm({
      name: strip(p?.name), callName: strip(p?.callName), age: strip(p?.age),
      heightBuild: strip(p?.heightBuild), occupation: strip(p?.occupation),
      relationship: strip(p?.relationship), personality: strip(p?.personality),
      outfit: strip(p?.outfit), likes: strip(p?.likes),
      dislikes: strip(p?.dislikes), appearance: strip(p?.appearance),
      togetherNote: strip(p?.togetherNote),
      gender: p?.gender || defaultGender || "undisclosed",
    });
    setCaption(p?.refImageCaption ?? "");
  }, [q.data, q.dataUpdatedAt, defaultGender]);
  const act = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onError: (e) => setFeedback(errMsg(e, "操作失败")),
    onSettled: invalidate,
  });
  const set = (k: keyof NonNullable<typeof form>) => (v: string) => {
    setForm((f) => (f ? { ...f, [k]: v } : f)); setFeedback("");
  };
  if (q.error) {
    return (
      <div className="border-t border-[var(--border)] pt-4">
        <p role="alert" className="text-sm" style={{ color: "var(--bad)" }}>
          主人身份卡加载失败：{errMsg(q.error, "未知错误")}
        </p>
        <button type="button" className={`${btnGhost} mt-2`}
          disabled={q.isFetching} onClick={() => void q.refetch()}>
          {q.isFetching ? "重试中…" : "重试加载主人身份卡"}
        </button>
      </div>
    );
  }
  if (q.isPending || !form) {
    return (
      <div className="border-t border-[var(--border)] pt-4">
        <p className="text-sm text-[var(--dim)]">加载主人身份卡…</p>
      </div>
    );
  }
  const filled = q.data?.filled ?? false;
  const refImageUrl = q.data?.refImageUrl ?? null;
  return (
    <div className="border-t border-[var(--border)] pt-4">
      <h3 className="text-sm font-semibold">主人身份卡（全局唯一）</h3>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        {filled
          ? "已填写：这是全局唯一一份主人资料，所有角色共用，改这里全部角色立刻按新资料来，不用同步。每个角色只保留自己的称呼与关系。"
          : "还没填写：填好保存后所有角色共用这一份，不用逐个角色填写，也不用同步。"}
      </p>
      <div className="mt-3 grid gap-3.5 sm:grid-cols-2">
        <TextField label="主人名字" value={form.name} onChange={set("name")}
          placeholder="你的名字（双人场合用）" />
        <TextField label="角色默认称呼你" value={form.callName} onChange={set("callName")}
          placeholder="比如：主人（各角色可在角色资料里改）" />
        <TextField label="主人年龄" value={form.age} onChange={set("age")} />
        <TextField label="身高体型" value={form.heightBuild} onChange={set("heightBuild")}
          placeholder="比如：178cm，匀称" />
        <TextField label="职业 / 身份" value={form.occupation} onChange={set("occupation")} />
        <TextField label="和角色的默认关系" value={form.relationship} onChange={set("relationship")}
          placeholder="比如：恋人 / 知己（各角色可在角色资料里改）" />
        <TextField label="主人性格" value={form.personality} onChange={set("personality")} />
        <TextField label="常穿 / 当前穿着" value={form.outfit} onChange={set("outfit")} />
        <TextField label="主人喜欢" value={form.likes} onChange={set("likes")} />
        <TextField label="主人雷区" value={form.dislikes} onChange={set("dislikes")} />
        <div>
          <label className={labelCls} htmlFor={`${idPrefix}-partner-gender`}>身份卡性别</label>
          <select id={`${idPrefix}-partner-gender`} aria-label="身份卡性别" className={`${inputCls} mt-1`}
            value={form.gender} onChange={(e) => set("gender")(e.target.value)}>
            <option value="male">男</option>
            <option value="female">女</option>
            <option value="custom">自定义</option>
            <option value="undisclosed">未定</option>
          </select>
        </div>
      </div>
      <div className="mt-3.5 grid gap-3.5">
        <TextField label="主人外貌" value={form.appearance} onChange={set("appearance")}
          textarea rows={3} placeholder="真实外貌描述，双人合影按此生成" />
        <TextField label="双人同场备注" value={form.togetherNote}
          onChange={set("togetherNote")} textarea rows={2}
          placeholder="比如：合影时站在角色身侧；同场时话少但护着对方" />
      </div>
      <div className="mt-4">
        <h4 className="text-sm font-semibold">主人参考图</h4>
        <p className="mt-1 text-sm text-[var(--dim)]">
          传一张你的照片作参考，所有角色共用，双人合影按这张脸来。
        </p>
        <div className="mt-3 grid gap-4 sm:grid-cols-[220px_1fr]">
          {refImageUrl && !picked ? (
            <div>
              <FitImage src={refImageUrl}
                alt={partner?.refImageCaption || "主人参考图"}
                fit="cover" position="top"
                className="aspect-[3/4] w-full rounded-[var(--radius)]" />
              <p className="mt-1.5 text-xs text-[var(--dim)]">
                {partner?.refImageCaption || "主人参考图"}
              </p>
            </div>
          ) : (
            <div aria-hidden className="hidden items-center justify-center rounded-[var(--radius)] bg-[var(--surface-subtle)] px-4 text-center text-xs text-[var(--dim)] sm:flex">
              {picked ? "新图预览在右侧" : "还没传主人参考图"}
            </div>
          )}
          <div className="grid content-start gap-3.5">
            <TextField label="参考图说明" value={caption} onChange={setCaption}
              placeholder="比如：主人正面照，短发" />
            {/* 大图已在左侧展示，这里不再重复小缩略图 */}
            <ImagePick label="主人参考图图片" picked={picked} onPick={setPicked} />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={act.isPending || !picked}
            className={`${btnPrimary} disabled:opacity-40`}
            onClick={() => {
              if (!picked) { setFeedback("先选一张图片"); return; }
              act.mutate(
                () => api.owner_partner_ref_upload({
                  caption: caption.trim(),
                  image: { dataBase64: picked.dataBase64, mimeType: picked.mimeType },
                }),
                { onSuccess: () => {
                    setPicked(null);
                    setFeedback("已保存主人参考图，所有角色共用");
                  } },
              );
            }}>
            {refImageUrl ? "替换主人参考图" : "保存主人参考图"}
          </button>
          {!picked && <span className="self-center text-xs text-[var(--dim)]">先选一张图片才能保存。</span>}
          {refImageUrl && (
            <ConfirmButton label="删除参考图" confirmLabel="确认删除主人参考图"
              disabled={act.isPending}
              onConfirm={() => act.mutate(
                () => api.owner_partner_ref_delete({}),
                { onSuccess: () => setFeedback("已删除主人参考图") },
              )} />
          )}
        </div>
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" className={btnPrimary} disabled={act.isPending}
          onClick={() => {
            if (!form.name.trim()) { setFeedback("主人名字不能为空"); return; }
            if (!form.appearance.trim() || /待填写|示例占位/.test(form.appearance)) {
              setFeedback("主人外貌还没填，改成真实描述再保存");
              return;
            }
            act.mutate(
              () => api.owner_partner_set({
                ...form,
                gender: form.gender as "female" | "male" | "custom" | "undisclosed",
              }),
              { onSuccess: () => setFeedback(
                  "已保存主人身份卡，所有角色共用这一份，不用同步") },
            );
          }}>
          保存主人身份卡
        </button>
      </div>
      {feedback && (
        <p role="status" className="mt-2.5 text-sm">{feedback}</p>
      )}
    </div>
  );
}
