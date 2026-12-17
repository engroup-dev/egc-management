import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabaseClient";
import { API_ENABLED } from "../../lib/apiClient";
import { apiRpc } from "../../lib/apiRpc";

// =====================================================================
// "الأداء والغرامات" — every read and write goes through the database
// functions of migration 20261123120000_performance_module.sql (they
// check the permissions again). Not in the generated types yet: the
// calls go through a loose view of the same client.
// =====================================================================

type Rpc = {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  schema: (s: string) => Rpc;
};
const db = supabase as unknown as Rpc;

async function call<T>(fn: string, args?: Record<string, unknown>, schema?: string): Promise<T> {
  if (API_ENABLED) return apiRpc<T>(fn, args);
  const client = schema ? db.schema(schema) : db;
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

const KEY = "performance";

/** "YYYY-MM-01" of a month `back` months ago (0 = this month). */
export function monthKey(back = 0): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - back);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

export const money = (n: number | null | undefined) =>
  `${Number(n ?? 0).toLocaleString("en-US", { maximumFractionDigits: 2 })} د.ل`;

export const dateAr = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
};

// ─── Types ───────────────────────────────────────────────────────────

export type EngineerPoints = {
  user_id: string;
  name: string;
  month: string;
  earned: number;
  earned_work: number;
  adjust_points: number;
  possible: number;
  percent: number | null;
  rating: number;
  tasks: number;
  late_starts: number;
  late_finishes: number;
  postponements: number;
  requests: number;
  requests_on_time: number;
  money_due: number;
  /** 2026-11-28 (migration 20261128200000): register + finish on time. */
  registered?: number;
  registered_points?: number;
  /** 6 a week = one per working day of the month so far */
  registered_target?: number;
  /** tasks above 6 in a week — each worth one more point */
  bonus_tasks?: number;
  on_time?: number;
  late_done?: number;
  overdue_open?: number;
  /** 2026-11-30 (migration 20261130110000): days the 17:00 check found his
   * workers written / not written, and the points they made. */
  workers_days?: number;
  workers_missed_days?: number;
  workers_points?: number;
};

export type TaskPointsRow = {
  task_id: string;
  title: string;
  project_name: string | null;
  /** the day he registered it (2026-11-28) */
  registered_on?: string | null;
  start_date: string | null;
  started_on: string | null;
  start_late: number | null;
  start_points: number | null;
  start_max: number | null;
  due_date: string | null;
  done_on: string | null;
  finish_late: number | null;
  finish_points: number | null;
  finish_max: number | null;
  postponed: boolean;
  custom_total: number | null;
  exempt: boolean;
  exempt_reason: string | null;
  /** The admin reported a lie on it: 0 points. */
  lie?: boolean;
};

export type Adjustment = {
  id: string;
  user_id: string;
  kind: "points" | "money";
  amount: number;
  month: string;
  task_id: string | null;
  task_title: string | null;
  reason: string;
  status: "active" | "deducted" | "cancelled";
  cancel_reason: string | null;
  cancelled_at: string | null;
  cancelled_by_name: string | null;
  deducted_at: string | null;
  deducted_by_name: string | null;
  seen_at: string | null;
  created_at: string;
  created_by_name: string | null;
  name?: string;
  /** Part of a "مخالفة كذب". */
  is_lie?: boolean;
};

/** 2026-12-01 (migration 20261201130000): "وين ضاعت النقاط". */
export type RegWeek = {
  week_start: string;
  from_day: string;
  to_day: string;
  /** working days of the week counted so far */
  days: number;
  expected: number;
  registered: number;
  points: number;
  max: number;
};
export type WorkersDayRow = {
  day: string;
  projects: number;
  missing: number;
  missing_names: string | null;
  points: number;
  max: number;
};
export type PointsRulesNow = {
  reg_task: number;
  weekly_target: number;
  reg_bonus: number;
  done_on_time: number;
  done_late: number;
  overdue_open: number;
  workers_day: number;
  workers_missed: number;
};

export type EngineerDetail = EngineerPoints & {
  rows: TaskPointsRow[];
  adjustments: Adjustment[];
  /** has "إضافة مهمة" on one of his projects — the registering target applies */
  site_recorder?: boolean;
  reg_weeks?: RegWeek[];
  workers_rows?: WorkersDayRow[];
  points_rules?: PointsRulesNow;
};

export type ContractorRow = {
  id: string;
  name: string;
  due: number;
  deducted: number;
  count: number;
  cancelled: number;
  agreements: number;
  last_at: string | null;
};

export type ContractorPenalty = {
  id: string;
  amount: number;
  reason: string;
  kind: "manual" | "delay" | "lie";
  status: "approved" | "cancelled";
  project_id: string;
  project_name: string;
  task_title: string | null;
  calc: { start_days?: number; finish_days?: number; per_day?: number; note?: string | null } | null;
  suggested_amount: number | null;
  created_at: string;
  created_by_name: string | null;
  seen_at: string | null;
  payment_number: string | null;
  cancel_reason: string | null;
  cancelled_at: string | null;
  cancelled_by_name: string | null;
};

export type ContractorDetail = {
  id: string;
  name: string;
  penalties: ContractorPenalty[];
  projects: { id: string; name: string }[];
};

export type Rules = {
  id: string;
  effective_month: string;
  pen_rate: number;
  pen_cap: number;
  skip_fridays: boolean;
  pts_start: number;
  pts_finish: number;
  pts_per_late_day: number;
  pts_request: number;
  request_hours: number;
  pts_postpone: number;
  rating_default: number;
  postpone_days: number[];
  lie_rate: number;
  lie_min: number;
  lie_engineer_points: number;
  /** Money (د.ل) an engineer's lie costs by default; 0 = none. */
  lie_engineer_money: number;
  note: string | null;
  created_at: string;
  created_by_name: string | null;
};

export type TaskOverride = {
  task_id: string;
  title: string;
  project_name: string | null;
  points_total: number | null;
  exempt_points: boolean;
  exempt_penalty: boolean;
  penalty_rate: number | null;
  reason: string;
  updated_at: string;
  updated_by_name: string | null;
};

export type FoundTask = { id: string; title: string; project_name: string | null; assignees: string | null };

// ─── Reads ───────────────────────────────────────────────────────────

export function useEngineers(month: string) {
  return useQuery({
    queryKey: [KEY, "engineers", month],
    queryFn: async () => (await call<EngineerPoints[] | null>("engineers_points", { p_month: month })) ?? [],
  });
}

export function useEngineerDetail(userId: string | undefined, month: string) {
  return useQuery({
    queryKey: [KEY, "engineer", userId, month],
    enabled: !!userId,
    queryFn: () => call<EngineerDetail>("perf_engineer_detail", { p_user_id: userId, p_month: month }),
  });
}

export function useContractors() {
  return useQuery({
    queryKey: [KEY, "contractors"],
    queryFn: async () => (await call<ContractorRow[] | null>("perf_contractors")) ?? [],
  });
}

export function useContractorDetail(id: string | undefined) {
  return useQuery({
    queryKey: [KEY, "contractor", id],
    enabled: !!id,
    queryFn: () => call<ContractorDetail>("perf_contractor_detail", { p_contractor_id: id }),
  });
}

/** The automatic delay penalty on / off (migration 20261125120000). */
export type PerfSettings = { auto_delay_penalty: boolean; changed_at: string; changed_by_name: string | null };

export function usePerfSettings() {
  return useQuery({
    queryKey: [KEY, "settings"],
    queryFn: () => call<PerfSettings | null>("perf_settings_get"),
  });
}

export const useSetAutoDelay = () =>
  useWrite((on: boolean) => call("perf_set_auto_delay", { p_on: on }));

/** The engineer points the admin sets (migration 20261130110000). One
 * version per day saved; the newest started one counts. */
export type PointsRules = {
  id: string;
  effective_day: string;
  reg_task: number;
  weekly_target: number;
  reg_bonus: number;
  done_on_time: number;
  done_late: number;
  overdue_open: number;
  workers_day: number;
  workers_missed: number;
  note: string | null;
  created_by_name: string | null;
  created_at: string;
};
export type PointsDraft = Omit<PointsRules, "id" | "effective_day" | "note" | "created_by_name" | "created_at">;

export function usePointsRules() {
  return useQuery({
    queryKey: [KEY, "points-rules"],
    queryFn: async () => (await call<PointsRules[] | null>("perf_points_list")) ?? [],
  });
}

export const useSavePointsRules = () =>
  useWrite((v: { points: PointsDraft; note: string }) =>
    call("perf_save_points", { p_points: v.points, p_note: v.note.trim() || null }),
  );

export const useDeletePointsRules = () => useWrite((id: string) => call("perf_delete_points", { p_id: id }));

export function useRulesList() {
  return useQuery({
    queryKey: [KEY, "rules"],
    queryFn: async () => (await call<Rules[] | null>("perf_rules_list")) ?? [],
  });
}

export function useTaskOverrides() {
  return useQuery({
    queryKey: [KEY, "overrides"],
    queryFn: async () => (await call<TaskOverride[] | null>("perf_task_overrides_list")) ?? [],
  });
}

export function useFindTasks(query: string) {
  return useQuery({
    queryKey: [KEY, "find-tasks", query],
    enabled: query.trim().length >= 2,
    queryFn: async () => (await call<FoundTask[] | null>("perf_find_tasks", { p_query: query })) ?? [],
  });
}

export function useMoneyDue() {
  return useQuery({
    queryKey: [KEY, "money-due"],
    queryFn: async () => (await call<Adjustment[] | null>("perf_money_due")) ?? [],
  });
}

// ─── Writes ──────────────────────────────────────────────────────────

function useWrite<V>(fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY] }),
  });
}

export const useAddAdjustment = () =>
  useWrite((v: { userId: string; kind: "points" | "money"; amount: number; reason: string; month?: string; taskId?: string | null }) =>
    call<string>("perf_add_adjustment", {
      p_user_id: v.userId,
      p_kind: v.kind,
      p_amount: v.amount,
      p_reason: v.reason.trim(),
      p_month: v.month ?? null,
      p_task_id: v.taskId ?? null,
    }),
  );

/** "مخالفة كذب" on an engineer's task: 0 points for it, −lie points, optional money. */
export const useReportEngineerLie = () =>
  useWrite((v: { userId: string; taskId: string; reason: string; money: number | null }) =>
    call("perf_report_engineer_lie", {
      p_user_id: v.userId,
      p_task_id: v.taskId,
      p_reason: v.reason.trim(),
      p_money: v.money,
    }),
  );

export const useCancelAdjustment = () =>
  useWrite((v: { id: string; reason: string }) => call("perf_cancel_adjustment", { p_id: v.id, p_reason: v.reason.trim() }));

export const useMarkDeducted = () => useWrite((id: string) => call("perf_mark_deducted", { p_id: id }));

export const useSaveRules = () =>
  useWrite((v: { month: string; rules: Partial<Rules>; note: string }) =>
    call("perf_save_rules", { p_month: v.month, p_rules: v.rules, p_note: v.note.trim() || null }),
  );

/** Undo a change: a coming one is removed; one in force — the rules
 * before it come back from today (migration 20261124160000). */
export const useDeleteRules = () => useWrite((id: string) => call("perf_undo_rules", { p_id: id }));

export const useSetTaskOverride = () =>
  useWrite(
    (v: {
      taskId: string;
      pointsTotal: number | null;
      exemptPoints: boolean;
      exemptPenalty: boolean;
      penaltyRate: number | null;
      reason: string;
    }) =>
      call("perf_set_task_override", {
        p_task_id: v.taskId,
        p_points_total: v.pointsTotal,
        p_exempt_points: v.exemptPoints,
        p_exempt_penalty: v.exemptPenalty,
        p_penalty_rate: v.penaltyRate,
        p_reason: v.reason.trim(),
      }),
  );

export const useClearTaskOverride = () => useWrite((taskId: string) => call("perf_clear_task_override", { p_task_id: taskId }));

/** A contractor's penalty — the same contracts functions the agreements screens use. */
export const useAddContractorPenalty = () =>
  useWrite((v: { projectId: string; contractorId: string; amount: number; reason: string }) =>
    call(
      "create_penalty",
      { p_project_id: v.projectId, p_contractor_id: v.contractorId, p_amount: v.amount, p_reason: v.reason.trim() },
      "contracts",
    ),
  );

export const useCancelContractorPenalty = () =>
  useWrite((v: { id: string; reason: string }) =>
    call("cancel_penalty", { p_penalty_id: v.id, p_reason: v.reason.trim() }, "contracts"),
  );

/** Search that ignores case and Arabic letter forms (أ إ آ ا · ة ه · ى ي). */
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim();

export function matches(q: string, ...texts: (string | null | undefined)[]): boolean {
  const term = norm(q);
  if (!term) return true;
  return texts.some((t) => !!t && norm(t).includes(term));
}
