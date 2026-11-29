import { CheckCircle2, Wallet } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import Button from "../../components/ui/Button";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import {
  Avatar,
  Empty,
  ErrorLine,
  FilterBar,
  Kpi,
  KpiRow,
  Loading,
  PageShell,
  Pill,
  ReasonDialog,
  SearchBox,
  SegTabs,
} from "../../components/performance/PerfUi";
import { useCan } from "../../hooks/permissions/useCan";
import { dateAr, matches, money, useCancelAdjustment, useMarkDeducted, useMoneyDue, type Adjustment } from "../../hooks/performance/usePerformance";

// =====================================================================
// خصومات المهندسين — "مستحق" until finance takes it from the salary and
// presses "انخصم" (manage_employee_deductions); the admin may cancel one
// still due (manage_performance). Linking to payroll comes later.
// =====================================================================

type Tab = "active" | "deducted";

export default function DeductionsPage() {
  const { data, isLoading, error } = useMoneyDue();
  const { can: canMark } = useCan("manage_employee_deductions");
  const { can: canManage } = useCan("manage_performance");
  const mark = useMarkDeducted();
  const cancel = useCancelAdjustment();
  const [cancelling, setCancelling] = useState<Adjustment | null>(null);
  const [marking, setMarking] = useState<Adjustment | null>(null);
  const [tab, setTab] = useState<Tab>("active");
  const [q, setQ] = useState("");

  const all = data ?? [];
  const due = all.filter((a) => a.status === "active");
  const done = all.filter((a) => a.status === "deducted");
  const list = (tab === "active" ? due : done).filter((a) => matches(q, a.name, a.reason));
  const sum = (xs: Adjustment[]) => xs.reduce((s, a) => s + Number(a.amount), 0);
  const people = new Set(due.map((a) => a.user_id)).size;

  return (
    <PageShell title="خصومات المهندسين" subtitle="خصم يسجله الأدمن على مهندس. المالية تخصمه من المرتب وتضغط «انخصم».">
      <ErrorLine error={error ?? mark.error} />
      <KpiRow>
        <Kpi label="مستحقة" value={money(sum(due))} tone={due.length ? "red" : "gray"} />
        <Kpi label="عددها" value={due.length} />
        <Kpi label="على كم مهندس" value={people} />
        <Kpi label="انخصمت" value={money(sum(done))} tone="green" />
      </KpiRow>

      <FilterBar>
        <SearchBox value={q} onChange={setQ} placeholder="ابحث باسم المهندس" />
      </FilterBar>

      <SegTabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "active", label: "مستحقة", count: due.length },
          { id: "deducted", label: "انخصمت", count: done.length },
        ]}
      />

      {isLoading ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty icon={Wallet} title={tab === "active" ? "ما فيش خصومات مستحقة" : "ما انخصم حتى خصم"} />
      ) : (
        <div className="space-y-2">
          {list.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center gap-4 rounded-xl border border-gray-200 bg-white px-4 py-3">
              <Avatar name={a.name ?? ""} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Link to={`/performance/engineers/${a.user_id}`} className="font-semibold text-gray-900 hover:underline">
                    {a.name}
                  </Link>
                  {a.seen_at ? <Pill tone="blue">شافه</Pill> : <Pill>ما شافهش</Pill>}
                  {a.status === "deducted" && <Pill tone="green">{`انخصم ${dateAr(a.deducted_at)} — ${a.deducted_by_name ?? ""}`}</Pill>}
                </div>
                <p className="mt-0.5 text-sm text-gray-700">{a.reason}</p>
                <p className="text-[11px] text-gray-400">
                  {[a.task_title && `على: ${a.task_title}`, `${a.created_by_name ?? ""} · ${dateAr(a.created_at)}`].filter(Boolean).join(" — ")}
                </p>
              </div>
              <span className="text-lg font-bold text-red-600">{money(a.amount)}</span>
              {a.status === "active" && (
                <div className="flex items-center gap-2">
                  {canMark && (
                    <Button size="sm" variant="success" onClick={() => setMarking(a)}>
                      <CheckCircle2 className="ml-1 h-4 w-4" /> انخصم
                    </Button>
                  )}
                  {canManage && (
                    <button className="rounded px-2 py-1 text-xs text-red-600 hover:bg-red-50" onClick={() => setCancelling(a)}>
                      إلغاء
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={!!marking}
        title="انخصم من المرتب؟"
        message={marking ? `${marking.name} — ${money(marking.amount)}` : undefined}
        confirmLabel="نعم، انخصم"
        loading={mark.isPending}
        onCancel={() => setMarking(null)}
        onConfirm={() => marking && mark.mutate(marking.id, { onSuccess: () => setMarking(null) })}
      />
      <ReasonDialog
        open={!!cancelling}
        title="إلغاء الخصم"
        message={cancelling ? `${cancelling.name} — ${money(cancelling.amount)}: ${cancelling.reason}` : undefined}
        confirmLabel="ألغيه"
        loading={cancel.isPending}
        error={cancel.error}
        onClose={() => {
          setCancelling(null);
          cancel.reset();
        }}
        onConfirm={(reason) => cancelling && cancel.mutate({ id: cancelling.id, reason }, { onSuccess: () => setCancelling(null) })}
      />
    </PageShell>
  );
}
