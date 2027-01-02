import { FileText, RefreshCw, Send, Smartphone } from "lucide-react";
import { useMemo, useState } from "react";
import Button from "../../components/ui/Button";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import {
  Empty,
  ErrorLine,
  FilterBar,
  Field,
  Kpi,
  KpiRow,
  Loading,
  PageShell,
  Pill,
  SearchBox,
  SegTabs,
  inputCls,
  selectCls,
} from "../../components/performance/PerfUi";
import {
  METHOD_LABEL,
  REQUEST_STATUS,
  fillTemplate,
  useClientAppRows,
  useClientPayments,
  useDeleteTemplate,
  usePaymentTemplates,
  usePublishSnapshots,
  useSaveTemplate,
  useSendRequests,
  useStatementPaths,
  openStatement,
  type ClientAppRow,
  type PaymentMethod,
  type RequestItem,
} from "../../hooks/finance/useClientApp";
import { useProjects } from "../../hooks/useProjects";
import {
  statementContents,
  statementNotice,
  statementNoticeFor,
  totalsByCurrency,
} from "../../utils/finance/currencyTotals";
import ClientPaymentsTab from "./ClientPaymentsTab";

// =====================================================================
// تطبيق الزبائن — one row per project. Finance fills cash / bank amounts
// on any number of rows and sends them in one go (cash + bank on one row
// = two requests), and pushes fresh numbers to the clients' app for the
// ticked rows. The client opening the payments tab marks a request seen.
// =====================================================================

const money = (n: number | null | undefined) =>
  n == null
    ? "—"
    : `${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

const dateTime = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(iso);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${d.getDate()}/${d.getMonth() + 1} ${hh}:${mm}`;
};

const STATUS_AR: Record<
  string,
  { label: string; tone: "gray" | "green" | "red" | "amber" | "blue" }
> = {
  active: { label: "نشط", tone: "green" },
  paused: { label: "متوقف", tone: "red" },
  completed: { label: "مكتمل", tone: "gray" },
};

type Amounts = Record<string, { cash: string; bank: string }>;

const num = (s: string | undefined) => {
  const n = Number((s ?? "").replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export default function ClientAppPage() {
  const rowsQ = useClientAppRows();
  const templatesQ = usePaymentTemplates();
  const send = useSendRequests();
  const publish = usePublishSnapshots();

  const [q, setQ] = useState("");
  const [amounts, setAmounts] = useState<Amounts>({});
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [templateId, setTemplateId] = useState<string>("");
  const [due, setDue] = useState<string>("");
  const [confirmSend, setConfirmSend] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingTemplates, setEditingTemplates] = useState(false);
  const [view, setView] = useState<"projects" | "payments">("projects");
  const paymentsQ = useClientPayments();
  const toReview = (paymentsQ.data ?? []).filter(
    (p) => p.status === "submitted",
  ).length;

  const rows = rowsQ.data ?? [];
  const statementsQ = useStatementPaths(rows.map((r) => r.project_id));
  const statements = statementsQ.data;
  const templates = templatesQ.data ?? [];
  // The ticked projects with deposits the statement leaves out (LYD only).
  const { projects } = useProjects();
  const lydOnlyNotice = statementNoticeFor(
    projects
      .filter((p) => checked.has(p.id))
      .map((p) => ({
        name: p.name,
        notice: statementNotice(
          totalsByCurrency(p.project_balances, (b) => b.total_transactions),
        ),
      })),
  );
  const contents = statementContents(
    [...checked].map((id) => projects.find((p) => p.id === id)),
  );
  const template = templates.find((t) => t.id === templateId) ?? templates[0];

  const shown = useMemo(() => {
    const s = q.trim();
    if (!s) return rows;
    return rows.filter((r) =>
      [
        r.client_name,
        r.project_name,
        r.client_phone ?? "",
        String(r.project_serial ?? ""),
      ].some((x) => x.includes(s)),
    );
  }, [rows, q]);

  // Requests built from every row with an amount (only rows whose client can log in).
  const items: RequestItem[] = useMemo(() => {
    const out: RequestItem[] = [];
    for (const r of rows) {
      if (!r.has_login) continue;
      const a = amounts[r.project_id];
      if (!a) continue;
      (["cash", "bank"] as PaymentMethod[]).forEach((m) => {
        const amount = num(a[m]);
        if (!amount) return;
        out.push({
          project_id: r.project_id,
          amount,
          method: m,
          due_date: due || null,
          message: template
            ? fillTemplate(template.body, {
                client: r.client_name,
                project: r.project_name,
                amount,
                method: m,
                due: due || null,
              })
            : "",
        });
      });
    }
    return out;
  }, [rows, amounts, due, template]);

  const total = items.reduce((s, i) => s + i.amount, 0);
  const allShownChecked =
    shown.length > 0 && shown.every((r) => checked.has(r.project_id));
  const withLogin = rows.filter((r) => r.has_login).length;

  const setAmount = (id: string, m: PaymentMethod, v: string) =>
    setAmounts((prev) => ({
      ...prev,
      [id]: { cash: prev[id]?.cash ?? "", bank: prev[id]?.bank ?? "", [m]: v },
    }));

  const toggle = (id: string) =>
    setChecked((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const toggleAll = () =>
    setChecked((prev) => {
      const n = new Set(prev);
      if (allShownChecked) shown.forEach((r) => n.delete(r.project_id));
      else shown.forEach((r) => n.add(r.project_id));
      return n;
    });

  const doSend = () =>
    send.mutate(items, {
      onSuccess: (count) => {
        setConfirmSend(false);
        setAmounts({});
        setNotice(`تم إرسال ${count} طلب دفعة.`);
      },
      onError: () => setConfirmSend(false),
    });

  const doPublish = () =>
    publish.mutate([...checked], {
      onSuccess: (res) => {
        setConfirmPublish(false);
        setChecked(new Set());
        const skipped = res?.skipped ?? [];
        const names = skipped
          .map(
            (s) =>
              `${rows.find((r) => r.project_id === s.project)?.project_name ?? s.project}: ${s.reason}`,
          )
          .join(" — ");
        const failed = res?.statements_failed ?? [];
        const failedNames = failed
          .map(
            (f) =>
              `${rows.find((r) => r.project_id === f.project_id)?.project_name ?? f.project_id}: ${f.reason}`,
          )
          .join(" — ");
        setNotice(
          `تم تحديث ${res?.published ?? 0} مشروع.` +
            (skipped.length ? ` لم يُحدَّث ${skipped.length}: ${names}` : "") +
            (failed.length
              ? ` تعذّر إنشاء كشف الحساب لـ ${failed.length}: ${failedNames}`
              : "") +
            statementNoticeFor(
              (res?.statement_notices ?? []).map((n) => ({
                name:
                  rows.find((r) => r.project_id === n.project_id)?.project_name ??
                  n.project_id,
                notice: n.notice,
              })),
            ),
        );
      },
      onError: () => setConfirmPublish(false),
    });

  return (
    <PageShell
      title="تطبيق الزبائن"
      subtitle="اطلب دفعات من الزبائن وحدِّث الأرقام التي تظهر لهم في التطبيق. إدخال مبلغ نقدي ومصرفي في السطر نفسه يُنشئ طلبين."
      actions={
        view === "projects" && (
          <>
            <Button
              variant="primary-outline"
              size="sm"
              disabled={checked.size === 0}
              loading={publish.isPending}
              onClick={() => setConfirmPublish(true)}
            >
              <RefreshCw className="ml-1 h-4 w-4" />
              تحديث البيانات ({checked.size})
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={items.length === 0}
              loading={send.isPending}
              onClick={() => setConfirmSend(true)}
            >
              <Send className="ml-1 h-4 w-4" />
              إرسال الطلبات ({items.length})
            </Button>
          </>
        )
      }
    >
      <ErrorLine
        error={rowsQ.error ?? send.error ?? publish.error ?? templatesQ.error}
      />
      {notice && (
        <div className="flex items-center justify-between rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-800">
          <span>{notice}</span>
          <button
            className="text-green-700 hover:underline"
            onClick={() => setNotice(null)}
          >
            إغلاق
          </button>
        </div>
      )}

      <KpiRow>
        <Kpi label="مشاريع" value={rows.length} />
        <Kpi label="زبائن لديهم حساب" value={withLogin} tone="blue" />
        <Kpi
          label="إيصالات تحت المراجعة"
          value={toReview}
          tone={toReview ? "amber" : "gray"}
        />
        <Kpi
          label="جاهزة للإرسال"
          value={items.length ? `${items.length} · ${money(total)} د.ل` : 0}
          tone={items.length ? "green" : "gray"}
        />
      </KpiRow>

      <SegTabs<"projects" | "payments">
        value={view}
        onChange={setView}
        tabs={[
          { id: "projects", label: "المشاريع", count: rows.length },
          { id: "payments", label: "الدفعات", count: toReview || undefined },
        ]}
      />

      {view === "payments" ? (
        <>
          <FilterBar>
            <SearchBox
              value={q}
              onChange={setQ}
              placeholder="ابحث باسم الزبون أو المشروع"
            />
          </FilterBar>
          <ClientPaymentsTab search={q} />
        </>
      ) : (
        <>
          <FilterBar>
            <SearchBox
              value={q}
              onChange={setQ}
              placeholder="ابحث باسم الزبون أو المشروع أو الرقم"
            />
            <select
              className={selectCls}
              value={template?.id ?? ""}
              onChange={(e) => setTemplateId(e.target.value)}
            >
              {templates.length === 0 && <option value="">بدون قالب</option>}
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditingTemplates(true)}
            >
              <FileText className="ml-1 h-4 w-4" />
              القوالب
            </Button>
            <label className="flex items-center gap-2 text-sm text-gray-600">
              آخر موعد
              <input
                type="date"
                className={selectCls}
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </label>
          </FilterBar>

          {rowsQ.isLoading ? (
            <Loading />
          ) : shown.length === 0 ? (
            <Empty
              icon={Smartphone}
              title="لا توجد مشاريع"
              hint="تظهر هنا المشاريع المرتبطة بزبون والتي لديك صلاحية الاطلاع على ماليتها."
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-xs text-gray-600">
                  <tr>
                    <th className="w-10 px-3 py-2">
                      <input
                        type="checkbox"
                        checked={allShownChecked}
                        onChange={toggleAll}
                        aria-label="اختيار الكل"
                      />
                    </th>
                    <th className="px-3 py-2 text-right">الزبون / المشروع</th>
                    <th className="px-3 py-2 text-right">رصيد نقدي</th>
                    <th className="px-3 py-2 text-right">رصيد مصرف</th>
                    <th className="px-3 py-2 text-right">طلب نقدي</th>
                    <th className="px-3 py-2 text-right">طلب مصرف</th>
                    <th className="px-3 py-2 text-right">آخر طلب</th>
                    <th className="px-3 py-2 text-right">آخر تحديث</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {shown.map((r) => (
                    <Row
                      key={r.project_id}
                      r={r}
                      checked={checked.has(r.project_id)}
                      onToggle={() => toggle(r.project_id)}
                      cash={amounts[r.project_id]?.cash ?? ""}
                      bank={amounts[r.project_id]?.bank ?? ""}
                      onAmount={(m, v) => setAmount(r.project_id, m, v)}
                      statementPath={statements?.get(r.project_id)?.statement_path ?? null}
                      onError={setNotice}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={confirmSend}
        onCancel={() => setConfirmSend(false)}
        onConfirm={doSend}
        loading={send.isPending}
        title="إرسال طلبات الدفع"
        message={`سيتم إرسال ${items.length} طلب بإجمالي ${money(total)} د.ل، وسيصل إشعار إلى كل زبون. هل تريد المتابعة؟`}
        confirmLabel="إرسال"
        cancelLabel="إلغاء"
        confirmVariant="primary"
      />
      <ConfirmDialog
        open={confirmPublish}
        onCancel={() => setConfirmPublish(false)}
        onConfirm={doPublish}
        loading={publish.isPending}
        title="تحديث بيانات الزبائن"
        message={`سيتم تحديث أرقام ${checked.size} مشروع في تطبيق الزبائن، وإرسال كشف حساب (نفس طباعة «كامل») لكل مشروع، وإشعار أصحابها. كشف الحساب يحتوي ${contents}، حتى لو كانت مخفية في شاشة التطبيق.${lydOnlyNotice} هل تريد المتابعة؟`}
        confirmLabel="تحديث"
        cancelLabel="إلغاء"
        confirmVariant="primary"
      />
      {editingTemplates && (
        <TemplatesDialog onClose={() => setEditingTemplates(false)} />
      )}
    </PageShell>
  );
}

function Row({
  r,
  checked,
  onToggle,
  cash,
  bank,
  onAmount,
  statementPath,
  onError,
}: {
  r: ClientAppRow;
  checked: boolean;
  onToggle: () => void;
  cash: string;
  bank: string;
  onAmount: (m: PaymentMethod, v: string) => void;
  /** The client statement PDF sent with the last update, if any. */
  statementPath: string | null;
  onError: (msg: string) => void;
}) {
  const st = STATUS_AR[r.project_status] ?? {
    label: r.project_status,
    tone: "gray" as const,
  };
  const lr = r.latest_request;
  const lrs = lr ? REQUEST_STATUS[lr.status] : null;
  const amountCls =
    "w-28 rounded-lg border border-gray-300 px-2 py-1.5 text-sm focus:border-blue-500 focus:outline-none disabled:bg-gray-100";

  return (
    <tr className={checked ? "bg-blue-50/40" : undefined}>
      <td className="px-3 py-2 text-center">
        <input type="checkbox" checked={checked} onChange={onToggle} />
      </td>
      <td className="px-3 py-2">
        <div className="font-medium text-gray-900">{r.client_name}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
          <span>
            {r.project_name}
            {r.project_serial != null && ` · #${r.project_serial}`}
          </span>
          <Pill tone={st.tone}>{st.label}</Pill>
          {!r.has_login && <Pill tone="red">بدون حساب</Pill>}
        </div>
      </td>
      <td
        className={`px-3 py-2 tabular-nums ${Number(r.cash) < 0 ? "text-red-600" : "text-gray-800"}`}
      >
        {money(r.cash)}
      </td>
      <td
        className={`px-3 py-2 tabular-nums ${Number(r.bank) < 0 ? "text-red-600" : "text-gray-800"}`}
      >
        {money(r.bank)}
      </td>
      <td className="px-3 py-2">
        <input
          className={amountCls}
          inputMode="decimal"
          placeholder="0"
          disabled={!r.has_login}
          value={cash}
          onChange={(e) => onAmount("cash", e.target.value)}
        />
      </td>
      <td className="px-3 py-2">
        <input
          className={amountCls}
          inputMode="decimal"
          placeholder="0"
          disabled={!r.has_login}
          value={bank}
          onChange={(e) => onAmount("bank", e.target.value)}
        />
      </td>
      <td className="px-3 py-2">
        {lr && lrs ? (
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5">
              <Pill tone={lrs.tone}>{lrs.label}</Pill>
              {r.open_requests > 1 && (
                <span className="text-xs text-gray-500">
                  +{r.open_requests - 1}
                </span>
              )}
            </div>
            <div className="text-xs text-gray-500">
              {money(lr.amount)} د.ل · {METHOD_LABEL[lr.method]}
            </div>
            <div className="text-xs text-gray-400">
              أُرسل {dateTime(lr.created_at)}
              {lr.seen_at && ` · اطّلع ${dateTime(lr.seen_at)}`}
            </div>
          </div>
        ) : (
          <span className="text-xs text-gray-400">—</span>
        )}
      </td>
      <td className="px-3 py-2 text-xs text-gray-500">
        <div className="flex items-center gap-2">
          <span>{dateTime(r.last_published)}</span>
          {statementPath && (
            <button
              type="button"
              title="كشف الحساب المرسل إلى الزبون"
              onClick={() =>
                openStatement(statementPath).catch((e: Error) =>
                  onError(`تعذّر فتح كشف الحساب: ${e.message}`),
                )
              }
              className="rounded-md p-1 text-red-600 hover:bg-red-50"
            >
              <FileText className="h-4 w-4" />
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

function TemplatesDialog({ onClose }: { onClose: () => void }) {
  const { data } = usePaymentTemplates();
  const save = useSaveTemplate();
  const del = useDeleteTemplate();
  const [editing, setEditing] = useState<{
    id: string | null;
    name: string;
    body: string;
  } | null>(null);
  const templates = data ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-900">
            قوالب رسالة طلب الدفع
          </h2>
          <button
            className="text-sm text-gray-500 hover:underline"
            onClick={onClose}
          >
            إغلاق
          </button>
        </div>
        <ErrorLine error={save.error ?? del.error} />

        {editing ? (
          <div className="space-y-3">
            <Field label="اسم القالب">
              <input
                className={inputCls}
                value={editing.name}
                onChange={(e) =>
                  setEditing({ ...editing, name: e.target.value })
                }
              />
            </Field>
            <Field
              label="نص الرسالة (بالفصحى)"
              hint="الحقول: {اسم الزبون} {المشروع} {المبلغ} {طريقة الدفع} {آخر موعد}"
            >
              <textarea
                className={`${inputCls} min-h-[120px]`}
                value={editing.body}
                onChange={(e) =>
                  setEditing({ ...editing, body: e.target.value })
                }
              />
            </Field>
            <div className="flex gap-2">
              <Button
                size="sm"
                loading={save.isPending}
                disabled={!editing.name.trim() || !editing.body.trim()}
                onClick={() =>
                  save.mutate(editing, { onSuccess: () => setEditing(null) })
                }
              >
                حفظ
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setEditing(null)}
              >
                رجوع
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {templates.map((t) => (
              <div key={t.id} className="rounded-lg border border-gray-200 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-gray-900">{t.name}</span>
                  <div className="flex gap-2">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        setEditing({ id: t.id, name: t.name, body: t.body })
                      }
                    >
                      تعديل
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      loading={del.isPending}
                      onClick={() => del.mutate(t.id)}
                    >
                      حذف
                    </Button>
                  </div>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-xs text-gray-600">
                  {t.body}
                </p>
              </div>
            ))}
            <Button
              size="sm"
              variant="primary-outline"
              onClick={() => setEditing({ id: null, name: "", body: "" })}
            >
              قالب جديد
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
