import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, Loader2, X } from "lucide-react";
import PeoplePicker, { personKey, type PickedPerson } from "./PeoplePicker";
import ProjectsPicker from "./ProjectsPicker";
import {
  WEEKDAYS,
  describeRecurrence,
  useCreateSeries,
  useMeetingPeople,
  useUpdateMeeting,
  useUpdateSeries,
  type MeetingDetail,
  type MeetingFreq,
} from "../../hooks/meetings/useMeetings";
import { clockLabel } from "./summaryModel";
import { roleLabel } from "../../utils/roles";

// Three uses of one form:
//   create — a new meeting "process" (from «الاجتماعات», or a project's page)
//   series — change it from now on (the series and its untouched meetings)
//   one    — change this meeting only (its time, people, projects)

type Mode =
  | { kind: "create"; projectId?: string | null }
  | { kind: "series"; meeting: MeetingDetail }
  | { kind: "one"; meeting: MeetingDetail };

type Repeat = "once" | "weekly" | "biweekly" | "monthly";

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dowOf = (date: string) => new Date(`${date}T00:00:00`).getDay();

function picked(m: MeetingDetail): PickedPerson[] {
  return m.attendees.map((a) => {
    const ref =
      a.kind === "user"
        ? { user_id: a.user_id as string }
        : a.kind === "contractor"
          ? { contractor_id: a.contractor_id as string }
          : { other_name: a.name };
    return { key: personKey(ref), ref, name: a.name, sub: a.kind === "contractor" ? "مقاول" : a.kind === "other" ? "أخرى" : null };
  });
}

export default function MeetingFormDialog({
  mode,
  onClose,
  onCreated,
}: {
  mode: Mode;
  onClose: () => void;
  onCreated?: (firstMeetingId: string | null) => void;
}) {
  const m = mode.kind === "create" ? null : mode.meeting;
  const at = m ? new Date(m.scheduled_at) : null;

  const [title, setTitle] = useState(m?.title ?? "");
  const [people, setPeople] = useState<PickedPerson[]>(m ? picked(m) : []);
  const [projects, setProjects] = useState<string[]>(
    m ? m.projects.map((p) => p.id) : mode.kind === "create" && mode.projectId ? [mode.projectId] : [],
  );
  const [date, setDate] = useState(
    mode.kind === "one" && at ? ymd(at) : m ? (m.starts_on < ymd(new Date()) ? ymd(new Date()) : m.starts_on) : ymd(new Date()),
  );
  const [time, setTime] = useState(mode.kind === "one" && at ? hm(at) : (m?.start_time ?? "10:00"));
  const [repeat, setRepeat] = useState<Repeat>(
    !m ? "weekly" : m.freq === "once" ? "once" : m.freq === "monthly" ? "monthly" : m.interval_weeks === 2 ? "biweekly" : "weekly",
  );
  const [weekday, setWeekday] = useState<number>(m?.weekday ?? dowOf(date));
  const [monthWeek, setMonthWeek] = useState<number>(m?.month_week ?? 1);
  const [error, setError] = useState<string | null>(null);

  // Choosing a project brings everyone registered on it (its team and its
  // contractors); they can then be removed or others added by hand.
  const { data: everyone = [] } = useMeetingPeople();
  const members = useMemo(() => {
    const n = new Map<string, number>();
    for (const p of everyone) for (const id of p.project_ids ?? []) n.set(id, (n.get(id) ?? 0) + 1);
    return n;
  }, [everyone]);
  // Choosing a project brings its people; unticking it takes away the ones
  // it brought, except those still on another chosen project. People added
  // by hand are never taken away. The list may arrive after the click, so
  // this waits for it. A meeting being edited keeps the people it has.
  const membersOf = (id: string): PickedPerson[] =>
    everyone
      .filter((p) => (p.project_ids ?? []).includes(id))
      .map((p) => {
        const ref = p.kind === "user" ? { user_id: p.id } : { contractor_id: p.id };
        return { key: personKey(ref), ref, name: p.name, sub: roleLabel(p.role) };
      });
  // project id -> the people keys it added
  const brought = useRef<Map<string, Set<string>>>(
    new Map(mode.kind === "create" ? [] : projects.map((id) => [id, new Set<string>()])),
  );
  const loaded = everyone.some((p) => p.project_ids !== undefined);
  useEffect(() => {
    const gone = [...brought.current.keys()].filter((id) => !projects.includes(id));
    const fresh = loaded ? projects.filter((id) => !brought.current.has(id)) : [];
    if (!gone.length && !fresh.length) return;

    let next = people;
    if (gone.length) {
      const drop = new Set<string>();
      for (const id of gone) brought.current.get(id)?.forEach((k) => drop.add(k));
      gone.forEach((id) => brought.current.delete(id));
      // still wanted by a project that stays
      for (const set of brought.current.values()) set.forEach((k) => drop.delete(k));
      next = next.filter((p) => !drop.has(p.key));
    }
    // people already there and not brought by a project were added by hand
    const byHand = new Set(next.map((p) => p.key));
    for (const set of brought.current.values()) set.forEach((k) => byHand.delete(k));
    for (const id of fresh) {
      const have = new Set(next.map((p) => p.key));
      const members = membersOf(id);
      brought.current.set(id, new Set(members.map((m) => m.key).filter((k) => !byHand.has(k))));
      const extra = members.filter((m) => !have.has(m.key));
      if (extra.length) next = [...next, ...extra];
    }
    if (next !== people) setPeople(next);
  }, [projects, loaded]);

  const create = useCreateSeries();
  const updateSeries = useUpdateSeries();
  const updateOne = useUpdateMeeting();
  const saving = create.isPending || updateSeries.isPending || updateOne.isPending;

  const freq: MeetingFreq = repeat === "once" ? "once" : repeat === "monthly" ? "monthly" : "weekly";
  const interval = repeat === "biweekly" ? 2 : 1;

  const heading =
    mode.kind === "create" ? "اجتماع جديد" : mode.kind === "series" ? "تعديل التكرار من الآن فصاعداً" : "تعديل هذا الموعد فقط";

  const submit = async () => {
    setError(null);
    if (mode.kind !== "one" && !title.trim()) return setError("اكتب عنوان الاجتماع");
    if (people.length === 0) return setError("اختر من سيحضر الاجتماع");
    if (projects.length === 0) return setError("اختر مشروعاً واحداً على الأقل");
    try {
      if (mode.kind === "one") {
        await updateOne.mutateAsync({
          id: mode.meeting.id,
          patch: {
            scheduled_at: new Date(`${date}T${time}:00`).toISOString(),
            projects,
            people: people.map((p) => p.ref),
          },
        });
        onClose();
        return;
      }
      const body = {
        title: title.trim(),
        freq,
        interval_weeks: interval,
        weekday: freq === "once" ? null : weekday,
        month_week: freq === "monthly" ? monthWeek : null,
        start_time: time,
        starts_on: date,
        projects,
        people: people.map((p) => p.ref),
      };
      if (mode.kind === "series") {
        await updateSeries.mutateAsync({ seriesId: mode.meeting.series_id, patch: body });
        onClose();
        return;
      }
      const first = await create.mutateAsync({
        ...body,
        project_id: mode.projectId ?? null,
      });
      onCreated?.(first);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذّر الحفظ");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" dir="rtl" onClick={onClose}>
      <div
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-gray-100 px-6 py-4">
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <CalendarClock className="h-5 w-5 text-primary" />
            {heading}
          </h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-8 py-6">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
          {/* right: what and who */}
          <div className="space-y-6">
          {mode.kind !== "one" && (
            <Field label="عنوان الاجتماع">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثال: الاجتماع الأسبوعي للمهندسين"
                className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/10"
              />
            </Field>
          )}

          <Field label="الحاضرون" hint="قدام كل شخص عدد مشاريعه">
            <PeoplePicker value={people} onChange={setPeople} />
          </Field>
          </div>

          {/* left: which projects, and when */}
          <div className="space-y-6">

          <Field label="المشاريع التي ستُناقش">
            <ProjectsPicker value={projects} onChange={setProjects} members={members} />
          </Field>

          <div className="grid grid-cols-2 gap-4">
            <Field label={mode.kind === "one" ? "التاريخ" : repeat === "once" ? "التاريخ" : "يبدأ من"}>
              <input
                type="date"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  if (e.target.value) setWeekday(dowOf(e.target.value));
                }}
                className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-primary"
              />
            </Field>
            <Field label="الساعة">
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-primary"
              />
            </Field>
          </div>

          {mode.kind !== "one" && (
            <Field label="التكرار">
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["once", "مرة واحدة"],
                    ["weekly", "كل أسبوع"],
                    ["biweekly", "كل أسبوعين"],
                    ["monthly", "مرة في الشهر"],
                  ] as [Repeat, string][]
                ).map(([r, label]) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRepeat(r)}
                    className={`rounded-lg border px-3.5 py-1.5 text-sm font-semibold ${
                      repeat === r
                        ? "border-primary bg-primary text-white"
                        : "border-gray-200 bg-white text-slate-600 hover:bg-gray-50"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {repeat !== "once" && (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-600">
                  {repeat === "monthly" && (
                    <select
                      value={monthWeek}
                      onChange={(e) => setMonthWeek(Number(e.target.value))}
                      className="rounded-lg border border-gray-200 px-2 py-1.5"
                    >
                      <option value={1}>الأول</option>
                      <option value={2}>الثاني</option>
                      <option value={3}>الثالث</option>
                      <option value={4}>الرابع</option>
                      <option value={5}>الأخير</option>
                    </select>
                  )}
                  <span>يوم</span>
                  <select
                    value={weekday}
                    onChange={(e) => setWeekday(Number(e.target.value))}
                    className="rounded-lg border border-gray-200 px-2 py-1.5"
                  >
                    {WEEKDAYS.map((d, i) => (
                      <option key={d} value={i}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <span className="text-xs text-slate-400">
                    ({describeRecurrence({ freq, interval_weeks: interval, weekday, month_week: monthWeek })} الساعة {time ? clockLabel(time) : "—"})
                  </span>
                </div>
              )}
            </Field>
          )}

          {mode.kind === "series" && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              يُطبّق التعديل على المواعيد القادمة. المواعيد السابقة والمواعيد التي عُدّلت وحدها تبقى كما هي.
            </p>
          )}

          </div>
          </div>

          {error && <p className="mt-5 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-gray-100 px-6 py-4">
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-gray-100">
            إلغاء
          </button>
          <button
            onClick={submit}
            disabled={saving}
            className="flex items-center gap-2 rounded-lg bg-primary px-5 py-2 text-sm font-bold text-white hover:opacity-90 disabled:opacity-60"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {mode.kind === "create" ? "إنشاء الاجتماع" : "حفظ"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline gap-2">
        <label className="text-sm font-bold text-slate-800">{label}</label>
        {hint && <span className="text-xs text-slate-400">{hint}</span>}
      </div>
      {children}
    </div>
  );
}
