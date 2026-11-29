import type { TaskWorkersToday } from "../../../hooks/tasks/useSiteWorkers";

// =====================================================================
// The space tour's "العمال اليوم" cell: today's total the engineer wrote
// (all the task's contractors together), yesterday's under it. The
// tooltip has each contractor's number.
//   12 عامل      counted
//   0            red — nobody came
//   ما تسجلش     amber — a contractor still missing today
//   —            no contractor on the task, nothing written
// =====================================================================

export default function WorkersTodayCell({ w }: { w: TaskWorkersToday | undefined }) {
  if (!w) return <span className="text-xs text-gray-300">—</span>;
  const tip = (w.by_contractor ?? [])
    .map((c) => `${c.name}: ${c.workers ?? "ما تسجلش"}`)
    .join("\n");
  const partial = w.contractors > 0 && w.counted < w.contractors;
  return (
    <div className="flex flex-col items-start gap-0.5 text-xs" title={tip || undefined}>
      {w.today == null ? (
        <span className="rounded-md bg-amber-50 px-2 py-0.5 font-semibold text-amber-700">ما تسجلش</span>
      ) : w.today === 0 ? (
        <span className="rounded-md bg-red-50 px-2 py-0.5 font-bold text-red-600">0 عمال</span>
      ) : (
        <span className="rounded-md bg-gray-100 px-2 py-0.5 font-bold text-gray-900">
          {w.today} {w.today === 1 ? "عامل" : "عمال"}
          {partial && <span className="font-normal text-amber-600"> · ناقص</span>}
        </span>
      )}
      {w.yesterday != null && <span className="text-[10px] text-gray-400">أمس: {w.yesterday}</span>}
    </div>
  );
}
