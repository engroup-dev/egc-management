import { AlertTriangle, ArrowRight, CheckCircle2, Clock, MinusCircle, PlusCircle, Wallet, XCircle } from "lucide-react";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import Button from "../../components/ui/Button";
import Dialog from "../../components/ui/Dialog";
import {
  Avatar,
  Card,
  Empty,
  ErrorLine,
  Field,
  inputCls,
  Kpi,
  KpiRow,
  Loading,
  MonthPicker,
  PageShell,
  Pill,
  RatingBadge,
  ReasonDialog,
  SegTabs,
} from "../../components/performance/PerfUi";
import PointsBreakdown from "../../components/performance/PointsBreakdown";
import { useCan } from "../../hooks/permissions/useCan";
import {
  dateAr,
  monthKey,
  monthLabel,
  money,
  useAddAdjustment,
  useCancelAdjustment,
  useEngineerDetail,
  useReportEngineerLie,
  useRulesList,
  type Adjustment,
  type TaskPointsRow,
} from "../../hooks/performance/usePerformance";

// =====================================================================
// One engineer.
//   Header: who, the month, his rating; three plain buttons —
//   "زيد نقاط", "نقّص نقاط" (this month), "خصم فلوس" (money, "مستحق").
//   Tabs: المهام (each task: start and finish, on time or how late, the
//   points it gave) · تعديلات النقاط · الخصومات — each with its reason,
//   who did it, and "إلغاء" while it still counts.
// =====================================================================

type Tab = "tasks" | "points" | "money";
type AddKind = "plus" | "minus" | "money";

export default function EngineerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const [back, setBack] = useState(Number(params.get("back") ?? 0) || 0);
  const month = monthKey(back);
  const { data: d, isLoading, error } = useEngineerDetail(id, month);
  const { can: canManage } = useCan("manage_performance");
  const [tab, setTab] = useState<Tab>("tasks");
  const [adding, setAdding] = useState<AddKind | null>(null);
  const [reportingLie, setReportingLie] = useState(false);
  const [cancelling, setCancelling] = useState<Adjustment | null>(null);
  const cancel = useCancelAdjustment();

  const backLink = (
    <Link to="/performance/engineers" className="inline-flex items-center gap-1 text-sm text-blue-600 hover:underline">
      <ArrowRight size={14} /> كل المهندسين
    </Link>
  );

  if (isLoading) {
    return (
      <PageShell title="…">
        <Loading />
      </PageShell>
    );
  }
  if (!d) {
    return (
      <PageShell title="المهندس">
        {backLink}
        <ErrorLine error={error ?? "ما لقيناش المهندس"} />
      </PageShell>
    );
  }

  const pointsAdj = d.adjustments.filter((a) => a.kind === "points");
  const moneyAdj = d.adjustments.filter((a) => a.kind === "money");
  const thisMonth = back === 0;

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 pt-6" dir="rtl">
      {backLink}

      {/* Header */}
      <Card>
        <div className="flex flex-wrap items-center gap-4 p-4">
          <Avatar name={d.name} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-bold text-gray-900">{d.name}</h1>
            <p className="text-sm text-gray-500">{`تقييم ${monthLabel(month)}`}</p>
          </div>
          <MonthPicker back={back} setBack={setBack} />
          {d.possible > 0 ? (
            <RatingBadge value={Number(d.rating)} big />
          ) : (
            <Pill>ما عليهش تقييم الشهر هذا</Pill>
          )}
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2 border-t border-gray-100 px-4 py-3">
            <Button size="sm" variant="success" disabled={!thisMonth} onClick={() => setAdding("plus")}>
              <PlusCircle className="ml-1 h-4 w-4" /> زيد نقاط
            </Button>
            <Button size="sm" variant="warning" disabled={!thisMonth} onClick={() => setAdding("minus")}>
              <MinusCircle className="ml-1 h-4 w-4" /> نقّص نقاط
            </Button>
            <Button size="sm" variant="error" onClick={() => setAdding("money")}>
              <Wallet className="ml-1 h-4 w-4" /> خصم فلوس
            </Button>
            <Button size="sm" variant="error" disabled={!thisMonth || d.rows.length === 0} onClick={() => setReportingLie(true)}>
              <AlertTriangle className="ml-1 h-4 w-4" /> مخالفة كذب
            </Button>
            {!thisMonth && <span className="self-center text-xs text-gray-500">النقاط تتعدل في الشهر الحالي بس</span>}
          </div>
        )}
      </Card>

      <KpiRow>
        <Kpi
          label="النقاط"
          value={d.possible > 0 ? `${d.earned} / ${d.possible}` : "—"}
          hint={d.possible > 0 ? `${d.percent ?? 0}% من الممكن` : "ما فيش حاجة محسوبة"}
        />
        <Kpi
          label="من الشغل"
          value={d.earned_work}
          hint={`سجّل ${d.registered ?? 0} من ${d.registered_target ?? 0}${d.bonus_tasks ? ` (+${d.bonus_tasks})` : ""} · في وقتها ${d.on_time ?? 0} · متأخرة ${(d.late_done ?? 0) + (d.overdue_open ?? 0)} · العمال ${d.workers_days ?? 0} يوم سجّل و${d.workers_missed_days ?? 0} ما سجّلش`}
        />
        <Kpi
          label="تعديل الإدارة"
          value={d.adjust_points > 0 ? `+${d.adjust_points}` : d.adjust_points || "0"}
          tone={d.adjust_points > 0 ? "green" : d.adjust_points < 0 ? "red" : "gray"}
        />
        <Kpi label="خصم فلوس مستحق" value={money(d.money_due)} tone={d.money_due > 0 ? "red" : "gray"} />
      </KpiRow>

      <PointsBreakdown d={d} adjustments={pointsAdj} />

      <SegTabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "tasks", label: "المهام", count: d.rows.length },
          { id: "points", label: "تعديلات النقاط", count: pointsAdj.length },
          { id: "money", label: "الخصومات", count: moneyAdj.length },
        ]}
      />

      {tab === "tasks" &&
        (d.rows.length === 0 ? (
          <Empty title="ما فيش مهام في الشهر هذا" hint="المهمة تتحسب في الشهر اللي موعد تسليمها فيه" />
        ) : (
          <div className="space-y-2">
            {d.rows.map((r) => (
              <TaskCard key={r.task_id} r={r} />
            ))}
          </div>
        ))}

      {tab === "points" && (
        <AdjustmentList
          items={pointsAdj}
          canManage={canManage}
          onCancel={setCancelling}
          empty={`ما فيش تعديلات نقاط في ${monthLabel(month)}`}
        />
      )}
      {tab === "money" && (
        <AdjustmentList items={moneyAdj} canManage={canManage} onCancel={setCancelling} empty="ما عليه حتى خصم" />
      )}

      {reportingLie && id && <LieDialog userId={id} name={d.name} tasks={d.rows} onClose={() => setReportingLie(false)} />}
      {adding && id && <AddDialog userId={id} kind={adding} name={d.name} tasks={d.rows} onClose={() => setAdding(null)} />}
      <ReasonDialog
        open={!!cancelling}
        title={cancelling?.kind === "money" ? "إلغاء الخصم" : "إلغاء تعديل النقاط"}
        message={
          cancelling
            ? `${cancelling.kind === "money" ? money(cancelling.amount) : `${cancelling.amount > 0 ? "+" : ""}${cancelling.amount} نقطة`} — ${cancelling.reason}`
            : undefined
        }
        confirmLabel="ألغيه"
        loading={cancel.isPending}
        error={cancel.error}
        onClose={() => {
          setCancelling(null);
          cancel.reset();
        }}
        onConfirm={(reason) => cancelling && cancel.mutate({ id: cancelling.id, reason }, { onSuccess: () => setCancelling(null) })}
      />
    </div>
  );
}

// ─── One task: start and finish, each a small verdict ───────────────

function Part({ label, date, lateDays, got, max }: { label: string; date: string | null; lateDays: number | null; got: number | null; max: number | null }) {
  if (max == null) {
    return (
      <div className="flex items-center gap-2 text-xs text-gray-400">
        <Clock size={14} /> {`${label}: ${date ? `${dateAr(date)} — لسه ما جاش وقتها` : "ما عندهاش تاريخ"}`}
      </div>
    );
  }
  const ok = !lateDays;
  return (
    <div className="flex items-center gap-2 text-xs">
      {ok ? <CheckCircle2 size={14} className="text-green-600" /> : <XCircle size={14} className="text-red-500" />}
      <span className="text-gray-600">{`${label} ${dateAr(date)}:`}</span>
      <span className={ok ? "text-green-700" : "font-semibold text-red-600"}>{ok ? "في وقتها" : `متأخر ${lateDays} يوم`}</span>
      <span className="font-semibold text-gray-800">{`${got ?? 0}/${max}`}</span>
    </div>
  );
}

function TaskCard({ r }: { r: TaskPointsRow }) {
  const got = (r.start_points ?? 0) + (r.finish_points ?? 0);
  const max = (r.start_max ?? 0) + (r.finish_max ?? 0);
  return (
    <div className={`rounded-xl border border-gray-200 bg-white px-4 py-3 ${r.exempt ? "opacity-60" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-gray-900">{r.title}</p>
          <p className="text-xs text-gray-500">{r.project_name}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {r.exempt && <Pill>{`معفاة: ${r.exempt_reason ?? ""}`}</Pill>}
          {r.custom_total != null && <Pill tone="blue">{`مهمة خاصة: ${r.custom_total} نقطة`}</Pill>}
          {r.postponed && <Pill tone="amber">تأجّلت (−نقطة)</Pill>}
          {r.lie && <Pill tone="red">⚠️ مخالفة كذب — صفر نقاط</Pill>}
          {max > 0 && !r.exempt && <span className="text-sm font-bold text-gray-900">{`${got}/${max}`}</span>}
        </div>
      </div>
      {/* 2026-11-28: points come from finishing on time (registering counts apart) */}
      <div className="mt-2 grid gap-1 md:grid-cols-2">
        {r.registered_on && (
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <Clock size={14} /> {`تسجّلت ${dateAr(r.registered_on)}`}
          </div>
        )}
        <Part label="التسليم" date={r.due_date} lateDays={r.finish_late} got={r.finish_points} max={r.finish_max} />
      </div>
    </div>
  );
}

// ─── The admin's points / deductions ────────────────────────────────

function AdjustmentList({
  items,
  canManage,
  onCancel,
  empty,
}: {
  items: Adjustment[];
  canManage: boolean;
  onCancel: (a: Adjustment) => void;
  empty: string;
}) {
  if (items.length === 0) return <Empty title={empty} />;
  return (
    <div className="space-y-2">
      {items.map((a) => {
        const off = a.status === "cancelled";
        const amount =
          a.kind === "money" ? money(a.amount) : `${a.amount > 0 ? "+" : ""}${a.amount} ${Math.abs(a.amount) === 1 ? "نقطة" : "نقاط"}`;
        const color = a.kind === "money" || a.amount < 0 ? "text-red-600" : "text-green-700";
        return (
          <div key={a.id} className={`rounded-xl border border-gray-200 bg-white px-4 py-3 ${off ? "opacity-50" : ""}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className={`text-lg font-bold ${color} ${off ? "line-through" : ""}`}>{amount}</span>
                {a.kind === "money" && a.status === "active" && <Pill tone="red">مستحق</Pill>}
                {a.status === "deducted" && <Pill tone="green">{`انخصم ${dateAr(a.deducted_at)}`}</Pill>}
                {off && <Pill>ملغي</Pill>}
                {a.is_lie && <Pill tone="red">⚠️ مخالفة كذب</Pill>}
                {a.kind === "money" && (a.seen_at ? <Pill tone="blue">شافه</Pill> : <Pill>ما شافهش</Pill>)}
              </div>
              {canManage && a.status === "active" && (
                <button className="rounded px-2 py-1 text-xs text-red-600 hover:bg-red-50" onClick={() => onCancel(a)}>
                  إلغاء
                </button>
              )}
            </div>
            <p className="mt-1 text-sm text-gray-800">{a.reason}</p>
            <p className="mt-0.5 text-[11px] text-gray-400">
              {[a.task_title && `على: ${a.task_title}`, `${a.created_by_name ?? ""} · ${dateAr(a.created_at)}`].filter(Boolean).join(" — ")}
            </p>
            {off && a.cancel_reason && <p className="mt-0.5 text-[11px] text-gray-500">{`لغاه ${a.cancelled_by_name ?? ""}: ${a.cancel_reason}`}</p>}
          </div>
        );
      })}
    </div>
  );
}

/** "مخالفة كذب": pick the task, say what happened, optional money. */
function LieDialog({ userId, name, tasks, onClose }: { userId: string; name: string; tasks: TaskPointsRow[]; onClose: () => void }) {
  const report = useReportEngineerLie();
  const { data: versions } = useRulesList();
  // the rules in force now: their default money for a lie fills the box
  // rules start on any day now (20261124150000): compare with today, Libya time
  const now = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
  const rules = (versions ?? []).find((r) => r.effective_month.slice(0, 10) <= now);
  const ruleMoney = Number(rules?.lie_engineer_money ?? 0);
  const ruleMoneyText = ruleMoney > 0 ? String(ruleMoney) : "";
  const [taskId, setTaskId] = useState("");
  const [reason, setReason] = useState("");
  const [money, setMoney] = useState<string | null>(null);
  const moneyValue = money ?? ruleMoneyText;
  const ok = !!taskId && reason.trim().length >= 3;
  return (
    <Dialog isOpen onClose={onClose}>
      <div className="space-y-4" dir="rtl">
        <h3 className="flex items-center gap-2 text-lg font-bold text-red-700">
          <AlertTriangle className="h-5 w-5" /> {`مخالفة كذب على ${name}`}
        </h3>
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {`المهمة اللي تختارها تولّي صفر نقاط، وينقص ${rules?.lie_engineer_points ?? 20} نقطة من الشهر، ويوصله إشعار مميز.`}
        </p>
        <Field label="على أنهي مهمة">
          <select className={inputCls} value={taskId} onChange={(e) => setTaskId(e.target.value)}>
            <option value="">اختار المهمة</option>
            {tasks.map((t) => (
              <option key={t.task_id} value={t.task_id}>
                {t.title}
              </option>
            ))}
          </select>
        </Field>
        <Field label="شن صار" hint="يشوفه المهندس">
          <textarea className={inputCls} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلاً: علّمها كملت والشغل ما كملش" />
        </Field>
        <Field
          label="خصم فلوس (د.ل)"
          hint={ruleMoney > 0 ? `حسب القواعد ${ruleMoney} د.ل — تقدر تبدله، ولا تمسحه لو ما تبيش خصم` : "اختياري — فاضي = بدون خصم"}
        >
          <input className={inputCls} type="number" min={0} value={moneyValue} onChange={(e) => setMoney(e.target.value)} />
        </Field>
        <ErrorLine error={report.error} />
        <div className="flex gap-2">
          <Button
            variant="error"
            loading={report.isPending}
            disabled={!ok}
            onClick={() =>
              // always explicit: 0 means "no money" even when the rules say otherwise
              report.mutate({ userId, taskId, reason, money: Number(moneyValue) > 0 ? Number(moneyValue) : 0 }, { onSuccess: onClose })
            }
          >
            سجّل المخالفة
          </Button>
          <Button variant="muted" onClick={onClose}>
            رجوع
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function AddDialog({
  userId,
  kind,
  name,
  tasks,
  onClose,
}: {
  userId: string;
  kind: AddKind;
  name: string;
  tasks: TaskPointsRow[];
  onClose: () => void;
}) {
  const add = useAddAdjustment();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [taskId, setTaskId] = useState("");
  const n = Number(amount);
  const ok = n > 0 && reason.trim().length >= 3;

  const copy = {
    plus: { title: `زيد نقاط لـ ${name}`, unit: "كم نقطة", help: "تتزاد على نقاطه في الشهر الحالي وترفع تقييمه.", btn: "زيد", variant: "success" as const },
    minus: { title: `نقّص نقاط من ${name}`, unit: "كم نقطة", help: "تنقص من نقاطه في الشهر الحالي وتنزل تقييمه.", btn: "نقّص", variant: "warning" as const },
    money: {
      title: `خصم فلوس على ${name}`,
      unit: "المبلغ (د.ل)",
      help: "يوصله إشعار، وينحفظ «مستحق» لين المالية تخصمه من المرتب. نقاطه ما تتأثرش.",
      btn: "سجّل الخصم",
      variant: "error" as const,
    },
  }[kind];

  const save = () =>
    add.mutate(
      {
        userId,
        kind: kind === "money" ? "money" : "points",
        amount: kind === "minus" ? -n : n,
        reason,
        taskId: taskId || null,
      },
      { onSuccess: onClose },
    );

  return (
    <Dialog isOpen onClose={onClose}>
      <div className="space-y-4" dir="rtl">
        <h3 className="text-lg font-bold text-gray-900">{copy.title}</h3>
        <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600">{copy.help}</p>
        <Field label={copy.unit}>
          <input className={inputCls} type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        </Field>
        <Field label="السبب" hint={kind === "money" ? "يشوفه المهندس" : undefined}>
          <textarea className={inputCls} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {tasks.length > 0 && (
          <Field label="على مهمة (اختياري)">
            <select className={inputCls} value={taskId} onChange={(e) => setTaskId(e.target.value)}>
              <option value="">— بدون —</option>
              {tasks.map((t) => (
                <option key={t.task_id} value={t.task_id}>
                  {t.title}
                </option>
              ))}
            </select>
          </Field>
        )}
        <ErrorLine error={add.error} />
        <div className="flex gap-2">
          <Button variant={copy.variant} loading={add.isPending} disabled={!ok} onClick={save}>
            {copy.btn}
          </Button>
          <Button variant="muted" onClick={onClose}>
            رجوع
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
