import { ArrowRight, Gavel } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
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
  PageShell,
  Pill,
  ReasonDialog,
  SegTabs,
} from "../../components/performance/PerfUi";
import { useCan } from "../../hooks/permissions/useCan";
import {
  dateAr,
  money,
  useAddContractorPenalty,
  useCancelContractorPenalty,
  useContractorDetail,
  type ContractorPenalty,
} from "../../hooks/performance/usePerformance";

// =====================================================================
// One contractor's penalties, every project. Tabs: مستحقة (not yet
// taken — can be cancelled) / انخصمت / ملغية. "غرامة جديدة" picks one of
// his projects. Same contracts functions as the agreements screens
// (their reason needs 15 letters).
// =====================================================================

type Tab = "due" | "taken" | "cancelled";

export default function ContractorDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data: d, isLoading, error } = useContractorDetail(id);
  const { can: canManage } = useCan("manage_performance");
  const [tab, setTab] = useState<Tab>("due");
  const [adding, setAdding] = useState(false);
  const [cancelling, setCancelling] = useState<ContractorPenalty | null>(null);
  const cancel = useCancelContractorPenalty();

  const backLink = (
    <Link to="/performance/contractors" className="inline-flex items-center gap-1 text-sm text-blue-600 hover:underline">
      <ArrowRight size={14} /> كل المقاولين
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
      <PageShell title="المقاول">
        {backLink}
        <ErrorLine error={error ?? "ما لقيناش المقاول"} />
      </PageShell>
    );
  }

  const due = d.penalties.filter((p) => p.status === "approved" && !p.payment_number);
  const taken = d.penalties.filter((p) => p.status === "approved" && p.payment_number);
  const off = d.penalties.filter((p) => p.status === "cancelled");
  const sum = (xs: ContractorPenalty[]) => xs.reduce((s, p) => s + Number(p.amount), 0);
  const shown = tab === "due" ? due : tab === "taken" ? taken : off;

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 pt-6" dir="rtl">
      {backLink}
      <Card>
        <div className="flex flex-wrap items-center gap-4 p-4">
          <Avatar name={d.name} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-bold text-gray-900">{d.name}</h1>
            <p className="text-sm text-gray-500">{`مقاول · ${d.projects.length} مشروع`}</p>
          </div>
          {canManage && d.projects.length > 0 && (
            <Button size="sm" variant="error" onClick={() => setAdding(true)}>
              <Gavel className="ml-1 h-4 w-4" /> غرامة جديدة
            </Button>
          )}
        </div>
      </Card>

      <KpiRow>
        <Kpi label="مستحقة" value={money(sum(due))} tone={due.length ? "red" : "gray"} hint="تنخصم من دفعته الجاية في مشروعها" />
        <Kpi label="انخصمت" value={money(sum(taken))} tone="green" />
        <Kpi label="عدد الغرامات" value={due.length + taken.length} />
        <Kpi label="ملغية" value={off.length} />
      </KpiRow>

      <SegTabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "due", label: "مستحقة", count: due.length },
          { id: "taken", label: "انخصمت", count: taken.length },
          { id: "cancelled", label: "ملغية", count: off.length },
        ]}
      />

      {shown.length === 0 ? (
        <Empty title={tab === "due" ? "ما عليه حتى غرامة مستحقة" : tab === "taken" ? "ما انخصمت حتى غرامة" : "ما فيش غرامات ملغية"} />
      ) : (
        <div className="space-y-2">
          {shown.map((p) => (
            <div key={p.id} className={`rounded-xl border border-gray-200 bg-white px-4 py-3 ${p.status === "cancelled" ? "opacity-60" : ""}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-lg font-bold text-red-600 ${p.status === "cancelled" ? "line-through" : ""}`}>{money(p.amount)}</span>
                  <Pill tone={p.kind === "delay" ? "amber" : p.kind === "lie" ? "red" : "gray"}>
                    {p.kind === "delay" ? "تأخير (تلقائية)" : p.kind === "lie" ? "⚠️ بلاغ كاذب" : "يدوية"}
                  </Pill>
                  <Pill tone="blue">{p.project_name}</Pill>
                  {p.payment_number && <Pill tone="green">{`انخصمت في دفعة ${p.payment_number}`}</Pill>}
                  {p.seen_at ? <Pill tone="blue">{`شافها ${dateAr(p.seen_at)}`}</Pill> : p.status === "approved" && <Pill>ما شافهاش</Pill>}
                </div>
                {canManage && p.status === "approved" && !p.payment_number && (
                  <button className="rounded px-2 py-1 text-xs text-red-600 hover:bg-red-50" onClick={() => setCancelling(p)}>
                    إلغاء
                  </button>
                )}
              </div>
              <p className="mt-1 text-sm text-gray-800">{p.reason}</p>
              {p.kind === "delay" && p.suggested_amount != null && Number(p.suggested_amount) !== Number(p.amount) && (
                <p className="mt-0.5 text-xs text-amber-700">{`المهندس عدّلها — المقترحة كانت ${money(p.suggested_amount)}${p.calc?.note ? `: ${p.calc.note}` : ""}`}</p>
              )}
              <p className="mt-0.5 text-[11px] text-gray-400">
                {[p.task_title && `على: ${p.task_title}`, `${p.created_by_name ?? ""} · ${dateAr(p.created_at)}`].filter(Boolean).join(" — ")}
              </p>
              {p.status === "cancelled" && p.cancel_reason && (
                <p className="mt-0.5 text-[11px] text-gray-500">{`لغاها ${p.cancelled_by_name ?? ""}: ${p.cancel_reason}`}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {adding && id && <AddPenaltyDialog contractorId={id} name={d.name} projects={d.projects} onClose={() => setAdding(false)} />}
      <ReasonDialog
        open={!!cancelling}
        title="إلغاء الغرامة"
        message={cancelling ? `${money(cancelling.amount)} — ${cancelling.project_name}: ${cancelling.reason}` : undefined}
        confirmLabel="ألغيها"
        minLength={15}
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

function AddPenaltyDialog({
  contractorId,
  name,
  projects,
  onClose,
}: {
  contractorId: string;
  name: string;
  projects: { id: string; name: string }[];
  onClose: () => void;
}) {
  const add = useAddContractorPenalty();
  const [projectId, setProjectId] = useState(projects.length === 1 ? projects[0].id : "");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const left = 15 - reason.trim().length;
  const ok = !!projectId && Number(amount) > 0 && left <= 0;

  return (
    <Dialog isOpen onClose={onClose}>
      <div className="space-y-4" dir="rtl">
        <h3 className="text-lg font-bold text-gray-900">{`غرامة على ${name}`}</h3>
        <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600">تنخصم من دفعته الجاية في المشروع اللي تختاره، ويوصله إشعار.</p>
        <Field label="المشروع">
          <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">اختار المشروع</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="المبلغ (د.ل)">
          <input className={inputCls} type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="السبب" hint={left > 0 ? `يشوفه المقاول — باقي ${left} حرف على الأقل` : "يشوفه المقاول"}>
          <textarea className={inputCls} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorLine error={add.error} />
        <div className="flex gap-2">
          <Button variant="error" loading={add.isPending} disabled={!ok} onClick={() => add.mutate({ projectId, contractorId, amount: Number(amount), reason }, { onSuccess: onClose })}>
            سجّل الغرامة
          </Button>
          <Button variant="muted" onClick={onClose}>
            رجوع
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
