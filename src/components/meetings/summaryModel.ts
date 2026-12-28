import {
  WEEKDAYS,
  type MeetingAttendee,
  type MeetingDetail,
  type MeetingPlan,
  type MeetingReview,
  type PlanTask,
  type ReviewTask,
  type ReviewWeek,
} from "../../hooks/meetings/useMeetings";
import { dueFromDays } from "../tasks/board/workingDays";

// What the summary (step 4) says, worked out once for the screen and the PDF.

/** Arriving up to this many minutes after the start still counts as on time. */
export const LATE_GRACE_MIN = 5;

export const dm = (ymd: string) => {
  const [, m, d] = ymd.split("-");
  return `${Number(d)}/${Number(m)}`;
};

export function daysLabel(n: number): string {
  if (n === 1) return "يوماً واحداً";
  if (n === 2) return "يومين";
  return n <= 10 ? `${n} أيام` : `${n} يوماً`;
}

export function minutesLabel(n: number): string {
  if (n === 1) return "دقيقة";
  if (n === 2) return "دقيقتين";
  return n <= 10 ? `${n} دقائق` : `${n} دقيقة`;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** "10:05 صباحاً", "2:30 مساءً" — from "HH:MM" (24 hours). */
export const clockLabel = (hhmm: string) => {
  const [h, min] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${pad(min)} ${h < 12 ? "صباحاً" : "مساءً"}`;
};
/** The same, from a timestamp. */
export const timeLabel = (iso: string) => {
  const d = new Date(iso);
  return clockLabel(`${d.getHours()}:${d.getMinutes()}`);
};

export type AttendanceState = "ontime" | "late" | "excused" | "absent";

export function attendanceOf(a: MeetingAttendee): { state: AttendanceState; label: string } {
  if (!a.present) return a.excused ? { state: "excused", label: "معذور" } : { state: "absent", label: "غائب" };
  const late = a.late_min ?? 0;
  return late > LATE_GRACE_MIN
    ? { state: "late", label: `متأخر ${minutesLabel(late)}` }
    : { state: "ontime", label: "في الموعد" };
}

export interface SummaryProject {
  id: string;
  name: string;
  weeks: ReviewWeek[];
  done: ReviewTask[];
  late: ReviewTask[];
  /** Dates changed in this meeting. */
  moved: ReviewTask[];
  nextWorkers: number | null;
  /** The coming week's tasks, by engineer. */
  planned: { engineer: string; tasks: PlanTask[] }[];
}

export interface Summary {
  present: number;
  late: number;
  projects: SummaryProject[];
}

export function buildSummary(m: MeetingDetail, review: MeetingReview, plan: MeetingPlan): Summary {
  return {
    present: m.attendees.filter((a) => a.present).length,
    late: m.attendees.filter((a) => attendanceOf(a).state === "late").length,
    projects: review.projects.map((r) => {
      const p = plan.projects.find((x) => x.id === r.id);
      const byEngineer = new Map<string, { engineer: string; tasks: PlanTask[] }>();
      for (const t of p?.tasks ?? []) {
        const g = byEngineer.get(t.engineer_id) ?? { engineer: t.engineer_name, tasks: [] };
        g.tasks.push(t);
        byEngineer.set(t.engineer_id, g);
      }
      return {
        id: r.id,
        name: r.name,
        weeks: r.weeks,
        done: r.tasks.filter((t) => t.group === "done"),
        late: r.tasks.filter((t) => t.group === "late"),
        moved: r.tasks.filter(
          (t) =>
            t.group !== "done" && t.old_due != null && (t.old_due !== t.due_date || t.old_start !== t.start_date),
        ),
        nextWorkers: p?.workers ?? null,
        planned: [...byEngineer.values()],
      };
    }),
  };
}

export const planDates = (t: PlanTask) => `${dm(t.start_date)} ← ${dm(dueFromDays(t.start_date, t.duration_days))}`;

// ---- the PDF ---------------------------------------------------------

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

const table = (head: string[], rows: string[][]) =>
  `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;

/** A complete page for main.ts "html-to-pdf". Every value from the data goes through esc(). */
export function summaryHtml(
  m: MeetingDetail,
  review: MeetingReview,
  plan: MeetingPlan,
  logoDataUri: string,
): string {
  const s = buildSummary(m, review, plan);
  const at = new Date(m.scheduled_at);
  const when = `${WEEKDAYS[at.getDay()]} ${at.getDate()}/${at.getMonth() + 1}/${at.getFullYear()} — الساعة ${timeLabel(m.scheduled_at)}`;

  const projects = s.projects
    .map((p) => {
      const parts: string[] = [
        `<div class="facts">
          ${p.weeks
            .map(
              (w) =>
                `<div><span>عمال الأسبوع ${dm(w.week_start)} ← ${dm(w.week_end)}</span><b>${w.actual}${
                  w.target != null ? ` من ${w.target}` : ""
                }</b></div>`,
            )
            .join("")}
          <div><span>مهام اكتملت</span><b>${p.done.length}</b></div>
          <div><span>مهام متأخرة</span><b>${p.late.length}</b></div>
          <div><span>العمال المطلوبون ${dm(plan.week_start)} ← ${dm(plan.week_end)}</span><b>${p.nextWorkers ?? "—"}</b></div>
        </div>`,
      ];
      if (p.done.length)
        parts.push(
          "<h3>اكتملت</h3>",
          table(["المهمة", "المهندس", "النهاية"], p.done.map((t) => [t.title, t.engineers ?? "—", dm(t.due_date)])),
        );
      if (p.late.length)
        parts.push(
          "<h3>متأخرة</h3>",
          table(
            ["المهمة", "المهندس", "النهاية", "التأخير"],
            p.late.map((t) => [t.title, t.engineers ?? "—", dm(t.due_date), daysLabel(t.late_days)]),
          ),
        );
      if (p.moved.length)
        parts.push(
          "<h3>تواريخ تغيّرت في الاجتماع</h3>",
          table(
            ["المهمة", "قبل", "بعد"],
            p.moved.map((t) => [
              t.title,
              `${dm(t.old_start ?? t.start_date)} ← ${dm(t.old_due ?? t.due_date)}`,
              `${dm(t.start_date)} ← ${dm(t.due_date)}`,
            ]),
          ),
        );
      if (p.planned.length)
        parts.push(
          "<h3>مهام الأسبوع القادم</h3>",
          table(
            ["المهندس", "المهمة", "المقاول", "التاريخ"],
            p.planned.flatMap((g) => g.tasks.map((t) => [g.engineer, t.title, t.contractor_name ?? "—", planDates(t)])),
          ),
        );
      return `<section><h2>${esc(p.name)}</h2>${parts.join("")}</section>`;
    })
    .join("");

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com">
<title>${esc(`ملخص ${m.title}`)}</title>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box}
body{margin:0;font:12px/1.7 Cairo,"Segoe UI",Tahoma,sans-serif;color:#1e293b}
header{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #1e293b;padding-bottom:10px;margin-bottom:14px}
header img{height:52px}
h1{font-size:20px;margin:0;line-height:1.4}
h2{font-size:15px;margin:20px 0 8px;padding-bottom:4px;border-bottom:1px solid #cbd5e1;break-after:avoid}
h3{font-size:12px;margin:12px 0 4px;break-after:avoid}
table{width:100%;border-collapse:collapse}
th,td{text-align:right;padding:4px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top}
th{background:#f1f5f9;font-weight:600}
tr,.facts{break-inside:avoid}
.facts{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
.facts div{border:1px solid #e2e8f0;border-radius:6px;padding:6px 10px}
.facts span{display:block;font-size:10px;color:#64748b}
.facts b{font-size:15px}
</style></head><body>
<header><div><h1>${esc(m.title)}</h1><div>${esc(when)}</div></div><img src="${logoDataUri}" alt=""></header>
<h2>الحضور (${s.present} من ${m.attendees.length})</h2>
${table(
  ["الاسم", "الحالة", "وقت الوصول"],
  m.attendees.map((a) => [
    a.name,
    m.status === "scheduled" ? "—" : attendanceOf(a).label,
    a.present && a.arrived_at ? timeLabel(a.arrived_at) : "—",
  ]),
)}
${projects}
</body></html>`;
}
