import { useQuery } from "@tanstack/react-query";
import { UserCheck } from "lucide-react";
import { supabase } from "../../../lib/supabaseClient";
import { API_ENABLED } from "../../../lib/apiClient";
import { apiRpcResult } from "../../../lib/apiRpc";

// =====================================================================
// Next to a task's title: its responsible engineer — for
// the tasks handed from the app's "المهام" (migration 20261125230000).
// One call per board; every row of the board shares it.
// =====================================================================

type People = { task_id: string; engineer_name: string | null; contractor_name: string | null };
type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

export function useBoardPeople(boardId: string | null | undefined) {
  return useQuery({
    queryKey: ["site-workers", "board-people", boardId ?? ""],
    enabled: !!boardId,
    staleTime: 60 * 1000,
    queryFn: async () => {
      const { data, error } = API_ENABLED
        ? await apiRpcResult<People[]>("site_board_people", { p_board_id: boardId })
        : await (supabase as unknown as Rpc).rpc("site_board_people", { p_board_id: boardId });
      if (error) throw error;
      return new Map(((data ?? []) as People[]).map((p) => [p.task_id, p]));
    },
  });
}

export default function SitePeopleTag({ taskId, boardId }: { taskId: string; boardId: string | null | undefined }) {
  const { data } = useBoardPeople(boardId);
  const name = data?.get(taskId)?.engineer_name;
  if (!name) return null;
  // only the responsible engineer (the contractor is in the team column);
  // it gives way before the title does
  return (
    <span
      className="inline-flex min-w-0 max-w-[130px] shrink items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800"
      title={`المهندس المسؤول: ${name}`}
    >
      <UserCheck className="h-3 w-3 shrink-0" />
      <span className="truncate">{name}</span>
    </span>
  );
}

/** A table cell: the responsible engineer as a coloured chip, or "—".
 *  quiet = only the name (the task tree). */
export function EngineerName({
  taskId,
  boardId,
  quiet = false,
}: {
  taskId: string;
  boardId: string | null | undefined;
  quiet?: boolean;
}) {
  const { data } = useBoardPeople(boardId);
  const name = data?.get(taskId)?.engineer_name;
  if (!name) return quiet ? null : <span className="text-xs text-slate-300">—</span>;
  if (quiet) {
    return (
      <span className="block truncate text-[13px] font-medium text-slate-600" title={`المهندس المسؤول: ${name}`}>
        {name}
      </span>
    );
  }
  return (
    <span
      className="inline-flex max-w-full items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800"
      title={`المهندس المسؤول: ${name}`}
    >
      <UserCheck className="h-3 w-3 shrink-0" />
      <span className="truncate">{name}</span>
    </span>
  );
}
