import { CharacterLibrary, MyCharacters } from "../multi-ui";
import { OwnerIdentity } from "../owner-identity";
import { h2 } from "../ui";

// v1.6.0 角色大厅（宽屏 1180px）：人物库 / 我的角色 / 主人身份三段。
export type HallSegment = "library" | "mine" | "owner";

export default function HallTab({ segment, onSegment, onGoProfile, onCreated }: {
  segment: HallSegment;
  onSegment: (seg: HallSegment) => void;
  onGoProfile: () => void;
  onCreated?: () => void;
}) {
  return (
    <section aria-label="角色大厅" className="min-w-0 px-5 pt-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <h2 className={h2}>角色大厅</h2>
      <div className="inline-flex flex-wrap rounded-full border border-[var(--border)] bg-[var(--surface)] p-1"
        role="group" aria-label="角色大厅分段">
        {([["library", "人物库"], ["mine", "我的角色"], ["owner", "主人身份"]] as const)
          .map(([key, label]) => (
            <button key={key} type="button" aria-pressed={segment === key}
              onClick={() => onSegment(key)}
              className={`rounded-full px-4 py-1.5 text-sm transition-colors ${segment === key
                ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                : "text-[var(--dim)]"}`}>
              {label}
            </button>
          ))}
      </div>
      </div>
      <div className="mt-4">
        {segment === "library" && <CharacterLibrary onCreated={onCreated ?? onGoProfile} />}
        {segment === "mine" && <MyCharacters onGoProfile={onGoProfile} />}
        {segment === "owner" && (
          <div className="mx-auto w-full max-w-4xl rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
            <OwnerIdentity />
          </div>
        )}
      </div>
    </section>
  );
}
