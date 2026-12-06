import { CalendarClock, History, RotateCcw, Settings2, Trash2 } from "lucide-react";
import React, { useState } from "react";
import Button from "../../components/ui/Button";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import { Card, CardHeader, ErrorLine, Loading, PageShell, Pill, SegTabs } from "../../components/performance/PerfUi";
import PointsRules from "./PointsRules";
import { useCan } from "../../hooks/permissions/useCan";
import {
  dateAr,
  useDeleteRules,
  usePerfSettings,
  useRulesList,
  useSetAutoDelay,
  useSaveRules,
  type Rules,
} from "../../hooks/performance/usePerformance";

// =====================================================================
// القواعد — written as sentences, not boxes.
//   1. What counts now, in plain words.
//   2. Changes coming (only a version saved before 2026-11-24 for a later
//      month can still be waiting): what changes, "ألغيها".
//   3. "غيّر القواعد": the same sentences with the numbers editable; what
//      you changed lights up. It counts from the moment it is saved —
//      whatever happened before keeps the old rules
//      (migration 20261124150000_rules_from_today.sql).
//   4. Older versions, folded.
// =====================================================================

type Draft = {
  pen_rate: number; // %
  pen_cap: number; // %
  skip_fridays: boolean;
  pts_start: number;
  pts_finish: number;
  pts_per_late_day: number;
  pts_request: number;
  request_hours: number;
  pts_postpone: number;
  rating_default: number;
  postpone_days: string;
  lie_rate: number; // %
  lie_min: number;
  lie_engineer_points: number;
  lie_engineer_money: number;
};

const toDraft = (r: Rules): Draft => ({
  pen_rate: +(Number(r.pen_rate) * 100).toFixed(3),
  pen_cap: +(Number(r.pen_cap) * 100).toFixed(2),
  skip_fridays: r.skip_fridays,
  pts_start: r.pts_start,
  pts_finish: r.pts_finish,
  pts_per_late_day: r.pts_per_late_day,
  pts_request: r.pts_request,
  request_hours: r.request_hours,
  pts_postpone: r.pts_postpone,
  rating_default: Number(r.rating_default),
  postpone_days: r.postpone_days.join("، "),
  lie_rate: +(Number(r.lie_rate ?? 0.1) * 100).toFixed(2),
  lie_min: Number(r.lie_min ?? 0),
  lie_engineer_points: Number(r.lie_engineer_points ?? 20),
  lie_engineer_money: Number(r.lie_engineer_money ?? 0),
});

const daysOf = (s: string) =>
  [...new Set(s.split(/[،,\s]+/).map(Number).filter((x) => x >= 1 && x <= 60))].sort((a, b) => a - b);

/** Every rule as one line: label + how its value reads. */
const LINES: { key: keyof Draft; label: string; show: (d: Draft) => string }[] = [
  { key: "pen_rate", label: "غرامة التأخير على كل يوم", show: (d) => `${d.pen_rate}% من سعر البند` },
  { key: "pen_cap", label: "أقصى غرامة على البند", show: (d) => `${d.pen_cap}% من سعره` },
  { key: "skip_fridays", label: "يوم الجمعة", show: (d) => (d.skip_fridays ? "ما يتحسبش يوم تأخير" : "يتحسب يوم تأخير") },
  { key: "pts_start", label: "نقاط البداية في وقتها", show: (d) => `${d.pts_start} نقاط` },
  { key: "pts_finish", label: "نقاط الانتهاء في وقتها", show: (d) => `${d.pts_finish} نقاط` },
  { key: "pts_per_late_day", label: "كل يوم تأخير ينقص", show: (d) => `${d.pts_per_late_day} نقطة` },
  { key: "pts_request", label: "الرد على «كملت» من مقاول", show: (d) => `${d.pts_request} نقاط لو ردّ في ${d.request_hours} ساعة` },
  { key: "request_hours", label: "وقت الرد على «كملت»", show: (d) => `${d.request_hours} ساعة` },
  { key: "pts_postpone", label: "طلب التأجيل ينقص", show: (d) => `${d.pts_postpone} نقطة` },
  { key: "postpone_days", label: "خيارات أيام التأجيل", show: (d) => `${daysOf(d.postpone_days).join("، ")} أيام` },
  { key: "rating_default", label: "التقييم قبل ما يتحسب شي", show: (d) => `${d.rating_default} من 5` },
  { key: "lie_rate", label: "غرامة الكذب على المقاول", show: (d) => `${d.lie_rate}% من سعر البند` },
  { key: "lie_min", label: "أقل غرامة كذب", show: (d) => (d.lie_min > 0 ? `${d.lie_min} د.ل` : "ما فيش حد أدنى") },
  { key: "lie_engineer_points", label: "مخالفة الكذب على المهندس", show: (d) => `صفر نقاط المهمة و−${d.lie_engineer_points} نقطة` },
  {
    key: "lie_engineer_money",
    label: "خصم الكذب على المهندس",
    show: (d) => (d.lie_engineer_money > 0 ? `${d.lie_engineer_money} د.ل` : "ما فيش (الأدمن يحدده وقتها)"),
  },
];

const same = (a: Draft, b: Draft, k: keyof Draft) =>
  k === "postpone_days" ? daysOf(a.postpone_days).join() === daysOf(b.postpone_days).join() : a[k] === b[k];

/** The old engineer-points rules — not used since 20261128200000; the
 * points are set on the "النقاط" tab (perf_points). Kept in the data only. */
const OLD_POINTS = new Set<keyof Draft>(["pts_start", "pts_finish", "pts_per_late_day", "pts_request", "request_hours", "pts_postpone", "rating_default"]);
const changesOf = (from: Draft, to: Draft) => LINES.filter((l) => !OLD_POINTS.has(l.key) && !same(from, to, l.key));

// Outside the editor: a component made inside it would remount on every
// keystroke and the input would lose focus.
function Row({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm text-gray-800">{children}</div>;
}

/** Today, "YYYY-MM-DD", in Libya (UTC+2 all year). */
const todayKey = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
/** "24/11/2026" */
const dayLabel = (s: string) => s.slice(0, 10).split("-").reverse().join("/");

export default function RulesPage() {
  // 2026-11-30: two tabs — the penalties rules (as before) and the
  // engineer points the admin sets (PointsRules.tsx).
  const [tab, setTab] = useState<"rules" | "points">("rules");
  const tabs = (
    <SegTabs<"rules" | "points">
      value={tab}
      onChange={setTab}
      tabs={[
        { id: "rules", label: "الغرامات والتأجيل" },
        { id: "points", label: "النقاط" },
      ]}
    />
  );
  if (tab === "points") {
    return (
      <PageShell
        title="القواعد"
        subtitle="كم نقطة على كل حاجة. أي تغيير يبدا من اليوم، واللي صار قبل يقعد بأرقامه."
      >
        {tabs}
        <PointsRules />
      </PageShell>
    );
  }
  return <PenaltyRules tabs={tabs} />;
}

function PenaltyRules({ tabs }: { tabs: React.ReactNode }) {
  const { data, isLoading, error } = useRulesList();
  const { can: canManage } = useCan("manage_performance");
  const save = useSaveRules();
  const del = useDeleteRules();
  const [now] = useState(todayKey);
  const versions = data ?? [];
  const current = versions.find((r) => r.effective_month.slice(0, 10) <= now);
  const coming = versions.filter((r) => r.effective_month.slice(0, 10) > now).reverse();
  const older = versions.filter((r) => r.effective_month.slice(0, 10) <= now && r.id !== current?.id);

  const [editing, setEditing] = useState<{ month: string; draft: Draft } | null>(null);
  const [note, setNote] = useState("");
  const [deleting, setDeleting] = useState<Rules | null>(null);
  const [showOld, setShowOld] = useState(false);
  const { data: settings } = usePerfSettings();
  const setAuto = useSetAutoDelay();
  const autoOn = settings?.auto_delay_penalty ?? true;

  if (isLoading) {
    return (
      <PageShell title="القواعد">
        <Loading />
      </PageShell>
    );
  }
  if (!current) return <PageShell title="القواعد"><ErrorLine error={error ?? "ما لقيناش القواعد"} /></PageShell>;

  const base = toDraft(current);

  const startEditing = (month: string, from?: Rules) => {
    setNote(from?.note ?? "");
    setEditing({ month, draft: toDraft(from ?? current) });
    save.reset();
  };

  const submit = () => {
    if (!editing) return;
    const d = editing.draft;
    save.mutate(
      {
        month: editing.month,
        note,
        rules: {
          pen_rate: d.pen_rate / 100,
          pen_cap: d.pen_cap / 100,
          skip_fridays: d.skip_fridays,
          pts_start: d.pts_start,
          pts_finish: d.pts_finish,
          pts_per_late_day: d.pts_per_late_day,
          pts_request: d.pts_request,
          request_hours: d.request_hours,
          pts_postpone: d.pts_postpone,
          rating_default: d.rating_default,
          postpone_days: daysOf(d.postpone_days),
          lie_rate: d.lie_rate / 100,
          lie_min: d.lie_min,
          lie_engineer_points: d.lie_engineer_points,
          lie_engineer_money: d.lie_engineer_money,
        },
      },
      { onSuccess: () => setEditing(null) },
    );
  };

  return (
    <PageShell
      title="القواعد"
      subtitle="الأرقام اللي تتحسب بيها الغرامات والنقاط. أي تغيير يبدا من وقت ما تحفظه، واللي صار قبل يقعد بقواعده."
      actions={
        canManage && !editing ? (
          <Button size="sm" onClick={() => startEditing(now)}>
            <Settings2 className="ml-1 h-4 w-4" /> غيّر القواعد
          </Button>
        ) : undefined
      }
    >
      {tabs}
      <ErrorLine error={error ?? del.error} />

      {editing ? (
        <Editor
          base={base}
          editing={editing}
          setEditing={setEditing}
          note={note}
          setNote={setNote}
          saving={save.isPending}
          error={save.error}
          onSave={submit}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <>
          {/* 0. All automatic penalties: on / off — delay, contractor lie,
              engineer lie (migration 20261128190000) */}
          <Card className={autoOn ? undefined : "border-amber-300 bg-amber-50"}>
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                  الغرامات التلقائية
                  <Pill tone={autoOn ? "green" : "amber"}>{autoOn ? "شغالة" : "موقفة"}</Pill>
                </div>
                <p className="mt-1 text-xs text-gray-600">
                  {autoOn
                    ? "شغالة: غرامة التأخير تنحسب وقت الدفع، وغرامة الكذب على المقاول والمهندس (نقاط وفلوس) تنحط لما يتبلّغ عليها."
                    : "موقفة: لا غرامة تأخير، ولا غرامة كذب على المقاول، ولا مخالفة كذب على المهندس (لا نقاط ولا فلوس). الغرامات اللي نزلت قبل تقعد، والمهندس يقدر يحط غرامة تأخير بيده."}
                  {settings?.changed_by_name ? ` آخر تغيير: ${settings.changed_by_name} · ${dateAr(settings.changed_at)}` : ""}
                </p>
              </div>
              {canManage && (
                <Button
                  size="sm"
                  variant={autoOn ? "muted" : undefined}
                  loading={setAuto.isPending}
                  onClick={() => setAuto.mutate(!autoOn)}
                >
                  {autoOn ? "وقّفها" : "شغّلها"}
                </Button>
              )}
            </div>
            <ErrorLine error={setAuto.error} />
          </Card>

          {/* 1. What counts now */}
          <Card>
            <CardHeader
              title="الشغالة توا"
              hint={current.effective_month.startsWith("2000") ? "القواعد الأولى" : `من ${dayLabel(current.effective_month)}`}
              extra={
                <div className="flex items-center gap-2">
                  {canManage && !current.effective_month.startsWith("2000") && (
                    <button
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-red-600 hover:bg-red-50"
                      onClick={() => setDeleting(current)}
                    >
                      <RotateCcw size={13} /> رجّع اللي قبلها
                    </button>
                  )}
                  <Pill tone="green">شغالة</Pill>
                </div>
              }
            />
            {current.note && <p className="px-4 pb-2 text-xs text-gray-500">{`ملاحظة: ${current.note}`}</p>}
            <dl className="divide-y divide-gray-100">
              {LINES.filter((l) => !OLD_POINTS.has(l.key)).map((l) => (
                <div key={l.key} className="flex items-center justify-between gap-4 px-4 py-2.5 text-sm">
                  <dt className="text-gray-600">{l.label}</dt>
                  <dd className="font-semibold text-gray-900">{l.show(base)}</dd>
                </div>
              ))}
            </dl>
          </Card>

          {/* 2. Changes coming */}
          {coming.length > 0 && (
            <Card>
              <CardHeader title="تغييرات جاية" hint="تبدا في تاريخها — تقدر تلغيها قبل" />
              <ul className="divide-y divide-gray-100">
                {coming.map((v) => {
                  const ch = changesOf(base, toDraft(v));
                  return (
                    <li key={v.id} className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <CalendarClock className="h-4 w-4 text-blue-600" />
                          <span className="font-semibold text-gray-900">{`تبدا من ${dayLabel(v.effective_month)}`}</span>
                          <Pill tone="blue">جاية</Pill>
                        </div>
                        {canManage && (
                          <div className="flex items-center gap-1">
                            <button
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-red-600 hover:bg-red-50"
                              onClick={() => setDeleting(v)}
                            >
                              <Trash2 size={13} /> ألغيها
                            </button>
                          </div>
                        )}
                      </div>
                      {ch.length === 0 ? (
                        <p className="mt-1 text-xs text-gray-500">نفس القواعد الشغالة — ما فيها حتى تغيير.</p>
                      ) : (
                        <ul className="mt-2 space-y-1">
                          {ch.map((l) => (
                            <li key={l.key} className="text-sm">
                              <span className="text-gray-600">{l.label}: </span>
                              <span className="text-gray-400 line-through">{l.show(base)}</span>
                              <span className="mx-1 text-gray-400">←</span>
                              <span className="font-semibold text-gray-900">{l.show(toDraft(v))}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {v.note && <p className="mt-1 text-xs text-gray-500">{`ملاحظة: ${v.note}`}</p>}
                      <p className="mt-1 text-[11px] text-gray-400">{`${v.created_by_name ?? ""} · ${dateAr(v.created_at)}`}</p>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}

          {/* 4. Older versions */}
          {older.length > 0 && (
            <Card>
              <button className="flex w-full items-center justify-between px-4 py-3 text-sm" onClick={() => setShowOld((s) => !s)}>
                <span className="flex items-center gap-2 font-semibold text-gray-700">
                  <History className="h-4 w-4" /> {`النسخ القديمة (${older.length})`}
                </span>
                <span className="text-xs text-blue-600">{showOld ? "خبّي" : "وري"}</span>
              </button>
              {showOld && (
                <ul className="divide-y divide-gray-100 border-t border-gray-100">
                  {older.map((v) => (
                    <li key={v.id} className="px-4 py-2.5 text-xs text-gray-600">
                      <span className="font-semibold text-gray-800">
                        {v.effective_month.startsWith("2000") ? "الأولى" : `من ${dayLabel(v.effective_month)}`}
                      </span>
                      {` — غرامة ${+(Number(v.pen_rate) * 100).toFixed(2)}% · سقف ${+(Number(v.pen_cap) * 100).toFixed(1)}%`}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </>
      )}

      <ConfirmDialog
        open={!!deleting}
        title={deleting && deleting.effective_month.slice(0, 10) > now ? "تلغي التغيير الجاي؟" : "ترجّع القواعد اللي قبلها؟"}
        message={
          deleting
            ? deleting.effective_month.slice(0, 10) > now
              ? `القواعد اللي تبدا من ${dayLabel(deleting.effective_month)} تتلغى، ويقعد الشغال توا.`
              : "القواعد اللي كانت قبل التغيير هذا ترجع من توا. اللي صار وهي شغالة يقعد زي ما هو."
            : undefined
        }
        confirmLabel={deleting && deleting.effective_month.slice(0, 10) > now ? "ألغيها" : "رجّعها"}
        confirmVariant="error"
        loading={del.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && del.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
    </PageShell>
  );
}

// ─── The editor ──────────────────────────────────────────────────────

function Editor({
  base,
  editing,
  setEditing,
  note,
  setNote,
  saving,
  error,
  onSave,
  onCancel,
}: {
  base: Draft;
  editing: { month: string; draft: Draft };
  setEditing: (e: { month: string; draft: Draft }) => void;
  note: string;
  setNote: (s: string) => void;
  saving: boolean;
  error: unknown;
  onSave: () => void;
  onCancel: () => void;
}) {
  const d = editing.draft;
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setEditing({ ...editing, draft: { ...d, [k]: v } });
  const changed = changesOf(base, d);

  const num = (k: keyof Draft, unit: string, step = 1) => (
    <span className="inline-flex items-center gap-1">
      <input
        type="number"
        step={step}
        min={0}
        className={`w-20 rounded border px-2 py-1 text-center text-sm font-semibold ${
          same(base, d, k) ? "border-gray-300" : "border-amber-400 bg-amber-50"
        }`}
        value={d[k] as number}
        onChange={(e) => set(k, Number(e.target.value) as never)}
      />
      <span className="text-gray-600">{unit}</span>
    </span>
  );

  const was = (k: keyof Draft) =>
    same(base, d, k) ? null : <span className="text-xs text-amber-700">{`(كانت ${LINES.find((l) => l.key === k)?.show(base) ?? ""})`}</span>;

  return (
    <div className="space-y-4">
      <Card className="border-blue-200 bg-blue-50">
        <div className="space-y-1 px-4 py-3 text-sm">
          <p className="font-semibold text-gray-900">التغيير يبدا من وقت ما تحفظه.</p>
          <p className="text-xs text-gray-600">
            أي غرامة ولا نقاط تصير بعد الحفظ تتحسب بالقواعد الجديدة. اللي صار قبل يقعد زي ما هو، والغرامات
            اللي نزلت قبل ما يتبدلش مبلغها.
          </p>
        </div>
      </Card>

      <Card>
        <CardHeader title="غرامة تأخير المقاول" />
        <div className="divide-y divide-gray-100">
          <Row>
            على كل يوم تأخير: {num("pen_rate", "% من سعر البند", 0.1)} {was("pen_rate")}
          </Row>
          <Row>
            وأقصاها: {num("pen_cap", "% من سعر البند", 0.5)} {was("pen_cap")}
          </Row>
          <Row>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={d.skip_fridays} onChange={(e) => set("skip_fridays", e.target.checked)} />
              الجمعة ما تتحسبش يوم تأخير
            </label>
            {was("skip_fridays")}
          </Row>
        </div>
      </Card>

      {/* Engineer points have their own tab now ("النقاط", 2026-11-30). */}

      <Card>
        <CardHeader title="مخالفة الكذب" hint="بلاغ من الموقع ومعاه صورة — فوق غرامة التأخير وما تدخلش في سقفها" />
        <div className="divide-y divide-gray-100">
          <Row>
            المقاول: {num("lie_rate", "% من سعر البند", 0.5)} وأقلها {num("lie_min", "د.ل", 50)} {was("lie_rate")} {was("lie_min")}
          </Row>
          <Row>
            المهندس: نقاط المهمة صفر، وينقص {num("lie_engineer_points", "نقطة")} من الشهر {was("lie_engineer_points")}
          </Row>
          <Row>
            وخصم عليه: {num("lie_engineer_money", "د.ل", 50)}
            <span className="text-xs text-gray-500">(0 = بدون — الأدمن يقدر يبدله وقت البلاغ)</span> {was("lie_engineer_money")}
          </Row>
        </div>
      </Card>

      <Card>
        <CardHeader title="طلب التأجيل" />
        <Row>
          الخيارات:
          <input
            className={`w-48 rounded border px-2 py-1 text-sm ${same(base, d, "postpone_days") ? "border-gray-300" : "border-amber-400 bg-amber-50"}`}
            value={d.postpone_days}
            onChange={(e) => set("postpone_days", e.target.value)}
          />
          <span className="text-xs text-gray-500">أيام، مفصولة بفاصلة</span> {was("postpone_days")}
        </Row>
      </Card>

      <Card>
        <div className="space-y-3 p-4">
          <input className="w-full rounded border px-3 py-2 text-sm" placeholder="ملاحظة (اختياري) — مثلاً: ليش تبدلت" value={note} onChange={(e) => setNote(e.target.value)} />
          <ErrorLine error={error} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-gray-600">
              {changed.length === 0 ? "ما بدلت حتى حاجة." : `حتتبدل ${changed.length} ${changed.length === 1 ? "حاجة" : "حاجات"}.`}
            </p>
            <div className="flex gap-2">
              <Button loading={saving} disabled={changed.length === 0} onClick={onSave}>
                احفظ — يبدا من توا
              </Button>
              <Button variant="muted" onClick={onCancel}>
                رجوع
              </Button>
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}
