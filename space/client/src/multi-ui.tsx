import { useEffect,  useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { bytesToBase64 } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
const FIELDS = actionFields<typeof Actions>();
import {
  ACCENTS, applyAccent, btnCompact, btnGhost, btnPrimary, currentAccent,
  type AccentKey,
} from "./ui";
import {
  IconCheck, IconChevronDown, IconClose,
  IconPalette, IconPlus, IconSearch, IconSettings, IconSliders,
} from "./icons";
import { useNoticeToast, useToast } from "./toast";
import { cardVisual } from "./card-visual";
import {
  ConfirmButton, FormShell, errMsg, inputCls, useDismissMenu,
} from "./edit-ui";
import {
  FitImage, Lightbox, LoadMoreButton, SideDrawer, useDebouncedValue, useInvalidateAll,
} from "./shared-ui";
import { builtinCardCover, loadCardRef } from "./card-covers";

// v1.6.0 多角色前端：顶栏全局角色切换 + 角色大厅（人物库/我的角色/
// 主人身份）。切人留在当前页签即时刷新，不串数据。
export const GENDER_LABEL: Record<string, string> = {
  female: "女", male: "男", custom: "自定义", undisclosed: "未定",
};

// 人物库原型文案去重：personality 开头重复拼了 archetype 时剥掉，
// 卡面 archetype 单独一行、性格只显示后面的正文，不再读两遍。
export function stripArchetypePrefix(personality: string, archetype?: string): string {
  let text = personality.trim();
  const full = archetype?.trim();
  if (!full) return text;
  const core = full.split(/[（(]/)[0]?.trim();
  for (const prefix of [full, core]) {
    if (!prefix) continue;
    while (text.startsWith(prefix)) {
      text = text.slice(prefix.length)
        .replace(/^[\s·・:：,，;；、\-—]+/, "").trim();
    }
  }
  return text;
}

type CharacterRow = Awaited<ReturnType<typeof api.character_list>>["characters"][number];

function useCharacterList() {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["character-list"], queryFn: () => api.character_list({}), staleTime: 60_000,
    placeholderData: () => {
      const home = qc.getQueryData<Awaited<ReturnType<typeof api.home_summary>>>(["home-summary"]);
      if (!home?.characters?.length) return undefined;
      return {
        activeCharacterId: home.characters.find((c) => c.isActive)?.characterId ?? "default",
        characters: home.characters.map((c) => ({
          ...c, libraryCardId: null, companionChatId: null, avatarThumbUrl: null, source: "",
          counts: { photos: 0, outfits: 0, stories: 0, memories: 0, scenes: 0 },
        })),
      };
    },
  });
}

// 主题色切换（v1.8.0-P1）：暖陶/雾蓝/玫瑰三色圆点气泡，实时生效+持久化
function ThemeAccentButton() {
  const [open, setOpen] = useState(false);
  const [accent, setAccent] = useState<AccentKey>(() => currentAccent());
  const wrapRef = useDismissMenu<HTMLDivElement>(open, () => setOpen(false));
  return (
    <div ref={wrapRef} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open}
        aria-label="切换主题色" title="切换主题色"
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[var(--dim)] transition hover:bg-[var(--surface-subtle)] hover:text-[var(--text)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50">
        <IconPalette size={20} />
      </button>
      {open && (
        <div role="menu" aria-label="主题色"
          className="anim-modal absolute right-0 top-full z-30 mt-2 w-44 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2 shadow-[var(--shadow-card)]">
          {ACCENTS.map((a) => (
            <button key={a.key} type="button" role="menuitemradio"
              aria-checked={accent === a.key}
              aria-label={`主题色${a.label}`}
              onClick={() => { applyAccent(a.key); setAccent(a.key); setOpen(false); }}
              className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition hover:bg-[var(--surface-subtle)] active:scale-[0.98] ${
                accent === a.key ? "font-semibold" : ""}`}>
              <span aria-hidden className="h-5 w-5 shrink-0 rounded-full border border-black/10"
                style={{ backgroundColor: a.swatch }} />
              <span className="flex-1">{a.label}</span>
              {accent === a.key && <IconCheck size={16} className="text-[var(--accent)]" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// v2.0.22 切角缓存清理统一入口：清全部角色相关缓存（保留
// character-list/owner-partner），先刷新 character-list 拿到
// 新 cid 再触发依赖查询。切换/用卡创建/空白新建四处共用，
// 防各处口径漂移串角残留。
async function resetAfterCharacterSwitch(
  qc: ReturnType<typeof useQueryClient>,
): Promise<void> {
  qc.removeQueries({
    predicate: (q) => !["character-list", "owner-partner"]
      .includes(String(q.queryKey[0])),
  });
  await qc.refetchQueries({ queryKey: ["character-list"] });
}

// 角色切换器（v2.0.2 顶栏重做）：桌面顶栏仅 34px 圆头像、移动端
// 头像+名字▾、档案名片姓名▾，三处共用同一套下拉菜单；
// 无左右箭头、无文字胶囊，性别未定不显示「未定」。
export function CharacterSwitcher({ onGoHall, variant = "avatar" }: {
  onGoHall: () => void;
  variant?: "avatar" | "name";
}) {
  const invalidate = useInvalidateAll();
  const toast = useToast();
  const q = useCharacterList();
  const [open, setOpen] = useState(false);
  const wrapRef = useDismissMenu<HTMLDivElement>(open, () => setOpen(false));
  const chars = (q.data?.characters ?? []).filter((c) => !c.archived);
  const active = chars.find((c) => c.isActive) ?? chars[0];
  const homeQ = useQuery({
    queryKey: ["home-summary"], queryFn: () => api.home_summary({}), staleTime: 30_000,
  });
  const coverThumb = homeQ.data?.cover?.thumbUrl ?? homeQ.data?.cover?.imageUrl;
  const qc = useQueryClient();
  const switchAct = useMutation({
    mutationFn: (characterId: string) => api.character_switch({ characterId }),
    onSuccess: async (r) => {
      await resetAfterCharacterSwitch(qc);
      setOpen(false);
      toast.success(`已切换到「${r.displayName}」，留在当前页签`);
    },
    onError: (e) => toast.error(errMsg(e, "切换失败")),
    onSettled: invalidate,
  });
  const avatar = coverThumb && active ? (
    <img src={coverThumb} alt="" aria-hidden
      className="h-[34px] w-[34px] shrink-0 rounded-full object-cover object-top" />
  ) : (
    <span aria-hidden className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] font-serif-d text-sm font-semibold text-[var(--accent)]">
      {active?.displayName.slice(0, 1) ?? "角"}
    </span>
  );
  return (
    <div ref={wrapRef} className="relative min-w-0 shrink-0">
      {variant === "name" ? (
        <button type="button" aria-haspopup="listbox" aria-expanded={open}
          aria-label={`当前角色${active?.displayName ?? "未选"}，点击切换角色`}
          title="切换角色"
          onClick={() => setOpen((v) => !v)}
          className="-mx-1.5 flex max-w-full cursor-pointer items-center gap-1 rounded-lg px-1.5 py-0.5 text-left transition hover:bg-[var(--surface-subtle)] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50">
          <span className="truncate font-serif-d text-2xl font-semibold">
            {active?.displayName ?? "档案"}
          </span>
          <IconChevronDown size={18} className="shrink-0 text-[var(--dim)]" />
        </button>
      ) : (
        <button type="button" aria-haspopup="listbox" aria-expanded={open}
          aria-label={`当前角色${active?.displayName ?? "未选"}，切换角色`}
          title={`${active?.displayName ?? "还没选角色"} · 切换角色`}
          onClick={() => setOpen((v) => !v)}
          className="flex cursor-pointer items-center gap-2 rounded-full transition hover:bg-[var(--surface-subtle)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 sm:p-0.5">
          {avatar}
          <span className="flex min-w-0 items-center gap-0.5 text-sm font-semibold sm:hidden">
            <span className="max-w-[40vw] truncate">{active?.displayName ?? "还没选角色"}</span>
            <IconChevronDown size={16} className="shrink-0 text-[var(--dim)]" />
          </span>
        </button>
      )}
      {open && (
        <div role="listbox" aria-label="切换角色"
          className="anim-modal absolute left-0 top-full z-30 mt-2 w-72 max-w-[86vw] overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-card)]">
          <ul className="max-h-[50vh] overflow-y-auto py-1.5">
            {chars.map((c) => {
              const thumb = c.avatarThumbUrl ?? (c.libraryCardId ? builtinCardCover(c.libraryCardId) : null);
              const genderLabel = c.gender === "undisclosed" ? "" : (GENDER_LABEL[c.gender] ?? "");
              const sub = [genderLabel, c.isActive ? "当前" : ""].filter(Boolean).join(" · ");
              return (
              <li key={c.characterId}>
                <button type="button" role="option" aria-selected={c.isActive}
                  disabled={switchAct.isPending}
                  onClick={() => { if (!c.isActive) switchAct.mutate(c.characterId); else setOpen(false); }}
                  className={`flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-sm transition hover:bg-[var(--surface-subtle)] disabled:cursor-not-allowed disabled:opacity-45 ${c.isActive ? "bg-[var(--accent-soft)] font-semibold" : ""}`}>
                  {thumb ? (
                    <img src={thumb} alt="" aria-hidden
                      className="h-8 w-8 shrink-0 rounded-full object-cover object-top" />
                  ) : (
                    <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] font-serif-d text-sm font-semibold text-[var(--accent)]">
                      {c.displayName.slice(0, 1)}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">{c.displayName}</span>
                  {sub && <span className="shrink-0 text-xs text-[var(--dim)]">{sub}</span>}
                </button>
              </li>
              );
            })}
            {chars.length === 0 && (
              <li className="px-3.5 py-3 text-sm text-[var(--dim)]">还没有角色，去大厅挑一位</li>
            )}
          </ul>
          <button type="button" onClick={() => { setOpen(false); onGoHall(); }}
            className="w-full cursor-pointer border-t border-[var(--border)] px-3.5 py-3 text-left text-sm font-medium text-[var(--accent)] transition hover:bg-[var(--surface-subtle)]">
            管理 / 新建角色 →
          </button>
        </div>
      )}
    </div>
  );
}

// 顶栏右侧动作：主题色 + 备份（v2.0.2 与角色切换/主导航同行）
export function TopBarActions({ onGoBackup, backupActive }: {
  onGoBackup: () => void; backupActive: boolean;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <ThemeAccentButton />
      <button type="button" onClick={onGoBackup}
        aria-label="备份与设置" title="备份与设置" aria-pressed={backupActive}
        className={`flex h-9 cursor-pointer items-center justify-center gap-1 rounded-full px-2 transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 ${
          backupActive
            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
            : "text-[var(--dim)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"}`}>
        <IconSettings size={20} />
        <span className="hidden text-sm font-medium sm:inline">备份</span>
      </button>
    </div>
  );
}

// 我的角色：实例管理（切换/改名/改性别/归档恢复）
export function MyCharacters({ onGoProfile }: { onGoProfile: () => void }) {
  const qc = useQueryClient();
  const invalidate = useInvalidateAll();
  const q = useCharacterList();
  const setFeedback = useNoticeToast();
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editGender, setEditGender] = useState("female");
  const [showArchived, setShowArchived] = useState(false);
  // 彻底删除二次确认弹窗的目标角色（null=关）
  const [deleteTarget, setDeleteTarget] = useState<CharacterRow | null>(null);
  const act = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onError: (e) => setFeedback(errMsg(e, "操作失败")),
    onSettled: invalidate,
  });
  const run = (fn: () => Promise<unknown>, ok: string) =>
    act.mutate(fn, { onSuccess: () => setFeedback(ok) });
  const chars = q.data?.characters ?? [];
  const active = chars.filter((c) => !c.archived);
  const archived = chars.filter((c) => c.archived);
  const row = (c: CharacterRow) => (
    <li key={c.characterId}
      className={`rounded-[var(--radius)] border bg-[var(--surface)] p-4 ${c.isActive ? "border-[var(--accent)]" : "border-[var(--border)]"}`}>
      <div className="flex flex-wrap items-center gap-3">
        {(() => {
          const thumb = c.avatarThumbUrl ?? (c.libraryCardId ? builtinCardCover(c.libraryCardId) : null);
          if (thumb) {
            return (
              <img src={thumb} alt="" aria-hidden
                className="h-14 w-14 shrink-0 rounded-2xl object-cover object-top" />
            );
          }
          const v = cardVisual({
            cardId: c.characterId, name: c.displayName, gender: c.gender,
          });
          return (
            <span aria-hidden
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl font-serif-d text-xl font-semibold"
              style={{ background: v.background, color: v.ink }}>
              {v.initial}
            </span>
          );
        })()}
        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            {c.displayName}
            {c.isActive && <span className="ml-2 rounded-md bg-[var(--accent)] px-2 py-0.5 text-[11px] text-[var(--on-accent)]">当前</span>}
            {c.archived && <span className="ml-2 text-xs text-[var(--dim)]">已归档</span>}
          </p>
          <p className="mt-0.5 text-xs text-[var(--dim)]">
            {c.gender !== "undisclosed" && GENDER_LABEL[c.gender] ? `${GENDER_LABEL[c.gender]} · ` : ""}{c.source === "library" ? "人物库创建" : c.source === "legacy" ? "原有角色" : "自建"}
            {" "}· 相册 {c.counts.photos} · 衣橱 {c.counts.outfits} · 故事 {c.counts.stories}
            {" "}· 记忆 {c.counts.memories} · 场景 {c.counts.scenes}
          </p>
        </div>
      </div>
      {editing === c.characterId ? (
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
          <input aria-label={`改名${c.displayName}`} className={inputCls}
            {...FIELDS.character_update.displayName}
            value={editName} onChange={(e) => setEditName(e.target.value)} />
          <select aria-label={`改性别${c.displayName}`} className={inputCls}
            value={editGender} onChange={(e) => setEditGender(e.target.value)}>
            <option value="female">女性</option>
            <option value="male">男性</option>
            <option value="custom">自定义</option>
            <option value="undisclosed">未定</option>
          </select>
          <span className="flex gap-2">
            <button type="button" className={btnPrimary} disabled={act.isPending}
              onClick={() => {
                if (!editName.trim()) { setFeedback("名字不能为空"); return; }
                // 成功才关闭编辑，失败保留输入并显示错误（v1.6.2）
                act.mutate(() => api.character_update({
                  characterId: c.characterId, displayName: editName.trim(),
                  gender: editGender as "female" | "male" | "custom" | "undisclosed",
                }), { onSuccess: () => {
                  setFeedback(`已保存「${editName.trim()}」`); setEditing(null);
                } });
              }}>保存</button>
            <button type="button" className={btnGhost} onClick={() => setEditing(null)}>取消</button>
          </span>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {!c.isActive && !c.archived && (
            <button type="button" className={btnPrimary} disabled={act.isPending}
              onClick={() => act.mutate(
                () => api.character_switch({ characterId: c.characterId }),
                { onSuccess: async () => {
                  await resetAfterCharacterSwitch(qc);
                  setFeedback(`已切换到「${c.displayName}」`);
                } },
              )}>切换为当前</button>
          )}
          {c.isActive && (
            <button type="button" className={btnGhost} onClick={onGoProfile}>去档案</button>
          )}
          <button type="button" className={btnGhost}
            onClick={() => { setEditing(c.characterId); setEditName(c.displayName); setEditGender(c.gender); }}>
            改名 / 改性别
          </button>
          {!c.archived ? (
            <ConfirmButton label="归档" confirmLabel="确认归档（不删数据）"
              disabled={act.isPending || c.isActive}
              onConfirm={() => run(() => api.character_update({
                characterId: c.characterId, archived: true,
              }), `已归档「${c.displayName}」，数据保留可恢复`)} />
          ) : (
            <button type="button" className={btnGhost} disabled={act.isPending}
              onClick={() => run(() => api.character_update({
                characterId: c.characterId, archived: false,
              }), `已恢复「${c.displayName}」`)}>恢复</button>
          )}
          {c.isActive && <span className="self-center text-xs text-[var(--dim)]">当前角色不可归档</span>}
          <button type="button" disabled={act.isPending}
            aria-label={`彻底删除角色${c.displayName}`}
            onClick={() => {
              if (c.isActive) {
                setFeedback("当前角色不能彻底删除，先切换到其他角色再删");
                return;
              }
              if (!c.archived && active.length <= 1) {
                setFeedback("这是最后一个未归档角色，不能彻底删除");
                return;
              }
              setDeleteTarget(c);
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm text-[var(--bad)] transition hover:bg-[var(--bad-soft)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--bad)]/50 disabled:cursor-not-allowed disabled:opacity-45">
            彻底删除
          </button>
        </div>
      )}
    </li>
  );
  return (
    <div>
      <p className="text-sm text-[var(--dim)]">{active.length} 位角色</p>
      {q.isPending && <p className="mt-3 text-sm text-[var(--dim)]">加载角色…</p>}
      <ul className="mt-3 grid gap-3 md:grid-cols-2">{active.map(row)}</ul>
      {archived.length > 0 && (
        <div className="mt-5">
          <button type="button" aria-expanded={showArchived} className={btnGhost}
            onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? "收起" : "展开"}已归档角色（{archived.length}）
          </button>
          {showArchived && <ul className="mt-3 grid gap-3 md:grid-cols-2">{archived.map(row)}</ul>}
        </div>
      )}
      {deleteTarget && (
        <FormShell title={`彻底删除「${deleteTarget.displayName}」`}
          onClose={() => setDeleteTarget(null)}>
          <p role="alert" className="text-sm leading-relaxed">
            彻底删除后不可恢复：将连带删除「{deleteTarget.displayName}」的全部
            档案、衣橱、相册、场景、故事、声音和记忆。
            {deleteTarget.archived ? "" : "只是暂时不用，建议先归档（不删数据）。"}
          </p>
          <p className="text-sm text-[var(--dim)]">
            当前数据：相册 {deleteTarget.counts.photos} · 衣橱 {deleteTarget.counts.outfits}
            {" "}· 故事 {deleteTarget.counts.stories} · 记忆 {deleteTarget.counts.memories}
            {" "}· 场景 {deleteTarget.counts.scenes}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={act.isPending}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--bad)] px-4 py-2 text-sm font-medium text-white transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--bad)]/50 disabled:cursor-not-allowed disabled:opacity-45"
              onClick={() => {
                const target = deleteTarget;
                act.mutate(
                  () => api.character_delete({ characterId: target.characterId, confirm: "delete-character" as const }),
                  { onSuccess: () => {
                      setDeleteTarget(null);
                      setFeedback(`已彻底删除「${target.displayName}」`);
                    } },
                );
              }}>
              {act.isPending ? "删除中…" : "确认彻底删除"}
            </button>
            <button type="button" className={btnGhost} disabled={act.isPending}
              onClick={() => setDeleteTarget(null)}>
              取消
            </button>
          </div>
        </FormShell>
      )}
    </div>
  );
}

type Card = Awaited<ReturnType<typeof api.card_library_list>>["cards"][number];

// 用卡创建（v1.9.0）：有三视图的卡按需懒加载高清 ref.jpg 转 base64
// 一并传给服务端，自动写入参考图与相册封面；无图卡正常创建。
async function instantiateCard(card: Card) {
  let refImageBase64: string | undefined;
  let refImageMime: string | undefined;
  if (card.hasRefImage) {
    const url = await loadCardRef(card.cardId).catch(() => null);
    if (url) {
      const res = await fetch(url).catch(() => null);
      if (res?.ok) {
        refImageBase64 = bytesToBase64(new Uint8Array(await res.arrayBuffer()));
        refImageMime = "image/jpeg";
      }
    }
  }
  return api.card_library_instantiate({
    cardId: card.cardId, switchTo: true, refImageBase64, refImageMime,
  });
}

function CardPreviewDrawer({ card, onClose, onCreated }: {
  card: Card; onClose: () => void; onCreated: (name: string) => void;
}) {
  const qc = useQueryClient();
  const invalidate = useInvalidateAll();
  const setFeedback = useNoticeToast();
  const [exportJson, setExportJson] = useState("");
  const [refUrl, setRefUrl] = useState<string | null>(null);
  const [refZoom, setRefZoom] = useState(false);
  useEffect(() => {
    let alive = true;
    if (card.hasRefImage) {
      void loadCardRef(card.cardId)
        .then((u) => { if (alive) setRefUrl(u); })
        .catch(() => null);
    }
    return () => { alive = false; };
  }, [card.cardId, card.hasRefImage]);
  const act = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onError: (e) => setFeedback(errMsg(e, "操作失败")),
    onSettled: invalidate,
  });
  const run = (fn: () => Promise<unknown>, ok: string) =>
    act.mutate(fn, { onSuccess: () => setFeedback(ok) });
  const p = card.personaProfile;
  return (
    <SideDrawer label={`角色卡预览${card.name}`} title={card.name} onClose={onClose}
      footer={(
        <div className="space-y-2">
              <button type="button" className={`${btnPrimary} w-full`} disabled={act.isPending}
            onClick={() => act.mutate(
              () => instantiateCard(card),
              { onSuccess: async () => {
                await resetAfterCharacterSwitch(qc);
                onClose(); onCreated(card.name);
              } },
            )}>
            用{card.gender === "male" ? "他" : card.gender === "female" ? "她" : "TA"}创建并切换
          </button>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnGhost} disabled={act.isPending}
              onClick={() => run(() => api.card_library_save({
                copyFrom: card.cardId, name: `${card.name}·我的版`,
                gender: card.gender as "female" | "male" | "custom", age: card.age,
                occupation: card.occupation, appearance: card.appearance,
                personality: card.personality, speakingStyle: card.speakingStyle,
                likes: card.likes, dislikes: card.dislikes,
                relationship: card.relationship, defaultOutfit: card.defaultOutfit,
                voiceStyle: card.voiceStyle, tags: card.tags,
              }), "已复制为我的卡")}>复制为我的卡</button>
            <button type="button" className={btnGhost} disabled={act.isPending}
              onClick={() => act.mutate(async () => {
                const r = await api.card_library_export({ cardId: card.cardId });
                setExportJson(r.json);
              }, { onSuccess: () => setFeedback("已导出 JSON，复制下方文本保存") })}>
              导出 JSON
            </button>
            <button type="button" className={btnGhost} disabled={act.isPending}
              onClick={() => run(
                () => api.card_library_delete({ cardId: card.cardId, unhide: card.hidden }),
                card.source === "builtin"
                  ? (card.hidden ? "已恢复显示内置卡" : "已隐藏内置卡")
                  : "已删除我的卡")}>
              {card.source === "builtin" ? (card.hidden ? "恢复显示" : "隐藏") : "删除"}
            </button>
          </div>
        </div>
      )}>
      <div className="p-5">
        {card.hasRefImage && (refUrl ?? builtinCardCover(card.cardId)) ? (
          <button type="button" aria-label={`全屏查看${card.name}三视图`}
            onClick={() => refUrl && setRefZoom(true)}
            className="mb-4 block w-full overflow-hidden rounded-2xl">
            <FitImage src={refUrl ?? builtinCardCover(card.cardId) ?? ""}
              alt=""
              fit="cover" position="top" className="aspect-[3/2] w-full" />
          </button>
        ) : (() => {
          const v = cardVisual({
            cardId: card.cardId, name: card.name, gender: card.gender,
            ageGroup: card.ageGroup, relationMode: card.relationMode,
            mbti: p?.mbti,
          });
          return (
            <div aria-hidden
              className="relative mb-4 flex h-32 items-end overflow-hidden rounded-2xl p-4"
              style={{ background: v.background }}>
              <span className="font-serif-d text-6xl font-semibold leading-none"
                style={{ color: v.ink }}>{v.initial}</span>
              {v.watermark && (
                <span className="ml-auto text-xs font-medium tracking-wide"
                  style={{ color: v.ink }}>{v.watermark}</span>
              )}
            </div>
          );
        })()}
        {refZoom && refUrl && (
          <Lightbox
            items={[{ src: refUrl, title: `${card.name}三视图`, note: "正/侧/背与穿搭细节" }]}
            index={0} onIndex={() => {}} onClose={() => setRefZoom(false)} />
        )}
        <div>
          <p className="text-sm text-[var(--dim)]">
            {card.gender !== "undisclosed" && GENDER_LABEL[card.gender] ? `${GENDER_LABEL[card.gender]} · ` : ""}{card.age} 岁 · {card.occupation}
            {card.city ? ` · ${card.city}` : ""}
            {card.ageGroup ? ` · ${card.ageGroup}` : ""}
            {card.relationMode ? ` · ${card.relationMode === "companion" ? "知己搭子" : "浪漫陪伴"}` : ""}
          </p>
          {p?.archetype && <p className="mt-0.5 text-sm text-[var(--dim)]">{p.archetype}{p.mbti ? ` · ${p.mbti}` : ""}</p>}
        </div>
        <dl className="mt-4 space-y-2.5 text-sm leading-relaxed">
          <div><dt className="text-xs text-[var(--dim)]">外貌</dt><dd>{card.appearance}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">性格</dt><dd>{stripArchetypePrefix(card.personality, p?.archetype) || card.personality}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">说话</dt><dd>{card.speakingStyle}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">喜欢 / 雷区</dt><dd>{card.likes}；{card.dislikes}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">关系</dt><dd>{card.relationship}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">常服 / 声线</dt><dd>{card.defaultOutfit}；{card.voiceStyle}</dd></div>
          <div><dt className="text-xs text-[var(--dim)]">故事钩子</dt><dd>{card.hooks.join("、") || "无"}</dd></div>
          {card.seeds.length > 0 && (
            <div><dt className="text-xs text-[var(--dim)]">初始记忆</dt><dd>{card.seeds.join("；")}</dd></div>
          )}
        </dl>
        {p && (
          <div className="mt-4 space-y-2 text-sm leading-relaxed">
            <details>
              <summary className="cursor-pointer font-medium">心理画像与情绪模式</summary>
              <p className="mt-1 text-[var(--dim)]">
                {p.archetype} · {p.mbti} · {p.attachmentStyle}
                <br />开心时：{p.emotionModel.happy}
                <br />疲惫或委屈时：{p.emotionModel.tired}
                <br />在意或介意时：{p.emotionModel.sensitive}
                <br />核心需求：{p.emotionModel.coreNeed}
              </p>
            </details>
            <details>
              <summary className="cursor-pointer font-medium">雷区与安抚方式</summary>
              <p className="mt-1 text-[var(--dim)]">
                雷区：{p.triggers.join("；")}
                <br />安抚：{p.comfortGuide.join("；")}
                <br />反模式：{p.antiPatterns.join("；")}
              </p>
            </details>
            <details>
              <summary className="cursor-pointer font-medium">关系演进阶段</summary>
              <ul className="mt-1 space-y-1 text-[var(--dim)]">
                {p.relationshipStages.map((s) => (
                  <li key={s.stage}>{s.stage}：{s.interaction}（边界：{s.boundary}）</li>
                ))}
              </ul>
            </details>
            <details>
              <summary className="cursor-pointer font-medium">对话示例</summary>
              <ul className="mt-1 space-y-1 text-[var(--dim)]">
                {p.sampleDialogs.map((d, i) => (
                  <li key={i}>{d.scenario}——「{d.user}」→「{d.reply}」</li>
                ))}
              </ul>
            </details>
            <details>
              <summary className="cursor-pointer font-medium">人格注入块</summary>
              <p className="mt-1 whitespace-pre-wrap text-[var(--dim)]">{p.personaBlock}</p>
            </details>
          </div>
        )}
        {exportJson && (
          <textarea aria-label="导出的角色卡 JSON" readOnly rows={6}
            className={`${inputCls} mt-4 font-mono text-xs`} value={exportJson} />
        )}
      </div>
    </SideDrawer>
  );
}

export function CharacterLibrary({ onCreated }: {
  onCreated?: (name: string) => void;
}) {
  const qc = useQueryClient();
  const invalidate = useInvalidateAll();
  // v2.0.1 默认全部展示：不再用 preferredCompanionGender 自动过滤
  const [gender, setGender] = useState<"all" | "female" | "male" | "custom">("all");
  const [ageGroup, setAgeGroup] = useState<"all" | "18-22" | "23-29" | "30-39" | "40-49" | "50+">("all");
  const [relationMode, setRelationMode] = useState<"all" | "romantic" | "companion">("all");
  const [keyword, setKeyword] = useState("");
  const [tag, setTag] = useState("");
  const [includeHidden, setIncludeHidden] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const setFeedback = useNoticeToast();
  const [showBlank, setShowBlank] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [importJson, setImportJson] = useState("");
  const [blankName, setBlankName] = useState("");
  const [blankGender, setBlankGender] = useState<"female" | "male" | "custom">("female");
  const [showFilters, setShowFilters] = useState(false);
  const [showNewMenu, setShowNewMenu] = useState(false);
  const newMenuRef = useDismissMenu(showNewMenu, () => setShowNewMenu(false));
  const effectiveGender = gender;
  // 人设风格胶囊随性别联动（custom 用全部列表）
  const styleCapsules: string[] = gender === "female"
    ? ["御姐", "甜妹", "傲娇", "温柔", "人妻感", "清冷", "飒爽", "反差", "活力", "长辈"]
    : gender === "male"
      ? ["霸总", "奶狗", "禁欲", "硬汉", "痞帅", "温柔", "少年感", "沉稳", "反差", "长辈"]
      : ["御姐", "甜妹", "傲娇", "温柔", "霸总", "奶狗", "禁欲", "硬汉", "痞帅", "反差", "长辈"];
  const changeGender = (v: typeof gender) => {
    setGender(v);
    const next = v === "female"
      ? ["御姐", "甜妹", "傲娇", "温柔", "人妻感", "清冷", "飒爽", "反差", "活力", "长辈"]
      : v === "male"
        ? ["霸总", "奶狗", "禁欲", "硬汉", "痞帅", "温柔", "少年感", "沉稳", "反差", "长辈"]
        : ["御姐", "甜妹", "傲娇", "温柔", "霸总", "奶狗", "禁欲", "硬汉", "痞帅", "反差", "长辈"];
    if (tag && !next.includes(tag)) setTag("");
  };
  const debouncedKeyword = useDebouncedValue(keyword.trim());
  const q = useInfiniteQuery({
    queryKey: ["library-list", effectiveGender, ageGroup, relationMode, debouncedKeyword, tag, includeHidden],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.card_library_list({
      gender: effectiveGender, ageGroup, relationMode,
      keyword: debouncedKeyword, tag, includeHidden,
      offset: pageParam, limit: 48,
    }),
    getNextPageParam: (last, pages) => last.hasMore
      ? pages.reduce((n, p) => n + p.cards.length, 0) : undefined,
  });
  const act = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onError: (e) => setFeedback(errMsg(e, "操作失败")),
    onSettled: invalidate,
  });
  const cards = q.data?.pages.flatMap((p) => p.cards) ?? [];
  const cardsTotal = q.data?.pages[0]?.total ?? 0;
  const preview = previewId ? cards.find((c) => c.cardId === previewId) ?? null : null;
  const chip = (active: boolean) =>
    `cursor-pointer rounded-full border px-3 py-1.5 text-sm transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 ${active
      ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
      : "border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]"}`;
  const filterCount = (ageGroup !== "all" ? 1 : 0)
    + (relationMode !== "all" ? 1 : 0) + (tag ? 1 : 0)
    + (includeHidden ? 1 : 0);
  return (
    <div>
      {/* P2 单行工具栏：搜索 + 性别分段 + 筛选（角标）+ 新建（弹层） */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-[var(--dim)]">{cardsTotal} 张</span>
        <span className="relative min-w-[150px] flex-1">
          <IconSearch size={16}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
          <input aria-label="搜索人物库" placeholder="搜索名字/身份/性格"
            {...FIELDS.card_library_list.keyword}
            className={`${inputCls} rounded-full pl-9 ${keyword ? "pr-9" : ""}`}
            value={keyword} onChange={(e) => setKeyword(e.target.value)} />
          {keyword && (
            <button type="button" aria-label="清除人物库搜索"
              onClick={() => setKeyword("")}
              className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-[var(--dim)] transition hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]">
              <IconClose size={16} />
            </button>
          )}
        </span>
        <span className="flex shrink-0 gap-0.5 rounded-full border border-[var(--border)] bg-[var(--surface)] p-0.5"
          role="group" aria-label="按性别筛选人物库">
          {([["all", "全部"], ["female", "女"], ["male", "男"], ["custom", "自定"]] as const).map(([v, label]) => (
            <button key={v} type="button" aria-pressed={effectiveGender === v}
              aria-label={`按性别筛选：${label === "女" ? "女性" : label === "男" ? "男性" : label === "自定" ? "自定义" : "全部"}`}
              onClick={() => changeGender(v)}
              className={`cursor-pointer whitespace-nowrap rounded-full px-2.5 py-1.5 text-sm transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 ${
                effectiveGender === v
                  ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                  : "text-[var(--dim)] hover:text-[var(--text)]"}`}>
              {label}
            </button>
          ))}
        </span>
        <button type="button" className={`${btnCompact} relative shrink-0`}
          aria-expanded={showFilters} aria-label={`筛选人物库${filterCount ? `，已选 ${filterCount} 个条件` : ""}`}
          onClick={() => setShowFilters((v) => !v)}>
          <IconSliders size={16} /> 筛选
          {filterCount > 0 && (
            <span aria-hidden
              className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[11px] font-semibold text-[var(--on-accent)]">
              {filterCount}
            </span>
          )}
        </button>
        <span ref={newMenuRef} className="relative shrink-0">
          <button type="button" className={btnCompact} aria-haspopup="menu"
            aria-expanded={showNewMenu} aria-label="新建角色"
            onClick={() => setShowNewMenu((v) => !v)}>
            <IconPlus size={16} /> 新建
          </button>
          {showNewMenu && (
            <span role="menu" aria-label="新建角色方式"
              className="anim-modal absolute right-0 top-full z-30 mt-2 block w-44 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[var(--shadow-card)]">
              <button type="button" role="menuitem"
                className="block w-full cursor-pointer rounded-lg px-3 py-2 text-left text-sm transition hover:bg-[var(--surface-subtle)]"
                onClick={() => { setShowNewMenu(false); setShowBlank(true); }}>
                空白新建
              </button>
              <button type="button" role="menuitem"
                className="block w-full cursor-pointer rounded-lg px-3 py-2 text-left text-sm transition hover:bg-[var(--surface-subtle)]"
                onClick={() => { setShowNewMenu(false); setShowImport(true); }}>
                导入 JSON
              </button>
            </span>
          )}
        </span>
      </div>
      {/* 人设风格快捷胶囊（v1.9.3）：复用 tags 匹配，不改表结构；
          再点一次取消，与筛选区标签下拉共用同一 tag 状态 */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5"
        role="group" aria-label="按人设风格筛选人物库">
        <span className="text-xs text-[var(--dim)]">人设风格</span>
        {styleCapsules.map((style) => (
          <button key={style} type="button" aria-pressed={tag === style}
            aria-label={`按人设风格筛选：${style}`}
            onClick={() => setTag(tag === style ? "" : style)}
            className={`cursor-pointer whitespace-nowrap rounded-full border px-3 py-1 text-xs transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 ${
              tag === style
                ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
                : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text)]"}`}>
            {style}
          </button>
        ))}
      </div>
      {showFilters && (
        <div className="anim-fade mt-2 space-y-3 rounded-[var(--radius)] bg-[var(--surface-subtle)] p-3.5">
          <div className="flex flex-wrap gap-2" role="group" aria-label="按年龄段筛选人物库">
            {([["all", "全部年龄"], ["18-22", "18-22"], ["23-29", "23-29"], ["30-39", "30-39"], ["40-49", "40-49"], ["50+", "50+"]] as const).map(([v, label]) => (
              <button key={v} type="button" aria-pressed={ageGroup === v}
                className={chip(ageGroup === v)} onClick={() => setAgeGroup(v)}>{label}</button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="按关系定位筛选人物库">
            {([["all", "全部定位"], ["romantic", "浪漫陪伴"], ["companion", "知己搭子"]] as const).map(([v, label]) => (
              <button key={v} type="button" aria-pressed={relationMode === v}
                className={chip(relationMode === v)} onClick={() => setRelationMode(v)}>{label}</button>
            ))}
            <select aria-label="按标签筛选" className={`${inputCls} w-auto rounded-full`}
              value={tag} onChange={(e) => setTag(e.target.value)}>
              <option value="">全部标签</option>
              {(q.data?.pages[0]?.tags ?? []).map((tg) => <option key={tg} value={tg}>{tg}</option>)}
            </select>
            <label className="flex cursor-pointer items-center gap-1.5 text-sm text-[var(--dim)]">
              <input type="checkbox" aria-label="显示已隐藏" checked={includeHidden}
                onChange={(e) => setIncludeHidden(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]" />
              显示已隐藏
            </label>
          </div>
        </div>
      )}
      {q.isPending && <p className="mt-3 text-sm text-[var(--dim)]">加载人物库…</p>}
      <div className="mt-3 grid grid-cols-1 gap-3.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
        {cards.map((c) => (
          <article key={c.cardId}
            className={`min-w-0 rounded-[var(--radius)] bg-[var(--surface)] p-3 shadow-[var(--shadow-card)] ${c.hidden ? "opacity-50" : ""}`}>
            <button type="button" onClick={() => setPreviewId(c.cardId)}
              aria-label={`预览角色卡${c.name}`} className="block w-full text-left">
              {c.hasRefImage && builtinCardCover(c.cardId) ? (
                <FitImage src={builtinCardCover(c.cardId) ?? ""}
                  alt=""
                  fit="cover" position="top"
                  className="aspect-[3/2] w-full rounded-xl" />
              ) : (() => {
                const v = cardVisual({
                  cardId: c.cardId, name: c.name, gender: c.gender,
                  ageGroup: c.ageGroup, relationMode: c.relationMode,
                  mbti: c.personaProfile?.mbti,
                });
                return (
                  <span aria-hidden
                    className="relative flex aspect-[3/2] items-end overflow-hidden rounded-xl p-3"
                    style={{ background: v.background }}>
                    <span className="font-serif-d text-5xl font-semibold leading-none"
                      style={{ color: v.ink }}>{v.initial}</span>
                    {v.watermark && (
                      <span className="ml-auto text-right text-[11px] font-medium tracking-wide"
                        style={{ color: v.ink }}>{v.watermark}</span>
                    )}
                  </span>
                );
              })()}
              <span className="mt-2 block text-sm font-semibold">
                {c.name}
                <span className="ml-1 text-xs font-normal text-[var(--dim)]">
                  {c.gender !== "undisclosed" && GENDER_LABEL[c.gender] ? `${GENDER_LABEL[c.gender]} · ` : ""}{c.age} 岁
                </span>
              </span>
              <span className="block text-xs text-[var(--dim)]">
                {c.occupation}{c.city ? ` · ${c.city}` : ""}{c.ageGroup ? ` · ${c.ageGroup}` : ""}
                {c.relationMode ? ` · ${c.relationMode === "companion" ? "知己搭子" : "浪漫陪伴"}` : ""}
              </span>
              {c.personaProfile?.archetype && (
                <span className="block text-xs text-[var(--dim)]">{c.personaProfile.archetype}</span>
              )}
              {stripArchetypePrefix(c.personality, c.personaProfile?.archetype) && (
                <span className="mt-1 line-clamp-1 block text-xs leading-relaxed">
                  {stripArchetypePrefix(c.personality, c.personaProfile?.archetype)}
                </span>
              )}
              <span className="mt-1 block truncate text-xs text-[var(--dim)]">
                {c.tags.join(" · ")}{c.isExample ? " · 示例" : ""}{c.hidden ? " · 已隐藏" : ""}
              </span>
            </button>
            <div className="mt-2 flex justify-end">
              <button type="button" disabled={act.isPending}
                className="rounded-full px-2.5 py-1 text-xs text-[var(--dim)] underline-offset-2 hover:underline"
                aria-label={`快速创建角色${c.name}`}
                onClick={() => act.mutate(
                  () => instantiateCard(c),
                  { onSuccess: async () => {
                    await resetAfterCharacterSwitch(qc);
                    onCreated?.(c.name);
                  } },
                )}>
                快速创建
              </button>
            </div>
          </article>
        ))}
      </div>
      <LoadMoreButton shown={cards.length} total={cardsTotal}
        hasMore={!!q.hasNextPage} loading={q.isFetchingNextPage}
        label="加载更多角色卡"
        onClick={() => void q.fetchNextPage()} />
      {q.data && cards.length === 0 && (
        <p className="mt-3 text-sm text-[var(--dim)]">没有符合筛选的角色卡，换个关键词或标签。</p>
      )}
      {preview && (
        <CardPreviewDrawer card={preview} onClose={() => setPreviewId(null)}
          onCreated={(name) => onCreated?.(name)} />
      )}
      {showBlank && (
        <FormShell title="空白新建角色" onClose={() => setShowBlank(false)}>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <input aria-label="新角色名字" placeholder="角色名字" {...FIELDS.character_create_blank.name}
              className={inputCls} value={blankName} onChange={(e) => setBlankName(e.target.value)} />
            <select aria-label="新角色性别" className={inputCls} value={blankGender}
              onChange={(e) => setBlankGender(e.target.value as "female" | "male" | "custom")}>
              <option value="female">女性</option>
              <option value="male">男性</option>
              <option value="custom">自定义</option>
            </select>
          </div>
              <button type="button" className={btnPrimary} disabled={act.isPending}
            onClick={() => {
              if (!blankName.trim()) { setFeedback("先填新角色名字"); return; }
              const name = blankName.trim();
              act.mutate(() => api.character_create_blank({
                name, gender: blankGender, age: 25,
                occupation: "", personality: "", appearance: "", switchTo: true,
              }), { onSuccess: async () => {
                await resetAfterCharacterSwitch(qc);
                setBlankName(""); setShowBlank(false); onCreated?.(name);
              } });
            }}>创建并切换</button>
        </FormShell>
      )}
      {showImport && (
        <FormShell title="导入角色卡" onClose={() => setShowImport(false)}>
          <textarea aria-label="粘贴角色卡 JSON" rows={6} placeholder="粘贴导出的角色卡 JSON"
            {...FIELDS.card_library_import.json}
            className={`${inputCls} font-mono text-xs`} value={importJson}
            onChange={(e) => setImportJson(e.target.value)} />
              <button type="button" className={btnPrimary} disabled={act.isPending}
            onClick={() => {
              if (!importJson.trim()) { setFeedback("先粘贴角色卡 JSON"); return; }
              act.mutate(() => api.card_library_import({ json: importJson }),
                { onSuccess: () => {
                  setImportJson(""); setShowImport(false); setFeedback("已导入为我的卡");
                } });
            }}>导入</button>
        </FormShell>
      )}
    </div>
  );
}
