import { useEffect, useState } from "react";
import { Check, ChevronDown, FolderKanban, HardHat, Loader2, Undo2 } from "lucide-react";
import { dueFromDays, localToday } from "../tasks/board/workingDays";
import {
  useMeetingReview,
  useReviewDates,
  useReviewDone,
  type MeetingReview as Review,
  type ReviewGroup,
  type ReviewProject,
  type ReviewTask,
  type ReviewWeek,
  WEEKDAYS,
} from "../../hooks/meetings/useMeetings";
import AttendanceList from "./AttendanceList";
import { daysLabel, dm, timeLabel } from "./summaryModel";

// Step 2 of a meeting, «مراجعة الفترة الماضية». Who came to the previous
// meeting and when; then per project: the workers of each week since it (what an earlier meeting asked for against what the engineers
// recorded) and the tasks: late, finished since the previous meeting, under
// way, and coming. New dates and «مكتملة» change the real task, and tasks
// linked to it move too, so dates are saved with a button, not on typing.

const errText = (e: unknown) => (e instanceof Error ? e.message : "تعذّر الحفظ");

const GROUPS: { key: ReviewGroup; label: string; dot: string }[] = [
  { key: "late", label: "متأخرة", dot: "bg-rose-500" },
  { key: "done", label: "اكتملت في هذه الفترة", dot: "bg-emerald-500" },
  { key: "running", label: "جارية", dot: "bg-blue-500" },
  { key: "upcoming", label: "قادمة", dot: "bg-slate-400" },
];

export default function MeetingReview({ meetingId, locked }: { meetingId: string; locked: boolean }) {
  const { data: review, isLoading, error } = useMeetingReview(meetingId);

  if (isLoading) return <div className="h-64 animate-pulse rounded-2xl bg-slate-100" />;
  if (error || !review) {
    return (
      <div className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">
        {error instanceof Error ? error.message : "تعذّر تحميل المراجعة"}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="text-sm text-slate-600">
        <span className="font-bold text-slate-800">الفترة:</span> منذ {dm(review.period_from)}
        {!locked && (
          <span className="text-xs text-slate-400"> · أي تعديل هنا يُطبَّق على المهمة نفسها وعلى المهام المرتبطة بها</span>
        )}
      </div>
      {review.last_meeting && <LastMeeting last={review.last_meeting} />}
      {review.projects.map((p) => (
        <ProjectReview key={p.id} meetingId={meetingId} project={p} locked={locked} />
      ))}
    </div>
  );
}

function LastMeeting({ last }: { last: NonNullable<Review["last_meeting"]> }) {
  const at = new Date(last.scheduled_at);
  return (
    <section className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-2xs">
      <h3 className="mb-3 flex flex-wrap items-baseline gap-x-2 text-base font-bold text-slate-900">
        الحضور في الاجتماع الماضي
        <span className="text-sm font-semibold text-slate-500">
          {WEEKDAYS[at.getDay()]} {at.getDate()}/{at.getMonth() + 1} الساعة {timeLabel(last.scheduled_at)} ·{" "}
          {last.attendees.filter((a) => a.present).length} من {last.attendees.length}
        </span>
      </h3>
      <AttendanceList attendees={last.attendees} />
    </section>
  );
}

function ProjectReview({
  meetingId,
  project,
  locked,
}: {
  meetingId: string;
  project: ReviewProject;
  locked: boolean;
}) {
  // what is coming is planned in the next step; here it stays folded
  const [showUpcoming, setShowUpcoming] = useState(false);
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-2xs">
      <header className="border-b border-slate-100 px-5 py-4">
        <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
          <FolderKanban className="h-4 w-4 text-primary" />
          {project.name}
        </h3>
      </header>
      <div className="space-y-5 px-5 py-4">
        <div className="space-y-3">
          {project.weeks.map((w) => (
            <WorkersReview key={w.week_start} week={w} engineers={project.engineers} />
          ))}
        </div>

        {project.tasks.length === 0 && <p className="text-sm text-slate-400">لا توجد مهام بتواريخ في هذه الفترة.</p>}

        {GROUPS.map(({ key, label, dot }) => {
          const tasks = project.tasks.filter((t) => t.group === key);
          if (tasks.length === 0) return null;
          const folded = key === "upcoming" && !showUpcoming;
          const title = (
            <>
              <span className={`h-2 w-2 rounded-full ${dot}`} />
              {label}
              <span className="rounded-full bg-slate-100 px-2 text-xs text-slate-500">{tasks.length}</span>
            </>
          );
          return (
            <div key={key}>
              {key === "upcoming" ? (
                <button
                  type="button"
                  aria-expanded={!folded}
                  onClick={() => setShowUpcoming((v) => !v)}
                  className="mb-1 flex items-center gap-2 text-sm font-bold text-slate-700 hover:text-primary"
                >
                  {title}
                  <ChevronDown className={`h-4 w-4 transition-transform ${folded ? "" : "rotate-180"}`} />
                </button>
              ) : (
                <h4 className="mb-1 flex items-center gap-2 text-sm font-bold text-slate-700">{title}</h4>
              )}
              {!folded && (
                <div className="divide-y divide-slate-100">
                  {tasks.map((t) => (
                    <TaskRow key={t.id} meetingId={meetingId} task={t} locked={locked} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

const DAY_NAMES = ["السبت", "الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس"];

function WorkersReview({ week, engineers }: { week: ReviewWeek; engineers: string | null }) {
  const { target, actual, days } = week;
  const short = target != null && actual < target;
  const running = localToday() <= week.week_end;
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/50 px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100">
          <HardHat className="h-5 w-5 text-amber-600" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold text-slate-900">
            عمال الأسبوع من السبت {dm(week.week_start)} إلى الخميس {dm(week.week_end)}
          </div>
          <div className="mt-0.5 text-xs text-slate-600">
            {engineers ? `المهندسون: ${engineers}` : "لا يوجد مهندس مسؤول عن تسجيل العمال في هذا المشروع"}
            {running && " · لم ينتهِ الأسبوع بعد"}
          </div>
        </div>
        <div className="flex items-center gap-6 text-center">
          {target != null && <Figure label="المطلوب" value={target} />}
          <Figure label="الفعلي" value={actual} />
          {target != null && (
            <Figure
              label="الفرق"
              value={short ? `ناقص ${target - actual}` : actual > target ? `زائد ${actual - target}` : "مكتمل"}
              note={target > 0 ? `${Math.round((actual / target) * 100)}%` : undefined}
              cls={short ? "text-rose-600" : "text-emerald-600"}
            />
          )}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-6 gap-2">
        {days.map((d, i) => (
          <div key={d.day} className="rounded-lg bg-white px-2 py-1.5 text-center">
            <div className="text-[11px] text-slate-500">{DAY_NAMES[i]}</div>
            <div className={`text-sm font-bold ${d.workers == null ? "text-slate-300" : "text-slate-800"}`}>
              {d.workers ?? "—"}
            </div>
          </div>
        ))}
      </div>
      {target == null && (
        <p className="mt-2 text-xs text-slate-500">لم يُحدَّد عدد مطلوب لهذا الأسبوع في اجتماع سابق.</p>
      )}
    </div>
  );
}

function Figure({ label, value, note, cls }: { label: string; value: string | number; note?: string; cls?: string }) {
  return (
    <div>
      <div className="text-[11px] font-semibold text-slate-500">{label}</div>
      <div className={`text-xl font-bold ${cls ?? "text-slate-900"}`}>
        {value}
        {note && <span className="mr-1.5 text-xs font-semibold">({note})</span>}
      </div>
    </div>
  );
}

const dateCls =
  "block h-9 w-36 rounded-lg border border-slate-200 bg-white px-2.5 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/10";

function TaskRow({ meetingId, task, locked }: { meetingId: string; task: ReviewTask; locked: boolean }) {
  const saveDates = useReviewDates(meetingId);
  const setDone = useReviewDone(meetingId);
  const [start, setStart] = useState(task.start_date);
  const [due, setDue] = useState(task.due_date);
  const [dueTouched, setDueTouched] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const reset = () => {
    setStart(task.start_date);
    setDue(task.due_date);
    setDueTouched(false);
  };
  useEffect(() => {
    setStart(task.start_date);
    setDue(task.due_date);
    setDueTouched(false);
  }, [task.start_date, task.due_date]);

  const finished = task.group === "done";
  const editable = !locked && !finished;
  const startChanged = start !== task.start_date;
  const dueChanged = dueTouched && due !== task.due_date;
  const dirty = startChanged || dueChanged;
  const busy = saveDates.isPending || setDone.isPending;
  const moved = task.old_due != null && (task.old_start !== task.start_date || task.old_due !== task.due_date);

  const save = async () => {
    setErr(null);
    setNote(null);
    if (!start || !due) return setErr("اختر التاريخ");
    if (due < start) return setErr("تاريخ النهاية قبل البداية");
    try {
      const n = await saveDates.mutateAsync({
        taskId: task.id,
        start: startChanged ? start : undefined,
        due: dueChanged ? due : undefined,
      });
      if (n > 0) setNote(`تغيّرت معها تواريخ مهام مرتبطة (${n})`);
    } catch (e) {
      setErr(errText(e));
    }
  };
  const mark = async (done: boolean) => {
    setErr(null);
    setNote(null);
    try {
      await setDone.mutateAsync({ taskId: task.id, done });
    } catch (e) {
      setErr(errText(e));
    }
  };

  return (
    <div className="py-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-[200px] flex-1">
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800">
            {task.title}
            {task.from_meeting && (
              <span className="rounded-full bg-primary-superLight/40 px-2 py-0.5 text-[11px] font-bold text-primary">
                من اجتماع سابق
              </span>
            )}
            {task.late_days > 0 && (
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                  finished ? "bg-amber-100 text-amber-700" : "bg-rose-100 text-rose-700"
                }`}
              >
                {finished ? "اكتملت متأخرة" : "متأخرة"} {daysLabel(task.late_days)}
              </span>
            )}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">
            {[task.parent ?? task.board, task.engineers ?? "بلا مهندس", task.contractors].filter(Boolean).join(" · ")}
          </div>
        </div>

        {editable ? (
          <div className="flex items-center gap-2">
            <input
              type="date"
              aria-label="البداية"
              title="البداية"
              value={start}
              onChange={(e) => {
                const v = e.target.value;
                setStart(v);
                // a new start keeps the days, so the end moves with it
                if (v && !dueTouched) setDue(v === task.start_date ? task.due_date : dueFromDays(v, task.duration_days));
              }}
              className={dateCls}
            />
            <span className="text-slate-400">←</span>
            <input
              type="date"
              aria-label="النهاية"
              title="النهاية"
              value={due}
              min={start || undefined}
              onChange={(e) => {
                setDue(e.target.value);
                setDueTouched(true);
              }}
              className={dateCls}
            />
          </div>
        ) : (
          <span className="text-sm text-slate-600">
            {dm(task.start_date)} ← {dm(task.due_date)}
          </span>
        )}

        <div className="flex w-40 items-center justify-end gap-2">
          {editable && dirty ? (
            <>
              <button
                onClick={save}
                disabled={busy}
                className="flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-bold text-white hover:opacity-90 disabled:opacity-60"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                حفظ
              </button>
              <button onClick={reset} disabled={busy} className="h-9 px-2 text-sm text-slate-500 hover:text-slate-800">
                تراجع
              </button>
            </>
          ) : editable && task.needs_approval ? (
            <span className="text-xs text-slate-500">تكتمل باعتماد دفعتها</span>
          ) : editable ? (
            <button
              onClick={() => mark(true)}
              disabled={busy}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-emerald-200 px-3 text-sm font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              مكتملة
            </button>
          ) : !locked && task.done_here ? (
            <button
              onClick={() => mark(false)}
              disabled={busy}
              className="flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm text-slate-500 hover:bg-slate-100 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
              إلغاء الإكمال
            </button>
          ) : null}
        </div>
      </div>
      {moved && !finished && task.old_start && task.old_due && (
        <p className="mt-1 text-xs text-slate-500">
          كانت: {dm(task.old_start)} ← {dm(task.old_due)}
        </p>
      )}
      {note && <p className="mt-1 text-xs text-blue-700">{note}</p>}
      {err && <p className="mt-1 text-xs text-rose-600">{err}</p>}
    </div>
  );
}
