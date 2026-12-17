import { useQuery } from "@tanstack/react-query";
import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED } from "../../lib/apiClient";
import { TIERS } from "../../lib/queryClient";
import type { TaskTypeLite } from "./useTaskBoard";

// Every task type, for the pickers outside a board (the create dialog, the
// task panel). The board loads its own copy with its data.
export function useTaskTypeOptions(enabled = true) {
  const query = useQuery({
    queryKey: ["task-type-options"],
    enabled,
    ...TIERS.A,
    queryFn: async (): Promise<TaskTypeLite[]> => {
      if (API_ENABLED) {
        const { data } = await api.get<{ data: TaskTypeLite[] }>("/tasks/types");
        return (data ?? []).map((t) => ({ id: t.id, name: t.name, name_ar: t.name_ar, color: t.color }));
      }
      const { data, error } = await supabase.schema("tasks").from("task_types").select("id, name, name_ar, color").order("name_ar");
      if (error) throw error;
      return data ?? [];
    },
  });
  return query.data ?? [];
}
