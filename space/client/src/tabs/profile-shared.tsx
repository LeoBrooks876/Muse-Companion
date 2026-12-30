import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { HomeSummary } from "../types";
import { h3 } from "../ui";
import { IconChevronDown } from "../icons";
import { Skeleton, useActiveCharacterId } from "../shared-ui";
import { errMsg } from "../edit-ui";
import currentOat from "../assets/current-oat.webp";
import defaultSuit from "../assets/default-suit.webp";


// 档案页共享件（v1.7.2 拆分）：类型/代词/折叠/分段加载/保存钩子。
export type TabKey = "hall" | "profile" | "voice" | "wardrobe" | "album" | "scenes" | "story" | "backup" | "visit";
export type Doc = NonNullable<HomeSummary["doc"]>;
// 主人身份卡（全局唯一一份，所有角色共用；角色 doc 不再有主人副本）
export type OwnerPartner = NonNullable<HomeSummary["ownerPartner"]>;
export type Rule = { id: string; label: string; detail: string; enabled: boolean };
// 全性别文案：角色代词按 doc gender；主人双人场合标签优先读
// 主人身份卡 gender，未填时按角色性别反推。
export const normGender = (g: string | undefined) =>
  g === "女" || g === "女性" ? "female" : g === "男" || g === "男性" ? "male" : g;
export const pronounOfDoc = (doc: Doc | null | undefined) =>
  normGender(doc?.gender) === "male" ? "他"
  : normGender(doc?.gender) === "female" ? "她" : "TA";
export const partnerLabelOfDoc = (
  ownerPartner: OwnerPartner | null | undefined,
  doc: Doc | null | undefined,
) => {
  const g = normGender(ownerPartner?.gender);
  if (g === "female") return "女主";
  if (g === "male") return "男主";
  if (g === "custom" || g === "undisclosed") return "重要他人";
  if (normGender(doc?.gender) === "male") return "女主";
  if (normGender(doc?.gender) === "female") return "男主";
  return "重要他人";
};

// 中性占位图（无人物特征，v1.3.0）：真实参考图存数据库 blob，
// 这里只是无图时的兜底占位，安装后请上传TA自己的参考图替换。
export const REF_ASSETS: Record<string, string> = {
  "current-oat": currentOat,
  "default-suit": defaultSuit,
};
// v1.7.0 无效时区兜底：doc.timezone 坏值不白屏
export function safeTimeLabel(tz: string | undefined): string {
  try {
    return new Date().toLocaleTimeString("zh-CN", {
      timeZone: tz || "Asia/Shanghai",
      hour: "2-digit", minute: "2-digit", hour12: false,
    });
  } catch {
    return new Date().toLocaleTimeString("zh-CN", {
      timeZone: "Asia/Shanghai",
      hour: "2-digit", minute: "2-digit", hour12: false,
    });
  }
}
export { SERVICE_LABEL } from "../types";

// 声线标题去冗余括号后缀（如「晓晓 · 温柔自然（Edge 预置）」→
// 「晓晓 · 温柔自然」），档案快捷卡与声音页共用。
export function cleanVoiceTitle(title: string): string {
  return title
    .replace(/[（(][^）)]*(?:Edge|预置|免费音色|微软语音)[^）)]*[）)]/gi, "")
    .replace(/\s+/g, " ").trim() || title;
}

export function useInvalidateProfile() {
  const queryClient = useQueryClient();
  return () => {
    for (const key of ["home-summary", "character-section", "character-get", "backup-detail", "character-list"]) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
}

// 保存角色 doc 字段（资料/开关/状态/规则都走 character_update_settings）
export function useSaveDoc() {
  const invalidate = useInvalidateProfile();
  return useMutation({
    mutationFn: (patch: Parameters<typeof api.character_update_settings>[0]) =>
      api.character_update_settings(patch),
    onSettled: invalidate,
  });
}

export function Fold({ title, hint, children, defaultOpen = false, keepMounted = false }: {
  title: string; hint?: string; children: ReactNode;
  defaultOpen?: boolean; keepMounted?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-t border-[var(--border)] px-5 lg:px-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 py-4 text-left">
        <span className={`${h3} shrink-0 whitespace-nowrap`}>{title}</span>
        <span className="flex min-w-0 flex-1 items-center justify-end gap-2 text-xs text-[var(--dim)]">
          {hint && <span className="truncate">{hint}</span>}
          <span aria-hidden className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`}><IconChevronDown size={18} /></span>
        </span>
      </button>
      {(open || keepMounted) && (
        <div className={open ? "pb-5" : "hidden"}>{children}</div>
      )}
    </div>
  );
}

// v2.0.22 按 offset 分页累加拉取（单页 50）：显示更多不再把
// limit 一路涨过服务端上限报错，超 200 条也能继续翻。
export async function fetchCharacterSection(
  section: "rules" | "memories" | "history" | "refs", want: number,
): Promise<Awaited<ReturnType<typeof api.character_section>>> {
  const pageSize = 50;
  let acc: Awaited<ReturnType<typeof api.character_section>> | null = null;
  for (let offset = 0; offset < want; offset += pageSize) {
    const d = await api.character_section({
      section, offset, limit: Math.min(pageSize, want - offset),
    });
    if (!acc) acc = { ...d };
    else {
      acc.rules.push(...d.rules);
      acc.memories.push(...d.memories);
      acc.history.push(...d.history);
      acc.refs.push(...d.refs);
    }
    if (offset + pageSize >= d.total) break;
  }
  if (!acc) throw new Error("加载失败");
  return acc;
}

export function SectionLoader({ section, children }: {
  section: "rules" | "memories" | "history" | "refs";
  children: (data: Awaited<ReturnType<typeof api.character_section>>) => ReactNode;
}) {
  const [limit, setLimit] = useState(5);
  const cid = useActiveCharacterId();
  const q = useQuery({
    queryKey: ["character-section", cid, section, limit],
    queryFn: () => fetchCharacterSection(section, limit),
  });
  if (q.isPending) return <Skeleton label="加载中" />;
  if (q.error) {
    return (
      <p role="alert" className="text-sm" style={{ color: "var(--bad)" }}>
        加载失败：{errMsg(q.error, "未知错误")}
      </p>
    );
  }
  return (
    <>
      {children(q.data)}
      {q.data.total > limit && (
        <button type="button" onClick={() => setLimit((v) => v + 10)}
          className="mt-3 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm">
          显示更多（已显示 {Math.min(limit, q.data.total)} / {q.data.total}）
        </button>
      )}
    </>
  );
}

// ---- 她此刻 + 性格条编辑 ----
