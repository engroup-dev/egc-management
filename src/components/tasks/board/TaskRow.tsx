import { useState, useMemo, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDown, ChevronLeft, GripVertical, Plus, Link2, Camera, Paperclip, MessageSquare, AlignLeft, Pencil, Clock } from "lucide-react";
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
}: TaskRowProps) {
  const navigate = useNavigate();
  const [hovered, setHovered] = useState(false);
  const [dropZone, setDropZone] = useState<DropZone | null>(null);
  // right-click menu and the link editor (shared with the space view's row)
  const linkMenu = useRowLinkMenu();
  const children = childrenByParent.get(task.id) ?? [];
  const hasChildren = children.length > 0;
  const isCategoryHeader = hasChildren && depth === 0;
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
        className={`transition-colors min-h-[44px] px-3 py-2 ${
          isCategoryHeader
            ? "border-t-2 border-t-slate-300 border-b border-b-slate-200 bg-slate-50/90 hover:bg-slate-100/90 font-bold mt-3"
            : `border-b border-slate-100 hover:bg-blue-50/40 ${depth > 0 ? "bg-white" : ""}`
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
        <div
          className="flex min-w-0 items-center gap-1.5"
          style={{ paddingRight: depth > 0 ? depth * 22 + 8 : 0 }}
        >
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
          {onToggleSelect && rowCaps.status && !isCategoryHeader && (
            <span className="flex w-4 shrink-0 items-center">
              {showSelect && (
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

          {hasChildren ? (
            <button
              onClick={() => onToggleCollapse(task.id)}
              className="shrink-0 rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800 transition-colors cursor-pointer"
              title={collapsed ? "توسيع" : "طي"}
            >
              {collapsed ? (
                <ChevronLeft className={isCategoryHeader ? "h-4.5 w-4.5" : "h-4 w-4"} />
              ) : (
                <ChevronDown className={isCategoryHeader ? "h-4.5 w-4.5" : "h-4 w-4"} />
              )}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}

          {showTaskType && (
            <TaskTypeCell
              taskTypes={taskTypes}
              currentTaskTypeId={task.task_type_id}
              onChange={(taskTypeId) => onChangeTaskType(task.id, taskTypeId)}
              readOnly={!rowCaps.edit}
            />
          )}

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
                    isCategoryHeader
                      ? "text-[17px] font-black text-slate-900 tracking-wide"
                      : "text-[13.5px] font-semibold text-slate-800"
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

            {isCategoryHeader ? (
              <span className="shrink-0 rounded-md bg-slate-200/90 px-1.5 py-0.5 text-[11px] font-bold text-slate-700">
                {children.length} مهام
              </span>
            ) : (
              <>
                {tags.length > 0 && (
                  <span
                    className="shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                    style={{ background: `${tags[0].color ?? "#6B7280"}1A`, color: tags[0].color ?? "#6B7280" }}
                  >
                    {tags[0].name}
                  </span>
                )}
                {tags.length > 1 && (
                  <Tooltip label={tags.slice(1).map((t) => t.name).join("، ")}>
                    <span className="shrink-0 rounded-full bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-500">
                      +{tags.length - 1}
                    </span>
                  </Tooltip>
                )}

                {progress && (
                  <span
                    className={`shrink-0 rounded-lg px-2.5 py-0.5 text-xs font-bold border ${
                      progress.done === progress.total
                        ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                        : "bg-slate-100 text-slate-600 border-slate-200"
                    }`}
                    title="المهام الفرعية المكتملة"
                  >
                    {progress.done}/{progress.total} مكتملة
                  </span>
                )}
              </>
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
          isCategoryHeader ? (
            <div className="flex items-center">
              {progress && progress.total > 0 ? (
                <span
                  className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-bold border ${
                    progress.done === progress.total
                      ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                      : progress.done > 0
                        ? "bg-blue-50 text-blue-800 border-blue-200"
                        : "bg-slate-100 text-slate-600 border-slate-200"
                  }`}
                >
                  {progress.done === progress.total
                    ? "مكتمل"
                    : progress.done > 0
                      ? `${progress.done}/${progress.total} منجز`
                      : "لم يبدأ"}
                </span>
              ) : null}
            </div>
          ) : (
            <StatusCell
              statuses={statuses}
              currentStatusId={task.status_id}
              onChange={(statusId) => onChangeStatus(task.id, statusId)}
              readOnly={!rowCaps.status}
            />
          )
        )}

        {/* Priority Column */}
        {showPriorityCol && (
          isCategoryHeader ? (
            <div />
          ) : (
            <PriorityCell
              priority={task.priority}
              onChange={(priority) => onChangePriority(task.id, priority)}
              readOnly={!rowCaps.edit}
            />
          )
        )}

        {/* Assignee / Team Column */}
        {isCategoryHeader ? (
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
        {isCategoryHeader ? (
          <div />
        ) : (
          <StartDateCell
            startDate={task.start_date}
            onChange={(date) => onChangeStartDate(task.id, date)}
            readOnly={!rowCaps.edit}
            earliestStart={task.earliest_start}
            lagDays={task.start_lag_days}
            isSummary={task.is_summary}
            onClearLag={() => onChangeLag(task.id, 0)}
          />
        )}

        {/* Duration Column: shows real calendar span for category header! */}
        {isCategoryHeader ? (
          childrenTotalDuration > 0 ? (
            <Tooltip
              label={
                stageStartDisplay && stageDueDisplay
                  ? `المدة الفعلية لمرحلة «${task.title}»: ${childrenTotalDuration} يوم (من ${stageStartDisplay} إلى ${stageDueDisplay})`
                  : `المدة الفعلية لمرحلة «${task.title}»: ${childrenTotalDuration} يوم`
              }
            >
              <span className="inline-flex items-center justify-center rounded-md bg-blue-50 border border-blue-200 px-2 py-0.5 text-xs font-black text-blue-800 shadow-2xs cursor-default">
                {childrenTotalDuration} يوم
              </span>
            </Tooltip>
          ) : (
            <div />
          )
        ) : (
          <DurationCell
            days={task.duration_days}
            onChange={(days) => onChangeDuration(task.id, days)}
            readOnly={!rowCaps.edit}
            isSummary={task.is_summary}
          />
        )}

        {/* Due Date Column: completely blank for category header! */}
        {isCategoryHeader ? (
          <div />
        ) : (
          <DateCell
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
        <div className="truncate text-xs font-bold text-slate-500">
          {isCategoryHeader ? "" : (department ?? "")}
        </div>
        {/* The responsible engineer (a site task) */}
        <div className="min-w-0">
          {isCategoryHeader ? null : <EngineerName taskId={task.id} boardId={task.board_id} />}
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
          {children.map((child) => (
            <TaskRow
              key={child.id}
              task={child}
              boardId={boardId}
              depth={depth + 1}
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
