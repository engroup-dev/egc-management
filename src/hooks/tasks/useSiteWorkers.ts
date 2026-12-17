import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabaseClient";
import { API_ENABLED } from "../../lib/apiClient";
import { apiRpc } from "../../lib/apiRpc";

// =====================================================================
// Workers on site (migration 20261124120000_site_workers.sql)
// =====================================================================
// The engineer writes each day how many workers each contractor has on
// each task (phone or here). The report: the admin sees every task, an
// engineer the tasks he follows.
// =====================================================================

type Rpc = { rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };
async function rpc<T>(fn: string, args?: Record<string, unknown>) {
  if (API_ENABLED) return apiRpc<T>(fn, args);
  const { data, error } = await (supabase as unknown as Rpc).rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export type SiteContractor = {
  contractor_id: string;
  name: string;
  via: "agreement" | "site";
  today?: number | null;
  yesterday?: number | null;
};

export type SiteChild = {
  task_id: string;
  title: string;
  category: string;
  can_edit: boolean;
  contractors: SiteContractor[];
};

export type TaskSiteWorkers = {
  today: string;
  can_edit: boolean;
  /** a main task: the workers are on its subtasks (children) */
  parent?: boolean;
  children?: SiteChild[];
  contractors: SiteContractor[];
  history: { day: string; contractor_id: string; name: string; workers: number }[];
};

export type WorkersRow = {
  day: string;
  task_id: string;
  task_title: string;
  project_id: string | null;
  project_name: string | null;
  contractor_id: string;
  contractor_name: string;
  workers: number;
  recorded_by: string | null;
};

export type MissingRow = { task_id: string; task_title: string; project_name: string | null; engineer: string | null };

const KEY = "site-workers";

export function useTaskSiteWorkers(taskId: string | undefined) {
  return useQuery({
    queryKey: [KEY, "task", taskId ?? ""],
    enabled: !!taskId,
    queryFn: () => rpc<TaskSiteWorkers | null>("task_site_workers", { p_task_id: taskId }),
  });
}

export function useSiteWorkersReport(from: string, to: string) {
  return useQuery({
    queryKey: [KEY, "report", from, to],
    queryFn: () => rpc<WorkersRow[]>("site_workers_report", { p_from: from, p_to: to, p_project_id: null }),
  });
}

export function useSiteWorkersMissing() {
  return useQuery({
    queryKey: [KEY, "missing"],
    queryFn: () => rpc<MissingRow[]>("site_workers_missing", { p_day: null }),
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: [KEY] });
}

export function useRecordWorkers() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: { taskId: string; contractorId: string; workers: number; day?: string }) =>
      rpc<void>("record_site_workers", {
        p_task_id: v.taskId,
        p_contractor_id: v.contractorId,
        p_workers: v.workers,
        p_day: v.day ?? null,
      }),
    onSuccess: invalidate,
  });
}

export function useAddSiteContractor() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: { taskId: string; contractorId: string }) =>
      rpc<void>("add_task_site_contractor", { p_task_id: v.taskId, p_contractor_id: v.contractorId }),
    onSuccess: invalidate,
  });
}

export function useRemoveSiteContractor() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: { taskId: string; contractorId: string }) =>
      rpc<void>("remove_task_site_contractor", { p_task_id: v.taskId, p_contractor_id: v.contractorId }),
    onSuccess: invalidate,
  });
}

export function useContractorOptions(search: string, enabled: boolean) {
  return useQuery({
    queryKey: [KEY, "options", search.trim()],
    enabled,
    queryFn: () => rpc<{ id: string; name: string }[]>("site_contractor_options", { p_search: search.trim() || null }),
  });
}


/** Today's workers of many tasks at once — the space tour's column
 * (migration 20261124130000_workers_today.sql). */
export type TaskWorkersToday = {
  task_id: string;
  contractors: number;
  counted: number;
  today: number | null;
  yesterday: number | null;
  by_contractor: { name: string; workers: number | null }[] | null;
};

export function useTasksWorkersToday(taskIds: string[]) {
  const ids = [...taskIds].sort();
  return useQuery({
    queryKey: [KEY, "today-many", ids.join(",")],
    enabled: ids.length > 0,
    queryFn: async () => {
      const rows = await rpc<TaskWorkersToday[]>("tasks_workers_today", { p_task_ids: ids });
      return new Map((rows ?? []).map((r) => [r.task_id, r]));
    },
  });
}

// ─── Workers per project and contractor (migration 20261126150000) ───
export type ProjectWorkersRow = {
  day: string;
  project_id: string;
  project_name: string | null;
  contractor_id: string;
  contractor_name: string;
  trade: string | null;
  workers: number;
  recorded_by: string | null;
  recorded_by_id?: string | null;
  recorded_at?: string | null;
};

export type ProjectMissingRow = { project_id: string; project_name: string; engineers: string | null };

export function useProjectWorkersReport(from: string, to: string) {
  return useQuery({
    queryKey: [KEY, "project-report", from, to],
    queryFn: async () =>
      (await rpc<ProjectWorkersRow[] | null>("project_workers_report", { p_from: from, p_to: to, p_project_id: null })) ?? [],
  });
}

export function useProjectWorkersMissing() {
  return useQuery({
    queryKey: [KEY, "project-missing"],
    queryFn: async () => (await rpc<ProjectMissingRow[] | null>("project_workers_missing")) ?? [],
  });
}

// The 17:00 check (migration 20261128180000_workers_day_check): each
// engineer, the days this month he left projects with no workers written.
export type WorkersMissRow = {
  user_id: string;
  name: string | null;
  checked: number;
  missed: number;
  last_missed: string | null;
  days: string[];
};

/** month = any day in it ("YYYY-MM-DD"); null = this month. */
export function useWorkersMissesReport(month: string | null = null) {
  return useQuery({
    queryKey: [KEY, "misses-report", month ?? "this"],
    queryFn: async () =>
      (await rpc<WorkersMissRow[] | null>("workers_misses_report", { p_month: month })) ?? [],
  });
}

/** One project's workers, yesterday and today (Tripoli) — the tour header. */
export function useProjectWorkersToday(projectId: string | null | undefined, today: string) {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  const yesterday = d.toISOString().slice(0, 10);
  return useQuery({
    queryKey: [KEY, "project-today", projectId ?? "", today],
    enabled: !!projectId,
    queryFn: async () => {
      const rows =
        (await rpc<ProjectWorkersRow[] | null>("project_workers_report", {
          p_from: yesterday,
          p_to: today,
          p_project_id: projectId,
        })) ?? [];
      const todayRows = rows.filter((r) => r.day === today).sort((a, b) => b.workers - a.workers);
      const sum = (xs: ProjectWorkersRow[]) => xs.reduce((n, r) => n + (r.workers ?? 0), 0);
      const yRows = rows.filter((r) => r.day === yesterday);
      return {
        rows: todayRows,
        total: sum(todayRows),
        yesterday: yRows.length ? sum(yRows) : null,
      };
    },
  });
}
