import { ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Adjustment, EngineerDetail, TaskPointsRow } from "../../hooks/performance/usePerformance";
import { Card, CardHeader, Pill } from "./PerfUi";

// =====================================================================
// "وين ضاعت النقاط" (2026-12-01) — on the engineer's page, under the
// numbers: one line per part (registering, finishing, workers, the
// admin's points): got, possible, lost. The biggest loss is marked.
// A line opens its detail: the weeks, the late tasks by name, the days
// with no workers and which projects, the admin's points with reasons.
// Needs migration 20261201130000_engineer_points_breakdown.sql (before
// it runs, the weeks and days lists are just missing).
// =====================================================================

type Key = "reg" | "fin" | "wk" | "adj";

const dm = (s: string | null | undefined) => (s ? s.slice(0, 10).split("-").reverse().slice(0, 2).join("/") : "");
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0");

export default function PointsBreakdown({ d, adjustments }: { d: EngineerDetail; adjustments: Adjustment[] }) {
  const [open, setOpen] = useState<Key | null>(null);
  const rl = d.points_rules;

  const regGot = Number(d.registered_points ?? 0);
  const regMax = Number(d.registered_target ?? 0) * Number(rl?.reg_task ?? 1);
  const wkGot = Number(d.workers_points ?? 0);
  const wkMax = Number(rl?.workers_day ?? 0) * (Number(d.workers_days ?? 0) + Number(d.workers_missed_days ?? 0));
  const finGot = Number(d.earned_work) - regGot - wkGot;
  const finMax = Number(rl?.done_on_time ?? 0) * Number(d.tasks ?? 0);
  const adj = Number(d.adjust_points ?? 0);

  const lines: { key: Key; label: string; got: number; max: number | null; sub: string }[] = [
    {
      key: "reg",
      label: "تسجيل المهام",
      got: regGot,
      max: regMax,
      sub: d.site_recorder === false ? "ما عليهش هدف تسجيل" : `سجّل ${d.registered ?? 0} من ${d.registered_target ?? 0} مطلوبة`,
    },
    {
      key: "fin",
      label: "تكميل المهام",
      got: finGot,
      max: finMax,
      sub: `${d.on_time ?? 0} في وقتها · ${d.late_done ?? 0} متأخرة · ${d.overdue_open ?? 0} فات وقتها`,
    },
    {
      key: "wk",
      label: "عدد العمال",
      got: wkGot,
      max: wkMax,
      sub: `${d.workers_days ?? 0} يوم سجّل · ${d.workers_missed_days ?? 0} يوم ما سجّلش`,
    },
    { key: "adj", label: "تعديل الإدارة", got: adj, max: null, sub: "زيد ونقّص النقاط بيد الأدمن" },
  ];
  const lostOf = (l: (typeof lines)[number]) => (l.max === null ? (l.got < 0 ? -l.got : 0) : Math.max(0, l.max - l.got));
  const worst = lines.reduce<(typeof lines)[number] | null>((w, l) => (lostOf(l) > (w ? lostOf(w) : 0) ? l : w), null);

  return (
    <Card>
      <CardHeader title="وين ضاعت النقاط" hint="اضغط على أي سطر يتفتح تفصيله" />
      <div className="grid grid-cols-[1fr_4.5rem_4.5rem_4.5rem_1.5rem] items-center gap-2 border-b border-gray-100 bg-gray-50/70 px-4 py-2 text-[11px] font-semibold text-gray-500">
        <span>الجزء</span>
        <span className="text-center">جاب</span>
        <span className="text-center">الممكن</span>
        <span className="text-center">ضاع</span>
        <span />
      </div>
      <ul className="divide-y divide-gray-100">
        {lines.map((l) => {
          const lost = lostOf(l);
          const isOpen = open === l.key;
          return (
            <li key={l.key}>
              <button
                className={`grid w-full grid-cols-[1fr_4.5rem_4.5rem_4.5rem_1.5rem] items-center gap-2 px-4 py-3 text-right text-sm hover:bg-gray-50 ${isOpen ? "bg-gray-50" : ""}`}
                onClick={() => setOpen(isOpen ? null : l.key)}
              >
                <span className="min-w-0">
                  <span className="flex items-center gap-2 font-semibold text-gray-900">
                    {l.label}
                    {worst?.key === l.key && <Pill tone="red">أكبر خسارة</Pill>}
                  </span>
                  <span className="block truncate text-xs text-gray-500">{l.sub}</span>
                </span>
                <span className={`text-center font-semibold ${l.got < 0 ? "text-red-600" : "text-gray-900"}`}>
                  {l.key === "adj" ? signed(l.got) : l.got}
                </span>
                <span className="text-center text-gray-600">{l.max === null ? "—" : l.max}</span>
                <span className={`text-center font-bold ${lost > 0 ? "text-red-600" : "text-green-700"}`}>
                  {lost > 0 ? `−${lost}` : "✓"}
                </span>
                <ChevronDown size={16} className={`text-gray-400 transition-transform ${isOpen ? "rotate-180" : ""}`} />
              </button>
              {isOpen && (
                <div className="border-t border-gray-100 bg-gray-50/50 px-4 py-3 text-sm">
                  {l.key === "reg" && <RegDetail d={d} />}
                  {l.key === "fin" && <FinDetail rows={d.rows} />}
                  {l.key === "wk" && <WorkersDetail d={d} />}
                  {l.key === "adj" && <AdjDetail items={adjustments} />}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex items-center justify-between border-t border-gray-200 px-4 py-3 text-sm">
        <span className="font-semibold text-gray-900">المجموع</span>
        <span className="text-gray-700">
          {d.possible > 0 ? (
            <>
              <b className="text-gray-900">{d.earned}</b>
              {` من ${d.possible} — ضاع `}
              <b className="text-red-600">{Math.max(0, d.possible - d.earned)}</b>
            </>
          ) : (
            "ما فيش حاجة محسوبة عليه الشهر هذا"
          )}
        </span>
      </div>
    </Card>
  );
}

// ─── the details ─────────────────────────────────────────────────────

function Line({ left, right, tone }: { left: ReactNode; right: ReactNode; tone: "red" | "green" | "gray" }) {
  const c = tone === "red" ? "text-red-600" : tone === "green" ? "text-green-700" : "text-gray-500";
  return (
    <li className="flex items-start justify-between gap-3 py-1.5">
      <span className="min-w-0 text-gray-700">{left}</span>
      <span className={`shrink-0 font-semibold ${c}`}>{right}</span>
    </li>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-xs text-gray-500">{children}</p>;
}

function RegDetail({ d }: { d: EngineerDetail }) {
  if (d.site_recorder === false)
    return <Note>ما عندهوش «إضافة مهمة جديدة» في حتى مشروع من مشاريعه — ما عليهش هدف تسجيل، وما ينقصلهش منه شي.</Note>;
  const weeks = d.reg_weeks ?? [];
  if (weeks.length === 0) return <Note>ما فيش أسابيع محسوبة لين توا.</Note>;
  return (
    <ul className="divide-y divide-gray-100">
      {weeks.map((w) => {
        const short = Math.max(0, w.expected - w.registered);
        return (
          <Line
            key={w.week_start}
            left={
              <>
                <b>{`${dm(w.from_day)} – ${dm(w.to_day)}`}</b>
                {` · المطلوب ${w.expected} · سجّل ${w.registered}`}
                {short > 0 && <span className="text-red-600">{` · ناقصه ${short}`}</span>}
                {w.registered > w.expected && w.expected > 0 && <span className="text-green-700">{` · زايد ${w.registered - w.expected}`}</span>}
              </>
            }
            right={`${w.points} / ${w.max}`}
            tone={w.points < w.max ? "red" : "green"}
          />
        );
      })}
    </ul>
  );
}

function FinDetail({ rows }: { rows: TaskPointsRow[] }) {
  const counted = rows.filter((r) => r.finish_max !== null && !r.exempt);
  const lost = counted
    .filter((r) => Number(r.finish_points) < Number(r.finish_max))
    .sort((a, b) => Number(a.finish_points) - Number(b.finish_points));
  const good = counted.length - lost.length;
  if (counted.length === 0) return <Note>ما فيش مهام موعد تسليمها فات في الشهر هذا.</Note>;
  return (
    <>
      {lost.length === 0 ? (
        <Note>كل المهام المحسوبة كمّلها في وقتها.</Note>
      ) : (
        <ul className="divide-y divide-gray-100">
          {lost.map((r) => (
            <Line
              key={r.task_id}
              left={
                <>
                  <b>{r.title}</b>
                  {r.project_name ? <span className="text-gray-500">{` · ${r.project_name}`}</span> : null}
                  <span className="block text-xs text-red-600">
                    {r.done_on
                      ? `كمّلها ${dm(r.done_on)} — متأخرة ${r.finish_late ?? 0} يوم على ${dm(r.due_date)}`
                      : `موعدها ${dm(r.due_date)} — فات وقتها بـ${r.finish_late ?? 0} يوم وما كمّلهاش`}
                  </span>
                </>
              }
              right={`${r.finish_points} / ${r.finish_max}`}
              tone="red"
            />
          ))}
        </ul>
      )}
      {good > 0 && <Note>{`و${good} ${good === 1 ? "مهمة" : "مهام"} كمّلها في وقتها — نقاطها كاملة.`}</Note>}
    </>
  );
}

function WorkersDetail({ d }: { d: EngineerDetail }) {
  const days = d.workers_rows ?? [];
  const missed = days.filter((k) => k.missing > 0);
  if (days.length === 0)
    return <Note>ما فيش أيام محسوبة — الفحص الساعة 5 يحسب بس المشاريع اللي عنده فيها «إضافة مهمة جديدة».</Note>;
  return (
    <>
      {missed.length === 0 ? (
        <Note>سجّل عدد العمال في كل الأيام.</Note>
      ) : (
        <ul className="divide-y divide-gray-100">
          {missed.map((k) => (
            <Line
              key={k.day}
              left={
                <>
                  <b>{dm(k.day)}</b>
                  {` · ما سجّلش في ${k.missing} من ${k.projects}`}
                  {k.missing_names && <span className="block text-xs text-gray-500">{k.missing_names}</span>}
                </>
              }
              right={`${signed(k.points)} / ${k.max}`}
              tone="red"
            />
          ))}
        </ul>
      )}
      {days.length > missed.length && <Note>{`و${days.length - missed.length} يوم سجّل فيهم كامل.`}</Note>}
    </>
  );
}

function AdjDetail({ items }: { items: Adjustment[] }) {
  const active = items.filter((a) => a.status === "active");
  if (active.length === 0) return <Note>ما فيش تعديلات من الإدارة الشهر هذا.</Note>;
  return (
    <ul className="divide-y divide-gray-100">
      {active.map((a) => (
        <Line
          key={a.id}
          left={
            <>
              <b>{a.reason}</b>
              {a.task_title && <span className="text-gray-500">{` · ${a.task_title}`}</span>}
              {a.created_by_name && <span className="block text-xs text-gray-500">{`${a.created_by_name} · ${dm(a.created_at)}`}</span>}
            </>
          }
          right={signed(Number(a.amount))}
          tone={a.amount < 0 ? "red" : "green"}
        />
      ))}
    </ul>
  );
}
