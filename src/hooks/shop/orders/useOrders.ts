import { queryOptions, useQuery } from "@tanstack/react-query";
import { PostgrestError } from "@supabase/supabase-js";
import { supabase } from "../../../lib/supabaseClient";
import { api, API_ENABLED } from "../../../lib/apiClient";
import { OrdersWithVendors } from "../../../types/extended.type";

export const shopProjectOrdersKey = (projectId: string) =>
  ["shop", "orders", projectId] as const;

// Relations GET /orders adds that this select never asked for.
const API_ORDER_EXTRAS = [
  "projects",
  "creator",
  "approved_by_user",
  "shop_order_items",
  "shop_order_vendor_quotes",
];

async function fetchShopProjectOrders(
  projectId: string,
): Promise<OrdersWithVendors[]> {
  if (API_ENABLED) {
    // Newest first by default. Trimmed to "*, vendors(id, vendor_name)".
    const res = await api.get<{ data: Record<string, unknown>[] }>("/orders", {
      query: { project_id: projectId },
    });
    return (res.data ?? []).map((row) => {
      const order = { ...row };
      for (const key of API_ORDER_EXTRAS) delete order[key];
      const v = row.vendors as { id: string; vendor_name: string } | null;
      order.vendors = v ? { id: v.id, vendor_name: v.vendor_name } : null;
      return order as unknown as OrdersWithVendors;
    });
  }
  const { data, error } = await supabase
    .from("shop_orders")
    .select("*, vendors(id, vendor_name)")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Error fetching shop orders:", error);
    throw error;
  }
  return data ?? [];
}

export const shopProjectOrdersQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: shopProjectOrdersKey(projectId),
    queryFn: () => fetchShopProjectOrders(projectId),
    enabled: !!projectId,
  });

export function useOrders(projectId: string) {
  const query = useQuery(shopProjectOrdersQueryOptions(projectId));

  const refetch = async () => {
    if (!projectId) return;
    await query.refetch();
  };

  return {
    orders: query.data ?? [],
    loading: query.isPending && !!projectId,
    error: query.error as PostgrestError | null,
    refetch,
  };
}
