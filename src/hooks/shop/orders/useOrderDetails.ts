import { queryOptions, useQuery } from "@tanstack/react-query";
import { PostgrestError } from "@supabase/supabase-js";
import { supabase } from "../../../lib/supabaseClient";
import { api, API_ENABLED } from "../../../lib/apiClient";

export interface OrderDetails {
  id: string;
  status: string;
  note: string | null;
  total_price: number | null;
  vendor_ref: string | null;
  created_at: string;
  quoted_at: string | null;
  approved_at: string | null;
  arrived_at: string | null;
  cancelled_at: string | null;
  rejected_at: string | null;
  project: { id: string; name: string; code: string } | null;
  created_by_user: { first_name: string; last_name: string | null } | null;
  approved_by_user: { first_name: string; last_name: string | null } | null;
  vendor: { id: string; vendor_name: string } | null;
  items: {
    id: string;
    name: string | null;
    quantity: number;
    quoted_unit_price: number | null;
    quoted_total: number | null;
    notes: string | null;
  }[];
}

export const shopOrderKey = (orderId: string | undefined) =>
  ["shop", "order", orderId ?? ""] as const;

type ApiOrderRow = {
  id: string;
  status: string;
  note: string | null;
  total_price: number | null;
  vendor_ref: string | null;
  created_at: string;
  quoted_at: string | null;
  approved_at: string | null;
  arrived_at: string | null;
  cancelled_at: string | null;
  rejected_at: string | null;
  projects: { id: string; name: string; code: string } | null;
  creator: { first_name: string; last_name: string | null } | null;
  approved_by_user: { first_name: string; last_name: string | null } | null;
  vendors: { id: string; vendor_name: string } | null;
  shop_order_items: OrderDetails["items"] | null;
};

async function fetchShopOrder(orderId: string): Promise<OrderDetails> {
  if (API_ENABLED) {
    const o = (await api.get<{ data: ApiOrderRow }>(`/orders/${orderId}`)).data;
    // Same columns and aliases the Supabase select picks.
    return {
      id: o.id,
      status: o.status,
      note: o.note,
      total_price: o.total_price,
      vendor_ref: o.vendor_ref,
      created_at: o.created_at,
      quoted_at: o.quoted_at,
      approved_at: o.approved_at,
      arrived_at: o.arrived_at,
      cancelled_at: o.cancelled_at,
      rejected_at: o.rejected_at,
      project: o.projects
        ? { id: o.projects.id, name: o.projects.name, code: o.projects.code }
        : null,
      created_by_user: o.creator
        ? { first_name: o.creator.first_name, last_name: o.creator.last_name }
        : null,
      approved_by_user: o.approved_by_user
        ? {
            first_name: o.approved_by_user.first_name,
            last_name: o.approved_by_user.last_name,
          }
        : null,
      vendor: o.vendors
        ? { id: o.vendors.id, vendor_name: o.vendors.vendor_name }
        : null,
      items: (o.shop_order_items ?? []).map((i) => ({
        id: i.id,
        name: i.name,
        quantity: i.quantity,
        quoted_unit_price: i.quoted_unit_price,
        quoted_total: i.quoted_total,
        notes: i.notes,
      })),
    };
  }
  const { data, error } = await supabase
    .from("shop_orders")
    .select(
      `
      id, status, note, total_price, vendor_ref, created_at,
      quoted_at, approved_at, arrived_at, cancelled_at, rejected_at,
      project:projects ( id, name, code ),
      created_by_user:users!shop_orders_created_by_fkey ( first_name, last_name ),
      approved_by_user:users!shop_orders_approved_by_fkey ( first_name, last_name ),
      vendor:vendors ( id, vendor_name ),
      items:shop_order_items ( id, name, quantity, quoted_unit_price, quoted_total, notes )
    `,
    )
    .eq("id", orderId)
    .single();

  if (error) {
    console.error("Error fetching order details:", error);
    throw error;
  }
  return data as unknown as OrderDetails;
}

export const shopOrderQueryOptions = (orderId: string | undefined) =>
  queryOptions({
    queryKey: shopOrderKey(orderId),
    queryFn: () => fetchShopOrder(orderId as string),
    enabled: !!orderId,
  });

export function useOrderDetails(orderId: string | undefined) {
  const query = useQuery(shopOrderQueryOptions(orderId));

  const refetch = async () => {
    if (!orderId) return;
    await query.refetch();
  };

  // Stays true without an id, as before.
  return {
    order: query.data ?? null,
    loading: query.isPending,
    error: query.error as PostgrestError | Error | null,
    refetch,
  };
}
