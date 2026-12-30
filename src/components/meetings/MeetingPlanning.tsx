import { useEffect, useMemo, useState } from "react";
import ContractorPicker from "./ContractorPicker";
import { daysFromDue, dueFromDays } from "../tasks/board/workingDays";
import { CheckCircle2, FolderKanban, HardHat, Loader2, Plus, Trash2 } from "lucide-react";
import {
  useDeletePlanTask,
  useMeetingPlan,
  useSavePlanTask,
  useSetPlanWorkers,
  type MeetingPlan,
  type PlanProject,
  type PlanTask,
  type PlanTaskInput,
} from "../../hooks/meetings/useMeetings";

// Step 3 of a meeting, «التخطيط للأسبوع القادم». Per project: the tasks for
// the coming week, each given to one engineer of the project team, and the
// week's workers total (Saturday→Thursday). The tasks stay a draft in the
// meeting; finishing it makes them real and puts them in each engineer's app.
// The end date is worked out from the start and the working days (Friday
// off), as the task schedule does; changing it changes the days.

const dm = (ymd: string) => {
  const [, m, d] = ymd.split("-");
  return `${Number(d)}/${Number(m)}`;
};

const errText = (e: unknown) => (e instanceof Error ? e.message : "تعذّر الحفظ");

export default function MeetingPlanning({ meetingId, locked }: { meetingId: string; locked: boolean }) {
  const { data: plan, isLoading, error } = useMeetingPlan(meetingId);

  if (isLoading) return <div className="h-64 animate-pulse rounded-2xl bg-slate-100" />;
  if (error || !plan) {
    return (
      <div className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">
        {error instanceof Error ? error.message : "تعذّر تحميل التخطيط"}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <span className="font-bold text-slate-800">الأسبوع القادم:</span>
        السبت {dm(plan.week_start)} ← الخميس {dm(plan.week_end)}
        {!locked && (
          <span className="text-xs text-slate-400">
            · تبقى المهام مسودة حتى إنهاء الاجتماع، ثم تُضاف إلى المشروع وتظهر للمهندس في التطبيق
          </span>
        )}
      </div>

      {plan.projects.map((p) => (
        <ProjectPlan key={p.id} meetingId={meetingId} plan={plan} project={p} locked={locked} />
      ))}
    </div>
  );
}

function ProjectPlan({
  meetingId,
  plan,
  project,
  locked,
}: {
  meetingId: string;
  plan: MeetingPlan;
  project: PlanProject;
  locked: boolean;
}) {
  const noEngineers = project.engineers.length === 0;
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-2xs">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
          <FolderKanban className="h-4 w-4 text-primary" />
          {project.name}
        </h3>
      </header>

      <div className="px-5 py-4">
        <WorkersTarget meetingId={meetingId} plan={plan} project={project} locked={locked} />

        {noEngineers && !locked && (
          <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            لا يوجد مهندسون في فريق هذا المشروع. أضف المهندس إلى فريق المشروع أولاً ليمكن إسناد المهام إليه.
          </p>
        )}
        {project.boards.length === 0 && !locked && (
          <p className="mb-3 text-xs text-slate-400">
            لا توجد لوحات في هذا المشروع؛ عند إنهاء الاجتماع تُنشأ لوحة «مهام الاجتماعات» وتُضاف إليها المهام.
          </p>
        )}

        {project.tasks.length > 0 && (
          <div className="mb-3 overflow-x-auto">
            <table className="w-full min-w-[1000px] text-sm">
              <thead>
                <tr className="text-right text-xs text-slate-400">
                  <th className="pb-2 font-semibold">المهمة</th>
                  <th className="pb-2 font-semibold">المهندس</th>
                  <th className="pb-2 font-semibold">المقاول</th>
                  <th className="pb-2 font-semibold">البداية</th>
                  <th className="pb-2 font-semibold">المدة (أيام)</th>
                  <th className="pb-2 font-semibold">النهاية</th>
                  {project.boards.length > 0 && <th className="pb-2 font-semibold">اللوحة</th>}
                  <th className="w-10 pb-2" />
                </tr>
              </thead>
              <tbody>
                {project.tasks.map((t) => (
                  <TaskRow key={t.id} meetingId={meetingId} project={project} task={t} locked={locked} />
                ))}
              </tbody>
            </table>
          </div>
        )}

        {project.tasks.length === 0 && locked && <p className="text-sm text-slate-400">لم تُخطَّط مهام لهذا المشروع.</p>}

        {!locked && !noEngineers && <NewTask meetingId={meetingId} plan={plan} project={project} />}
      </div>
    </section>
  );
}

function WorkersTarget({
  meetingId,
  plan,
  project,
  locked,
}: {
  meetingId: string;
  plan: MeetingPlan;
  project: PlanProject;
  locked: boolean;
}) {
  const set = useSetPlanWorkers(meetingId);
  const [value, setValue] = useState(project.workers?.toString() ?? "");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setValue(project.workers?.toString() ?? ""), [project.workers]);

  const save = async () => {
    const v = value.trim();
    const n = v === "" ? null : Number(v);
    if (n !== null && (!Number.isInteger(n) || n < 0)) return setErr("رقم غير صالح");
    if (n === project.workers) return;
    setErr(null);
    try {
      await set.mutateAsync({ projectId: project.id, workers: n });
    } catch (e) {
      setErr(errText(e));
    }
  };

  const missing = project.workers == null;
  return (
    <div
      className={`mb-4 flex flex-wrap items-center gap-4 rounded-xl border px-4 py-3.5 ${
        missing && !locked ? "border-amber-300 bg-amber-50" : "border-amber-200 bg-amber-50/50"
      }`}
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100">
        <HardHat className="h-5 w-5 text-amber-600" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-bold text-slate-900">العمال المطلوبون للأسبوع القادم</div>
        <div className="mt-0.5 text-xs text-slate-600">
          مجموع العمال من السبت {dm(plan.week_start)} إلى الخميس {dm(plan.week_end)}، ويُحاسَب عليه كل مهندس في
          المشروع
        </div>
      </div>
      <div className="flex items-center gap-2">
        {locked ? (
          <span className="text-2xl font-bold text-slate-900">{project.workers ?? "—"}</span>
        ) : (
          <input
            type="number"
            min={0}
            inputMode="numeric"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            placeholder="0"
            className="h-11 w-28 rounded-lg border border-amber-300 bg-white px-2 text-center text-xl font-bold text-slate-900 outline-none placeholder:text-slate-300 focus:border-amber-500 focus:ring-2 focus:ring-amber-200"
          />
        )}
        <span className="text-sm font-semibold text-slate-600">عامل</span>
        {set.isPending && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
      </div>
      {err && <p className="w-full text-xs text-rose-600">{err}</p>}
    </div>
  );
}

const inputCls =
  "block h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-0 text-sm leading-9 outline-none focus:border-primary focus:ring-2 focus:ring-primary/10";

/** A saved draft row; every change saves at once. */
function TaskRow({
  meetingId,
  project,
  task,
  locked,
}: {
  meetingId: string;
  project: PlanProject;
  task: PlanTask;
  locked: boolean;
}) {
  const save = useSavePlanTask(meetingId);
  const del = useDeletePlanTask(meetingId);
  const [title, setTitle] = useState(task.title);
  const [days, setDays] = useState(String(task.duration_days));
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setTitle(task.title), [task.title]);
  useEffect(() => setDays(String(task.duration_days)), [task.duration_days]);

  const base: PlanTaskInput = {
    id: task.id,
    project_id: project.id,
    title: task.title,
    engineer_id: task.engineer_id,
    board_id: task.board_id,
    contractor_id: task.contractor_id,
    start_date: task.start_date,
    duration_days: task.duration_days,
  };
  const put = async (patch: Partial<PlanTaskInput>) => {
    setErr(null);
    try {
      await save.mutateAsync({ ...base, ...patch });
    } catch (e) {
      setErr(errText(e));
    }
  };

  if (locked) {
    const board = project.boards.find((b) => b.id === task.board_id);
    return (
      <tr className="border-t border-slate-100">
        <td className="py-2.5 font-semibold text-slate-800">
          <span className="flex items-center gap-1.5">
            {task.task_id && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />}
            {task.title}
          </span>
        </td>
        <td className="py-2.5 text-slate-600">{task.engineer_name}</td>
        <td className="py-2.5 text-slate-600">{task.contractor_name ?? "—"}</td>
        <td className="py-2.5 text-slate-600">{dm(task.start_date)}</td>
        <td className="py-2.5 text-slate-600">{task.duration_days}</td>
        <td className="py-2.5 text-slate-600">{dm(dueFromDays(task.start_date, task.duration_days))}</td>
        {project.boards.length > 0 && <td className="py-2.5 text-slate-500">{board?.name ?? "—"}</td>}
        <td />
      </tr>
    );
  }

  return (
    <tr className="border-t border-slate-100 align-top">
      <td className="py-2 pl-2">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() && title.trim() !== task.title && put({ title: title.trim() })}
          className={inputCls}
        />
        {err && <p className="mt-1 text-xs text-rose-600">{err}</p>}
        <CannotTake project={project} engineerId={task.engineer_id} />
      </td>
      <td className="py-2 pl-2">
        <select value={task.engineer_id} onChange={(e) => put({ engineer_id: e.target.value })} className={inputCls}>
          {project.engineers.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </td>
      <td className="py-2 pl-2">
        <ContractorSelect
          project={project}
          value={task.contractor_id}
          onChange={(v) => put({ contractor_id: v })}
        />
      </td>
      <td className="py-2 pl-2">
        <input
          type="date"
          value={task.start_date}
          onChange={(e) => e.target.value && put({ start_date: e.target.value })}
          className={inputCls}
        />
      </td>
      <td className="w-24 py-2 pl-2">
        <input
          type="number"
          min={1}
          value={days}
          onChange={(e) => setDays(e.target.value)}
          onBlur={() => {
            const n = Number(days);
            if (Number.isInteger(n) && n >= 1 && n !== task.duration_days) put({ duration_days: n });
          }}
          className={`${inputCls} text-center`}
        />
      </td>
      <td className="w-40 py-2 pl-2">
        <input
          type="date"
          min={task.start_date}
          value={dueFromDays(task.start_date, task.duration_days)}
          onChange={(e) => {
            const v = e.target.value;
            if (!v || v < task.start_date) return;
            const n = daysFromDue(task.start_date, v);
            if (n !== task.duration_days) put({ duration_days: n });
          }}
          className={inputCls}
        />
      </td>
      {project.boards.length > 0 && (
        <td className="py-2 pl-2">
          <select
            value={task.board_id ?? ""}
            onChange={(e) => put({ board_id: e.target.value || null })}
            className={inputCls}
          >
            {!task.board_id && <option value="">أول لوحة</option>}
            {project.boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </td>
      )}
      <td className="py-2 text-center">
        <button
          onClick={() => del.mutate(task.id)}
          disabled={del.isPending}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
          title="حذف"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </td>
    </tr>
  );
}

/** The add row: name, engineer, start (the Saturday), days, board. */
function NewTask({ meetingId, plan, project }: { meetingId: string; plan: MeetingPlan; project: PlanProject }) {
  const save = useSavePlanTask(meetingId);
  const blank = () => ({
    title: "",
    engineer_id: project.engineers.length === 1 ? project.engineers[0].id : "",
    start_date: plan.week_start,
    days: "1",
    board_id: (project.boards[0]?.id ?? null) as string | null,
    contractor_id: null as string | null,
  });
  const [f, setF] = useState(blank);
  const [err, setErr] = useState<string | null>(null);

  const add = async () => {
    if (!f.title.trim()) return setErr("اكتب اسم المهمة");
    if (!f.engineer_id) return setErr("اختر المهندس");
    const n = Number(f.days);
    if (!Number.isInteger(n) || n < 1) return setErr("المدة يوم واحد على الأقل");
    setErr(null);
    try {
      await save.mutateAsync({
        project_id: project.id,
        title: f.title.trim(),
        engineer_id: f.engineer_id,
        board_id: f.board_id,
        contractor_id: f.contractor_id,
        start_date: f.start_date,
        duration_days: n,
      });
      setF({ ...blank(), engineer_id: f.engineer_id, board_id: f.board_id });
    } catch (e) {
      setErr(errText(e));
    }
  };

  const withBoard = project.boards.length > 1;
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-3">
      <div
        className="grid items-end gap-2"
        style={{
          gridTemplateColumns: withBoard
            ? "minmax(180px,2fr) minmax(140px,1fr) minmax(140px,1fr) 145px 70px 145px minmax(120px,1fr) auto"
            : "minmax(180px,2fr) minmax(140px,1fr) minmax(140px,1fr) 145px 70px 145px auto",
        }}
      >
        <Cell label="المهمة">
          <input
            value={f.title}
            onChange={(e) => setF({ ...f, title: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && add()}
            placeholder="مهمة جديدة..."
            className={inputCls}
          />
        </Cell>
        <Cell label="المهندس">
          <select
            value={f.engineer_id}
            onChange={(e) => setF({ ...f, engineer_id: e.target.value })}
            className={inputCls}
          >
            <option value="">اختر...</option>
            {project.engineers.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </Cell>
        <Cell label="المقاول (اختياري)">
          <ContractorSelect
            project={project}
            value={f.contractor_id}
            onChange={(v) => setF({ ...f, contractor_id: v })}
          />
        </Cell>
        <Cell label="البداية">
          <input
            type="date"
            value={f.start_date}
            onChange={(e) => setF({ ...f, start_date: e.target.value })}
            className={inputCls}
          />
        </Cell>
        <Cell label="الأيام">
          <input
            type="number"
            min={1}
            value={f.days}
            onChange={(e) => setF({ ...f, days: e.target.value })}
            className={`${inputCls} text-center`}
          />
        </Cell>
        <Cell label="النهاية">
          <input
            type="date"
            min={f.start_date}
            value={dueFromDays(f.start_date, Number(f.days) >= 1 ? Number(f.days) : 1)}
            onChange={(e) => {
              const v = e.target.value;
              if (v && v >= f.start_date) setF({ ...f, days: String(daysFromDue(f.start_date, v)) });
            }}
            className={inputCls}
          />
        </Cell>
        {withBoard && (
          <Cell label="اللوحة">
            <select
              value={f.board_id ?? ""}
              onChange={(e) => setF({ ...f, board_id: e.target.value || null })}
              className={inputCls}
            >
              {project.boards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Cell>
        )}
        <button
          onClick={add}
          disabled={save.isPending}
          className="flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-sm font-bold text-white hover:opacity-90 disabled:opacity-60"
        >
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          إضافة
        </button>
      </div>
      {err && <p className="mt-2 text-xs text-rose-600">{err}</p>}
      <CannotTake project={project} engineerId={f.engineer_id} />
    </div>
  );
}

/** The chosen person has no manage_project_tasks on the project (or is an admin). */
function CannotTake({ project, engineerId }: { project: PlanProject; engineerId: string }) {
  const who = project.engineers.find((e) => e.id === engineerId);
  if (!who || who.can_take !== false) return null;
  return (
    <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
      {who.admin
        ? `${who.name} مدير، والمدير لا يُسجَّل مسؤولاً عن المهمة في تطبيق الهاتف. اختر مهندساً من الفريق.`
        : `لن يكون ${who.name} مسؤولاً عن المهمة في تطبيق الهاتف. فعّل له «إضافة مهمة جديدة» في هذا المشروع من «صلاحيات تطبيق الهاتف»، أو اختر مهندساً آخر.`}
    </p>
  );
}

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block h-4 truncate text-[11px] font-semibold leading-4 text-slate-400">{label}</span>
      {children}
    </label>
  );
}

/** Optional: none means the engineer puts a contractor on it from the app. */
function ContractorSelect({
  project,
  value,
  onChange,
}: {
  project: PlanProject;
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  const ids = useMemo(() => project.contractors.map((c) => c.id), [project.contractors]);
  return <ContractorPicker value={value} onChange={onChange} projectContractorIds={ids} />;
}
