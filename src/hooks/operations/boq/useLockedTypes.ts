import { useQuery } from "@tanstack/react-query";
import { supabase } from "../../../lib/supabaseClient";
import { api, ApiError, API_ENABLED } from "../../../lib/apiClient";

export const lockedTypesKey = (projectId: string) =>
  ["boq", "locked-types", projectId] as const;

// A server from before locked-types: nothing is locked. Any other failure
// is an error, so a locked type never looks editable.
async function fetchLockedTypes(projectId: string): Promise<string[]> {
  if (API_ENABLED) {
    try {
      const { data } = await api.get<{ data: string[] }>(
        `/boq/projects/${projectId}/locked-types`,
      );
      return data ?? [];
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return [];
      throw err;
    }
  }
  // Not in the generated types yet (20261227090000_boq_locked_types.sql).
  const boq = supabase.schema("boq") as unknown as {
    rpc: (
      fn: string,
      args: Record<string, unknown>,
    ) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>;
  };
  const { data, error } = await boq.rpc("locked_types", { p_project_id: projectId });
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return (data as string[] | null) ?? [];
}

/**
 * The project's BOQ types that are in a contractor agreement. They are
 * read-only: the agreement holds its own copy of the items, and the
 * database refuses the change (20261227100000_boq_lock_writes.sql).
 *
 * canEdit is false until the answer is known.
 */
export function useLockedTypes(projectId: string) {
  const query = useQuery({
    queryKey: lockedTypesKey(projectId),
    queryFn: () => fetchLockedTypes(projectId),
    enabled: !!projectId,
    // Someone else may have added the type to an agreement: ask on every visit.
    staleTime: 0,
  });
  const ids = query.data;
  return {
    isLocked: (typeId: string) => !!ids?.includes(typeId),
    canEdit: (typeId: string) => !!ids && !ids.includes(typeId),
    loading: query.isLoading,
    failed: !ids && query.isError,
    refetch: query.refetch,
  };
}
