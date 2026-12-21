import { useEffect, useMemo, useState } from "react";
import { Layers, Loader2, X } from "lucide-react";
import { useTaskBoard } from "../../../hooks/tasks/useTaskBoard";
import { zoneColor } from "../../../hooks/tasks/useFlowRefs";
import type { ZoneSpan } from "../../../hooks/tasks/useZones";
import TaskFlow from "../flow/TaskFlow";
import { tasksCount } from "../gantt/ganttScale";

// «إضافة مهمة من منطقة أخرى» (right-click in مخطط الروابط): another zone's
// diagram full screen, like «استيراد مهام» — but nothing is copied: the
// picked tasks are shown in this zone's diagram, in their zone's colour, so
// they can be linked to tasks here (useFlowRefs.ts).

interface AddZoneRefsDialogProps {
  zones: ZoneSpan[];
  targetBoardId: string;
  targetZoneName: string;
  /** Tasks of other zones already shown here. */
  shownIds: Set<string>;
  onAdd: (taskIds: string[]) => void;
  onClose: () => void;
}

export default function AddZoneRefsDialog({ zones, targetBoardId, targetZoneName, shownIds, onAdd, onClose }: AddZoneRefsDialogProps) {
  const sources = useMemo(() => zones.filter((z) => z.boardId !== targetBoardId), [zones, targetBoardId]);
  const [sourceId, setSourceId] = useState<string | null>(null);
  useEffect(() => {
    if (!sourceId && sources.length) setSourceId(sources[0].boardId);
  }, [sources, sourceId]);
  const { data, loading } = useTaskBoard(sourceId ?? undefined);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const disabled = useMemo(
    () => new Set((data?.tasks ?? []).filter((t) => shownIds.has(t.id)).map((t) => t.id)),
    [data?.tasks, shownIds],
  );
  useEffect(() => setSelected(new Set()), [sourceId]);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const color = sourceId ? zoneColor(zones, sourceId) : undefined;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white" dir="rtl">
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 px-4 py-2.5">
        <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
          <Layers className="h-4.5 w-4.5 text-primary" />
          إضافة مهام من منطقة أخرى إلى مخطط {targetZoneName}
        </h2>
        <span className="text-xs text-gray-500">من</span>
        <select
          value={sourceId ?? ""}
          onChange={(e) => setSourceId(e.target.value)}
          className="rounded-md border-2 bg-white px-2 py-1 text-sm outline-none"
          style={{ borderColor: color }}
        >
          {sources.map((z) => (
            <option key={z.boardId} value={z.boardId}>
              {z.zoneName ?? z.boardName}
            </option>
          ))}
        </select>
        <span className="text-xs text-gray-400">
          انقر المهام التي تريد ربطها — تظهر في المخطط بلون منطقتها ولا تُنسخ · الباهتة معروضة مسبقاً
        </span>
        <button onClick={onClose} className="mr-auto rounded-full p-1 text-gray-400 hover:bg-gray-100">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="flex-1 overflow-hidden">
        {!sourceId || loading || !data ? (
          <div className="flex h-full items-center justify-center">
            {sources.length === 0 ? (
              <span className="text-sm text-gray-400">لا توجد منطقة أخرى في هذا الموقع.</span>
            ) : (
              <Loader2 className="h-6 w-6 animate-spin text-gray-300" />
            )}
          </div>
        ) : (
          <TaskFlow
            key={sourceId}
            tasks={data.tasks}
            statuses={data.statuses}
            taskTypes={data.taskTypes}
            dependencies={data.dependencies}
            dependencyFlags={data.dependencyFlags}
            onOpenTask={() => undefined}
            readOnly
            selectMode={{ selected, disabled, onToggle: toggle }}
          />
        )}
      </div>

      <div className="flex items-center justify-center gap-4 border-t border-gray-200 px-4 py-3">
        <span className="text-sm text-gray-500">{selected.size ? `${tasksCount(selected.size)} محددة` : "لم تُحدد مهام"}</span>
        <button
          disabled={selected.size === 0}
          onClick={() => {
            onAdd(Array.from(selected));
            onClose();
          }}
          className="flex items-center gap-1.5 rounded-md bg-primary px-5 py-2 text-sm font-medium text-white disabled:opacity-40"
        >
          إضافة إلى المخطط{selected.size ? ` (${selected.size})` : ""}
        </button>
      </div>
    </div>
  );
}
