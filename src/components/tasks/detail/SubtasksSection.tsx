import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { StatusRow } from "../../../hooks/tasks/useTaskBoard";
import { supabase } from "../../../lib/supabaseClient";
import { formatCurrency } from "../../../utils/helpper";

interface SubtasksSectionProps {
  basePath: string;
  subtasks: { id: string; title: string; status: StatusRow | null }[];
  /** A subtask needs a start and days, so "add" opens the create dialog. */
  onOpenAdd: () => void;
  /** May add subtasks (edit rights). Default true. */
  canAdd?: boolean;
}

export default function SubtasksSection({ basePath, subtasks, onOpenAdd, canAdd = true }: SubtasksSectionProps) {
  const navigate = useNavigate();
  const subtaskIds = subtasks.map((s) => s.id);

  // Fetch financial contract amount for each subtask (if linked or matching by name)
  const { data: subtaskAmounts } = useQuery({
    queryKey: ["subtask-contract-amounts", subtaskIds, subtasks.map((s) => s.title)],
    enabled: subtaskIds.length > 0,
    queryFn: async () => {
      // 1. Direct links in task_links
      const { data: links } = await supabase
        .schema("tasks")
        .from("task_links")
        .select("task_id, record_id")
        .in("task_id", subtaskIds)
        .eq("record_type", "contract");

      const amountByTaskId: Record<string, number> = {};

      if (links && links.length > 0) {
        const itemIds = links.map((l) => l.record_id);
        const { data: items } = await supabase
          .schema("contracts")
          .from("agreement_items")
          .select("id, quantity, unit_price")
          .in("id", itemIds);

        const itemMap = new Map((items ?? []).map((it) => [it.id, (it.quantity ?? 1) * (it.unit_price ?? 0)]));
        for (const l of links) {
          const val = itemMap.get(l.record_id);
          if (val !== undefined) {
            amountByTaskId[l.task_id] = val;
          }
        }
      }

      // 2. SMART AUTO-MATCH for subtasks without an amount yet
      const unlinkedSubtasks = subtasks.filter((s) => amountByTaskId[s.id] === undefined);
      if (unlinkedSubtasks.length > 0) {
        const { data: allItems } = await supabase
          .schema("contracts")
          .from("agreement_items")
          .select("id, agreement_id, description, quantity, unit_price");

        if (allItems && allItems.length > 0) {
          for (const s of unlinkedSubtasks) {
            const sTitle = s.title.trim();
            const found = allItems.find((it) => {
              const d = (it.description || "").trim();
              return d === sTitle || d.includes(sTitle) || sTitle.includes(d);
            });

            if (found) {
              const val = (found.quantity ?? 1) * (found.unit_price ?? 0);
              amountByTaskId[s.id] = val;

              // Auto-persist link in background
              supabase
                .schema("tasks")
                .from("task_links")
                .insert({
                  task_id: s.id,
                  record_type: "contract",
                  record_id: found.id,
                })
                .then(() => {})
                .catch(() => {});
            }
          }
        }
      }

      return amountByTaskId;
    },
  });

  return (
    <div className="space-y-1">
      {subtasks.map((st) => (
        <button
          key={st.id}
          onClick={() => navigate(`${basePath}/task/${st.id}`)}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-right text-sm hover:bg-gray-50 transition"
        >
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ background: st.status?.color ?? "#9CA3AF" }}
          />
          <span className="flex-1 truncate text-gray-700">{st.title}</span>

          {subtaskAmounts?.[st.id] !== undefined && (
            <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 border border-emerald-200">
              💰 {formatCurrency(subtaskAmounts[st.id])}
            </span>
          )}

          <span className="shrink-0 text-xs text-gray-400">{st.status?.label_ar}</span>
        </button>
      ))}

      {canAdd && (
        <button
          onClick={onOpenAdd}
          className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-right text-sm text-gray-400 hover:bg-gray-50 hover:text-gray-600"
        >
          <Plus className="h-3.5 w-3.5" />
          إضافة مهمة فرعية
        </button>
      )}
    </div>
  );
}
