import { useQuery } from "@tanstack/react-query";
import { supabase } from "../../lib/supabaseClient";
import { API_ENABLED } from "../../lib/apiClient";
import { apiRpc } from "../../lib/apiRpc";

// =====================================================================
// التحليلات ومؤشرات الأداء (migration 20261129110000_analytics_overview.sql)
// =====================================================================
// 2026-11-29: rebuilt. The old version fetched whole tables into the
// browser and filled gaps with made-up numbers. Now one database
// function computes the page; every number is the one the rest of the
// app shows (project progress, engineer points, workers, payments).
// =====================================================================

export type AnalyticsProject = {
  id: string;
  name: string;
  code: string | null;
  status: string;
  due_date: string | null;
  tasks_total: number;
  tasks_done: number;
  progress: number;
  late_start: number;
  overdue: number;
  workers_today: number;
  last_workers_day: string | null;
  agreements: number;
  paid: number;
  penalties_waiting: number;
};

export type AnalyticsEngineer = {
  user_id: string;
  name: string;
  projects: number;
  rating: number | null;
  percent: number | null;
  registered: number;
  registered_target: number;
  on_time: number;
  late_done: number;
  overdue_open: number;
  missed_days: number;
};

export type AnalyticsContractor = {
  id: string;
  name: string;
  trade: string | null;
  projects: number;
  open_items: number;
  late_items: number;
  penalties_month: number;
};

export type AnalyticsOverview = {
  month: string;
  today: string;
  projects: AnalyticsProject[];
  engineers: AnalyticsEngineer[];
  contractors: AnalyticsContractor[];
  money: {
    agreements: number;
    paid: number;
    paid_month: number;
    remaining: number;
    penalties_deducted: number;
    penalties_waiting: number;
    penalties_pending_review: number;
  };
  field: {
    workers_by_day: { day: string; workers: number }[];
    orders_month: number;
    orders_waiting: number;
  };
};

type Rpc = { rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

/** month: "YYYY-MM-01" (any day of the month works). */
export function useAnalyticsOverview(month: string) {
  return useQuery({
    queryKey: ["analytics", "overview", month],
    queryFn: async () => {
      if (API_ENABLED) return apiRpc<AnalyticsOverview>("analytics_overview", { p_month: month });
      const { data, error } = await (supabase as unknown as Rpc).rpc("analytics_overview", { p_month: month });
      if (error) throw error;
      return data as AnalyticsOverview;
    },
    staleTime: 60 * 1000,
  });
}
