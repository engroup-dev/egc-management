import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { X, Loader2, ChevronLeft, Trash2, Plus, CopyPlus, Calendar, PieChart } from "lucide-react";
import type { TaskBoardData } from "../../../hooks/tasks/useTaskBoard";
import { dateToDayOffset, dayOffsetLabel } from "../board/templateDates";
import { useTaskDetail } from "../../../hooks/tasks/useTaskDetail";
import { colorFor, initials } from "../board/employeeAvatar";
import { useMyTaskAccess, useTaskCaps } from "../../../hooks/tasks/useTaskAccess";
import EditGuard from "../EditGuard";
import StatusCell from "../board/StatusCell";
import PriorityCell from "../board/PriorityCell";
import AssigneeCell from "../board/AssigneeCell";
import RoleAssigneeCell from "../board/RoleAssigneeCell";
import { useTaskRoles } from "../../../hooks/tasks/useTaskRoles";
import StartDateCell from "../board/StartDateCell";
import DateCell from "../board/DateCell";
import DurationCell from "../board/DurationCell";
import { useCreateTaskDialog } from "../schedule/CreateTaskDialogContext";
import { workingDaysLabel } from "../board/workingDays";
import CustomFieldCell from "../board/CustomFieldCell";
import LinkedRecordCard from "./LinkedRecordCard";
import LinkRecordPicker from "./LinkRecordPicker";
import RequirementsSection from "./RequirementsSection";
import DependenciesSection from "./DependenciesSection";
import ChecklistsSection from "./ChecklistsSection";
import SubtasksSection from "./SubtasksSection";
import RelationshipsSection from "./RelationshipsSection";
import AttachmentsSection from "./AttachmentsSection";
import CommentsSection from "./CommentsSection";
import CommentComposer from "./CommentComposer";
import ActivitySection from "./ActivitySection";
import TagPicker from "./TagPicker";
import RecurrenceSection from "./RecurrenceSection";
import MentionTextarea from "./MentionTextarea";
import { TemplateModeProvider } from "../TemplateModeContext";
import { TaskDetailSkeleton } from "../TasksSkeletons";
import ConfirmDialog from "../../ui/ConfirmDialog";
import CopyToZonesDialog from "../zones/CopyToZonesDialog";
import { useSpaceZones } from "../../../hooks/tasks/useZones";
import { useTaskTypeOptions } from "../../../hooks/tasks/useTaskTypeOptions";
import TaskAgreementLinkSection from "./TaskAgreementLinkSection";
import SitePeopleTag from "../board/SitePeopleTag";

// =====================================================================
// D3 — Task detail (slide-over panel), build plan Part 7.
// =====================================================================
// Rendered as a nested task/:taskId route under board/:boardId, D6's
// department/:departmentId, or D7's my-work (see TasksRoutes.tsx) — the
// parent route's element renders this via <Outlet/> as an
// absolutely-positioned overlay so the list stays mounted and visible
// behind it, never a full page navigation, per the build plan's explicit
// rule for this screen. Since three different parents can host it, this
// component never hardcodes "/tasks/board/..." — basePath below strips
// the trailing "/task/:taskId" off the current URL, so close() and every
// internal link (breadcrumb parent, subtasks) return to whichever list
// actually opened this panel.

/** A linked task's wait gap: working days between its predecessors' end and its start. */
function LagField({ lagDays, readOnly, onChange }: { lagDays: number; readOnly: boolean; onChange: (lagDays: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Math.floor(Number(draft));
    setDraft(null);
    if (Number.isFinite(n) && n >= 0 && n <= 3650 && n !== lagDays) onChange(n);
  };
  if (draft !== null) {
    return (
      <input
        autoFocus
        type="number"
        min={0}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") setDraft(null);
        }}
        className="w-20 rounded border border-primary px-1.5 py-0.5 text-center text-xs outline-none"
        dir="ltr"
      />
    );
  }
  return (
    <button
      onClick={() => !readOnly && setDraft(String(lagDays))}
      className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs ${
        lagDays > 0 ? "bg-amber-50 font-medium text-amber-700" : "bg-gray-50 text-gray-500"
      } ${readOnly ? "cursor-default" : "hover:bg-gray-100"}`}
      title="أيام عمل بين انتهاء المهام السابقة وبداية هذه المهمة"
    >
      {lagDays > 0 ? `${lagDays} يوم عمل` : "بدون انتظار"}
    </button>
  );
}

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-sm text-gray-500">{label}</span>
      <div>{children}</div>
    </div>
  );
}

export default function TaskDetailPanel() {
  const { taskId } = useParams<{ taskId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const basePath = location.pathname.replace(/\/task\/[^/]+$/, "");
  const {
    data,
    loading,
    refetch,
    updateField,
    updateSchedule,
    setAssignees,
    satisfyRequirement,
    setCustomValue,
    addRequirement,
    deleteRequirement,
    addChecklist,
    addChecklistItem,
    toggleChecklistItem,
    renameChecklistItem,
    deleteChecklistItem,
    checklistItemToTask,
    addRelationship,
    removeRelationship,
    addDependency,
    removeDependency,
    syncMentions,
    addLink,
    removeLink,
    addComment,
    editComment,
    deleteComment,
    toggleCommentResolved,
    toggleTag,
    deleteTask,
    deletingTask,
  } = useTaskDetail(taskId);
  const { openCreateTask } = useCreateTaskDialog();
  // What I may do on THIS task, as answered by the database (tasks.task_caps).
  // Everything below is a courtesy for people who cannot edit; row-level
  // security refuses the same writes regardless of what the screen shows.
  const { caps, loading: capsLoading, unavailable } = useTaskCaps(taskId);
  const { access } = useMyTaskAccess();
  // Contractors/vendors only ever see the task itself, its comments, files,
  // checklists and requirements — not field values, ERP links, activity.
  const isExternal = !!access && !access.is_internal;
  // Template tasks can also be assigned by project role (useTaskRoles.ts).
  const isTemplateTask = !!data?.task.is_template;
  const { rolesByTask, setTaskRoles } = useTaskRoles(
    taskId ? `task:${taskId}` : undefined,
    taskId ? [taskId] : [],
    isTemplateTask,
  );

  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null);

  // Delete archives the task (and its subtasks): Ctrl+Z brings it back.
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const handleDelete = async () => {
    setConfirmingDelete(false);
    await deleteTask();
    navigate(basePath);
  };
  const [copyingToZones, setCopyingToZones] = useState(false);
  const { zones } = useSpaceZones(data?.task.is_template ? undefined : data?.breadcrumb.spaceId);
  const inZone = !!data && zones.length > 1 && zones.some((z) => z.boardId === data.breadcrumb.boardId);
  const taskTypes = useTaskTypeOptions(!!data);

  const queryClient = useQueryClient();
  const boardData = queryClient.getQueryData<TaskBoardData>(["task-board", data?.task.board_id]);

  // Board total duration (real calendar span or sum)
  const boardTotalDurationDays = useMemo(() => {
    if (!boardData?.tasks || boardData.tasks.length === 0) return 0;
    let minStart: number | null = null;
    let maxEnd: number | null = null;

    for (const t of boardData.tasks) {
      if (t.start_date) {
        const start = new Date(t.start_date).getTime();
        if (!isNaN(start)) {
          if (minStart === null || start < minStart) minStart = start;
        }
      }
      if (t.due_date) {
        const due = new Date(t.due_date).getTime();
        if (!isNaN(due)) {
          if (maxEnd === null || due > maxEnd) maxEnd = due;
        }
      }
    }

    if (minStart !== null && maxEnd !== null) {
      const diffMs = maxEnd - minStart;
      return Math.max(1, Math.round(diffMs / (1000 * 60 * 60 * 24)) + 1);
    }

    const tasksToCount = boardData.tasks.filter((t) => !t.is_summary);
    return tasksToCount.reduce((s, t) => s + (t.duration_days ?? 0), 0);
  }, [boardData]);

  // Task weight percentage out of the board/project duration
  const taskWeight = useMemo(() => {
    const taskDays = data?.task.duration_days ?? 0;
    if (!boardTotalDurationDays || boardTotalDurationDays === 0 || taskDays === 0) return null;
    const pct = (taskDays / boardTotalDurationDays) * 100;
    return {
      percent: pct >= 1 ? pct.toFixed(1) : pct.toFixed(2),
      taskDays,
      totalDays: boardTotalDurationDays,
    };
  }, [data?.task.duration_days, boardTotalDurationDays]);

  // Slides in from the left edge on open and back out on close. Opening a
  // different task from inside the panel (breadcrumb, subtasks) keeps this
  // same instance mounted, so it doesn't replay.
  const [entered, setEntered] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => {
      cancelAnimationFrame(frame);
      if (closeTimer.current) clearTimeout(closeTimer.current);
    };
  }, []);

  const close = () => {
    if (closeTimer.current) return;
    setEntered(false);
    closeTimer.current = setTimeout(() => navigate(basePath), 200);
  };

  // A task on a template board gets the same panel, in template mode
  // (Day N dates, no notifications, links kept inside the template).
  return (
    <TemplateModeProvider value={!!data?.task.is_template}>
    <div className="fixed inset-0 z-40 flex items-center justify-center p-3 sm:p-6 overflow-hidden" dir="rtl">
      <button
        aria-label="إغلاق"
        onClick={close}
        className={`absolute inset-0 bg-black/40 backdrop-blur-[2px] transition-opacity duration-200 motion-reduce:transition-none ${
          entered ? "opacity-100" : "opacity-0"
        }`}
      />

      <div
        className={`relative flex flex-col w-full max-w-4xl max-h-[92vh] bg-white rounded-2xl shadow-2xl border border-gray-200 overflow-hidden transition-all duration-200 ease-out motion-reduce:transition-none ${
          entered ? "opacity-100 scale-100 translate-y-0" : "opacity-0 scale-95 translate-y-3"
        }`}
      >
        <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50/70 px-5 py-3.5">
          {data ? (
            <nav className="flex items-center gap-1.5 truncate text-xs text-gray-500 font-medium">
              {data.breadcrumb.projectName && <span className="text-gray-700 font-semibold">{data.breadcrumb.projectName}</span>}
              {data.breadcrumb.zoneName && (
                <>
                  <ChevronLeft className="h-3 w-3 text-gray-400" />
                  <span>{data.breadcrumb.zoneName}</span>
                </>
              )}
              {data.breadcrumb.parentTitle && (
                <>
                  <ChevronLeft className="h-3 w-3 text-gray-400" />
                  <button
                    onClick={() => navigate(`${basePath}/task/${data.breadcrumb.parentId}`)}
                    className="truncate hover:text-primary hover:underline"
                  >
                    {data.breadcrumb.parentTitle}
                  </button>
                </>
              )}
            </nav>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            {inZone && caps.create && (
              <button
                onClick={() => setCopyingToZones(true)}
                className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-50 hover:text-primary transition-colors shadow-2xs"
              >
                <CopyPlus className="h-3.5 w-3.5" />
                نسخ إلى مناطق أخرى
              </button>
            )}
            <button
              onClick={close}
              className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-200/60 hover:text-gray-700 transition-colors"
              title="إغلاق (Esc)"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {loading || !data || capsLoading ? (
          <div className="p-6">
            <TaskDetailSkeleton />
          </div>
        ) : unavailable ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 px-6 py-16 text-center text-sm text-gray-500">
            <span className="font-semibold text-gray-800 text-base">المهمة غير متاحة</span>
            <span className="text-xs text-gray-400">قد تكون محذوفة أو غير مُسندة إليك.</span>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-5 sm:p-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Main Content Area (7 cols) */}
              <div className="lg:col-span-7 space-y-4">
                <input
                  value={titleDraft ?? data.task.title}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => {
                    const title = (titleDraft ?? "").trim();
                    if (title && title !== data.task.title) updateField({ title });
                    setTitleDraft(null);
                  }}
                  readOnly={!caps.edit}
                  placeholder="عنوان المهمة..."
                  className="w-full border-none text-xl font-bold text-gray-900 outline-none focus:ring-0 placeholder:text-gray-300"
                />

                <div className="pt-0.5">
                  <EditGuard disabled={!caps.edit}>
                    <TagPicker
                      allTags={data.allTags}
                      tagIds={data.tagIds}
                      onToggle={(tagId, attached) => toggleTag({ tagId, attached })}
                    />
                  </EditGuard>
                </div>

                <div className="rounded-xl border border-gray-200 bg-gray-50/40 p-3">
                  <div className="text-xs font-semibold text-gray-500 mb-1">الوصف والملاحظات</div>
                  <EditGuard disabled={!caps.edit}>
                    <MentionTextarea
                      value={
                        descriptionDraft ??
                        ((data.task.description as { text?: string } | null)?.text ?? "")
                      }
                      onChange={setDescriptionDraft}
                      excludeTaskId={data.task.id}
                      onBlur={() => {
                        if (descriptionDraft !== null) {
                          updateField({ description: { text: descriptionDraft } });
                          syncMentions(descriptionDraft);
                        }
                        setDescriptionDraft(null);
                      }}
                      placeholder="إضافة وصف للمهمة أو اكتب @ للإشارة لمهمة أخرى..."
                      rows={3}
                      className="w-full resize-none rounded-md border-none bg-transparent text-sm text-gray-700 outline-none placeholder:text-gray-400"
                    />
                  </EditGuard>
                </div>

                <Section title="المهام الفرعية">
                  <SubtasksSection
                    basePath={basePath}
                    subtasks={data.subtasks}
                    onOpenAdd={() => openCreateTask({ boardId: data.task.board_id, parentTaskId: data.task.id })}
                    canAdd={caps.create}
                  />
                </Section>

                <Section title="قوائم التحقق">
                  <ChecklistsSection
                    checklists={data.checklists}
                    onAddChecklist={(name) => addChecklist(name)}
                    onAddItem={(checklistId, content) => addChecklistItem({ checklistId, content })}
                    onToggleItem={(itemId, checked) => toggleChecklistItem({ itemId, checked })}
                    onRenameItem={(itemId, content) => renameChecklistItem({ itemId, content })}
                    onDeleteItem={(itemId) => deleteChecklistItem(itemId)}
                    onItemToTask={
                      data.task.is_template
                        ? undefined
                        : (itemId) => void checklistItemToTask(itemId).then((id) => navigate(`${basePath}/task/${id}`))
                    }
                    canEdit={caps.edit}
                    canTick={caps.status}
                  />
                </Section>

                <Section title="متطلبات الإغلاق">
                  <RequirementsSection
                    requirements={data.requirements}
                    onToggle={(id, satisfied) => satisfyRequirement({ requirementId: id, satisfied })}
                    onAdd={addRequirement}
                    onDelete={deleteRequirement}
                    canEdit={caps.edit}
                    canSatisfy={caps.status}
                  />
                </Section>

                <Section title="الاعتماديات" hidden={isExternal}>
                  <EditGuard disabled={!caps.edit}>
                    <DependenciesSection
                      taskId={data.task.id}
                      boardId={data.task.board_id}
                      spaceId={data.breadcrumb.spaceId}
                      blocking={data.blocking}
                      blockedByMe={data.blockedByMe}
                      selfDone={["done", "closed"].includes(data.statuses.find((s) => s.id === data.task.status_id)?.category ?? "")}
                      onAdd={(relatedTaskId, direction) => addDependency({ relatedTaskId, direction })}
                      onRemove={(dependencyId) => removeDependency(dependencyId)}
                    />
                  </EditGuard>
                </Section>

                <Section title="الروابط" hidden={isExternal}>
                  <EditGuard disabled={!caps.edit}>
                    <RelationshipsSection
                      taskId={data.task.id}
                      boardId={data.task.board_id}
                      relationships={data.relationships}
                      onAdd={(relatedTaskId, type) => addRelationship({ relatedTaskId, type })}
                      onRemove={(id) => removeRelationship(id)}
                    />
                  </EditGuard>
                </Section>

                <Section title="المرفقات">
                  <AttachmentsSection
                    taskId={data.task.id}
                    attachments={data.attachments}
                    onUploaded={() => refetch()}
                    canUpload={caps.comment}
                  />
                </Section>

                <Section title="التعليقات والمحادثة">
                  <div className="space-y-3">
                    <CommentsSection
                      comments={data.comments}
                      employeesById={data.employeesById}
                      excludeTaskId={data.task.id}
                      onEditComment={async (id, text) => {
                        await editComment({ id, text });
                        syncMentions(text);
                      }}
                      onDeleteComment={deleteComment}
                      onToggleResolved={(id, resolved) => toggleCommentResolved({ id, resolved })}
                      canResolve={caps.edit}
                      onNavigateToTask={(id) => navigate(`${basePath}/task/${id}`)}
                    />
                    {caps.comment && (
                      <CommentComposer
                        excludeTaskId={data.task.id}
                        onAddComment={async (text) => {
                          await addComment({ text });
                          syncMentions(text);
                        }}
                      />
                    )}
                  </div>
                </Section>

                <Section title="سجل النشاطات" hidden={isExternal}>
                  <ActivitySection activity={data.activity} employeesById={data.employeesById} />
                </Section>

                <Section title="منطقة الخطر" hidden={!caps.delete}>
                  <div className="rounded-xl border border-red-200 bg-red-50/60 p-3">
                    <button
                      onClick={() => setConfirmingDelete(true)}
                      disabled={deletingTask}
                      className="flex items-center gap-1.5 text-xs font-bold text-red-600 hover:text-red-700 disabled:opacity-50"
                    >
                      {deletingTask ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      حذف المهمة
                    </button>
                    <p className="mt-1 text-[11px] text-red-500">
                      {data.subtasks.length > 0 ? `تُحذف معها ${data.subtasks.length} مهمة فرعية. ` : ""}
                      يمكن التراجع بـ Ctrl+Z.
                    </p>
                  </div>
                </Section>
              </div>

              {/* Properties Panel (5 cols) */}
              <div className="lg:col-span-5 rounded-xl border border-gray-200 bg-gray-50/70 p-4 space-y-3">
                <div className="text-xs font-bold text-gray-700 border-b border-gray-200 pb-2">
                  بيانات وخصائص المهمة
                </div>

                <div className="divide-y divide-gray-100">
                  <FieldRow label="الحالة">
                    <StatusCell
                      statuses={data.statuses}
                      currentStatusId={data.task.status_id}
                      // A task paid through an agreement item reaches "done"
                      // only via the engineer's approval (the database refuses
                      // otherwise) — see TaskAgreementLinkSection.
                      onChange={(statusId) => updateField({ status_id: statusId })}
                      align="left"
                      readOnly={!caps.status}
                    />
                  </FieldRow>
                  <FieldRow label="النوع">
                    <select
                      value={data.task.task_type_id}
                      disabled={!caps.edit}
                      onChange={(e) => updateField({ task_type_id: e.target.value })}
                      className="rounded-md border border-gray-200 bg-white px-2 py-1 text-xs outline-none"
                    >
                      {taskTypes.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name_ar}
                        </option>
                      ))}
                    </select>
                  </FieldRow>
                  <FieldRow label="الأولوية">
                    <PriorityCell
                      priority={data.task.priority}
                      onChange={(priority) => updateField({ priority })}
                      align="left"
                      readOnly={!caps.edit}
                    />
                  </FieldRow>
                  <FieldRow label="القسم">
                    <select
                      value={data.task.department_id ?? ""}
                      disabled={!caps.edit}
                      onChange={(e) => updateField({ department_id: e.target.value || null })}
                      className="rounded-md border border-gray-200 bg-white px-2 py-1 text-xs outline-none"
                    >
                      <option value="">—</option>
                      {data.allDepartments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </FieldRow>

                  <div className="py-2">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs text-gray-500 font-medium">المسؤولون</span>
                      <div className="flex items-center gap-1.5">
                        {isTemplateTask && (
                          <RoleAssigneeCell
                            roleIds={rolesByTask.get(data.task.id) ?? []}
                            onChange={(roleIds) => setTaskRoles({ taskId: data.task.id, roleIds })}
                            align="left"
                            readOnly={!caps.edit}
                          />
                        )}
                        {caps.edit && (
                          <AssigneeCell
                            variant="button"
                            buttonClassName="flex items-center gap-1 rounded-full border border-dashed border-gray-300 px-2 py-0.5 text-xs text-gray-500 hover:border-gray-400 hover:text-gray-700 bg-white"
                            buttonContent={
                              <>
                                <Plus className="h-3 w-3" />
                                إضافة
                              </>
                            }
                            assigneeIds={data.assigneeIds}
                            employeesById={data.employeesById}
                            allEmployees={data.employees}
                            projectId={data.task.project_id}
                            onChange={(userIds) => setAssignees(userIds)}
                            align="left"
                          />
                        )}
                      </div>
                    </div>
                    {data.assigneeIds.length > 0 && (
                      <ul className="mt-2 space-y-1">
                        {data.assigneeIds.map((userId) => {
                          const person = data.employeesById.get(userId);
                          return (
                            <li
                              key={userId}
                              className="flex items-center gap-2 rounded-lg bg-white border border-gray-200/60 px-2.5 py-1 text-xs text-gray-700 shadow-2xs"
                            >
                              <span
                                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white"
                                style={{ background: colorFor(userId) }}
                              >
                                {person ? initials(person) : "?"}
                              </span>
                              <span className="truncate flex-1">
                                {person ? `${person.first_name} ${person.last_name ?? ""}` : "—"}
                              </span>
                              {person?.person_type === "contractor" && (
                                <span className="shrink-0 rounded bg-amber-100 px-1 text-[9px] font-medium text-amber-700">
                                  مقاول
                                </span>
                              )}
                              {caps.edit && (
                                <button
                                  onClick={() => setAssignees(data.assigneeIds.filter((id) => id !== userId))}
                                  title="إزالة"
                                  aria-label="إزالة"
                                  className="shrink-0 rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  <FieldRow label="تاريخ البدء">
                    <StartDateCell
                      startDate={data.task.start_date}
                      onChange={(date) => date && updateSchedule({ startDate: date })}
                      align="left"
                      readOnly={!caps.edit}
                      earliestStart={data.task.earliest_start}
                      lagDays={data.task.start_lag_days}
                      isSummary={data.task.is_summary}
                      onClearLag={() => updateSchedule({ lagDays: 0 })}
                    />
                  </FieldRow>
                  <FieldRow label="المدة">
                    <DurationCell
                      days={data.task.duration_days}
                      onChange={(days) => updateSchedule({ durationDays: days })}
                      readOnly={!caps.edit}
                      isSummary={data.task.is_summary}
                      size="md"
                    />
                  </FieldRow>
                  <FieldRow label="تاريخ الاستحقاق">
                    <DateCell
                      dueDate={data.task.due_date}
                      isOverdue={data.task.is_overdue}
                      statusCategory={data.statuses.find((s) => s.id === data.task.status_id)?.category}
                      completedAt={data.task.completed_at}
                      onChange={(date) => date && updateSchedule({ dueDate: date })}
                      align="left"
                      readOnly={!caps.edit}
                      minDate={data.task.start_date}
                      isSummary={data.task.is_summary}
                    />
                  </FieldRow>

                  <FieldRow label="تاريخ الانتهاء">
                    <div className="flex items-center gap-1.5 font-bold text-xs">
                      {data.task.due_date ? (
                        <span className="flex items-center gap-1.5 rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-emerald-800 shadow-2xs">
                          <Calendar className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                          <span>
                            {isTemplateTask
                              ? dayOffsetLabel(dateToDayOffset(data.task.due_date))
                              : data.task.due_date.slice(0, 10).replace(/-/g, "/")}
                          </span>
                        </span>
                      ) : (
                        <span className="text-gray-400 font-normal text-xs">—</span>
                      )}
                      {data.task.completed_at && (
                        <span className="text-[10px] text-emerald-700 bg-emerald-100/70 px-1.5 py-0.5 rounded font-medium">
                          اكتملت: {data.task.completed_at.slice(0, 10).replace(/-/g, "/")}
                        </span>
                      )}
                    </div>
                  </FieldRow>

                  <FieldRow label="الوزن من المشروع">
                    {taskWeight ? (
                      <div className="flex flex-col items-end gap-1">
                        <div className="flex items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded-md bg-purple-50 border border-purple-200 px-2 py-0.5 text-xs font-black text-purple-800 shadow-2xs">
                            <PieChart className="h-3 w-3 text-purple-600 shrink-0" />
                            <span>{taskWeight.percent}%</span>
                          </span>
                          <span className="text-[10px] text-gray-500 font-medium">
                            ({taskWeight.taskDays} من {taskWeight.totalDays} يوم)
                          </span>
                        </div>
                        {/* Progress Bar of Weight */}
                        <div className="w-24 h-1.5 bg-gray-200 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-purple-600 rounded-full"
                            style={{ width: `${Math.min(100, Math.max(2, Number(taskWeight.percent)))}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <span className="text-xs text-gray-400 font-normal">—</span>
                    )}
                  </FieldRow>
                  {data.task.earliest_start && !data.task.is_summary && (
                    <FieldRow label="انتظار قبل البدء">
                      <LagField
                        lagDays={data.task.start_lag_days}
                        readOnly={!caps.edit}
                        onChange={(lagDays) => updateSchedule({ lagDays })}
                      />
                    </FieldRow>
                  )}
                  {data.task.is_summary && (
                    <p className="text-[11px] text-gray-400 pt-1">
                      تواريخ هذه المهمة تُحسب من مهامها الفرعية
                      {data.task.duration_days ? ` (${workingDaysLabel(data.task.duration_days)})` : ""}.
                    </p>
                  )}

                  {!isExternal && data.customColumns.map((col) => (
                    <FieldRow key={col.boardColumnId} label={col.name_ar}>
                      <EditGuard disabled={!caps.edit}>
                        <CustomFieldCell
                          column={col}
                          value={data.customValues.get(col.fieldDefinitionId)}
                          employeesById={data.employeesById}
                          allEmployees={data.employees}
                          onChange={(value) => setCustomValue({ fieldDefinitionId: col.fieldDefinitionId, value })}
                          align="left"
                        />
                      </EditGuard>
                    </FieldRow>
                  ))}
                </div>

                {/* ─── Financial Agreement Link (Contractor & Milestone Payment) ─── */}
                <TaskAgreementLinkSection taskId={data.task.id} projectId={data.task.project_id} />

                {/* ─── Who is on it: the responsible engineer, the contractor ─── */}
                <div className="flex items-center gap-2 text-xs text-gray-600">
                  <SitePeopleTag taskId={data.task.id} boardId={data.task.board_id} />
                </div>


                <div className="pt-2 border-t border-gray-200">
                  <div className="text-xs font-semibold text-gray-600 mb-2">السجل المرتبط</div>
                  <EditGuard disabled={!caps.edit}>
                    <div className="space-y-1.5">
                      <LinkedRecordCard links={data.links} onRemove={removeLink} />
                      {caps.edit && (
                        <LinkRecordPicker
                          projectId={data.task.project_id}
                          onAdd={(input) => addLink({ recordType: input.recordType, recordId: input.recordId, linkMode: input.linkMode })}
                        />
                      )}
                    </div>
                  </EditGuard>
                </div>

                {!isExternal && caps.edit && (
                  <div className="pt-2 border-t border-gray-200">
                    <div className="text-xs font-semibold text-gray-600 mb-2">التكرار الدوري</div>
                    <RecurrenceSection taskId={data.task.id} boardId={data.breadcrumb.boardId} />
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      {data && (
        <ConfirmDialog
          open={confirmingDelete}
          onConfirm={() => void handleDelete()}
          onCancel={() => setConfirmingDelete(false)}
          title="حذف المهمة؟"
          message={`حذف «${data.task.title}»${
            data.subtasks.length ? ` و${data.subtasks.length} مهمة فرعية تحتها` : ""
          }؟ يمكن التراجع بـ Ctrl+Z.`}
          confirmLabel="حذف"
          confirmVariant="error"
          loading={deletingTask}
        />
      )}
      {data && copyingToZones && (
        <CopyToZonesDialog
          spaceId={data.breadcrumb.spaceId}
          sourceBoardId={data.breadcrumb.boardId}
          taskIds={[data.task.id]}
          label={data.task.title}
          onClose={() => setCopyingToZones(false)}
        />
      )}
    </div>
    </TemplateModeProvider>
  );
}

function Section({
  title,
  hidden,
  children,
}: {
  title: string;
  hidden?: boolean;
  children: React.ReactNode;
}) {
  if (hidden) return null;
  return (
    <div className="mt-4">
      {title && <div className="mb-1.5 text-xs font-semibold text-gray-500">{title}</div>}
      {children}
    </div>
  );
}
