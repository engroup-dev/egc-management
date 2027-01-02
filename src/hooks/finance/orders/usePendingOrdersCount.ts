import { queryOptions, useQuery } from "@tanstack/react-query";
import { supabase } from "../../../lib/supabaseClient";
import { api, API_ENABLED } from "../../../lib/apiClient";
import { TIERS } from "../../../lib/queryClient";

export const pendingOrdersCountKey = [
  "finance",
  "pending-orders-count",
] as const;

async function fetchPendingOrdersCount(): Promise<number> {
  if (API_ENABLED) {
    // Repeated status[] keys, which `query` can't express.
    const qs = new URLSearchParams([
      ["status[]", "approved"],
      ["status[]", "arrived"],
      ["finance_entered", "0"],
    ]).toString();
    const res = await api.get<{ data: { count: number } }>(`/orders/count?${qs}`);
    return res.data?.count ?? 0;
  }
  const { count, error } = await supabase
    .from("shop_orders")
    .select("id", { count: "exact", head: true })
    .in("status", ["approved", "arrived"])
    .eq("finance_entered", false);
  if (error) {
    console.error(error);
    throw error;
  }
  return count ?? 0;
}

// Exported so the background prefetcher can warm the finance menu badges.
export const pendingOrdersCountQueryOptions = () =>
  queryOptions({
    queryKey: pendingOrdersCountKey,
    queryFn: fetchPendingOrdersCount,
    ...TIERS.C,
  });

/** Lightweight count (no row data) of purchase orders awaiting review. */
export function usePendingOrdersCount(enabled = true) {
  const query = useQuery({ ...pendingOrdersCountQueryOptions(), enabled });
  return { count: query.data ?? 0, loading: query.isPending };
}
