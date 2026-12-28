import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, ChevronLeft, Plus, Repeat, Users, X } from "lucide-react";
import MeetingFormDialog from "../../../components/meetings/MeetingFormDialog";
import { projectsListQueryOptions } from "../../../hooks/useProjects";
import {
  STATUS_LABEL,
  WEEKDAYS,
  describeRecurrence,
  useMeetingList,
  type MeetingListItem,
} from "../../../hooks/meetings/useMeetings";

// «الاجتماعات»: the coming meetings and the past ones. With ?project=<id>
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

  const { upcoming, past } = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const up: MeetingListItem[] = [];
    const old: MeetingListItem[] = [];
    for (const m of meetings) {
      const live = m.status === "started";
      if (live || (new Date(m.scheduled_at) >= startOfToday && m.status !== "done")) up.push(m);
      else old.push(m);
    }
    return { upcoming: up, past: old.reverse() };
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
              upcoming.map((m) => <Row key={m.id} m={m} />)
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
              {showPast && <div className="space-y-2">{past.map((m) => <Row key={m.id} m={m} />)}</div>}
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
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function Row({ m }: { m: MeetingListItem }) {
  const at = new Date(m.scheduled_at);
  const st = STATUS_LABEL[m.status];
  return (
    <Link
      to={`/tasks/meetings/${m.id}`}
      className={`flex items-center gap-4 rounded-xl border bg-white px-4 py-3 shadow-2xs transition-colors hover:border-primary/40 hover:bg-primary-superLight/10 ${
        m.status === "started" ? "border-blue-300" : "border-slate-200"
      } ${m.status === "cancelled" ? "opacity-60" : ""}`}
    >
      <div className="w-36 shrink-0">
        <div className="text-sm font-bold text-slate-800">{dayLabel(at)}</div>
        <div className="text-xs text-slate-500">
          الساعة {pad(at.getHours())}:{pad(at.getMinutes())}
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-bold text-slate-900">{m.title}</span>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${st.cls}`}>{st.label}</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
          <span className="flex items-center gap-1">
            <Repeat className="h-3 w-3" />
            {describeRecurrence(m)}
          </span>
          <span className="flex items-center gap-1">
            <Users className="h-3 w-3" />
            {m.status === "done" || m.status === "started" ? `${m.present} من ${m.people} حضروا` : `${m.people} مدعوون`}
          </span>
          <span className="truncate">{m.projects.map((p) => p.name).join("، ")}</span>
        </div>
      </div>
      <ChevronLeft className="h-4 w-4 shrink-0 text-slate-300" />
    </Link>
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
