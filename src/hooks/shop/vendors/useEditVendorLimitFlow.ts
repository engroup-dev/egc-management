import { useState } from "react";
import { supabase } from "../../../lib/supabaseClient";
import { api, API_ENABLED, asResult } from "../../../lib/apiClient";
import { Vendor } from "../../../types/global.type";

type UpdateVendorPayload = {
  price_limit: number | null;
  flow: 1 | 2;
};

export const useEditVendorLimitFlow = (vendorId: string) => {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateVendor = async (payload: UpdateVendorPayload) => {
    setIsLoading(true);
    setError(null);

    // The server sets updated_at; vendor_specialities is dropped so the
    // plain row comes back as from .select().
    const { data, error: supabaseError } = API_ENABLED
      ? await asResult<Vendor>(
          api
            .patch<{ data: Vendor & { vendor_specialities?: unknown } }>(
              `/shop/vendors/${vendorId}`,
              { price_limit: payload.price_limit, flow: payload.flow },
            )
            .then((res) => {
              const row = { ...res.data };
              delete row.vendor_specialities;
              return { data: row as Vendor };
            }),
        )
      : await supabase
          .from("vendors")
          .update({
            price_limit: payload.price_limit,
            flow: payload.flow,
            updated_at: new Date().toISOString(),
          })
          .eq("id", vendorId)
          .select()
          .single();

    setIsLoading(false);

    if (supabaseError) {
      setError(supabaseError.message);
      return { success: false as const, error: supabaseError.message };
    }

    return { success: true as const, data };
  };

  return { updateVendor, isLoading, error };
};
