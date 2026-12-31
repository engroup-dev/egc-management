import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  HardHat,
  ListChecks,
  Pencil,
  Play,
  Repeat,
  RotateCcw,
  Square,
  User,
  UserCheck,
  UserPlus,
  XCircle,
} from "lucide-react";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import MeetingFormDialog from "../../../components/meetings/MeetingFormDialog";
import PeoplePicker from "../../../components/meetings/PeoplePicker";
import MeetingPlanning from "../../../components/meetings/MeetingPlanning";
import MeetingReview from "../../../components/meetings/MeetingReview";
import MeetingSummary from "../../../components/meetings/MeetingSummary";
import { LATE_GRACE_MIN, minutesLabel, timeLabel } from "../../../components/meetings/summaryModel";
import {
  STATUS_LABEL,
  WEEKDAYS,
  describeRecurrence,
  useAddAttendee,
  useCancelMeeting,
  useRestoreMeeting,
  useFinishMeeting,
  useMeeting,
  useSetAttendance,
  useStartMeeting,
  useStopSeries,
  type MeetingAttendee,
  type MeetingDetail,
} from "../../../hooks/meetings/useMeetings";

// One meeting. Part 1: the header (when, how it recurs, the projects),
// changing it (this one / from now on / cancel / stop repeating), starting
// it, and the attendance: a toggle per person that stamps the arrival time.
// Step 2 reviews the last period (MeetingReview), step 3 plans the coming
// week (MeetingPlanning), step 4 is the summary with its PDF (MeetingSummary).

const pad = (n: number) => String(n).padStart(2, "0");
const hm = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const STEPS = [
  { n: 1, label: "الحضور", icon: UserCheck },
  { n: 2, label: "مراجعة الفترة الماضية", icon: ListChecks },
  { n: 3, label: "التخطيط للأسبوع القادم", icon: ClipboardList },
  { n: 4, label: "الملخص", icon: CheckCircle2 },
];

type Confirm = "cancel" | "stop" | "finish" | null;

export default function MeetingRunPage() {
  const { meetingId } = useParams<{ meetingId: string }>();
  const { data: m, isLoading, error } = useMeeting(meetingId);
  const start = useStartMeeting();
  const finish = useFinishMeeting();
  const cancel = useCancelMeeting();
  const restore = useRestoreMeeting();
  const stop = useStopSeries();
  const [editing, setEditing] = useState<"one" | "series" | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [step, setStep] = useState(1);

  if (isLoading) {
    return (
      <div className="space-y-3 p-8">
        <div className="h-20 animate-pulse rounded-2xl bg-slate-100" />
        <div className="h-64 animate-pulse rounded-2xl bg-slate-100" />
      </div>
    );
  }
  if (error || !m) {
    return (
      <div className="p-8 text-sm text-rose-600">
        {error instanceof Error ? error.message : "الاجتماع غير موجود"}
      </div>
    );
  }

  const at = new Date(m.scheduled_at);
  const st = STATUS_LABEL[m.status];
  const open = m.status === "scheduled" || m.status === "started";
  const run = async (p: Promise<unknown>) => {
    setActionError(null);
    try {
      await p;
      return true;
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "تعذّر تنفيذ العملية");
      return false;
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-slate-50/60" dir="rtl">
      {/* Header */}
      <div className="border-b border-slate-200 bg-white px-6 py-5 lg:px-8">
        <Link to="/tasks/meetings" className="mb-3 inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-primary">
          <ArrowRight className="h-3.5 w-3.5" />
          الاجتماعات
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-xl font-bold text-slate-900">{m.title}</h1>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${st.cls}`}>{st.label}</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
              <span className="flex items-center gap-1.5">
                <CalendarClock className="h-4 w-4 text-slate-400" />
                {WEEKDAYS[at.getDay()]} {at.getDate()}/{at.getMonth() + 1}/{at.getFullYear()} — الساعة {timeLabel(m.scheduled_at)}
              </span>
              <span className="flex items-center gap-1.5">
                <Repeat className="h-4 w-4 text-slate-400" />
                {describeRecurrence(m)}
              </span>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {m.projects.map((p) => (
                <Link
                  key={p.id}
                  to={`/tasks/meetings?project=${p.id}`}
                  className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-primary/40 hover:text-primary"
                >
                  {p.name}
                </Link>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {m.status === "scheduled" && (
              <>
                <HeaderButton icon={Pencil} label="تعديل هذا الموعد" onClick={() => setEditing("one")} />
                {m.freq !== "once" && (
                  <HeaderButton icon={Repeat} label="تعديل التكرار" onClick={() => setEditing("series")} />
                )}
                <HeaderButton icon={XCircle} label="إلغاء هذا الموعد" onClick={() => setConfirm("cancel")} tone="danger" />
                {m.freq !== "once" && (
                  <HeaderButton icon={Square} label="إيقاف التكرار" onClick={() => setConfirm("stop")} tone="danger" />
                )}
                <button
                  onClick={() => run(start.mutateAsync(m.id))}
                  disabled={start.isPending}
                  className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white hover:opacity-90 disabled:opacity-60"
                >
                  <Play className="h-4 w-4" />
                  بدء الاجتماع
                </button>
              </>
            )}
            {m.status === "started" && (
              <button
                onClick={() => setConfirm("finish")}
                className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700"
              >
                <CheckCircle2 className="h-4 w-4" />
                إنهاء الاجتماع
              </button>
            )}
            {m.status === "cancelled" && (
              <button
                onClick={() => run(restore.mutateAsync(m.id))}
                disabled={restore.isPending}
                className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white hover:opacity-90 disabled:opacity-60"
              >
                <RotateCcw className="h-4 w-4" />
                إرجاع الاجتماع
              </button>
            )}
          </div>
        </div>
        {actionError && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{actionError}</p>}
      </div>

      {/* Steps */}
      <div className="px-6 py-5 lg:px-8">
        <div className="mb-5 flex flex-wrap gap-2">
          {STEPS.map(({ n, label, icon: Icon }) => {
            const on = step === n;
            return (
              <button
                key={n}
                type="button"
                onClick={() => setStep(n)}
                className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-bold ${
                  on
                    ? "border-primary bg-white text-primary shadow-2xs"
                    : "border-slate-200 bg-white text-slate-600 hover:border-primary/40 hover:text-primary"
                }`}
              >
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${
                    on ? "bg-primary text-white" : "bg-slate-200 text-slate-500"
                  }`}
                >
                  {n}
                </span>
                <Icon className="h-4 w-4" />
                {label}
              </button>
            );
          })}
        </div>

        {step === 1 && <Attendance meeting={m} open={open} />}
        {step === 2 && <MeetingReview meetingId={m.id} locked={!open} />}
        {step === 3 && <MeetingPlanning meetingId={m.id} locked={!open} />}
        {step === 4 && <MeetingSummary meeting={m} />}
      </div>

      {editing && (
        <MeetingFormDialog mode={{ kind: editing, meeting: m }} onClose={() => setEditing(null)} />
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={
          confirm === "cancel" ? "إلغاء هذا الموعد؟" : confirm === "stop" ? "إيقاف تكرار الاجتماع؟" : "إنهاء الاجتماع؟"
        }
        message={
          confirm === "cancel"
            ? "يُلغى هذا الموعد فقط، وتبقى المواعيد القادمة كما هي."
            : confirm === "stop"
              ? "لن تُنشأ مواعيد جديدة لهذا الاجتماع، وتُحذف المواعيد القادمة التي لم تبدأ."
              : "يُغلق الاجتماع، وتُضاف مهام التخطيط إلى المشاريع وتُسند إلى المهندسين. لا يمكن تعديل الحضور أو المراجعة أو التخطيط بعد ذلك."
        }
        confirmLabel={confirm === "finish" ? "إنهاء" : "تأكيد"}
        confirmVariant={confirm === "finish" ? "success" : "error"}
        loading={cancel.isPending || stop.isPending || finish.isPending}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          const c = confirm;
          setConfirm(null);
          if (c === "cancel") await run(cancel.mutateAsync(m.id));
          if (c === "stop") await run(stop.mutateAsync(m.series_id));
          if (c === "finish" && (await run(finish.mutateAsync(m.id)))) setStep(4);
        }}
      />
    </div>
  );
}

function HeaderButton({
  icon: Icon,
  label,
  onClick,
  tone,
}: {
  icon: typeof Pencil;
  label: string;
  onClick: () => void;
  tone?: "danger";
}) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-semibold ${
        tone === "danger"
          ? "border-rose-200 bg-white text-rose-600 hover:bg-rose-50"
          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
      }`}
    >
      <Icon className="h-4 w-4" />
      {label}
    </button>
  );
}

// ---------------------------------------------------------------------
// Step 1: attendance
// ---------------------------------------------------------------------

function Attendance({ meeting: m, open }: { meeting: MeetingDetail; open: boolean }) {
  const setAttendance = useSetAttendance(m.id);
  const addAttendee = useAddAttendee();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canMark = m.status === "started";

  const present = m.attendees.filter((a) => a.present).length;
  const onTime = m.attendees.filter((a) => a.present && (a.late_min ?? 0) <= LATE_GRACE_MIN).length;

  const mark = (a: MeetingAttendee, patch: { present: boolean; arrived_at?: string; excused?: boolean }) => {
    setError(null);
    setAttendance.mutate(
      { attendeeId: a.id, ...patch },
      { onError: (e) => setError(e instanceof Error ? e.message : "تعذّر تسجيل الحضور") },
    );
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
        <div className="flex items-center gap-3">
          <h2 className="text-base font-bold text-slate-900">الحضور</h2>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-600">
            {present} من {m.attendees.length}
          </span>
          {present > 0 && (
            <span className="text-xs text-slate-500">
              في الموعد: {onTime} · متأخر: {present - onTime}
            </span>
          )}
        </div>
        {open && (
          <button
            onClick={() => setAdding((v) => !v)}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-primary hover:bg-primary-superLight/30"
          >
            <UserPlus className="h-4 w-4" />
            إضافة شخص
          </button>
        )}
      </div>

      {!canMark && m.status === "scheduled" && (
        <p className="border-b border-slate-100 bg-amber-50/60 px-5 py-2.5 text-xs text-amber-800">
          اضغط «بدء الاجتماع» لتسجيل الحضور. يُسجّل وقت وصول كل شخص لحظة تفعيله.
        </p>
      )}

      {adding && (
        <div className="border-b border-slate-100 bg-slate-50/60 px-5 py-3">
          <PeoplePicker
            value={[]}
            onChange={(next) => {
              const p = next[next.length - 1];
              if (!p) return;
              setError(null);
              addAttendee.mutate(
                { meetingId: m.id, person: p.ref },
                {
                  onSuccess: () => setAdding(false),
                  onError: (e) => setError(e instanceof Error ? e.message : "تعذّرت الإضافة"),
                },
              );
            }}
          />
        </div>
      )}

      {error && <p className="bg-rose-50 px-5 py-2 text-sm text-rose-700">{error}</p>}

      <div className="divide-y divide-slate-100">
        {m.attendees.map((a) => (
          <AttendeeRow key={a.id} a={a} meeting={m} canMark={canMark} onMark={(p) => mark(a, p)} />
        ))}
      </div>
    </div>
  );
}

function AttendeeRow({
  a,
  meeting: m,
  canMark,
  onMark,
}: {
  a: MeetingAttendee;
  meeting: MeetingDetail;
  canMark: boolean;
  onMark: (p: { present: boolean; arrived_at?: string; excused?: boolean }) => void;
}) {
  const late = a.late_min ?? 0;
  return (
    <div className={`flex items-center gap-4 px-5 py-3 ${a.present ? "bg-emerald-50/30" : ""}`}>
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100">
        {a.kind === "contractor" ? (
          <HardHat className="h-4 w-4 text-amber-500" />
        ) : (
          <User className="h-4 w-4 text-slate-400" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-bold text-slate-800">{a.name}</div>
        <div className="text-xs text-slate-400">
          {a.kind === "contractor" ? "مقاول" : a.kind === "other" ? "أخرى" : "موظف"}
        </div>
      </div>

      {a.present && a.arrived_at ? (
        <div className="flex items-center gap-2">
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
              late <= LATE_GRACE_MIN ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
            }`}
          >
            {late <= LATE_GRACE_MIN ? "في الموعد" : `متأخر ${minutesLabel(late)}`}
          </span>
          <input
            type="time"
            value={hm(a.arrived_at)}
            disabled={!canMark}
            onChange={(e) => {
              if (!e.target.value) return;
              const d = new Date(m.scheduled_at);
              const [h, min] = e.target.value.split(":").map(Number);
              d.setHours(h, min, 0, 0);
              onMark({ present: true, arrived_at: d.toISOString() });
            }}
            className="rounded-lg border border-slate-200 px-2 py-1 text-sm disabled:bg-slate-50"
            title="وقت الوصول (يمكن تعديله)"
          />
        </div>
      ) : (
        !a.present &&
        m.status !== "scheduled" && (
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-500">
            <input
              type="checkbox"
              checked={a.excused}
              disabled={!canMark}
              onChange={(e) => onMark({ present: false, excused: e.target.checked })}
              className="h-3.5 w-3.5"
            />
            معذور
          </label>
        )
      )}

      <button
        role="switch"
        aria-checked={a.present}
        disabled={!canMark}
        onClick={() => onMark({ present: !a.present })}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
          a.present ? "bg-emerald-500" : "bg-slate-300"
        }`}
        title={a.present ? "حاضر" : "تسجيل الحضور"}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
            a.present ? "right-0.5" : "right-[22px]"
          }`}
        />
      </button>
    </div>
  );
}
