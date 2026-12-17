import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { api, API_ENABLED } from "./apiClient";
import { permissionsDb } from "./permissionsDb";
import { TIERS } from "./queryClient";
import { PERMISSION_CATALOG_KEY } from "../hooks/permissions/usePermissionCatalog";
import { drawingKeys } from "../hooks/operations/drawings/useProjectDrawings";

// Pre-warms the tier-A catalogs every logged-in session hits early.
// Each query is small (kilobytes), cached for an hour, and read by many
// screens, so starting them in parallel at app boot turns the first
// screen render that needs any of them into a cache hit.
//
// queryFns are duplicated with their hook definitions on purpose: a
// pre-warm needs to work without mounting a component tree, and the
// cost of keeping two copies in sync is one grep when any of these
// change. Keys import from the hooks so a key rename at least fails to
// compile here.
export async function prefetchAppCatalogs(qc: QueryClient): Promise<void> {
  await Promise.allSettled([
    qc.prefetchQuery({
      queryKey: PERMISSION_CATALOG_KEY,
      queryFn: async () => {
        if (API_ENABLED) {
          // Active rows, ordered by area then name, as below.
          const { data } = await api.get<{ data: unknown[] }>("/permissions/catalog");
          return data ?? [];
        }
        const { data, error } = await permissionsDb
          .from("permission_catalog")
          .select("*")
          .eq("is_active", true)
          .order("area")
          .order("name");
        if (error) throw error;
        return data ?? [];
      },
      staleTime: TIERS.A.staleTime,
    }),
    qc.prefetchQuery({
      queryKey: drawingKeys.mapTypes,
      queryFn: async () => {
        if (API_ENABLED) {
          // The API lists them by name descending; this cache holds them ascending.
          const { data } = await api.get<{ data: unknown[] }>("/map-types");
          return [...(data ?? [])].reverse();
        }
        const { data, error } = await supabase
          .from("map_types")
          .select("*")
          .order("name");
        if (error) throw error;
        return data ?? [];
      },
      staleTime: TIERS.A.staleTime,
    }),
    qc.prefetchQuery({
      queryKey: ["assignable-people"],
      queryFn: async () => {
        if (API_ENABLED) {
          const { data } = await api.get<{
            data: { id: string; first_name: string; last_name: string | null; person_type: string }[];
          }>("/assignable-people");
          return (data ?? []).map((p) => ({
            id: p.id,
            first_name: p.first_name,
            last_name: p.last_name,
            person_type: p.person_type,
          }));
        }
        const { data, error } = await supabase
          .from("assignable_people")
          .select("id, first_name, last_name, person_type");
        if (error) throw error;
        return data ?? [];
      },
      staleTime: TIERS.A.staleTime,
    }),
    qc.prefetchQuery({
      queryKey: ["task-type-options"],
      queryFn: async () => {
        if (API_ENABLED) {
          const { data } = await api.get<{
            data: { id: string; name: string; name_ar: string; color: string | null }[];
          }>("/tasks/types");
          return (data ?? []).map((t) => ({ id: t.id, name: t.name, name_ar: t.name_ar, color: t.color }));
        }
        const { data, error } = await supabase
          .schema("tasks")
          .from("task_types")
          .select("id, name, name_ar, color")
          .order("name_ar");
        if (error) throw error;
        return data ?? [];
      },
      staleTime: TIERS.A.staleTime,
    }),
  ]);
}
