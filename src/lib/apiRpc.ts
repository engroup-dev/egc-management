import { api, asResult } from "./apiClient";

// =====================================================================
// Database functions the screens call, through the API
// =====================================================================
// Some modules call one Postgres function per action, with p_ arguments.
// The API has a route for every function here and answers what the function
// returns, so each call only swaps the transport:
//
//   if (API_ENABLED) return apiRpc<T>("perf_rules_list");
//
// A function missing from this table is an error, not a silent null.
// (The same helper as lib/apiRpc.ts in the Fields app.)
// =====================================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
type Call = (a: Args) => Promise<{ data?: unknown } | null | undefined>;

const ROUTES: Record<string, Call> = {
  // ─── Performance and points ───
  engineers_points: (a) => api.get("/performance/engineers", { query: { month: a.p_month } }),
  perf_engineer_detail: (a) => api.get(`/performance/engineers/${a.p_user_id}`, { query: { month: a.p_month } }),
  perf_contractors: () => api.get("/performance/contractors"),
  perf_contractor_detail: (a) => api.get(`/performance/contractors/${a.p_contractor_id}`),
  perf_settings_get: () => api.get("/performance/settings"),
  perf_set_auto_delay: (a) => api.put("/performance/settings/auto-delay", { on: a.p_on }),
  perf_points_list: () => api.get("/performance/point-values"),
  perf_save_points: (a) => api.post("/performance/point-values", { points: a.p_points, note: a.p_note }),
  perf_delete_points: (a) => api.delete(`/performance/point-values/${a.p_id}`),
  perf_rules_list: () => api.get("/performance/rules"),
  perf_save_rules: (a) => api.post("/performance/rules", { month: a.p_month, rules: a.p_rules, note: a.p_note }),
  perf_undo_rules: (a) => api.post(`/performance/rules/${a.p_id}/undo`),
  perf_task_overrides_list: () => api.get("/performance/task-overrides"),
  perf_find_tasks: (a) => api.get("/performance/tasks/search", { query: { q: a.p_query } }),
  perf_money_due: () => api.get("/performance/money-due"),
  perf_add_adjustment: (a) =>
    api.post("/performance/adjustments", {
      user_id: a.p_user_id,
      kind: a.p_kind,
      amount: a.p_amount,
      reason: a.p_reason,
      month: a.p_month,
      task_id: a.p_task_id,
    }),
  perf_report_engineer_lie: (a) =>
    api.post("/performance/lies", {
      user_id: a.p_user_id,
      task_id: a.p_task_id,
      reason: a.p_reason,
      money: a.p_money,
    }),
  perf_cancel_adjustment: (a) => api.post(`/performance/adjustments/${a.p_id}/cancel`, { reason: a.p_reason }),
  perf_mark_deducted: (a) => api.post(`/performance/adjustments/${a.p_id}/deducted`),
  perf_set_task_override: (a) =>
    api.put(`/performance/task-overrides/${a.p_task_id}`, {
      points_total: a.p_points_total,
      exempt_points: a.p_exempt_points,
      exempt_penalty: a.p_exempt_penalty,
      penalty_rate: a.p_penalty_rate,
      reason: a.p_reason,
    }),
  perf_clear_task_override: (a) => api.delete(`/performance/task-overrides/${a.p_task_id}`),

  // ─── Penalties (schema contracts) ───
  create_penalty: (a) =>
    api.post(`/projects/${a.p_project_id}/penalties`, {
      contractor_id: a.p_contractor_id,
      amount: a.p_amount,
      reason: a.p_reason,
    }),
  cancel_penalty: (a) => api.post(`/penalties/${a.p_penalty_id}/cancel`, { reason: a.p_reason }),

  // ─── Milestone payments (schema contracts) ───
  task_item_payment_info: (a) => api.post("/tasks/item-payment-info", { task_ids: a.p_task_ids }),
  request_item_completion: (a) => api.post(`/tasks/${a.p_task_id}/completion-requests`, { note: a.p_note }),
  item_approval_preview: (a) => api.get(`/completion-requests/${a.p_request_id}/approval-preview`),
  approve_item_completion_v3: (a) =>
    api.post(`/completion-requests/${a.p_request_id}/approve`, {
      delay_amount: a.p_delay_amount,
      delay_note: a.p_delay_note,
      lie: a.p_lie,
      penalty_choice: a.p_penalty_choice,
      method: a.p_method,
      bank_name: a.p_bank_name,
      bank_number: a.p_bank_number,
      bank_holder_name: a.p_bank_holder_name,
    }),
  reject_item_completion_v2: (a) =>
    api.post(`/completion-requests/${a.p_request_id}/reject`, {
      reason: a.p_reason,
      fix_days: a.p_fix_days,
      lie: a.p_lie,
    }),
  agreement_item_sections: (a) => api.get(`/agreements/${a.p_agreement_id}/item-sections`),
  boq_type_links: (a) => api.get(`/projects/${a.p_project_id}/boq-type-links`),
  boq_type_preview: (a) => api.get(`/boq/types/${a.p_type_id}/agreement-preview`),
  add_boq_type_to_agreement: (a) =>
    api.post(`/boq/types/${a.p_type_id}/agreement`, {
      contractor_id: a.p_contractor_id,
      title: a.p_title,
      unit_map: a.p_unit_map,
    }),

  // ─── Site workers ───
  task_site_workers: (a) => api.get(`/site-tasks/${a.p_task_id}/workers`),
  record_site_workers: (a) =>
    api.post(`/site-tasks/${a.p_task_id}/workers`, {
      contractor_id: a.p_contractor_id,
      workers: a.p_workers,
      day: a.p_day,
    }),
  add_task_site_contractor: (a) =>
    api.post(`/site-tasks/${a.p_task_id}/contractors`, { contractor_id: a.p_contractor_id }),
  remove_task_site_contractor: (a) => api.delete(`/site-tasks/${a.p_task_id}/contractors/${a.p_contractor_id}`),
  site_contractor_options: (a) => api.get("/site-tasks/contractor-options", { query: { search: a.p_search } }),
  site_workers_report: (a) =>
    api.get("/site-workers/report", { query: { from: a.p_from, to: a.p_to, project_id: a.p_project_id } }),
  site_workers_missing: (a) => api.get("/site-workers/missing", { query: { day: a.p_day } }),
  tasks_workers_today: (a) => api.post("/site-tasks/workers-today/lookup", { task_ids: a.p_task_ids }),
  site_board_people: (a) => api.get(`/site-tasks/boards/${a.p_board_id}/people`),
  project_workers_report: (a) =>
    api.get("/project-workers/report", { query: { from: a.p_from, to: a.p_to, project_id: a.p_project_id } }),
  project_workers_missing: () => api.get("/project-workers/missing"),
  workers_misses_report: (a) => api.get("/workers-misses/report", { query: { month: a.p_month } }),
  workers_projects_list: () => api.get("/workers-projects"),
  set_workers_project: (a) => api.put(`/workers-projects/${a.p_project_id}`, { on: a.p_on }),

  // ─── Tasks on the engineers' phones ───
  publish_desktop_task: (a) => api.post(`/tasks/${a.p_task_id}/publish`),
  publish_desktop_tasks: (a) => api.post("/tasks/publish", { task_ids: a.p_task_ids }),

  // ─── The clients' app (finance) ───
  client_app_rows: () => api.get("/client-app/rows"),
  client_payment_templates_list: () => api.get("/client-app/templates"),
  client_payment_template_save: (a) =>
    api.post("/client-app/templates", { id: a.p_id, name: a.p_name, body: a.p_body }),
  client_payment_template_delete: (a) => api.delete(`/client-app/templates/${a.p_id}`),
  create_client_payment_requests: (a) => api.post("/client-app/payment-requests", { items: a.p_items }),
  client_payments_finance_list: () => api.get("/client-app/payments"),
  client_payment_receive: (a) =>
    api.post(`/client-app/payments/${a.p_payment_id}/receive`, {
      amount: a.p_amount,
      method: a.p_method,
      income_date: a.p_income_date,
      client_name: a.p_client_name,
      description: a.p_description,
      handed_by: a.p_handed_by,
    }),
  client_payment_reject: (a) => api.post(`/client-app/payments/${a.p_payment_id}/reject`, { reason: a.p_reason }),
  client_payment_cancel: (a) => api.post(`/client-app/payments/${a.p_payment_id}/cancel`),
  set_client_cash_receipt: (a) => api.put(`/client-app/payments/${a.p_payment_id}/cash-receipt`, { path: a.p_path }),
  client_cash_receipts_finance: (a) => api.post("/client-app/cash-receipts", { payment_ids: a.p_payment_ids }),
  client_statement_paths: (a) => api.post("/client-app/statement-paths", { project_ids: a.p_project_ids }),
  set_client_statement: (a) => api.put(`/client-app/projects/${a.p_project_id}/statement`, { path: a.p_path }),
  publish_client_snapshots: (a) => api.post("/client-app/publish", { project_ids: a.p_project_ids }),
  link_client_login: (a) => api.post(`/client-app/clients/${a.p_client_id}/login`, { user_id: a.p_user_id }),
  set_client_app_settings: (a) =>
    api.put(`/client-app/clients/${a.p_client_id}/settings`, {
      expense_visibility: a.p_expense_visibility,
      show_deposits: a.p_show_deposits,
      allow_own_payment: a.p_allow_own_payment,
    }),

  // ─── Analytics ───
  analytics_overview: (a) => api.get("/analytics/overview", { query: { month: a.p_month } }),
};

/** What database function `fn` returns, through the API. Throws ApiError. */
export async function apiRpc<T>(fn: string, args: Args = {}): Promise<T> {
  const call = ROUTES[fn];
  if (!call) throw new Error(`apiRpc: no API route for ${fn}`);
  return ((await call(args))?.data ?? null) as T;
}

/** apiRpc for code written against a supabase-js result: `{ data, error }` instead of a throw. */
export async function apiRpcResult<T = null>(fn: string, args: Args = {}) {
  return asResult<T>(apiRpc<T>(fn, args).then((data) => ({ data })));
}
