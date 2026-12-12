import { PostgrestError } from "@supabase/supabase-js";
import { useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { mergeContractorsArgs, type MergeContractorsInput } from "./mergeContractorsArgs";

export type { MergeContractorsInput };

export function useMergeContractors() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<PostgrestError | Error | null>(null);

  async function mergeContractors(input: MergeContractorsInput) {
    setLoading(true);
    setError(null);

    const {
      data: { user },
    } = await supabase.auth.getUser();

    // The function refuses unauthenticated callers anyway; don't send an
    // empty uuid that would fail before it is even reached.
    if (!user?.id) {
      const notSignedIn = new Error("لم يتم تسجيل الدخول");
      setError(notSignedIn);
      setLoading(false);
      return { error: notSignedIn };
    }

    const { data, error: rpcError } = await supabase.rpc(
      "merge_contractors",
      mergeContractorsArgs(input, user.id),
    );

    if (rpcError) {
      setError(rpcError);
      setLoading(false);
      return { error: rpcError };
    }

    setLoading(false);
    return { error: null, result: data };
  }

  return { mergeContractors, loading, error };
}
