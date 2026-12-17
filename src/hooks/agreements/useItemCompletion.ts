import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { agreementsDb } from "../../lib/agreementsDb";
import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED } from "../../lib/apiClient";
import { apiRpcResult } from "../../lib/apiRpc";
import { useAuthUserId } from "../permissions/useCan";
import type { PaymentMethod, TaskItemPaymentInfo } from "../../types/agreements.types";

// =====================================================================
// Milestone payments: an agreement item is linked to the (sub)task it
// pays for. The contractor reports the task done (a completion
// request); the engineer approves — which pays the item and closes the
// task in one database transaction — or rejects it with a reason.
// All the rules live in the database (migration
// 20261116120000_item_completion_payments.sql); these hooks only call it.
// =====================================================================

async function rpcOrThrow<T>(label: string, call: PromiseLike<{ data: T; error: unknown }>) {
  const { data, error } = await call;
  if (error) {
    console.error(`${label} error:`, error);
    throw error;
  }
  return data;
}

/** Item, price, contractor, latest request and payment per linked task. */
export function useTaskItemPaymentInfo(taskIds: string[]) {
  const { userId } = useAuthUserId();
  const ids = [...taskIds].sort();
  return useQuery({
    // Under "agreements" so every agreement save refreshes it too.
    queryKey: ["agreements", userId ?? "", "task-items", ids.join(",")],
    enabled: !!userId && ids.length > 0,
    queryFn: async () =>
      (await rpcOrThrow(
        "task_item_payment_info",
        API_ENABLED
          ? apiRpcResult<unknown>("task_item_payment_info", { p_task_ids: ids })
          : agreementsDb.schema("contracts").rpc("task_item_payment_info", { p_task_ids: ids }),
      )) as TaskItemPaymentInfo[],
  });
}

/** One task's link, or null when the task isn't linked to an item. */
export function useTaskItem(taskId: string | undefined) {
  const query = useTaskItemPaymentInfo(taskId ? [taskId] : []);
  return { ...query, data: query.data?.find((r) => r.task_id === taskId) ?? null };
}

function useInvalidateAfterDecision() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["agreements"] });
    // Approval moves the task to "done".
    queryClient.invalidateQueries({ queryKey: ["task-detail"] });
    queryClient.invalidateQueries({ queryKey: ["task-board"] });
    queryClient.invalidateQueries({ queryKey: ["finance", "contractor-payments"] });
  };
}

export function useRequestItemCompletion() {
  const invalidate = useInvalidateAfterDecision();
  return useMutation({
    mutationFn: async (v: { taskId: string; note?: string }) =>
      (await rpcOrThrow(
        "request_item_completion",
        API_ENABLED
          ? apiRpcResult<unknown>("request_item_completion", { p_task_id: v.taskId, p_note: v.note?.trim() || null })
          : agreementsDb
              .schema("contracts")
              .rpc("request_item_completion", { p_task_id: v.taskId, p_note: v.note?.trim() || null }),
      )) as string,
    onSuccess: invalidate,
  });
}

// ─── Paying an item: penalties decided on the dialog ─────────────────
// Same database functions as the phone app (migrations 20261122120000 …
// 20261123190000): the suggested delay penalty and each lie penalty of
// this agreement are kept / changed / cancelled; manual (and kept lie)
// penalties are taken now or postponed; then the item is paid.

export type DelayCalc = {
  price: number;
  rate: number;
  per_day: number;
  start_planned: string | null;
  started_on: string | null;
  start_days: number;
  due_planned: string | null;
  done_on: string | null;
  finish_days: number;
  cap: number;
  cap_ratio?: number;
  capped: boolean;
  skip_fridays?: boolean;
  suggested: number;
};

export type ApprovalPreview = {
  price: number;
  remaining: number;
  due: { id: string; amount: number; reason: string; kind: "manual" | "delay" | "lie"; own?: boolean }[];
  due_total: number;
  can_postpone: boolean;
  delay: DelayCalc | null;
};

type LooseRpc = {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};
const contractsRpc = () =>
  API_ENABLED
    ? { rpc: (fn: string, args?: Record<string, unknown>) => apiRpcResult<unknown>(fn, args) }
    : (agreementsDb.schema("contracts") as unknown as LooseRpc);

export function useApprovalPreview(requestId: string | null) {
  return useQuery({
    queryKey: ["agreements", "approval-preview", requestId ?? ""],
    enabled: !!requestId,
    staleTime: 0,
    queryFn: async () =>
      (await rpcOrThrow("item_approval_preview", contractsRpc().rpc("item_approval_preview", { p_request_id: requestId }))) as ApprovalPreview,
  });
}

export function useApproveItemCompletion() {
  const invalidate = useInvalidateAfterDecision();
  return useMutation({
    mutationFn: async (v: {
      requestId: string;
      delayAmount: number | null;
      delayNote: string;
      lieChanges: { id: string; amount: number; note: string }[];
      penaltyChoice: "deduct" | "postpone" | null;
      method: PaymentMethod;
      bankName?: string;
      bankNumber?: string;
      bankHolderName?: string;
    }) => {
      const bank = v.method === "bank";
      return (await rpcOrThrow(
        "approve_item_completion_v3",
        contractsRpc().rpc("approve_item_completion_v3", {
          p_request_id: v.requestId,
          p_delay_amount: v.delayAmount,
          p_delay_note: v.delayNote.trim() || null,
          p_lie: v.lieChanges,
          p_penalty_choice: v.penaltyChoice,
          p_method: v.method,
          p_bank_name: bank ? v.bankName?.trim() || null : null,
          p_bank_number: bank ? v.bankNumber?.trim() || null : null,
          p_bank_holder_name: bank ? v.bankHolderName?.trim() || null : null,
        }),
      )) as string;
    },
    onSuccess: invalidate,
  });
}

export function useRejectItemCompletion() {
  const invalidate = useInvalidateAfterDecision();
  return useMutation({
    /** fixDays: optional deadline to fix it; lie: "قال كملت والشغل مش
     * كامل" — the lie penalty goes on him, its id comes back (photos go on it). */
    mutationFn: async (v: { requestId: string; reason: string; fixDays: number | null; lie: boolean }) =>
      (await rpcOrThrow(
        "reject_item_completion_v2",
        contractsRpc().rpc("reject_item_completion_v2", {
          p_request_id: v.requestId,
          p_reason: v.reason.trim(),
          p_fix_days: v.fixDays,
          p_lie: v.lie,
        }),
      )) as string | null,
    onSuccess: invalidate,
  });
}

// ─── The agreement form's task picker ────────────────────────────────────────

export type ProjectTask = {
  id: string;
  title: string;
  parent_task_id: string | null;
  board_id: string;
};

/** A task some agreement's live item already pays for. */
export type TakenTask = { agreementId: string; contractorName: string | null };

/**
 * A project's live tasks, for linking an agreement to its main task and
 * each item to one of that task's subtasks (or to the task itself when
 * it has none). Template tasks are left out on purpose: an item can only
 * pay for a real task of this project — the database refuses anything else.
 *
 * `takenBy`: tasks a live item of some agreement already pays for. One
 * (sub)task belongs to one contractor; a main task may be split across
 * several. An item removed from its agreement is no longer live, so its
 * task shows up as free again.
 */
export function useProjectTaskTree(projectId: string) {
  return useQuery({
    queryKey: ["project-task-tree", projectId],
    enabled: !!projectId,
    // Another agreement may have taken tasks since the form last opened.
    refetchOnMount: "always",
    queryFn: async () => {
      const boardNames: Record<string, string> = {};
      let list: ProjectTask[];
      if (API_ENABLED) {
        // The same tasks and their boards in one answer.
        const { data } = await api.get<{
          data: { tasks: ProjectTask[]; boards: { id: string; name: string }[] };
        }>(`/tasks/projects/${projectId}/task-tree`);
        for (const b of data.boards) boardNames[b.id] = b.name;
        list = data.tasks;
      } else {
        const tasksDb = supabase.schema("tasks");
        const { data: tasks, error } = await tasksDb
          .from("tasks")
          .select("id, title, parent_task_id, board_id")
          .eq("project_id", projectId)
          .eq("is_archived", false)
          .eq("is_template", false)
          .order("sort_order");
        if (error) throw error;

        const boardIds = [...new Set((tasks ?? []).map((t) => t.board_id))];
        if (boardIds.length > 0) {
          const { data: boards, error: boardsError } = await tasksDb
            .from("boards")
            .select("id, name")
            .in("id", boardIds);
          if (boardsError) throw boardsError;
          for (const b of boards ?? []) boardNames[b.id] = b.name;
        }
        list = tasks ?? [];
      }

      const children = new Map<string, ProjectTask[]>();
      for (const t of list) {
        if (!t.parent_task_id) continue;
        const subs = children.get(t.parent_task_id) ?? [];
        subs.push(t);
        children.set(t.parent_task_id, subs);
      }

      const takenBy = new Map<string, TakenTask>();
      if (list.length > 0) {
        const linked = (await rpcOrThrow(
          "task_item_payment_info",
          API_ENABLED
            ? apiRpcResult<unknown>("task_item_payment_info", { p_task_ids: list.map((t) => t.id) })
            : agreementsDb
                .schema("contracts")
                .rpc("task_item_payment_info", { p_task_ids: list.map((t) => t.id) }),
        )) as TaskItemPaymentInfo[];
        for (const l of linked) {
          takenBy.set(l.task_id, { agreementId: l.agreement_id, contractorName: l.contractor_name });
        }
      }
      return { tasks: list, children, boardNames, takenBy };
    },
  });
}
