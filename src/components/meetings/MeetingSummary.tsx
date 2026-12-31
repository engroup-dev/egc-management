import { useMemo, useState } from "react";
import { FileDown, FolderKanban, Loader2 } from "lucide-react";
// inlined (data: URI): the PDF page has no access to the app files
// eslint-disable-next-line import/no-unresolved -- vite "?inline" asset
import logo from "../../public/logo.png?inline";
import { useMeetingPlan, useMeetingReview, type MeetingDetail } from "../../hooks/meetings/useMeetings";
import AttendanceList from "./AttendanceList";
import {
  buildSummary,
  daysLabel,
  dm,
  planDates,
  summaryHtml,
  type SummaryProject,
} from "./summaryModel";

// Step 4 of a meeting, «الملخص»: who came, and per project the last week and
// what was agreed for the next one. Live until the meeting is finished, then
// fixed (the server keeps the review as it stood). The PDF is made on this
// computer by Electron (main.ts "html-to-pdf").

export default function MeetingSummary({ meeting: m }: { meeting: MeetingDetail }) {
  const review = useMeetingReview(m.id);
  const plan = useMeetingPlan(m.id);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const s = useMemo(
    () => (review.data && plan.data ? buildSummary(m, review.data, plan.data) : null),
    [m, review.data, plan.data],
  );

  if (review.isLoading || plan.isLoading) return <div className="h-64 animate-pulse rounded-2xl bg-slate-100" />;
  const loadError = review.error ?? plan.error;
  if (loadError || !s || !review.data || !plan.data) {
    return (
      <div className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">
        {loadError instanceof Error ? loadError.message : "تعذّر تحميل الملخص"}
      </div>
    );
  }
  const r = review.data;
  const pl = plan.data;

  const pdf = async () => {
    const make = window.electronAPI?.htmlToPdf;
    if (!make) return setErr("أغلق البرنامج وافتحه من جديد لتفعيل ملف PDF");
    setErr(null);
    setBusy(true);
    try {
      const bytes = await make(summaryHtml(m, r, pl, logo));
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
      window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      setErr("تعذّر إنشاء ملف PDF");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">
          {m.status === "done" ? "ملخص الاجتماع كما انتهى." : "يتحدّث الملخص مع كل تغيير حتى إنهاء الاجتماع."}
        </p>
        <button
          onClick={pdf}
          disabled={busy}
          className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white hover:opacity-90 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
          ملف PDF
        </button>
      </div>
      {err && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}

      <section className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-2xs">
        <h3 className="mb-3 text-base font-bold text-slate-900">
          الحضور{" "}
          <span className="text-sm font-semibold text-slate-500">
            {s.present} من {m.attendees.length}
            {s.late > 0 && ` · متأخر: ${s.late}`}
          </span>
        </h3>
        <AttendanceList attendees={m.attendees} pending={m.status === "scheduled"} />
      </section>

      {s.projects.map((p) => (
        <ProjectSummary
          key={p.id}
          p={p}
          nextWeek={`${dm(pl.week_start)} ← ${dm(pl.week_end)}`}
        />
      ))}
    </div>
  );
}

function ProjectSummary({ p, nextWeek }: { p: SummaryProject; nextWeek: string }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-2xs">
      <header className="border-b border-slate-100 px-5 py-4">
        <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
          <FolderKanban className="h-4 w-4 text-primary" />
          {p.name}
        </h3>
      </header>
      <div className="space-y-5 px-5 py-4 text-sm">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {p.weeks.map((w) => (
            <Fact
              key={w.week_start}
              label={`عمال الأسبوع ${dm(w.week_start)} ← ${dm(w.week_end)}`}
              value={w.target != null ? `${w.actual} من ${w.target}` : String(w.actual)}
              cls={w.target == null ? undefined : w.actual >= w.target ? "text-emerald-600" : "text-rose-600"}
            />
          ))}
          <Fact label="مهام اكتملت" value={String(p.done.length)} />
          <Fact label="مهام متأخرة" value={String(p.late.length)} cls={p.late.length ? "text-rose-600" : undefined} />
          <Fact label={`العمال المطلوبون ${nextWeek}`} value={p.nextWorkers?.toString() ?? "—"} />
        </div>

        {p.done.length > 0 && (
          <List title="اكتملت" rows={p.done.map((t) => ({ id: t.id, main: t.title, sub: t.engineers, end: dm(t.due_date) }))} />
        )}
        {p.late.length > 0 && (
          <List
            title="متأخرة"
            rows={p.late.map((t) => ({ id: t.id, main: t.title, sub: t.engineers, end: daysLabel(t.late_days) }))}
          />
        )}
        {p.moved.length > 0 && (
          <List
            title="تواريخ تغيّرت في الاجتماع"
            rows={p.moved.map((t) => ({
              id: t.id,
              main: t.title,
              sub: `كانت ${dm(t.old_start ?? t.start_date)} ← ${dm(t.old_due ?? t.due_date)}`,
              end: `${dm(t.start_date)} ← ${dm(t.due_date)}`,
            }))}
          />
        )}
        {p.planned.map((g, i) => (
          <List
            key={i}
            title={`مهام الأسبوع القادم: ${g.engineer}`}
            rows={g.tasks.map((t) => ({ id: t.id, main: t.title, sub: t.contractor_name, end: planDates(t) }))}
          />
        ))}
        {p.planned.length === 0 && <p className="text-slate-400">لم تُخطَّط مهام للأسبوع القادم.</p>}
      </div>
    </section>
  );
}

function Fact({ label, value, cls }: { label: string; value: string; cls?: string }) {
  return (
    <div>
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-xl font-bold ${cls ?? "text-slate-900"}`}>{value}</div>
    </div>
  );
}

function List({
  title,
  rows,
}: {
  title: string;
  rows: { id: string; main: string; sub: string | null; end: string }[];
}) {
  return (
    <div>
      <h4 className="mb-1 font-bold text-slate-700">{title}</h4>
      <div className="divide-y divide-slate-100">
        {rows.map((r) => (
          <div key={r.id} className="flex items-center justify-between gap-4 py-1.5">
            <span className="min-w-0 text-slate-800">
              {r.main}
              {r.sub && <span className="text-slate-500"> · {r.sub}</span>}
            </span>
            <span className="shrink-0 text-slate-500">{r.end}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
