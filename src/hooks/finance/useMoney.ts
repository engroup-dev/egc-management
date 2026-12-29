import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "../../lib/apiClient";
import type { Tone } from "../../components/performance/PerfUi";

// =====================================================================
// «المالية», money in. A recorded entry stays on hold until someone else
// reviews it. Every call goes through egc-api (routes/api/money.php); the
// rules live in its database functions. No Supabase fallback.
// =====================================================================

export type MoneyKind = "cash" | "bank";
export type MoneyStatus = "pending" | "returned" | "accepted" | "declined";
export type MoneyCurrency = "LYD" | "USD";

/** One entry, as public._money_json builds it. */
export interface MoneyMovement {
  id: string;
  kind: MoneyKind;
  currency: MoneyCurrency;
  amount: number;
  status: MoneyStatus;
  version: number;
  /** YYYY-MM-DD */
  date: string;
  party_name: string | null;
  transfer_number: string | null;
  description: string | null;
  /** Why it was returned, declined or undone. */
  reason: string | null;
  /** Paths in the money-files bucket. */
  files: string[];
  /** Paths in the client-receipts bucket. */
  client_receipts: string[];
  /** Null is «غير معروف». */
  project: { id: string; name: string; code: string } | null;
  client_name: string | null;
  client_payment_id: string | null;
  income_id: string | null;
  created_by: string;
  created_by_name: string | null;
  created_at: string;
  submitted_at: string;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
}

/** public.money_access(): what the signed-in person may do. */
export interface MoneyAccess {
  in_enabled: boolean;
  cash: boolean;
  bank: boolean;
  review: boolean;
}

/** GET /money/totals: cash LYD, cash USD, bank LYD, in that order. Never add them together. */
export type MoneyTotals = {
  kind: MoneyKind;
  currency: MoneyCurrency;
  total: number;
  on_hold: number;
}[];

export const MONEY_STATUS: Record<MoneyStatus, { label: string; tone: Tone }> = {
  pending: { label: "معلّقة", tone: "amber" },
  returned: { label: "مُرجعة", tone: "blue" },
  accepted: { label: "مقبولة", tone: "green" },
  declined: { label: "مرفوضة", tone: "red" },
};

export function useMoneyAccess(): UseQueryResult<MoneyAccess> {
  return useQuery({
    queryKey: ["money", "access"],
    queryFn: async () =>
      (await api.get<{ data: MoneyAccess }>("/money/access")).data,
  });
}
