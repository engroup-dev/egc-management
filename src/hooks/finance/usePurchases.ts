import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED } from "../../lib/apiClient";

// =====================================================================
// «المشتريات» (finance) — shop invoices the engineers photograph in the
// builder app. Finance approves (→ a project expense) or rejects.
// Functions: migration 20261213100000_project_purchases.sql.
// With the EGC API on (API_ENABLED), the same functions are reached through
// /purchases/... in egc-api (routes/api/purchases.php).
// =====================================================================

type Rpc = {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};
const db = supabase as unknown as Rpc;

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const PURCHASE_BUCKET = "purchase-invoices";

export type PurchaseStatus = "pending" | "approved" | "rejected";
export type PurchasePhase = "construction" | "finishing";

export const PHASE_LABEL: Record<string, string> = {
  construction: "بناء",
  finishing: "تشطيب",
  initial: "أعمال أولية",
};

export const PURCHASE_STATUS: Record<
  PurchaseStatus,
  { label: string; tone: "amber" | "green" | "red" }
> = {
  pending: { label: "قيد المراجعة", tone: "amber" },
  approved: { label: "مقبولة", tone: "green" },
  rejected: { label: "مرفوضة", tone: "red" },
};

export interface PurchaseVendor {
  id: string;
  name: string;
  phone: string | null;
  bank_name: string | null;
  bank_number: string | null;
  bank_holder: string | null;
  bank_approved: boolean | null;
}

export interface Purchase {
  id: string;
  project_id: string;
  project_name: string | null;
  total: number;
  phase: string | null;
  note: string | null;
  files: string[];
  status: PurchaseStatus;
  reject_reason: string | null;
  expense_id: string | null;
  created_at: string;
  reviewed_at: string | null;
  created_by: string | null;
  created_by_name: string | null;
  reviewed_by_name: string | null;
  vendor: PurchaseVendor | null;
}

const KEY = ["finance-purchases"] as const;

export function usePurchaseRequests() {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => {
      if (API_ENABLED) {
        const { data } = await api.get<{ data: Purchase[] | null }>("/purchases");
        return data ?? [];
      }
      return (await call<Purchase[] | null>("purchase_requests_finance", { p_status: null })) ?? [];
    },
  });
}

export function useRejectPurchase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; reason: string }) => {
      if (API_ENABLED) {
        await api.post(`/purchases/${v.id}/reject`, { reason: v.reason.trim() });
        return;
      }
      await call("purchase_reject", { p_id: v.id, p_reason: v.reason.trim() });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useApprovePurchase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; expenseId: string }) => {
      if (API_ENABLED) {
        await api.post(`/purchases/${v.id}/approve`, { expense_id: v.expenseId });
        return;
      }
      await call("purchase_approve", { p_id: v.id, p_expense_id: v.expenseId });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useSetPurchasePhase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; phase: PurchasePhase }) => {
      if (API_ENABLED) {
        await api.put(`/purchases/${v.id}/phase`, { phase: v.phase });
        return;
      }
      await call("purchase_set_phase", { p_id: v.id, p_phase: v.phase });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export const isPdfPath = (p: string) => /\.pdf$/i.test(p);

/** Signed URLs (1h) for the invoice files of the given requests. */
export function useInvoiceUrls(paths: string[]) {
  const sorted = [...new Set(paths)].sort();
  return useQuery({
    queryKey: ["purchase-invoice-urls", sorted],
    enabled: sorted.length > 0,
    staleTime: 30 * 60 * 1000,
    queryFn: async () => {
      if (API_ENABLED) {
        // The API signs at most 100 at a time.
        const map: Record<string, string> = {};
        for (let i = 0; i < sorted.length; i += 100) {
          const { data } = await api.post<{ data: { path: string; signedUrl: string | null }[] }>(
            `/storage/sign/${PURCHASE_BUCKET}`,
            { paths: sorted.slice(i, i + 100), expires_in: 3600 },
          );
          for (const row of data) if (row.signedUrl) map[row.path] = row.signedUrl;
        }
        return map;
      }
      const { data, error } = await supabase.storage
        .from(PURCHASE_BUCKET)
        .createSignedUrls(sorted, 3600);
      if (error) throw error;
      const map: Record<string, string> = {};
      for (const row of data ?? []) {
        if (row.path && row.signedUrl) map[row.path] = row.signedUrl;
      }
      return map;
    },
  });
}
