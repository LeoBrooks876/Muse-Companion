import { useState } from "react";
import { APP_VERSION, h2 } from "../ui";
import { BackupMain } from "./backup-main";
import { BackupAdvanced, type PerfInfo } from "./backup-advanced";

export type { PerfInfo };

// 备份页主壳（v1.7.2 三层）：日常备份在上（主卡+记录+设置），
// 迁移/自测/诊断收进默认折叠的「高级维护」，不再霸占主流程。
export default function BackupTab({ perf }: { perf: PerfInfo }) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  return (
    <section aria-label="备份" className="min-w-0 px-5 pt-4">
      <h2 className={h2}>备份</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        备份包内嵌全部媒体字节，媒体被删或换空间也能恢复。
      </p>
      <BackupMain />
      <details open={advancedOpen} onToggle={(e) => setAdvancedOpen(e.currentTarget.open)} className="mt-8 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
        <summary className="cursor-pointer text-sm font-semibold">
          高级维护（迁移与诊断）
          <span className="ml-2 text-xs font-normal text-[var(--dim)]">
            旧空间导入 · 对账 · 自测 · 性能 · ID 映射，平时不用展开
          </span>
        </summary>
        {advancedOpen && <BackupAdvanced perf={perf} />}
      </details>
      <p className="mt-4 text-xs text-[var(--dim)]">内部版本 {APP_VERSION}</p>
    </section>
  );
}
