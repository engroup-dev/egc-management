import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { api, ApiError } from "../../lib/apiClient";
import { useAuth } from "../useAuth";
import {
  acceptMany,
  findWarnings,
  outcomeWasApplied,
  type MoneyActionName,
  type MoneySent,
} from "./moneyReviewHelpers";
import { duplicateTitle } from "./moneyHelpers";
import { checkDuplicates } from "./useMoney";
import type {
  MoneyCurrency,
  MoneyKind,
  MoneyMovement,
  MoneyStatus,
  MoneyTotals,
} from "./useMoney";

// =====================================================================
// «مراجعة الحركات المالية»: the calls behind the review page. The rules
// are in egc-api's database functions (money_review.sql, money_accept.sql).
// =====================================================================

export const REVIEW_PAGE = 200;

/** An empty string is no filter. */
export interface MoneyReviewFilters {
  status: MoneyStatus | "all";
  kind: MoneyKind | "";
  currency: MoneyCurrency | "";
  project_id: string;
  created_by: string;
  from: string;
  to: string;
  search: string;
  offset: number;
}

export interface MoneyReviewList {
  rows: MoneyMovement[];
  total: number;
  people: { id: string; name: string }[];
}

/** One line of an entry's history; old and new hold the changed fields only. */
export interface MoneyHistoryEvent {
  action: string;
  actor_id: string | null;
  actor_name: string | null;
  at: string;
  reason: string | null;
  old: Record<string, unknown> | null;
  new: Record<string, unknown> | null;
}

export type MoneyMovementDetail = MoneyMovement & {
  events: MoneyHistoryEvent[];
};

export interface MoneyDifference {
  problem:
    | "missing_income"
    | "mismatch"
    | "unreviewed_income"
    | "payment_not_received"
    | "payment_received_early";
  movement_id: string | null;
  income_id: string | null;
  project_name: string | null;
  amount: number;
  currency: MoneyCurrency;
  kind: MoneyKind;
}

export interface MoneyAction {
  action: MoneyActionName;
  id: string;
  version: number;
  reason?: string;
}

const get = async <T>(path: string) =>
  (await api.get<{ data: T }>(path)).data;

export function useMoneyReview(filters: MoneyReviewFilters) {
  return useQuery({
    queryKey: ["money", "review", filters],
    staleTime: 0,
    // the list and its person menu stay put while the filters change
    placeholderData: keepPreviousData,
    queryFn: async () =>
      (
        await api.get<{ data: MoneyReviewList }>("/money/review", {
          query: {
            ...Object.fromEntries(
              // an empty filter is left out of the address
              Object.entries(filters).filter(([, v]) => v !== ""),
            ),
            limit: REVIEW_PAGE,
          },
        })
      ).data,
  });
}

export function useMoneyTotals() {
  return useQuery({
    queryKey: ["money", "totals"],
    staleTime: 0,
    queryFn: () => get<MoneyTotals>("/money/totals"),
  });
}

/** Differences between the accepted entries and the books. Absent on an older server. */
export function useMoneyCheck() {
  return useQuery({
    queryKey: ["money", "check"],
    staleTime: 0,
    retry: false,
    queryFn: () => get<MoneyDifference[]>("/money/check"),
  });
}

export function useMoneyMovement(id: string | null) {
  return useQuery({
    queryKey: ["money", "movement", id],
    staleTime: 0,
    enabled: !!id,
    queryFn: () => get<MoneyMovementDetail>(`/money/movements/${id}`),
  });
}

/**
 * Sends a change to an entry. When the reply is lost (no answer, or a server
 * error), the entry is read again before anything is called a failure.
 * Resolves to the entry's version after the change.
 */
async function sendChecked(
  send: () => Promise<{ data: MoneyMovement }>,
  sent: { action: MoneySent; id: string; version: number },
  userId: string,
): Promise<number> {
  try {
    return (await send()).data.version;
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) throw error;
    let now: MoneyMovementDetail;
    try {
      now = await get<MoneyMovementDetail>(`/money/movements/${sent.id}`);
    } catch {
      throw new Error("لم يصل رد الخادم، أعد تحميل الحركة لمعرفة إن تم الإجراء");
    }
    if (!outcomeWasApplied(sent, now, userId)) throw error;
    return now.version;
  }
}

/**
 * What to warn the reviewer of before these are accepted, by entry id. Asked
 * when they press accept, never for the whole list.
 */
export function findDuplicates(entries: MoneyMovement[]) {
  return findWarnings(entries, async (m) =>
    duplicateTitle(
      await checkDuplicates({
        ...m,
        projectId: m.project?.id ?? null,
        transferNumber: m.transfer_number,
        edit: { id: m.id },
      }),
    ),
  );
}

/** `findDuplicates` for the bulk list, once, while it waits to be confirmed. */
export function useBulkDuplicates(entries: MoneyMovement[], waiting: boolean) {
  return useQuery({
    queryKey: ["money", "duplicates", entries.map((m) => [m.id, m.version])],
    // Accepting refreshes ["money"]: these checks must not run again.
    enabled: waiting,
    staleTime: Infinity,
    gcTime: 0,
    networkMode: "always",
    queryFn: () => findDuplicates(entries),
  });
}

function runMoneyAction(v: MoneyAction, userId: string) {
  return sendChecked(
    () =>
      api.post<{ data: MoneyMovement }>(`/money/movements/${v.id}/${v.action}`, {
        version: v.version,
        reason: v.reason,
      }),
    v,
    userId,
  );
}

/** The money pages, the client payments they hold, and the books an acceptance or its undo moves. */
function refreshMoney(qc: QueryClient) {
  return Promise.all(
    [["money"], ["client-app"], ["projects"], ["projects-list"], ["company"]].map((queryKey) =>
      qc.invalidateQueries({ queryKey }),
    ),
  );
}

export function useMoneyAction() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (v: MoneyAction) => runMoneyAction(v, user?.id ?? ""),
    // after a refusal too: a 409 means the entry on screen is out of date
    onSettled: () => refreshMoney(qc),
  });
}

/** Accepts the entries one at a time, each with the version the reviewer saw. */
export function useMoneyBulkAccept() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (items: { id: string; version: number }[]) =>
      acceptMany(items, async (i) => {
        await runMoneyAction({ ...i, action: "accept" }, user?.id ?? "");
      }),
    onSettled: () => refreshMoney(qc),
  });
}

export function useMoneyReviewEdit() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: ({
      id,
      ...body
    }: {
      id: string;
      version: number;
      project_id: string | null;
      date: string;
      description: string | null;
    }) =>
      sendChecked(
        () =>
          api.put<{ data: MoneyMovement }>(`/money/movements/${id}`, body),
        { action: "edit", id, version: body.version },
        user?.id ?? "",
      ),
    onSettled: () => refreshMoney(qc),
  });
}
