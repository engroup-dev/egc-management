import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, Clock, FolderKanban, Plus, Repeat, Users, X } from "lucide-react";
import MeetingFormDialog from "../../../components/meetings/MeetingFormDialog";
import { projectsListQueryOptions } from "../../../hooks/useProjects";
import {
  STATUS_LABEL,
  WEEKDAYS,
  describeRecurrence,
  useMeetingList,
  type MeetingListItem,
} from "../../../hooks/meetings/useMeetings";
import { timeLabel } from "../../../components/meetings/summaryModel";

// «الاجتماعات»: one card per meeting (a series), not one per date. The card
// shows the projects, the time, how often it repeats and when the next one is;
// opening it goes to that next meeting, where attendance and edits live.
// With ?project=<id>
// (the project page's «الاجتماعات» button) only that project's meetings,
// and a new meeting starts with that project in it.

const pad = (n: number) => String(n).padStart(2, "0");
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function dayLabel(d: Date): string {
  const today = new Date();
  const t = dayKey(today);
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const k = dayKey(d);
  const date = `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
  if (k === t) return `اليوم · ${date}`;
  if (k === dayKey(tomorrow)) return `غداً · ${date}`;
  return `${WEEKDAYS[d.getDay()]} · ${date}`;
}

export default function MeetingsPage() {
  const [params, setParams] = useSearchParams();
  const projectId = params.get("project");
  const navigate = useNavigate();
  const { data: meetings = [], isLoading, error } = useMeetingList(projectId);
  const { data: projects = [] } = useQuery(projectsListQueryOptions());
  const [creating, setCreating] = useState(false);
  const [showPast, setShowPast] = useState(false);

  const projectName = projectId ? projects.find((p) => p.id === projectId)?.name : null;

  // One entry per series: its live or next meeting; a series with nothing
  // left to come (stopped, or a one-off already held) goes to «السابقة».
  // Coming dates that were cancelled ride along, so they can be opened and
  // brought back.
  const { upcoming, past } = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const isComing = (m: MeetingListItem) =>
      m.status === "started" ||
      (m.status === "scheduled" && new Date(m.scheduled_at) >= startOfToday);
    const bySeries = new Map<string, MeetingListItem[]>();
    for (const m of meetings) {
      const list = bySeries.get(m.series_id) ?? [];
      list.push(m);
      bySeries.set(m.series_id, list);
    }
    const up: SeriesEntry[] = [];
    const old: SeriesEntry[] = [];
    for (const list of bySeries.values()) {
      list.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
      const next = list.find((m) => m.status === "started") ?? list.find(isComing);
      const cancelled = list.filter(
        (m) => m.status === "cancelled" && new Date(m.scheduled_at) >= startOfToday,
      );
      if (next) up.push({ m: next, cancelled });
      else old.push({ m: list[list.length - 1], cancelled: [] });
    }
    up.sort((a, b) => a.m.scheduled_at.localeCompare(b.m.scheduled_at));
    old.sort((a, b) => b.m.scheduled_at.localeCompare(a.m.scheduled_at));
    return { upcoming: up, past: old };
  }, [meetings]);

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8" dir="rtl">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-gray-900">
            <CalendarClock className="h-5 w-5 text-primary" />
            الاجتماعات
          </h1>
          <p className="mt-1 text-xs text-gray-500">
            اجتماعات متابعة المشاريع: الحضور، مراجعة الفترة الماضية، والتخطيط للأسبوع القادم
          </p>
          {projectId && (
            <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-primary-superLight/60 py-1 pl-1.5 pr-3 text-xs font-semibold text-primary">
              مشروع: {projectName ?? "…"}
              <button
                onClick={() => setParams({})}
                className="rounded-full p-0.5 hover:bg-white/70"
                title="كل الاجتماعات"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
        </div>
        <button
          onClick={() => setCreating(true)}
          className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-white shadow-xs hover:opacity-90"
        >
          <Plus className="h-4 w-4" />
          {projectId ? "اجتماع لهذا المشروع" : "اجتماع جديد"}
        </button>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-xl bg-slate-100" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">
          {error instanceof Error ? error.message : "تعذّر تحميل الاجتماعات"}
        </div>
      ) : (
        <>
          <Section title="القادمة" count={upcoming.length}>
            {upcoming.length === 0 ? (
              <Empty onCreate={() => setCreating(true)} />
            ) : (
              upcoming.map((e) => <MeetingCard key={e.m.series_id} entry={e} />)
            )}
          </Section>

          {past.length > 0 && (
            <div className="mt-8">
              <button
                onClick={() => setShowPast((v) => !v)}
                className="mb-3 text-sm font-bold text-slate-500 hover:text-slate-800"
              >
                {showPast ? "إخفاء" : "عرض"} الاجتماعات السابقة ({past.length})
              </button>
              {showPast && <Grid>{past.map((e) => <MeetingCard key={e.m.series_id} entry={e} past />)}</Grid>}
            </div>
          )}
        </>
      )}

      {creating && (
        <MeetingFormDialog
          mode={{ kind: "create", projectId }}
          onClose={() => setCreating(false)}
          onCreated={(id) => id && navigate(`/tasks/meetings/${id}`)}
        />
      )}
    </div>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-700">
        {title}
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">{count}</span>
      </div>
      <Grid>{children}</Grid>
    </div>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{children}</div>;
}

type SeriesEntry = { m: MeetingListItem; cancelled: MeetingListItem[] };

function MeetingCard({ entry, past = false }: { entry: SeriesEntry; past?: boolean }) {
  const { m, cancelled } = entry;
  const navigate = useNavigate();
  const open = (id: string) => navigate(`/tasks/meetings/${id}`);
  const at = new Date(m.scheduled_at);
  const live = m.status === "started";
  const time = timeLabel(m.scheduled_at);
  return (
    <div
      role="link"
      tabIndex={0}
      onClick={() => open(m.id)}
      onKeyDown={(e) => e.key === "Enter" && open(m.id)}
      className={`flex cursor-pointer flex-col rounded-2xl border bg-white p-5 shadow-2xs transition-colors hover:border-primary/40 hover:bg-primary-superLight/10 ${
        live ? "border-blue-300" : "border-slate-200"
      } ${past ? "opacity-70" : ""}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="line-clamp-2 text-base font-bold text-slate-900">{m.title}</span>
        {live && (
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_LABEL.started.cls}`}>
            {STATUS_LABEL.started.label}
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {m.projects.length ? (
          m.projects.map((p) => (
            <span
              key={p.id}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary-superLight/60 px-2.5 py-1 text-sm font-bold text-primary"
            >
              <FolderKanban className="h-3.5 w-3.5 shrink-0" />
              {p.name}
            </span>
          ))
        ) : (
          <span className="text-xs text-slate-400">بدون مشروع</span>
        )}
      </div>
      <div className="mt-3 flex items-center gap-1.5 text-xs text-slate-600">
        <Repeat className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        {describeRecurrence(m)} · الساعة {time}
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-600">
        <Users className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        {m.people} مدعوون
      </div>

      <div className="mt-4 flex items-center gap-1.5 border-t border-slate-100 pt-3 text-sm">
        <Clock className="h-4 w-4 shrink-0 text-primary" />
        <span className="text-slate-500">{live ? "يجري الآن" : past ? "آخر موعد" : "الموعد القادم"}</span>
        <span className="font-bold text-slate-800">{dayLabel(at)}</span>
      </div>

      {cancelled.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-slate-400">ملغى:</span>
          {cancelled.map((c) => {
            const d = new Date(c.scheduled_at);
            return (
              <button
                key={c.id}
                onClick={(e) => {
                  e.stopPropagation();
                  open(c.id);
                }}
                title="افتح هذا الموعد لإرجاعه"
                className="rounded-full bg-rose-50 px-2 py-0.5 font-semibold text-rose-600 line-through hover:bg-rose-100"
              >
                {d.getDate()}/{d.getMonth() + 1}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Empty({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
      <p className="text-sm text-slate-500">لا توجد اجتماعات قادمة.</p>
      <button onClick={onCreate} className="mt-3 text-sm font-bold text-primary hover:underline">
        أنشئ اجتماعاً
      </button>
    </div>
  );
}
