import { useState, useMemo, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDown, ChevronLeft, GripVertical, Plus, Link2, Camera, Paperclip, MessageSquare, AlignLeft, Pencil, Layers, Check } from "lucide-react";
import StatusCell from "./StatusCell";
import { EngineerName } from "./SitePeopleTag";
import PriorityCell from "./PriorityCell";
import DateCell from "./DateCell";
import StartDateCell from "./StartDateCell";
import DurationCell from "./DurationCell";
import AssigneeCell from "./AssigneeCell";
import RoleAssigneeCell from "./RoleAssigneeCell";
import { useTemplateRoles } from "../TemplateRolesContext";
import { useTemplateMode } from "../TemplateModeContext";
import { dateToDayOffset, dayOffsetLabel } from "./templateDates";
import { formatSlashDate } from "./taskDates";
import { useRowCaps } from "../BoardAccessContext";
import EditGuard from "../EditGuard";
import CustomFieldCell from "./CustomFieldCell";
import TaskTypeCell from "./TaskTypeCell";
import Tooltip from "../../ui/Tooltip";
import { RowDependencyIcons, RowLinkOverlays, useRowLinkMenu } from "./RowLinkMenu";
import { useBoardColumns } from "./BoardColumnContext";
import type { DependencyFlags, TaskLinks } from "../../../hooks/tasks/dependencyFlags";
import type {
  CustomColumn,
  StatusRow,
  TaskRow as TaskRowType,
  TaskTypeLite,
  TagLite,
  DependencyPair,
} from "../../../hooks/tasks/useTaskBoard";
import type { AssignablePerson } from "../../../hooks/tasks/useAssignablePeople";
import type { Json } from "../../../lib/supabase";

// name, status, [priority], team, start, days, due, department
const FIXED_COLUMNS_WITH_PRIORITY = "minmax(0,1fr) 120px 84px 96px 92px 64px 92px 100px";
const FIXED_COLUMNS_NO_PRIORITY = "minmax(0,1fr) 120px 96px 92px 64px 92px 100px";

// A dynamic grid template (custom columns vary per board) can't be a
// static Tailwind class, so both the header (TaskTable) and every row
// compute the same inline style from the same column count — they must
// stay in sync or cells drift out from under their header. showPriority
// comes from the space's feature toggles (D9) — turning "priorities" off
// used to save the setting without anything reading it back.
export function rowGridStyle(
  customColumnCount: number,
  showPriority = true,
  showStatus = true,
): CSSProperties {
  const parts = ["minmax(0,1fr)"];
  if (showStatus) parts.push("120px");
  if (showPriority) parts.push("84px");
  parts.push("96px", "92px", "64px", "92px", "100px", "120px");
  const customCols = Array(customColumnCount).fill("120px").join(" ");
  if (customCols) parts.push(customCols);
  parts.push("64px");
  return {
    display: "grid",
    gridTemplateColumns: parts.join(" "),
    alignItems: "center",
    gap: "0.5rem",
  };
}

// How a row looks follows what is under it, not only how deep it is:
//   stage — holds items that have tasks of their own (جد)
//   item  — holds tasks (أب), with or without a stage above it
//   task  — nothing under it (ابن)
// The lines on the right join every row to the one it belongs to.
const INDENT = 26;
/** From the row's right edge to the centre of a top-level row's arrow:
 *  padding 12, drag handle 16, checkbox 16, two gaps of 6, half the arrow. */
const TRUNK = 66;

function TreeLines({ guides, isLast, open, depth }: { guides: boolean[]; isLast: boolean; open: boolean; depth: number }) {
  const at = (level: number) => TRUNK + level * INDENT;
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0">
      {guides.map(
        (on, level) =>
          on && <span key={level} className="absolute -bottom-px top-0 w-px bg-slate-300" style={{ right: at(level) }} />,
      )}
      {depth > 0 && (
        <>
          <span
            className="absolute top-0 h-1/2 w-[13px] rounded-br-lg border-b border-r border-slate-300"
            style={{ right: at(depth - 1) }}
          />
          {!isLast && (
            <span className="absolute -bottom-px top-0 w-px bg-slate-300" style={{ right: at(depth - 1) }} />
          )}
        </>
      )}
      {open && (
        <span
          className="absolute -bottom-px top-[calc(50%+11px)] w-px bg-slate-300"
          style={{ right: at(depth) }}
        />
      )}
    </span>
  );
}

/** How much of an item is done: a ring that fills up. */
function ProgressRing({ done, total }: { done: number; total: number }) {
  const full = total > 0 && done === total;
  return (
    <svg viewBox="0 0 20 20" className="h-[18px] w-[18px] shrink-0 -rotate-90" aria-hidden>
      <circle cx="10" cy="10" r="7.5" fill="none" strokeWidth="4" className="stroke-slate-200" />
      <circle
        cx="10"
        cy="10"
        r="7.5"
        fill="none"
        strokeWidth="4"
        pathLength={100}
        strokeDasharray={`${total ? (done / total) * 100 : 0} 100`}
        className={full ? "stroke-primary-dark" : "stroke-primary"}
      />
    </svg>
  );
}

type DropZone = "before" | "after" | "inside";

interface TaskRowProps {
  task: TaskRowType;
  boardId: string;
  depth: number;
  childrenByParent: Map<string | null, TaskRowType[]>;
  collapsedIds: Set<string>;
  onToggleCollapse: (taskId: string) => void;
  statuses: StatusRow[];
  employeesById: Map<string, AssignablePerson>;
  allEmployees: AssignablePerson[];
  assigneesByTask: Map<string, string[]>;
  taskTypes: Map<string, TaskTypeLite>;
  departmentNamesById: Map<string, string>;
  linkedTaskIds: Set<string>;
  dependencyFlags: Map<string, DependencyFlags>;
  /** Every link of each task — the row's link icons and their popover. */
  dependencyLinks: Map<string, TaskLinks>;
  onLink: (pair: DependencyPair) => void;
  onUnlink: (pairs: DependencyPair[]) => void;
  unmetRequirementTaskIds: Set<string>;
  attachedTaskIds: Set<string>;
  commentedTaskIds: Set<string>;
  tagsByTask: Map<string, TagLite[]>;
  subtaskProgressByTask: Map<string, { done: number; total: number }>;
  customColumns: CustomColumn[];
  valuesByTask: Map<string, Map<string, Json>>;
  showPriority: boolean;
  showTaskType: boolean;
  onChangeStatus: (taskId: string, statusId: string) => void;
  onChangeTaskType: (taskId: string, taskTypeId: string) => void;
  onChangePriority: (taskId: string, priority: TaskRowType["priority"]) => void;
  onChangeStartDate: (taskId: string, date: string | null) => void;
  onChangeDueDate: (taskId: string, date: string | null) => void;
  /** Working days (DurationCell). */
  onChangeDuration: (taskId: string, days: number) => void;
  /** Wait gap of a linked task — only ever cleared (0) from the row. */
  onChangeLag: (taskId: string, lagDays: number) => void;
  onChangeAssignees: (taskId: string, userIds: string[]) => void;
  /** On a template board: title typed in the inline row. Elsewhere: called
   * with an empty title to open the create dialog for a subtask. */
  onCreateTask: (title: string, parentTaskId: string) => void;
  /** Inline title edit (pencil on hover, or F2 on the title). */
  onRenameTask?: (taskId: string, title: string) => void;
  onChangeValue: (taskId: string, fieldDefinitionId: string, value: Json) => void;
  draggedId: string | null;
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
  onMoveTaskTo: (input: { id: string; newParentId: string | null; beforeId: string | null }) => void;
  /** Row selection for "add to boards…" (template push). Omitted = no
   * checkbox at all. */
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string) => void;
  /** false while the table is sorted by anything but its manual order —
   * dragging writes the manual order, so it's hidden then. */
  canDrag?: boolean;
  /** Tree lines: per level above the parent, whether its line goes on past this row. */
  guides?: boolean[];
  /** The last of its siblings: its line stops here. */
  isLast?: boolean;
}

export default function TaskRow({
  task,
  boardId,
  depth,
  childrenByParent,
  collapsedIds,
  onToggleCollapse,
  statuses,
  employeesById,
  allEmployees,
  assigneesByTask,
  taskTypes,
  departmentNamesById,
  linkedTaskIds,
  dependencyFlags,
  dependencyLinks,
  onLink,
  onUnlink,
  unmetRequirementTaskIds,
  attachedTaskIds,
  commentedTaskIds,
  tagsByTask,
  subtaskProgressByTask,
  customColumns,
  valuesByTask,
  showPriority,
  showTaskType,
  onChangeStatus,
  onChangeTaskType,
  onChangePriority,
  onChangeStartDate,
  onChangeDueDate,
  onChangeDuration,
  onChangeLag,
  onChangeAssignees,
  onCreateTask,
  onRenameTask,
  onChangeValue,
  draggedId,
  onDragStart,
  onDragEnd,
  onMoveTaskTo,
  selectedIds,
  onToggleSelect,
  canDrag = true,
  guides = [],
  isLast = true,
}: TaskRowProps) {
  const navigate = useNavigate();
  const [hovered, setHovered] = useState(false);
  const [dropZone, setDropZone] = useState<DropZone | null>(null);
  // right-click menu and the link editor (shared with the space view's row)
  const linkMenu = useRowLinkMenu();
  const children = childrenByParent.get(task.id) ?? [];
  const hasChildren = children.length > 0;
  const isStage = depth === 0 && children.some((c) => (childrenByParent.get(c.id)?.length ?? 0) > 0);
  const isItem = hasChildren && !isStage;
  const collapsed = collapsedIds.has(task.id);
  const siblings = childrenByParent.get(task.parent_task_id) ?? [];

  const isTemplate = useTemplateMode();

  const { childrenTotalDuration, stageStart, stageDue } = useMemo(() => {
    if (!hasChildren) return { childrenTotalDuration: 0, stageStart: null, stageDue: null };
    let sum = 0;
    let minStart: number | null = null;
    let maxEnd: number | null = null;
    const visited = new Set<string>();

    const walk = (items: TaskRowType[]) => {
      for (const item of items) {
        if (!item || visited.has(item.id)) continue;
        visited.add(item.id);
        const itemSubs = childrenByParent.get(item.id) ?? [];
        if (itemSubs.length > 0) {
          walk(itemSubs);
        } else {
          sum += item.duration_days ?? 0;
        }

        if (item.start_date) {
          const s = new Date(item.start_date).getTime();
          if (!isNaN(s)) {
            if (minStart === null || s < minStart) minStart = s;
            if (maxEnd === null || s > maxEnd) maxEnd = s;
          }
        }
        if (item.due_date) {
          const e = new Date(item.due_date).getTime();
          if (!isNaN(e)) {
            if (maxEnd === null || e > maxEnd) maxEnd = e;
            if (minStart === null || e < minStart) minStart = e;
          }
        }
      }
    };

    walk(children);

    if (minStart !== null && maxEnd !== null) {
      const diffMs = maxEnd - minStart;
      const days = Math.max(1, Math.round(diffMs / (1000 * 60 * 60 * 24)) + 1);
      const startStr = new Date(minStart).toISOString().slice(0, 10);
      const endStr = new Date(maxEnd).toISOString().slice(0, 10);
      return { childrenTotalDuration: days, stageStart: startStr, stageDue: endStr };
    }

    return { childrenTotalDuration: sum, stageStart: null, stageDue: null };
  }, [hasChildren, children, childrenByParent]);

  const stageStartDisplay = useMemo(() => {
    if (!stageStart) return null;
    return isTemplate ? dayOffsetLabel(dateToDayOffset(stageStart)) : stageStart;
  }, [stageStart, isTemplate]);

  const stageDueDisplay = useMemo(() => {
    if (!stageDue) return null;
    return isTemplate ? dayOffsetLabel(dateToDayOffset(stageDue)) : stageDue;
  }, [stageDue, isTemplate]);
  // Only provided on template boards: roles sit next to the people.
  const templateRoles = useTemplateRoles();
  // What I may do on THIS task: the space's rights, plus an assignee's own.
  const rowCaps = useRowCaps(assigneesByTask.get(task.id) ?? []);
  const [editingTitle, setEditingTitle] = useState(false);
  const canRename = !!onRenameTask && rowCaps.edit;
  const selected = !!selectedIds?.has(task.id);
  // Once anything is selected every row shows its box, so picking several
  // doesn't need a hover per row.
  const showSelect = !!onToggleSelect && (hovered || selected || (selectedIds?.size ?? 0) > 0);

  const handleDrop = () => {
    if (!draggedId || draggedId === task.id) return setDropZone(null);
    if (dropZone === "inside") {
      onMoveTaskTo({ id: draggedId, newParentId: task.id, beforeId: null });
    } else if (dropZone === "before") {
      onMoveTaskTo({ id: draggedId, newParentId: task.parent_task_id, beforeId: task.id });
    } else if (dropZone === "after") {
      const index = siblings.findIndex((s) => s.id === task.id);
      const nextSibling = siblings[index + 1];
      onMoveTaskTo({
        id: draggedId,
        newParentId: task.parent_task_id,
        beforeId: nextSibling && nextSibling.id !== draggedId ? nextSibling.id : null,
      });
    }
    setDropZone(null);
  };

  const department = task.department_id
    ? departmentNamesById.get(task.department_id)
    : null;
  const progress = subtaskProgressByTask.get(task.id);
  // description is JSON, { text: string } (build plan §4.7) — see
  // TaskDetailPanel.tsx's own read of the same field.
  const hasDescription = !!(task.description as { text?: string } | null)?.text?.trim();
  const tags = tagsByTask.get(task.id) ?? [];
  const statusCategory = statuses.find((s) => s.id === task.status_id)?.category;
  const flags = dependencyFlags.get(task.id);
  const openTask = () => navigate(`/tasks/board/${boardId}/task/${task.id}`);
  const showStatusCol = !isTemplate;
  const showPriorityCol = showPriority && !isTemplate;

  const boardColumns = useBoardColumns();
  const currentGridStyle = boardColumns
    ? boardColumns.getGridStyle(customColumns.length, showPriorityCol, showStatusCol)
    : rowGridStyle(customColumns.length, showPriorityCol, showStatusCol);

  return (
    <>
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onContextMenu={linkMenu.onContextMenu}
        onDragOver={(e) => {
          if (!draggedId || draggedId === task.id) return;
          e.preventDefault();
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = (e.clientY - rect.top) / rect.height;
          setDropZone(ratio < 0.25 ? "before" : ratio > 0.75 ? "after" : "inside");
        }}
        onDragLeave={() => setDropZone(null)}
        onDrop={handleDrop}
        style={currentGridStyle}
        className={`group/row relative border-b px-3 transition-colors ${
          isStage
            ? "mt-3 min-h-[54px] border-slate-200 bg-slate-100 hover:bg-slate-200/60"
            : isItem
              ? `min-h-[46px] border-slate-100 bg-slate-50 hover:bg-slate-100 ${depth === 0 ? "mt-3" : ""}`
              : "min-h-[42px] border-slate-100 bg-white hover:bg-slate-50"
        } ${selected ? "bg-primary-superLight/60" : ""} ${
          dropZone === "before"
            ? "border-t-2 border-t-primary"
            : dropZone === "after"
              ? "border-b-2 border-b-primary"
              : dropZone === "inside"
                ? "bg-primary-superLight"
                : ""
        }`}
      >
        <TreeLines guides={guides} isLast={isLast} open={hasChildren && !collapsed} depth={depth} />
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="w-4 shrink-0 text-gray-300">
            {hovered && canDrag && rowCaps.edit && (
              <span
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  onDragStart(task.id);
                }}
                onDragEnd={onDragEnd}
                className="cursor-grab"
              >
                <GripVertical className="h-3.5 w-3.5" />
              </span>
            )}
          </span>
          {onToggleSelect && (
            <span className="flex w-4 shrink-0 items-center">
              {showSelect && rowCaps.status && !isStage && (
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={() => onToggleSelect(task.id)}
                  className="h-3.5 w-3.5 cursor-pointer"
                  title="تحديد"
                />
              )}
            </span>
          )}

          {/* the handle and the box stay in line with the header's; only the
              title moves in with the level */}
          {depth > 0 && <span className="shrink-0" style={{ width: depth * INDENT - 6 }} />}

          {hasChildren ? (
            <button
              onClick={() => onToggleCollapse(task.id)}
              className="shrink-0 rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800 transition-colors cursor-pointer"
              title={collapsed ? "توسيع" : "طي"}
            >
              {collapsed ? <ChevronLeft className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          ) : (
            <span className="flex w-5 shrink-0 justify-center">
              {statusCategory === "done" || statusCategory === "closed" ? (
                <Check className="h-3.5 w-3.5 text-primary" strokeWidth={3} />
              ) : (
                <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
              )}
            </span>
          )}

          {isStage && (
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-white">
              <Layers className="h-4 w-4" />
            </span>
          )}
          {isItem && !isTemplate && <ProgressRing done={progress?.done ?? 0} total={progress?.total ?? 0} />}

          <div ref={linkMenu.titleRef} className="group/title flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
            {editingTitle ? (
              <input
                autoFocus
                dir="auto"
                defaultValue={task.title}
                onFocus={(e) => e.target.select()}
                onBlur={(e) => {
                  setEditingTitle(false);
                  const next = e.target.value.trim();
                  if (next && next !== task.title) onRenameTask?.(task.id, next);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  if (e.key === "Escape") setEditingTitle(false);
                }}
                className="min-w-0 flex-1 rounded border border-primary/40 px-1 py-0.5 text-sm outline-none"
              />
            ) : (
              <>
                <button
                  onClick={openTask}
                  onKeyDown={(e) => {
                    if (e.key === "F2" && canRename) {
                      e.preventDefault();
                      setEditingTitle(true);
                    }
                  }}
                  className={`truncate hover:text-primary hover:underline transition-colors ${
                    isStage
                      ? "text-base font-bold text-slate-900"
                      : isItem
                        ? "text-sm font-bold text-slate-800"
                        : statusCategory === "done" || statusCategory === "closed"
                          ? "text-sm font-medium text-slate-400"
                          : "text-sm font-medium text-slate-700"
                  }`}
                >
                  {task.title}
                </button>
                {canRename && (
                  <button
                    onClick={() => setEditingTitle(true)}
                    title="تعديل الاسم (F2)"
                    className="shrink-0 rounded p-0.5 text-gray-300 opacity-0 hover:bg-gray-100 hover:text-gray-600 group-hover/title:opacity-100"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                )}
              </>
            )}

            {hasChildren && (
              <span className="shrink-0 text-xs font-medium text-slate-500" title="المهام الفرعية المكتملة">
                {progress && !isTemplate ? `${progress.done} من ${progress.total}` : `${children.length} مهام`}
              </span>
            )}
            {!isStage && tags.length > 0 && (
              <span
                className="shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                style={{ background: `${tags[0].color ?? "#6B7280"}1A`, color: tags[0].color ?? "#6B7280" }}
              >
                {tags[0].name}
              </span>
            )}
            {!isStage && tags.length > 1 && (
              <Tooltip label={tags.slice(1).map((t) => t.name).join("، ")}>
                <span className="shrink-0 rounded-full bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-500">
                  +{tags.length - 1}
                </span>
              </Tooltip>
            )}

            {linkedTaskIds.has(task.id) && (
              <Tooltip label="مرتبطة بسجل">
                <Link2 className="h-3 w-3 shrink-0 text-blue-400" aria-label="مرتبطة بسجل" />
              </Tooltip>
            )}
            <RowDependencyIcons flags={flags} canEdit={rowCaps.edit} menu={linkMenu} />
            {unmetRequirementTaskIds.has(task.id) && (
              <Tooltip label="متطلبات غير مكتملة">
                <Camera className="h-3 w-3 shrink-0 text-amber-500" aria-label="متطلبات غير مكتملة" />
              </Tooltip>
            )}
            {hasDescription && (
              <Tooltip label="تحتوي على وصف">
                <AlignLeft className="h-3 w-3 shrink-0 text-blue-500" aria-label="تحتوي على وصف" />
              </Tooltip>
            )}
            {attachedTaskIds.has(task.id) && (
              <Tooltip label="تحتوي على مرفقات">
                <Paperclip className="h-3 w-3 shrink-0 text-blue-500" aria-label="تحتوي على مرفقات" />
              </Tooltip>
            )}
            {commentedTaskIds.has(task.id) && (
              <Tooltip label="تحتوي على تعليقات">
                <MessageSquare className="h-3 w-3 shrink-0 text-blue-500" aria-label="تحتوي على تعليقات" />
              </Tooltip>
            )}

            {showTaskType && (
              <span className="shrink-0 opacity-0 focus-within:opacity-100 group-hover/row:opacity-100">
                <TaskTypeCell
                  taskTypes={taskTypes}
                  currentTaskTypeId={task.task_type_id}
                  onChange={(taskTypeId) => onChangeTaskType(task.id, taskTypeId)}
                  readOnly={!rowCaps.edit}
                />
              </span>
            )}
            {hovered && rowCaps.create && (
              <button
                onClick={() => onCreateTask("", task.id)}
                className="shrink-0 rounded p-0.5 text-gray-400 hover:bg-gray-200 hover:text-gray-600"
                title="إضافة مهمة فرعية"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Status Column */}
        {showStatusCol && (
          isStage ? (
            progress && progress.total > 0 ? (
              <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
                <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-300/70">
                  <span
                    className="block h-full rounded-full bg-primary"
                    style={{ width: `${(progress.done / progress.total) * 100}%` }}
                  />
                </span>
                {Math.round((progress.done / progress.total) * 100)}%
              </div>
            ) : (
              <div />
            )
          ) : (
            <StatusCell
              quiet
              statuses={statuses}
              currentStatusId={task.status_id}
              onChange={(statusId) => onChangeStatus(task.id, statusId)}
              readOnly={!rowCaps.status}
            />
          )
        )}

        {/* Priority Column */}
        {showPriorityCol && (
          isStage ? (
            <div />
          ) : (
            <PriorityCell
              quiet
              priority={task.priority}
              onChange={(priority) => onChangePriority(task.id, priority)}
              readOnly={!rowCaps.edit}
            />
          )
        )}

        {/* Assignee / Team Column */}
        {isStage ? (
          <div />
        ) : (
          <div className="flex items-center gap-1">
            {templateRoles && (
              <RoleAssigneeCell
                roleIds={templateRoles.rolesByTask.get(task.id) ?? []}
                onChange={(roleIds) => templateRoles.setTaskRoles({ taskId: task.id, roleIds })}
                readOnly={!rowCaps.edit}
              />
            )}
            <AssigneeCell
              quiet
              assigneeIds={assigneesByTask.get(task.id) ?? []}
              employeesById={employeesById}
              allEmployees={allEmployees}
              projectId={task.project_id}
              onChange={(userIds) => onChangeAssignees(task.id, userIds)}
              readOnly={!rowCaps.edit}
            />
          </div>
        )}

        {/* Start Date Column */}
        {isStage ? (
          <div />
        ) : (
          <StartDateCell
            quiet
            startDate={task.start_date}
            onChange={(date) => onChangeStartDate(task.id, date)}
            readOnly={!rowCaps.edit}
            earliestStart={task.earliest_start}
            lagDays={task.start_lag_days}
            isSummary={task.is_summary}
            onClearLag={() => onChangeLag(task.id, 0)}
          />
        )}

        {/* Duration Column: shows the real calendar span for a stage */}
        {isStage ? (
          childrenTotalDuration > 0 ? (
            <Tooltip
              label={
                stageStartDisplay && stageDueDisplay
                  ? `المدة الفعلية لمرحلة «${task.title}»: ${childrenTotalDuration} يوم (من ${stageStartDisplay} إلى ${stageDueDisplay})`
                  : `المدة الفعلية لمرحلة «${task.title}»: ${childrenTotalDuration} يوم`
              }
            >
              <span className="cursor-default whitespace-nowrap text-[13px] font-bold text-slate-700">
                {childrenTotalDuration} يوم
              </span>
            </Tooltip>
          ) : (
            <div />
          )
        ) : (
          <DurationCell
            quiet
            days={task.duration_days}
            onChange={(days) => onChangeDuration(task.id, days)}
            readOnly={!rowCaps.edit}
            isSummary={task.is_summary}
          />
        )}

        {/* Due Date Column: a stage ends with the last of its tasks */}
        {isStage ? (
          <div className="whitespace-nowrap text-[13px] font-bold text-slate-700">
            {stageDue && (isTemplate ? stageDueDisplay : formatSlashDate(stageDue))}
          </div>
        ) : (
          <DateCell
            quiet
            dueDate={task.due_date}
            isOverdue={task.is_overdue}
            statusCategory={statusCategory}
            completedAt={task.completed_at}
            onChange={(date) => onChangeDueDate(task.id, date)}
            readOnly={!rowCaps.edit}
            minDate={task.start_date}
            isSummary={task.is_summary}
          />
        )}

        {/* Department Column */}
        <div className="truncate text-[13px] font-medium text-slate-600">
          {isStage ? "" : (department ?? "")}
        </div>
        {/* The responsible engineer (a site task) */}
        <div className="min-w-0">
          {isStage ? null : <EngineerName taskId={task.id} boardId={task.board_id} quiet />}
        </div>
        {customColumns.map((col) => (
          <EditGuard key={col.boardColumnId} disabled={!rowCaps.edit}>
            <CustomFieldCell
              column={col}
              value={valuesByTask.get(task.id)?.get(col.fieldDefinitionId)}
              employeesById={employeesById}
              allEmployees={allEmployees}
              onChange={(value) => onChangeValue(task.id, col.fieldDefinitionId, value)}
            />
          </EditGuard>
        ))}
        <div />
      </div>
      <RowLinkOverlays
        menu={linkMenu}
        task={task}
        flags={flags}
        links={dependencyLinks.get(task.id)}
        statusCategory={statusCategory}
        childrenByParent={childrenByParent}
        canEdit={rowCaps.edit}
        onOpenTask={openTask}
        onLink={onLink}
        onUnlink={onUnlink}
      />

      {!collapsed && (
        <>
          {children.map((child, i) => (
            <TaskRow
              key={child.id}
              task={child}
              boardId={boardId}
              depth={depth + 1}
              guides={depth === 0 ? [] : [...guides, !isLast]}
              isLast={i === children.length - 1}
              childrenByParent={childrenByParent}
              collapsedIds={collapsedIds}
              onToggleCollapse={onToggleCollapse}
              statuses={statuses}
              employeesById={employeesById}
              allEmployees={allEmployees}
              assigneesByTask={assigneesByTask}
              taskTypes={taskTypes}
              departmentNamesById={departmentNamesById}
              linkedTaskIds={linkedTaskIds}
              dependencyFlags={dependencyFlags}
              dependencyLinks={dependencyLinks}
              onLink={onLink}
              onUnlink={onUnlink}
              unmetRequirementTaskIds={unmetRequirementTaskIds}
              attachedTaskIds={attachedTaskIds}
              commentedTaskIds={commentedTaskIds}
              tagsByTask={tagsByTask}
              subtaskProgressByTask={subtaskProgressByTask}
              customColumns={customColumns}
              valuesByTask={valuesByTask}
              showPriority={showPriority}
              showTaskType={showTaskType}
              onChangeStatus={onChangeStatus}
              onChangeTaskType={onChangeTaskType}
              onChangePriority={onChangePriority}
              onChangeStartDate={onChangeStartDate}
              onChangeDueDate={onChangeDueDate}
              onChangeDuration={onChangeDuration}
              onChangeLag={onChangeLag}
              onChangeAssignees={onChangeAssignees}
              onCreateTask={onCreateTask}
              onRenameTask={onRenameTask}
              onChangeValue={onChangeValue}
              draggedId={draggedId}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onMoveTaskTo={onMoveTaskTo}
              selectedIds={selectedIds}
              onToggleSelect={onToggleSelect}
              canDrag={canDrag}
            />
          ))}
        </>
      )}
    </>
  );
}
