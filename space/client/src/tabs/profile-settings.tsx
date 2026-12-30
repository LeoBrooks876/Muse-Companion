import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { btnGhost, btnPrimary, btnQuiet, chipReadonly, noticeColor } from "../ui";
import { IconEdit, IconPlus } from "../icons";
import { Skeleton, useActiveCharacterId } from "../shared-ui";
import { shallowEqual } from "../types";
import {
  ConfirmButton, SaveBar, SwitchRow, TextField, Toggle,
  errMsg, inputCls, labelCls,
} from "../edit-ui";
import {
  fetchCharacterSection, useSaveDoc, type Doc, type Rule,
} from "./profile-shared";


// 档案「设定」段：角色资料/深度人格/附加规则。主人资料全局只有
// 一张主人身份卡（owner-identity.tsx），角色侧只留称呼与关系。
export function ProfileEditor({ doc }: { doc: Doc }) {
  const save = useSaveDoc();
  const initial = {
    name: doc.name, role: doc.role, city: doc.city, age: String(doc.age),
    height: doc.height, callUser: doc.callUser, personality: doc.personality,
    appearance: doc.appearance, relationship: doc.relationship,
    speakingStyle: doc.speakingStyle, likes: doc.likes,
    dislikes: doc.dislikes, defaultOutfit: doc.defaultOutfit,
  };
  const [form, setForm] = useState(initial);
  const [feedback, setFeedback] = useState("");
  const dirty = !shallowEqual(form, initial);
  const set = (k: keyof typeof form) => (v: string) => { setForm({ ...form, [k]: v }); setFeedback(""); };
  return (
    <div>
      <div className="mt-3 grid gap-3.5 sm:grid-cols-2">
        <TextField label="姓名" value={form.name} onChange={set("name")} />
        <TextField label="身份 / 角色" value={form.role} onChange={set("role")} />
        <TextField label="城市" value={form.city} onChange={set("city")} />
        <TextField label="称呼主人" value={form.callUser} onChange={set("callUser")} />
        <TextField label="年龄" value={form.age} onChange={set("age")} type="number" />
        <TextField label="身高" value={form.height} onChange={set("height")} />
        <TextField label="性格" value={form.personality} onChange={set("personality")} />
        <TextField label="关系" value={form.relationship} onChange={set("relationship")} />
        <TextField label="喜欢" value={form.likes} onChange={set("likes")} />
        <TextField label="不喜欢 / 忌口" value={form.dislikes} onChange={set("dislikes")} />
        <TextField label="常服" value={form.defaultOutfit} onChange={set("defaultOutfit")} />
        <TextField label="说话风格" value={form.speakingStyle} onChange={set("speakingStyle")} />
      </div>
      <div className="mt-3.5">
        <TextField label="外貌" value={form.appearance} onChange={set("appearance")} textarea rows={3} />
      </div>
      <SaveBar dirty={dirty} saving={save.isPending} feedback={feedback}
        saveLabel="保存角色资料"
        onSave={async () => {
          const age = Number(form.age);
          if (!Number.isInteger(age) || age < 1 || age > 150) {
            setFeedback("年龄要填 1–150 的整数");
            return;
          }
          try {
            const { age: _age, ...rest } = form;
            await save.mutateAsync({ ...rest, age });
            setFeedback("已保存");
          } catch (e) { setFeedback(errMsg(e, "保存失败")); }
        }} />
    </div>
  );
}

// ---- 开关与主动找你编辑 ----

function RuleRow({ rule, busy, onToggle, onSave, onDelete }: {
  rule: Rule; busy: boolean;
  onToggle: (enabled: boolean) => void;
  onSave: (label: string, detail: string) => Promise<boolean>;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [label, setLabel] = useState(rule.label);
  const [detail, setDetail] = useState(rule.detail);
  const dirty = label !== rule.label || detail !== rule.detail;
  if (!editing) {
    return (
      <li className="py-2">
        <div className="rounded-[var(--radius)] bg-[var(--surface-subtle)] px-3.5 py-3">
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-sm font-medium">{rule.label}</p>
            <span className={chipReadonly}>{rule.enabled ? "启用中" : "已停用"}</span>
            <Toggle small label={rule.label} checked={rule.enabled}
              disabled={busy} onChange={onToggle} />
          </div>
          {rule.detail && (
            <p className="mt-1 line-clamp-1 text-xs leading-relaxed text-[var(--dim)]">
              {rule.detail}
            </p>
          )}
          {/备份/.test(rule.label + rule.detail) && (
            <p className="mt-1.5 text-xs" style={{ color: "var(--bad)" }}>
              备份开关以备份页设置为准。
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <button type="button" aria-label={`编辑规则${rule.label}`}
              onClick={() => { setLabel(rule.label); setDetail(rule.detail); setEditing(true); }}
              className={`${btnQuiet} px-2.5 py-1.5 text-xs`}>
              <IconEdit size={16} /> 编辑
            </button>
            <ConfirmButton label="删除规则" confirmLabel="确认删除这条规则"
              disabled={busy} onConfirm={onDelete} />
          </div>
        </div>
      </li>
    );
  }
  return (
    <li className="py-3">
      <SwitchRow label={rule.label} checked={rule.enabled} disabled={busy}
        desc={rule.enabled ? "启用中" : "已停用"}
        onChange={onToggle} />
      <div className="grid gap-2.5">
        <TextField label="规则名称" value={label} onChange={setLabel} />
        <TextField label="规则内容" value={detail} onChange={setDetail} textarea rows={2} />
      </div>
      {/备份/.test(rule.label + rule.detail) && (
        <p className="mt-1.5 text-xs" style={{ color: "var(--bad)" }}>
          备份开关以备份页设置为准。
        </p>
      )}
      {dirty && (
        <p role="alert" className="mt-2 rounded-lg px-3 py-2 text-xs font-medium"
          style={{ backgroundColor: "var(--bad-soft)", color: "var(--bad)" }}>
          有未保存修改：切换子段或页签前请先点「保存此条」，否则修改会丢失。
        </p>
      )}
      <div className="mt-2.5 flex flex-wrap gap-2">
        <button type="button" disabled={!dirty || busy}
          onClick={() => { void onSave(label, detail).then((ok) => { if (ok) setEditing(false); }); }}
          className={`${btnPrimary} disabled:opacity-40`}>
          保存此条
        </button>
        <button type="button" className={btnGhost}
          onClick={() => {
            if (!dirty) setEditing(false);
            else if (confirmDiscard) { setConfirmDiscard(false); setEditing(false); }
            else setConfirmDiscard(true);
          }}>
          {confirmDiscard ? "确认放弃未保存修改" : "取消"}
        </button>
        <ConfirmButton label="删除规则" confirmLabel="确认删除这条规则"
          disabled={busy} onConfirm={onDelete} />
      </div>
    </li>
  );
}

export function RulesEditor() {
  const save = useSaveDoc();
  const [feedback, setFeedback] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [newDetail, setNewDetail] = useState("");
  const cid = useActiveCharacterId();
  const q = useQuery({
    // v2.0.22 规则整表保存：必须读全（服务端上限 60 条）再回写，
    // 只拉前 50 条会静默删掉第 51–60 条
    queryKey: ["character-section", cid, "rules", "all"],
    queryFn: () => fetchCharacterSection("rules", 10_000),
  });
  if (q.isPending) return <Skeleton label="加载规则" />;
  if (q.error) {
    return <p role="alert" className="text-sm" style={{ color: "var(--bad)" }}>
      加载失败：{errMsg(q.error, "未知错误")}</p>;
  }
  const rules = q.data.rules;
  const saveRules = async (next: Rule[], okText: string): Promise<boolean> => {
    if (rules.length < q.data.total) {
      setFeedback(`规则共 ${q.data.total} 条但只读到 ${rules.length} 条，未读全不保存，刷新后再试`);
      return false;
    }
    try {
      await save.mutateAsync({ rules: next });
      setFeedback(okText);
      return true;
    } catch (e) { setFeedback(errMsg(e, "保存失败")); return false; }
  };
  return (
    <div>
      <p className="text-sm text-[var(--dim)]">
        每条规则都能开关、改文字、删除，也能新增；改完立刻保存。
        {q.data.total > 0 ? `（共 ${q.data.total} 条）` : ""}
      </p>
      {feedback && (
        <p role="status" className="mt-2 text-sm"
          style={{ color: noticeColor(feedback) }}>
          {feedback}
        </p>
      )}
      <ul className="divide-y divide-[var(--border)]">
        {rules.map((r) => (
          <RuleRow key={`${r.id}-${r.label}-${r.detail}`} rule={r} busy={save.isPending}
            onToggle={(enabled) => void saveRules(
              rules.map((x) => x.id === r.id ? { ...x, enabled } : x),
              `已${enabled ? "启用" : "停用"}「${r.label}」`)}
            onSave={(label, detail) => saveRules(
              rules.map((x) => x.id === r.id ? { ...x, label, detail } : x),
              `已保存规则「${label}」`)}
            onDelete={() => void saveRules(
              rules.filter((x) => x.id !== r.id), `已删除规则「${r.label}」`)} />
        ))}
      </ul>
      <div className="mt-4 rounded-[var(--radius)] bg-[var(--surface-subtle)] p-4">
        <h4 className="flex items-center gap-1 text-sm font-semibold"><IconPlus size={16} /> 新增一条规则</h4>
        <div className="mt-3 grid gap-2.5">
          <TextField label="新规则名称" value={newLabel} onChange={setNewLabel} />
          <TextField label="新规则内容" value={newDetail} onChange={setNewDetail} textarea rows={2} />
        </div>
        <button type="button" disabled={save.isPending} className={`${btnPrimary} mt-3`}
          onClick={() => {
            if (!newLabel.trim()) { setFeedback("先填新规则名称"); return; }
            void saveRules(
              [...rules, {
                id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                label: newLabel.trim(),
                detail: newDetail.trim(), enabled: true,
              }],
              `已新增规则「${newLabel.trim()}」`,
            ).then((ok) => { if (ok) { setNewLabel(""); setNewDetail(""); } });
          }}>
          新增规则
        </button>
      </div>
    </div>
  );
}

// ---- 关联记忆增删改 ----

export function PersonaEditor({ doc }: { doc: Doc }) {
  const save = useSaveDoc();
  const p = doc.personaProfile;
  const [block, setBlock] = useState(p?.personaBlock ?? "");
  const [feedback, setFeedback] = useState("");
  if (!p) return null;
  return (
    <div className="space-y-3 text-sm leading-relaxed">
      <p className="text-[var(--dim)]">
        {p.ageGroup} · {p.relationMode === "companion" ? "知己搭子" : "浪漫陪伴"}
        {p.archetype ? ` · ${p.archetype}` : ""}{p.mbti ? ` · ${p.mbti}` : ""}
        {p.attachmentStyle ? ` · ${p.attachmentStyle}` : ""}
      </p>
      <div>
        <p className="font-medium">情绪模式</p>
        <p className="text-[var(--dim)]">
          开心时：{p.emotionModel.happy}<br />
          疲惫或委屈时：{p.emotionModel.tired}<br />
          在意或介意时：{p.emotionModel.sensitive}<br />
          核心需求：{p.emotionModel.coreNeed}
        </p>
      </div>
      <div>
        <p className="font-medium">雷区与安抚</p>
        <p className="text-[var(--dim)]">
          雷区：{p.triggers.join("；")}<br />
          安抚：{p.comfortGuide.join("；")}<br />
          反模式：{p.antiPatterns.join("；")}
        </p>
      </div>
      {p.relationshipStages.length > 0 && (
        <div>
          <p className="font-medium">关系演进阶段（定性边界，不打分）</p>
          <ul className="mt-1 space-y-1 text-[var(--dim)]">
            {p.relationshipStages.map((s) => (
              <li key={s.stage}>{s.stage}：{s.interaction}（边界：{s.boundary}）</li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <label className={labelCls} htmlFor="persona-block">人格内核（可微调，{'{ownerAddress}'} 会自动换成你的称呼）</label>
        <textarea id="persona-block" rows={6} maxLength={2000}
          className={`${inputCls} mt-1`} value={block}
          onChange={(e) => setBlock(e.target.value)} />
      </div>
      <button type="button" className={btnPrimary} disabled={save.isPending}
        onClick={() => {
          if (!block.trim()) { setFeedback("人格内核不能为空"); return; }
          save.mutate({ personaBlock: block.trim() }, {
            onSuccess: () => setFeedback("已保存，支线与主动找你即时按新内核走"),
            onError: (e) => setFeedback(errMsg(e, "保存失败")),
          });
        }}>保存人格内核</button>
      {feedback && <p role="status" className="text-[var(--dim)]">{feedback}</p>}
    </div>
  );
}

