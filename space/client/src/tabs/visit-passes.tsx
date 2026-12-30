import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();
import { btnCompact, btnPrimary, chipAction, chipReadonly, h3 } from "../ui";
import { ConfirmButton, SwitchRow, errMsg } from "../edit-ui";
import { useToast } from "../toast";
import { fmtDate } from "../types";

// 请朋友来（迎客）：迎客通行证：新建（授权码只显示一次）/编辑/撤销，
// 开放区域勾选 + allowDirectHumanChat 开关（默认关）+ 失败锁定状态。
// 拍照无开关无每日上限（v2.0.13 主人令），界面不再设拍照限制。
const SCOPES = [
  { key: "chat", label: "互动聊天" },
  { key: "scenes", label: "场景" },
  { key: "mall", label: "服装商城" },
  { key: "stories", label: "共享故事" },
  { key: "multi", label: "多人同场" },
] as const;
type ScopeKey = typeof SCOPES[number]["key"];


export default function VisitPasses() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const invalidate = () => { void queryClient.invalidateQueries(); };
  const [label, setLabel] = useState("");
  const [scopes, setScopes] = useState<ScopeKey[]>(["chat"]);
  const [directHuman, setDirectHuman] = useState(false);
  const [singleUse, setSingleUse] = useState(false);
  const [expiresDays, setExpiresDays] = useState("30");
  const [newCode, setNewCode] = useState("");
  const [roomTitle, setRoomTitle] = useState("");
  const [roomTitleTouched, setRoomTitleTouched] = useState(false);
  const [codeSaved, setCodeSaved] = useState(false);
  const [confirmCloseCode, setConfirmCloseCode] = useState(false);
  const codeRef = useRef<HTMLParagraphElement>(null);
  const [hosts, setHosts] = useState<string[]>([]);

  const passes = useQuery({
    queryKey: ["visit-passes"],
    queryFn: () => api.visit_pass_list({}),
  });
  const rooms = useQuery({
    queryKey: ["visit-rooms"],
    queryFn: () => api.visit_room_list({}),
  });
  const characters = useQuery({
    queryKey: ["character-list"],
    queryFn: () => api.character_list({}),
  });
  const chars = (characters.data?.characters ?? []).filter((c) => !c.archived);
  const hostName = chars.find((c) => hosts.includes(c.characterId))?.displayName
    || chars[0]?.displayName || "我";
  const defaultRoomTitle = `${hostName}的小屋`;
  const shownRoomTitle = roomTitleTouched ? roomTitle : defaultRoomTitle;
  const toggleHost = (cid: string) => setHosts((prev) =>
    prev.includes(cid) ? prev.filter((c) => c !== cid) : [...prev, cid]);
  const [roomId, setRoomId] = useState("");
  const create = useMutation({
    mutationFn: () => api.visit_pass_create({
      label: label.trim(), hostCharacterIds: hosts,
      roomId: roomId || undefined,
      roomTitle: shownRoomTitle.trim() || defaultRoomTitle,
      sceneName: "", scopes,
      allowDirectHumanChat: directHuman, singleUse,
      expiresDays: Number(expiresDays) || 0,
    }),
    onSuccess: (r) => {
      setNewCode(r.code);
      setCodeSaved(false);
      setConfirmCloseCode(false);
      toast.success("通行证已创建，授权码只显示这一次");
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e, "创建失败")),
  });
  const update = useMutation({
    mutationFn: (args: { id: number; allowDirectHumanChat?: boolean }) =>
      api.visit_pass_update(args),
    onSuccess: invalidate,
    onError: (e) => toast.error(errMsg(e, "保存失败")),
  });
  const revoke = useMutation({
    mutationFn: (id: number) => api.visit_pass_revoke({ id }),
    onSuccess: (r) => { toast.success(r.message); invalidate(); },
    onError: (e) => toast.error(errMsg(e, "撤销失败")),
  });
  const toggleScope = (key: ScopeKey) => setScopes((prev) =>
    prev.includes(key) ? prev.filter((s) => s !== key) : [...prev, key]);
  // 授权码未确认保存前，刷新/关闭页面先拦一下防丢码
  useEffect(() => {
    if (!newCode || codeSaved) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [newCode, codeSaved]);
  // 复制三级兜底：clipboard → 隐藏 textarea+execCommand → 选中文本手动复制
  const copyCode = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(newCode);
        toast.success("已复制授权码");
        return;
      }
      throw new Error("clipboard unavailable");
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = newCode;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (ok) { toast.success("已复制授权码"); return; }
        throw new Error("execCommand failed");
      } catch {
        const el = codeRef.current;
        if (el) {
          const range = document.createRange();
          range.selectNodeContents(el);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
        }
        toast.error("自动复制没成功：授权码已选中，请手动按 Ctrl+C（手机长按）复制");
      }
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]">
        <h3 className={h3}>发一张迎客通行证</h3>
        <p className="mt-1 text-sm text-[var(--dim)]">
          朋友凭 12 位授权码进开放区域串门；私密档案、记忆、相册永远不开放。
          还需在平台上把本空间以「能用」分享给对方，对方才能打开访客门户。
        </p>
        <div className="mt-3 space-y-3">
          <label className="block text-sm">给谁的（备注）
            <input {...FIELDS.visit_pass_create.label} aria-label="通行证备注" value={label}
              onChange={(e) => setLabel(e.target.value)} placeholder="备注便于分辨，如：朋友A的角色 / 周末串门（只自己看）"
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
          </label>
          <label className="block text-sm">房间名称
            <input {...FIELDS.visit_pass_create.roomTitle} aria-label="房间名称" value={shownRoomTitle}
              onChange={(e) => { setRoomTitle(e.target.value); setRoomTitleTouched(true); }}
              placeholder={defaultRoomTitle}
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
            <span className="mt-1 block text-xs text-[var(--dim)]">访客进来看到的房间名，默认「{defaultRoomTitle}」，可以改。</span>
          </label>
          <label className="block text-sm">房间
            <select aria-label="绑定房间" value={roomId}
              onChange={(e) => setRoomId(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
              <option value="">新建独立房间</option>
              {(rooms.data?.rooms ?? []).filter((r) => r.status !== "closed")
                .map((r) => (
                  <option key={r.roomId} value={r.roomId}>
                    加入「{r.title || "串门房间"}」（多人同场）
                  </option>
                ))}
            </select>
          </label>
          <div>
            <p className="text-sm">东道主角色（可选 1 个或多个自家成年角色入场迎客）</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {chars.map((c) => (
                <button key={c.characterId} type="button"
                  aria-pressed={hosts.includes(c.characterId)}
                  onClick={() => toggleHost(c.characterId)}
                  className={`${chipAction} ${hosts.includes(c.characterId) ? "border-transparent bg-[var(--accent)] text-[var(--on-accent)]" : ""}`}>
                  {c.displayName || c.characterId}
                </button>
              ))}
              {chars.length === 0 && (
                <p className="text-sm text-[var(--dim)]">还没有角色，先去大厅创建。</p>)}
              {hosts.length === 0 && chars.length > 0 && (
                <p className="mt-1 text-xs text-[var(--dim)]">不选东道主将作为公共空房，访客进来没有角色迎客。</p>)}
            </div>
          </div>
          <div>
            <p className="text-sm">开放区域</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {SCOPES.map((s) => (
                <button key={s.key} type="button" aria-pressed={scopes.includes(s.key)}
                  onClick={() => toggleScope(s.key)}
                  className={`${chipAction} ${scopes.includes(s.key) ? "border-transparent bg-[var(--accent)] text-[var(--on-accent)]" : ""}`}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <SwitchRow label="允许对方本人直聊" checked={directHuman}
            desc="关：只限对方的角色串门；开：对方本人也能进房聊天"
            onChange={setDirectHuman} />
          <SwitchRow label="单次绑定" checked={singleUse}
            desc="开：授权码绑定第一个进入的会话，别人拿到码也进不来"
            onChange={setSingleUse} />
          <label className="block text-sm">有效期（天，0 = 不过期）
            <input {...FIELDS.visit_pass_create.expiresDays} aria-label="有效期天数" type="number"
              value={expiresDays} onChange={(e) => setExpiresDays(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
          </label>
          {scopes.length === 0 && (
            <p className="text-xs text-[var(--bad)]" role="alert">
              至少选一个开放区域，才能创建通行证。
            </p>)}
          <button type="button" disabled={create.isPending || scopes.length === 0}
            className={btnPrimary} onClick={() => create.mutate()}>
            {create.isPending ? "创建中…" : "创建通行证"}
          </button>
          {newCode && (
            <div className="rounded-xl bg-[var(--accent-soft)] p-3" role="status">
              <p className="text-sm">授权码（只显示这一次，刷新或关闭后不再明文显示，请先复制发给朋友）：</p>
              <p ref={codeRef} className="mt-1 select-all font-mono text-lg font-semibold tracking-wider">{newCode}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" className={btnCompact}
                  onClick={() => void copyCode()}>复制授权码</button>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" checked={codeSaved} aria-label="我已复制保存授权码"
                    className="h-5 w-5 shrink-0 accent-[var(--accent)]"
                    onChange={(e) => { setCodeSaved(e.target.checked); setConfirmCloseCode(false); }} />
                  我已复制保存
                </label>
                <button type="button" className={btnCompact}
                  onClick={() => {
                    if (codeSaved) { setNewCode(""); setConfirmCloseCode(false); }
                    else setConfirmCloseCode(true);
                  }}>关闭</button>
              </div>
              {confirmCloseCode && !codeSaved && (
                <p role="alert" className="mt-2 text-sm" style={{ color: "var(--bad)" }}>
                  还没勾「我已复制保存」：关闭后授权码不再显示，丢了只能重新发一张。
                  <button type="button" className="ml-2 underline"
                    onClick={() => { setCodeSaved(true); setNewCode(""); setConfirmCloseCode(false); }}>
                    我已复制保存，关闭
                  </button>
                  <button type="button" className="ml-2 underline"
                    onClick={() => setConfirmCloseCode(false)}>先不关</button>
                </p>
              )}
            </div>
          )}
        </div>
      </section>
      <section aria-label="已有通行证" className="space-y-2">
        <h3 className={h3}>已有通行证</h3>
        {(passes.data?.passes ?? []).length === 0 && !passes.isPending && (
          <p className="text-sm text-[var(--dim)]">还没有通行证。</p>
        )}
        {(passes.data?.passes ?? []).map((p) => (
          <article key={p.id}
            className="rounded-2xl bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]">
            <header className="flex flex-wrap items-center gap-2">
              <p className="font-medium">{p.label || "未命名通行证"}</p>
              {p.revoked && <span className={chipReadonly}>已撤销</span>}
              {p.lockedUntil > Date.now() && (
                <span className={chipReadonly}>失败锁定中</span>)}
              {p.singleUse && <span className={chipReadonly}>
                单次绑定{p.bound ? "（已绑定）" : ""}</span>}
              <span className="ml-auto">
                {!p.revoked && (
                  <ConfirmButton label="撤销" confirmLabel="确认撤销？"
                    disabled={revoke.isPending}
                    onConfirm={() => revoke.mutate(p.id)} />
                )}
              </span>
            </header>
            <p className="mt-1.5 flex flex-wrap gap-1 text-xs text-[var(--dim)]">
              {p.scopes.map((s) => (
                <span key={s} className={chipReadonly}>
                  {SCOPES.find((x) => x.key === s)?.label ?? s}
                </span>
              ))}
              <span className={chipReadonly}>
                {p.expiresAt ? `到期 ${fmtDate(p.expiresAt)}` : "不过期"}
              </span>
              <span className={chipReadonly}>失败 {p.failCount} 次</span>
            </p>
            {!p.revoked && (
              <div className="mt-2 space-y-1">
                <SwitchRow label="允许对方本人直聊"
                  checked={p.allowDirectHumanChat}
                  onChange={(v) => update.mutate({ id: p.id, allowDirectHumanChat: v })} />
              </div>
            )}
          </article>
        ))}
      </section>
    </div>
  );
}
