// What reversing a distribution does to one employee's pending payroll of
// that day. A row can hold more than the reversed period (a run adds up
// all of its projects into one row per employee), so only the period's own
// amount comes off; the row goes only when nothing is left in it.

export interface PendingPayrollRow {
  id: string;
  created_at: string;
  percentage_salary: number | null;
  total_salary: number;
}

export interface PayrollReversalPlan {
  deleteIds: string[];
  updates: { id: string; percentage_salary: number; total_salary: number }[];
}

// Less than this is rounding, not money.
const NOTHING = 0.005;
const clean = (n: number) => Math.round(n * 1e6) / 1e6;

export function planPayrollReversal(rows: PendingPayrollRow[], amount: number): PayrollReversalPlan {
  const plan: PayrollReversalPlan = { deleteIds: [], updates: [] };
  // The run's share of a row; anything above it (a basic salary) stays.
  const shareOf = (r: PendingPayrollRow) => Number(r.percentage_salary ?? 0);
  const isExact = (r: PendingPayrollRow) => Math.abs(shareOf(r) - amount) < NOTHING;

  // Several runs on one day make several rows: the one holding exactly this
  // amount first, then the newest.
  const ordered = [...rows].sort(
    (a, b) => Number(isExact(b)) - Number(isExact(a)) || b.created_at.localeCompare(a.created_at),
  );

  let left = amount;
  for (const row of ordered) {
    if (left < NOTHING) break;
    const taken = Math.min(left, shareOf(row));
    if (taken <= 0) continue;
    left -= taken;
    const total = clean(Math.max(0, Number(row.total_salary) - taken));
    if (total < NOTHING) plan.deleteIds.push(row.id);
    else plan.updates.push({ id: row.id, percentage_salary: clean(shareOf(row) - taken), total_salary: total });
  }
  return plan;
}
