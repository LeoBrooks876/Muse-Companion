import { chipAction } from "../ui";
import VisitWatch from "./visit-watch";
import VisitPasses from "./visit-passes";
import VisitVenues from "./visit-venues";

// v2.0.0 第 8 页签「出游」：正在串门 / 请朋友来（迎客）/ 去朋友家（出访）三子模块，
// 分段写 URL hash（#tab=visit&seg=passes 等）刷新回原处。
export type VisitSegment = "watch" | "passes" | "venues";
const SEGMENTS: { key: VisitSegment; label: string }[] = [
  { key: "watch", label: "正在串门" },
  { key: "passes", label: "请朋友来（迎客）" },
  { key: "venues", label: "去朋友家（出访）" },
];

export default function VisitTab({ seg, onSeg }: {
  seg: string; onSeg: (next: string) => void;
}) {
  const segment: VisitSegment = seg === "passes" || seg === "venues" ? seg : "watch";
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-4">
      <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="出游子页">
        {SEGMENTS.map((s) => (
          <button key={s.key} type="button" role="tab"
            aria-selected={segment === s.key}
            onClick={() => onSeg(s.key === "watch" ? "" : s.key)}
            className={`${chipAction} ${segment === s.key ? "bg-[var(--accent-soft)] text-[var(--accent)]" : ""}`}>
            {s.label}
          </button>
        ))}
      </div>
      {segment === "watch" && <VisitWatch />}
      {segment === "passes" && <VisitPasses />}
      {segment === "venues" && <VisitVenues />}
    </div>
  );
}
