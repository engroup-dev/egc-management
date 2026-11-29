import { Fragment, useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Building2,
  ChevronDown,
  HardHat,
  Minus,
  Search,
  TrendingDown,
  TrendingUp,
  UserX,
  Users,
} from "lucide-react";
import LoadingSpinner from "../../components/ui/LoadingSpinner";
import {
  type ProjectWorkersRow,
  useProjectWorkersMissing,
  useProjectWorkersReport,
  useWorkersMissesReport,
} from "../../hooks/tasks/useSiteWorkers";

// =====================================================================
// عمال المواقع — is the work keeping its pace? (2026-11-27)
// =====================================================================
// What the engineers write every day: per project, per contractor, one
// number (migration 20261126150000). The admin sees every project, an
// engineer the ones on his team (the server decides).
//   1. four numbers: today, the daily average this week vs last week,
//      worker-days in the period, projects not counted today
//   2. تحتاج انتباه — projects not counted today (with their engineers),
//      a contractor 30%+ down this week, days nobody came
//   3. two ways to read it:
//        حسب المشروع   a card per project: today's trades, then each
//                      contractor — bars, today, average, change,
//                      worker-days and his share of the project
//        حسب المقاول   a card per contractor: every project he works,
//                      how many he brought in each
//      Each row says the engineer who wrote it (the last one in the
//      period, migration 20261127130000). A row opens day by day.
// Fridays don't count. "This week" = the last 7 days, against the 7
// before them.
// =====================================================================

const DROP = 0.3;

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (s: string, n: number) => {
  const d = new Date(`${s}T12:00:00`);
  d.setDate(d.getDate() + n);
  return iso(d);
};
const dow = (s: string) => new Date(`${s}T12:00:00`).getDay();
const DAY = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const short = (s: string) => {
  const d = new Date(`${s}T12:00:00`);
  return `${d.getDate()}/${d.getMonth() + 1}`;
};
const norm = (s: string) => s.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
const workers = (n: number) => `${n} ${n === 1 ? "عامل" : "عمال"}`;

const RANGES = [
  { label: "آخر أسبوعين", days: 14 },
  { label: "آخر 4 أسابيع", days: 28 },
  { label: "آخر 3 شهور", days: 90 },
];

type View = "project" | "contractor";

/** One contractor in one project, day by day. */
type Line = {
  key: string;
  projectId: string;
  project: string;
  contractorId: string;
  contractor: string;
  trade: string | null;
  byDay: Map<string, number>;
  /** who wrote each day, and when */
  who: Map<string, { name: string | null; at: string | null }>;
};

/** A card: a project (its contractors) or a contractor (his projects). */
type Group = {
  key: string;
  name: string;
  sub: string | null;
  lines: Line[];
  byDay: Map<string, number>;
};

type Stats = { today: number | null; week: number | null; prev: number | null; zeros: number };

function avgOf(byDay: Map<string, number>, from: string, to: string) {
  let sum = 0;
  let n = 0;
  for (const [d, v] of byDay) {
    if (d >= from && d <= to) {
      sum += v;
      n++;
    }
  }
  return n ? sum / n : null;
}

function statsOf(byDay: Map<string, number>, today: string): Stats {
  const weekFrom = addDays(today, -6);
  let zeros = 0;
  for (const [d, v] of byDay) if (d >= weekFrom && v === 0) zeros++;
  return {
    today: byDay.get(today) ?? null,
    week: avgOf(byDay, weekFrom, today),
    prev: avgOf(byDay, addDays(today, -13), addDays(today, -7)),
    zeros,
  };
}

const changeOf = (s: Stats) => (s.week != null && s.prev != null && s.prev > 0 ? (s.week - s.prev) / s.prev : null);
const sumOver = (byDay: Map<string, number>, days: string[]) => days.reduce((a, d) => a + (byDay.get(d) ?? 0), 0);

function addTo(m: Map<string, number>, d: string, v: number) {
  m.set(d, (m.get(d) ?? 0) + v);
}

// ─── small pieces ─────────────────────────────────────────────────────

function Trend({ change, size = "sm" }: { change: number | null; size?: "sm" | "md" }) {
  if (change == null) return <span className="text-xs text-gray-300">—</span>;
  const pct = Math.round(change * 100);
  const cls = size === "md" ? "text-sm px-2 py-0.5" : "text-xs px-1.5 py-0.5";
  if (change <= -DROP)
    return (
      <span className={`inline-flex items-center gap-1 rounded-md bg-red-50 font-semibold text-red-700 ${cls}`}>
        <TrendingDown className="h-3.5 w-3.5" /> {pct}%
      </span>
    );
  if (change >= 0.1)
    return (
      <span className={`inline-flex items-center gap-1 rounded-md bg-emerald-50 font-semibold text-emerald-700 ${cls}`}>
        <TrendingUp className="h-3.5 w-3.5" /> +{pct}%
      </span>
    );
  return (
    <span className={`inline-flex items-center gap-1 rounded-md bg-gray-100 font-medium text-gray-600 ${cls}`}>
      <Minus className="h-3.5 w-3.5" /> {pct > 0 ? `+${pct}` : pct}%
    </span>
  );
}

/** Bars of the period: a day each (up to 4 weeks) or a week's average. */
function Spark({ byDay, buckets }: { byDay: Map<string, number>; buckets: { label: string; days: string[] }[] }) {
  const vals = buckets.map((b) => {
    const got = b.days.map((d) => byDay.get(d)).filter((v): v is number => v != null);
    return got.length ? got.reduce((a, c) => a + c, 0) / got.length : null;
  });
  const max = Math.max(1, ...vals.map((v) => v ?? 0));
  const H = 28;
  return (
    <div className="flex h-7 items-end gap-[2px]" dir="ltr">
      {vals.map((v, i) => {
        const tip = `${buckets[i].label}: ${v == null ? "ما تسجلش" : workers(Math.round(v * 10) / 10)}`;
        return (
          <div key={buckets[i].label} title={tip} className="flex h-full items-end px-[1px] hover:bg-gray-100">
            {v == null ? (
              <div className="h-[3px] w-[5px] rounded-full bg-gray-200" />
            ) : v === 0 ? (
              <div className="h-[3px] w-[5px] rounded-full bg-red-400" />
            ) : (
              <div
                className="w-[5px] rounded-t-[3px] bg-amber-500"
                style={{ height: `${Math.max(4, Math.round((v / max) * H))}px` }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function Kpi({
  icon: Icon,
  label,
  value,
  sub,
  tone = "default",
}: {
  icon: typeof Users;
  label: string;
  value: string;
  sub?: ReactNode;
  tone?: "default" | "warn";
}) {
  return (
    <div
      className={`rounded-xl border p-4 ${tone === "warn" ? "border-amber-200 bg-amber-50/60" : "border-gray-200 bg-white"}`}
    >
      <div className="flex items-center gap-2 text-xs font-medium text-gray-500">
        <Icon className={`h-4 w-4 ${tone === "warn" ? "text-amber-600" : "text-gray-400"}`} />
        {label}
      </div>
      <div className="mt-2 text-2xl font-bold text-gray-900">{value}</div>
      {sub && <div className="mt-1 text-xs text-gray-500">{sub}</div>}
    </div>
  );
}

function TodayCell({ v }: { v: number | null }) {
  if (v == null) return <span className="text-xs text-amber-600">ما تسجلش</span>;
  if (v === 0) return <span className="font-bold text-red-600">0</span>;
  return <span className="font-bold text-gray-900">{v}</span>;
}

/** The share of the card's worker-days: a thin bar and the percent. */
function Share({ part, whole }: { part: number; whole: number }) {
  const pct = whole > 0 ? Math.round((100 * part) / whole) : 0;
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-gray-100">
        <div className="h-full rounded-full bg-amber-500" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-9 text-xs text-gray-600">{pct}%</span>
    </div>
  );
}

// ─── the page ─────────────────────────────────────────────────────────

export default function SiteWorkersPage() {
  const today = iso(new Date());
  const [range, setRange] = useState(28);
  const [view, setView] = useState<View>("project");
  const [q, setQ] = useState("");
  const [project, setProject] = useState("");
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());

  // always at least two weeks back, for "this week vs last week"
  const from = addDays(today, -(Math.max(range, 14) - 1));
  const { data, isLoading, error } = useProjectWorkersReport(from, today);
  const { data: missing } = useProjectWorkersMissing();
  const [allMissing, setAllMissing] = useState(false);

  // working days of the shown period, oldest first
  const days = useMemo(() => {
    const out: string[] = [];
    for (let d = addDays(today, -(range - 1)); d <= today; d = addDays(d, 1)) if (dow(d) !== 5) out.push(d);
    return out;
  }, [today, range]);
  const buckets = useMemo(() => {
    if (range <= 28) return days.map((d) => ({ label: `${DAY[dow(d)]} ${short(d)}`, days: [d] }));
    const out: { label: string; days: string[] }[] = [];
    for (let i = 0; i < days.length; i += 6) {
      const chunk = days.slice(i, i + 6);
      out.push({ label: `أسبوع ${short(chunk[0])}`, days: chunk });
    }
    return out;
  }, [days, range]);

  // one line per project + contractor
  const allLines = useMemo(() => {
    const map = new Map<string, Line>();
    for (const r of (data ?? []) as ProjectWorkersRow[]) {
      const key = `${r.project_id}:${r.contractor_id}`;
      let l = map.get(key);
      if (!l) {
        l = {
          key,
          projectId: r.project_id,
          project: r.project_name ?? "بدون مشروع",
          contractorId: r.contractor_id,
          contractor: r.contractor_name,
          trade: r.trade,
          byDay: new Map(),
          who: new Map(),
        };
        map.set(key, l);
      }
      l.byDay.set(r.day, r.workers);
      l.who.set(r.day, { name: r.recorded_by, at: r.recorded_at ?? null });
    }
    return [...map.values()];
  }, [data]);

  const projects = useMemo(
    () =>
      [...new Map(allLines.map((l) => [l.projectId, l.project])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
    [allLines],
  );

  const lines = useMemo(() => {
    const needle = norm(q.trim());
    return allLines
      .filter((l) => !project || l.projectId === project)
      .filter((l) => !needle || norm(`${l.contractor} ${l.trade ?? ""} ${l.project}`).includes(needle));
  }, [allLines, project, q]);

  // the cards: by project (its contractors) or by contractor (his projects)
  const groups = useMemo(() => {
    const m = new Map<string, Group>();
    for (const l of lines) {
      const key = view === "project" ? l.projectId : l.contractorId;
      let g = m.get(key);
      if (!g) {
        g =
          view === "project"
            ? { key, name: l.project, sub: null, lines: [], byDay: new Map() }
            : { key, name: l.contractor, sub: l.trade, lines: [], byDay: new Map() };
        m.set(key, g);
      }
      g.lines.push(l);
      for (const [d, v] of l.byDay) addTo(g.byDay, d, v);
    }
    // most worker-days first, inside and out
    return [...m.values()]
      .map((g) => ({ ...g, lines: g.lines.sort((a, b) => sumOver(b.byDay, days) - sumOver(a.byDay, days)) }))
      .sort((a, b) => sumOver(b.byDay, days) - sumOver(a.byDay, days));
  }, [lines, view, days]);

  const totalByDay = useMemo(() => {
    const byDay = new Map<string, number>();
    for (const l of lines) for (const [d, v] of l.byDay) addTo(byDay, d, v);
    return byDay;
  }, [lines]);
  const total = statsOf(totalByDay, today);
  const periodSum = sumOver(totalByDay, days);
  const yesterday = (() => {
    let d = addDays(today, -1);
    if (dow(d) === 5) d = addDays(d, -1);
    return totalByDay.get(d) ?? null;
  })();

  // ── needs attention ──
  const missingRows = (missing ?? []).filter((m) => !project || m.project_id === project);
  const lineStats = lines.map((l) => ({ l, s: statsOf(l.byDay, today) }));
  const drops = lineStats
    .filter(({ s }) => {
      const c = changeOf(s);
      return c != null && c <= -DROP;
    })
    .sort((a, b) => (changeOf(a.s) ?? 0) - (changeOf(b.s) ?? 0));
  const zeroDays = lineStats.filter(({ s }) => s.zeros > 0).sort((a, b) => b.s.zeros - a.s.zeros);
  const attention = missingRows.length + drops.length + zeroDays.length;

  const toggleGroup = (key: string) =>
    setClosed((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  return (
    <div className="mx-auto max-w-[1400px] space-y-6 p-6" dir="rtl">
      {/* ── header + filters ── */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <HardHat className="h-6 w-6 text-amber-600" />
            <h1 className="text-xl font-bold text-gray-900">عمال المواقع</h1>
          </div>
          <p className="mt-1 text-sm text-gray-500">كل مقاول كم جايب عمال في كل مشروع — اللي يسجّلوه المهندسين كل يوم.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-gray-200 bg-white p-0.5">
            {RANGES.map((r) => (
              <button
                key={r.days}
                type="button"
                onClick={() => setRange(r.days)}
                className={`rounded-md px-3 py-1.5 text-sm transition ${
                  range === r.days ? "bg-gray-900 font-semibold text-white" : "text-gray-600 hover:bg-gray-50"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
          <select
            value={project}
            onChange={(e) => setProject(e.target.value)}
            className="h-9 rounded-lg border border-gray-200 bg-white px-3 text-sm"
          >
            <option value="">كل المشاريع</option>
            {projects.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <div className="relative">
            <Search className="absolute right-2.5 top-2.5 h-4 w-4 text-gray-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="مقاول ولا مهنة"
              className="h-9 w-52 rounded-lg border border-gray-200 bg-white pr-8 pl-3 text-sm"
            />
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-16">
          <LoadingSpinner />
        </div>
      ) : error ? (
        <p className="text-sm text-red-600">{(error as { message?: string }).message ?? "تعذر التحميل"}</p>
      ) : (
        <>
          {/* ── the four numbers ── */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi
              icon={Users}
              label="عمال اليوم"
              value={total.today == null ? "—" : String(total.today)}
              sub={yesterday != null ? `أمس: ${yesterday}` : "في كل المواقع"}
            />
            <Kpi
              icon={TrendingUp}
              label="المعدل اليومي — آخر 7 أيام"
              value={total.week == null ? "—" : total.week.toFixed(1)}
              sub={
                <span className="inline-flex items-center gap-1.5">
                  <Trend change={changeOf(total)} /> على الأسبوع اللي قبله
                </span>
              }
            />
            <Kpi icon={HardHat} label="أيام عمل في المدة" value={String(periodSum)} sub="عامل × يوم" />
            <Kpi
              icon={UserX}
              label="ما تسجلش اليوم"
              value={String(missingRows.length)}
              sub={missingRows.length ? "مشاريع ما تسجلش فيها حتى رقم" : "كل المشاريع متسجلة ✓"}
              tone={missingRows.length ? "warn" : "default"}
            />
          </div>

          {/* ── needs attention ── */}
          {attention > 0 && (
            <div className="rounded-xl border border-gray-200 bg-white">
              <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-3">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                <h2 className="text-sm font-bold text-gray-900">تحتاج انتباه</h2>
              </div>
              <div className="grid divide-y divide-gray-100 lg:grid-cols-3 lg:divide-x lg:divide-x-reverse lg:divide-y-0">
                <div className="p-4">
                  <div className="mb-2 text-xs font-semibold text-gray-500">ما تسجلش اليوم ({missingRows.length})</div>
                  {missingRows.length === 0 ? (
                    <p className="text-xs text-gray-400">ما فيش ✓</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {(allMissing ? missingRows : missingRows.slice(0, 6)).map((m) => (
                        <li key={m.project_id} className="rounded-lg bg-amber-50/60 px-3 py-1.5">
                          <div className="truncate text-sm font-medium text-gray-800">{m.project_name}</div>
                          <div className="truncate text-xs text-amber-800">{m.engineers ?? "ما فيش مهندس في الفريق"}</div>
                        </li>
                      ))}
                      {missingRows.length > 6 && (
                        <li>
                          <button
                            type="button"
                            onClick={() => setAllMissing((v) => !v)}
                            className="text-xs font-semibold text-amber-700 hover:underline"
                          >
                            {allMissing ? "أقل" : `كل المشاريع (${missingRows.length})`}
                          </button>
                        </li>
                      )}
                    </ul>
                  )}
                </div>

                <div className="p-4">
                  <div className="mb-2 text-xs font-semibold text-gray-500">
                    نقصوا {Math.round(DROP * 100)}% ولا أكثر هذا الأسبوع ({drops.length})
                  </div>
                  {drops.length === 0 ? (
                    <p className="text-xs text-gray-400">ما فيش ✓</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {drops.slice(0, 6).map(({ l, s }) => (
                        <li key={l.key} className="flex items-center gap-2 text-sm">
                          <span className="min-w-0 flex-1 truncate">
                            {l.contractor} <span className="text-xs text-gray-400">· {l.project}</span>
                          </span>
                          <span className="text-xs text-gray-500">
                            {s.prev?.toFixed(1)} ← {s.week?.toFixed(1)}
                          </span>
                          <Trend change={changeOf(s)} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="p-4">
                  <div className="mb-2 text-xs font-semibold text-gray-500">
                    أيام ما جاش فيها حد — آخر 7 أيام ({zeroDays.length})
                  </div>
                  {zeroDays.length === 0 ? (
                    <p className="text-xs text-gray-400">ما فيش ✓</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {zeroDays.slice(0, 6).map(({ l, s }) => (
                        <li key={l.key} className="flex items-center gap-2 text-sm">
                          <span className="min-w-0 flex-1 truncate">
                            {l.contractor} <span className="text-xs text-gray-400">· {l.project}</span>
                          </span>
                          <span className="rounded-md bg-red-50 px-1.5 text-xs font-semibold text-red-700">
                            {s.zeros === 1 ? "يوم" : `${s.zeros} أيام`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ── the 17:00 check: days each engineer didn't write the workers ── */}
          <MissesPanel />

          {/* ── by project / by contractor ── */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex rounded-lg border border-gray-200 bg-white p-0.5">
              {(
                [
                  { v: "project", label: "حسب المشروع", icon: Building2 },
                  { v: "contractor", label: "حسب المقاول", icon: HardHat },
                ] as const
              ).map(({ v, label, icon: Icon }) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => {
                    setView(v);
                    setOpenRow(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition ${
                    view === v ? "bg-amber-100 font-semibold text-amber-900" : "text-gray-600 hover:bg-gray-50"
                  }`}
                >
                  <Icon className="h-4 w-4" /> {label}
                </button>
              ))}
            </div>
            <span className="text-xs text-gray-500">
              {view === "project"
                ? `${groups.length} ${groups.length === 1 ? "مشروع" : "مشاريع"}`
                : `${groups.length} ${groups.length === 1 ? "مقاول" : "مقاولين"}`}
            </span>
          </div>

          {groups.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-300 bg-white p-10 text-center">
              <HardHat className="mx-auto h-8 w-8 text-gray-300" />
              <p className="mt-2 text-sm text-gray-500">ما تسجلش عمال في المدة هذي.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {groups.map((g) => (
                <GroupCard
                  key={`${view}:${g.key}`}
                  g={g}
                  view={view}
                  today={today}
                  days={days}
                  buckets={buckets}
                  open={!closed.has(`${view}:${g.key}`)}
                  onToggle={() => toggleGroup(`${view}:${g.key}`)}
                  openRow={openRow}
                  setOpenRow={setOpenRow}
                />
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4 text-xs text-gray-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-3 w-[5px] rounded-t-[3px] bg-amber-500" /> عدد العمال
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-[3px] w-[5px] rounded-full bg-red-400" /> ما جاش حد
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-[3px] w-[5px] rounded-full bg-gray-200" /> ما تسجلش
            </span>
            <span>· الجمعة مش محسوبة · اضغط على سطر تشوف أيامه</span>
          </div>
        </>
      )}
    </div>
  );
}

// ─── who wrote it ───────────────────────────────────────────────────

/** who wrote the line last, in the period */
// 2026-11-28: the 17:00 check writes, every working day, whether each
// engineer's projects all have a number. This month, most misses first.
// Shown to the admin (the function returns nothing to anyone else).
const WEEKDAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const shortDay = (d: string) => {
  const x = new Date(`${d}T00:00:00Z`);
  return `${WEEKDAYS[x.getUTCDay()]} ${x.getUTCDate()}/${x.getUTCMonth() + 1}`;
};

// Compact (2026-11-28): a grid of small chips, the 6 worst only; the rest
// behind "كل المهندسين". Hover a chip for the days.
const MISSES_SHOWN = 6;

function MissesPanel() {
  const { data } = useWorkersMissesReport();
  const [all, setAll] = useState(false);
  if (!data || data.length === 0) return null;
  const rows = data.filter((r) => r.missed > 0);
  const shown = all ? rows : rows.slice(0, MISSES_SHOWN);
  return (
    <div className="rounded-xl border border-gray-200 bg-white">
      <div className="flex items-center gap-2 px-4 py-3">
        <AlertTriangle className="h-4 w-4 text-red-600" />
        <h2 className="text-sm font-bold text-gray-900">ما سجّلوش العمال — هالشهر</h2>
        {rows.length > 0 && (
          <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
            {rows.length} من {data.length}
          </span>
        )}
        <span className="text-xs text-gray-400">· الفحص كل يوم الساعة 5 المساء</span>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 pb-3 text-xs text-gray-500">كل المهندسين سجّلوا كل يوم ✓</p>
      ) : (
        <div className="px-4 pb-3">
          <div className="grid grid-cols-2 gap-1.5 md:grid-cols-3">
            {shown.map((r) => (
              <div
                key={r.user_id}
                title={r.days.map(shortDay).join("، ")}
                className="flex items-center gap-2 rounded-lg bg-red-50/60 px-2.5 py-1.5"
              >
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-gray-800">{r.name ?? "—"}</span>
                <span className="shrink-0 text-xs font-bold text-red-700">
                  {r.missed === 1 ? "يوم" : r.missed === 2 ? "يومين" : `${r.missed} أيام`}
                </span>
              </div>
            ))}
          </div>
          {rows.length > MISSES_SHOWN && (
            <button
              type="button"
              onClick={() => setAll((v) => !v)}
              className="mt-2 text-xs font-semibold text-red-700 hover:underline"
            >
              {all ? "أقل" : `كل المهندسين (${rows.length})`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function lastWho(l: Line, days: string[]) {
  for (let i = days.length - 1; i >= 0; i--) {
    const w = l.who.get(days[i]);
    if (w?.name) return w.name;
  }
  return null;
}

// ─── a card ───────────────────────────────────────────────────────────

function GroupCard({
  g,
  view,
  today,
  days,
  buckets,
  open,
  onToggle,
  openRow,
  setOpenRow,
}: {
  g: Group;
  view: View;
  today: string;
  days: string[];
  buckets: { label: string; days: string[] }[];
  open: boolean;
  onToggle: () => void;
  openRow: string | null;
  setOpenRow: (k: string | null) => void;
}) {
  const gs = statsOf(g.byDay, today);
  const gSum = sumOver(g.byDay, days);

  // today, by trade (a project) — "حدادة 26 · نجارة 10"
  const tradesToday = useMemo(() => {
    if (view !== "project") return [];
    const m = new Map<string, number>();
    for (const l of g.lines) {
      const v = l.byDay.get(today);
      if (v != null && v > 0) m.set(l.trade ?? "بدون مهنة", (m.get(l.trade ?? "بدون مهنة") ?? 0) + v);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [g.lines, today, view]);

  const countLabel =
    view === "project"
      ? `${g.lines.length} ${g.lines.length === 1 ? "مقاول" : "مقاولين"}`
      : `${g.lines.length} ${g.lines.length === 1 ? "مشروع" : "مشاريع"}`;

  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-right hover:bg-gray-50"
      >
        <ChevronDown className={`h-4 w-4 text-gray-400 transition ${open ? "" : "-rotate-90"}`} />
        <div className="min-w-[180px] flex-1">
          <div className="font-bold text-gray-900">
            {g.name}
            {g.sub && <span className="mr-2 text-xs font-medium text-amber-700">{g.sub}</span>}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
            <span>{countLabel}</span>
            {tradesToday.map(([t, n]) => (
              <span key={t} className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">
                {t} {n}
              </span>
            ))}
          </div>
        </div>
        <Spark byDay={g.byDay} buckets={buckets} />
        <div className="text-center">
          <div className="text-[11px] text-gray-500">اليوم</div>
          <div className="font-bold text-gray-900">{gs.today ?? "—"}</div>
        </div>
        <div className="text-center">
          <div className="text-[11px] text-gray-500">معدل الأسبوع</div>
          <div className="font-bold text-gray-900">{gs.week?.toFixed(1) ?? "—"}</div>
        </div>
        <div className="text-center">
          <div className="text-[11px] text-gray-500">عامل × يوم</div>
          <div className="font-bold text-gray-900">{gSum}</div>
        </div>
        <Trend change={changeOf(gs)} size="md" />
      </button>

      {open && (
        <table className="w-full border-t border-gray-100 text-sm">
          <thead className="bg-gray-50 text-xs text-gray-500">
            <tr>
              <th className="px-4 py-2 text-right font-medium">{view === "project" ? "المقاول" : "المشروع"}</th>
              {view === "project" && <th className="px-3 py-2 text-right font-medium">المهنة</th>}
              <th className="px-3 py-2 text-right font-medium">المهندس</th>
              <th className="px-3 py-2 text-right font-medium">{buckets.length === days.length ? "يوم بيوم" : "أسبوع بأسبوع"}</th>
              <th className="px-3 py-2 text-center font-medium">اليوم</th>
              <th className="px-3 py-2 text-center font-medium">معدل الأسبوع</th>
              <th className="px-3 py-2 text-center font-medium">على اللي قبله</th>
              <th className="px-3 py-2 text-center font-medium">عامل × يوم</th>
              <th className="px-4 py-2 text-right font-medium">
                {view === "project" ? "نصيبه من المشروع" : "من شغله كامل"}
              </th>
            </tr>
          </thead>
          <tbody>
            {g.lines.map((l) => {
              const s = statsOf(l.byDay, today);
              const rowKey = `${view}:${l.key}`;
              const rowOpen = openRow === rowKey;
              const lSum = sumOver(l.byDay, days);
              return (
                <Fragment key={rowKey}>
                  <tr
                    onClick={() => setOpenRow(rowOpen ? null : rowKey)}
                    className={`cursor-pointer border-t border-gray-100 hover:bg-amber-50/40 ${rowOpen ? "bg-amber-50/40" : ""}`}
                  >
                    <td className="max-w-[260px] truncate px-4 py-2.5 font-medium text-gray-900">
                      {view === "project" ? l.contractor : l.project}
                    </td>
                    {view === "project" && (
                      <td className="px-3 py-2.5 whitespace-nowrap text-gray-600">{l.trade ?? "—"}</td>
                    )}
                    <td className="max-w-[160px] truncate px-3 py-2.5 text-gray-700">{lastWho(l, days) ?? "—"}</td>
                    <td className="px-3 py-2.5">
                      <Spark byDay={l.byDay} buckets={buckets} />
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <TodayCell v={s.today} />
                    </td>
                    <td className="px-3 py-2.5 text-center font-semibold text-gray-800">{s.week?.toFixed(1) ?? "—"}</td>
                    <td className="px-3 py-2.5 text-center">
                      <Trend change={changeOf(s)} />
                    </td>
                    <td className="px-3 py-2.5 text-center text-gray-700">{lSum}</td>
                    <td className="px-4 py-2.5">
                      <Share part={lSum} whole={gSum} />
                    </td>
                  </tr>
                  {rowOpen && (
                    <tr className="bg-amber-50/20">
                      <td colSpan={view === "project" ? 9 : 8} className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {[...days].reverse().map((d) => {
                            const v = l.byDay.get(d);
                            return (
                              <div
                                key={d}
                                title={l.who.get(d)?.name ? `سجّلها ${l.who.get(d)?.name}` : undefined}
                                className={`w-[64px] rounded-md border px-1 py-1 text-center ${
                                  v == null
                                    ? "border-gray-100 bg-white text-gray-300"
                                    : v === 0
                                      ? "border-red-100 bg-red-50 text-red-700"
                                      : "border-gray-200 bg-white text-gray-900"
                                }`}
                              >
                                <div className="text-[10px] text-gray-500">
                                  {d === today ? "اليوم" : DAY[dow(d)]} {short(d)}
                                </div>
                                <div className="text-sm font-bold">{v ?? "—"}</div>
                              </div>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
