import {
  AlertTriangle,
  Check,
  ExternalLink,
  FileText,
  Printer,
  Receipt,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import Button from "../../components/ui/Button";
import Dialog from "../../components/ui/Dialog";
import {
  Empty,
  ErrorLine,
  Field,
  FilterBar,
  Loading,
  PageShell,
  Pill,
  ReasonDialog,
  SearchBox,
  SegTabs,
  inputCls,
  selectCls,
} from "../../components/performance/PerfUi";
import { useBookProject } from "../../hooks/projects/useBookProjects";
import {
  PHASE_LABEL,
  PURCHASE_STATUS,
  isPdfPath,
  useApprovePurchase,
  useInvoiceUrls,
  usePurchaseRequests,
  useRejectPurchase,
  type Purchase,
  type PurchasePhase,
  type PurchaseStatus,
} from "../../hooks/finance/usePurchases";

// «المشتريات» — shop invoices sent by engineers from the builder app.
// Approving records a material expense on the project (vendor = the shop),
// then links it to the request; the request stays in this list.

type Tab = PurchaseStatus | "all";

const money = (n: number) =>
  Number(n).toLocaleString("en-US", { maximumFractionDigits: 3 });
const when = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export default function PurchasesPage() {
  const { data, isLoading, error } = usePurchaseRequests();
  const reject = useRejectPurchase();
  const [tab, setTab] = useState<Tab>("pending");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [approving, setApproving] = useState<Purchase | null>(null);
  const [rejecting, setRejecting] = useState<Purchase | null>(null);

  const rows = useMemo(() => data ?? [], [data]);
  const counts = useMemo(() => {
    const c = { pending: 0, approved: 0, rejected: 0, all: rows.length };
    for (const r of rows) c[r.status]++;
    return c;
  }, [rows]);

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (tab === "all" || r.status === tab) &&
        (!q ||
          [r.project_name, r.vendor?.name, r.created_by_name, r.note, r.vendor?.bank_number]
            .filter(Boolean)
            .some((s) => String(s).toLowerCase().includes(q))),
    );
  }, [rows, tab, search]);

  const selected =
    list.find((r) => r.id === selectedId) ?? list[0] ?? null;

  return (
    <PageShell
      title="المشتريات"
      subtitle="فواتير المحلات التي صوّرها المهندسون — بعد القبول تُسجَّل مصروفاً على المشروع"
    >
      <SegTabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "pending", label: "قيد المراجعة", count: counts.pending },
          { id: "approved", label: "مقبولة", count: counts.approved },
          { id: "rejected", label: "مرفوضة", count: counts.rejected },
          { id: "all", label: "الكل", count: counts.all },
        ]}
      />
      <FilterBar>
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder="بحث بالمشروع أو المحل أو المهندس…"
        />
      </FilterBar>

      {isLoading ? (
        <Loading />
      ) : error ? (
        <ErrorLine error={error} />
      ) : list.length === 0 ? (
        <Empty
          icon={Receipt}
          title={tab === "pending" ? "لا توجد طلبات بانتظار المراجعة" : "لا توجد طلبات"}
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="space-y-2">
            {list.map((p) => (
              <PurchaseRow
                key={p.id}
                p={p}
                active={selected?.id === p.id}
                onClick={() => setSelectedId(p.id)}
              />
            ))}
          </div>
          {selected && (
            <PurchaseDetail
              p={selected}
              onApprove={() => setApproving(selected)}
              onReject={() => setRejecting(selected)}
            />
          )}
        </div>
      )}

      {approving && (
        <ApproveDialog purchase={approving} onClose={() => setApproving(null)} />
      )}

      <ReasonDialog
        open={!!rejecting}
        title="رفض طلب الشراء"
        message={
          rejecting
            ? `${rejecting.vendor?.name ?? ""} · ${money(rejecting.total)} د.ل — سيصل السبب إلى المهندس.`
            : undefined
        }
        confirmLabel="رفض"
        loading={reject.isPending}
        error={reject.error}
        onClose={() => setRejecting(null)}
        onConfirm={(reason) =>
          rejecting &&
          reject.mutate(
            { id: rejecting.id, reason },
            { onSuccess: () => setRejecting(null) },
          )
        }
      />
    </PageShell>
  );
}

function PurchaseRow({
  p,
  active,
  onClick,
}: {
  p: Purchase;
  active: boolean;
  onClick: () => void;
}) {
  const st = PURCHASE_STATUS[p.status];
  return (
    <button
      onClick={onClick}
      className={`block w-full rounded-xl border bg-white px-4 py-3 text-right transition ${
        active
          ? "border-primary ring-1 ring-primary"
          : p.status === "pending"
            ? "border-amber-300 hover:border-amber-400"
            : "border-gray-200 hover:border-gray-300"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-semibold text-gray-900">
          {p.vendor?.name ?? "—"}
        </span>
        <span className="shrink-0 font-bold tabular-nums text-gray-900">
          {money(p.total)} د.ل
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
        <Pill tone={st.tone}>{st.label}</Pill>
        <span className="truncate">{p.project_name}</span>
        <span>· {p.created_by_name}</span>
        <span>· {when(p.created_at)}</span>
      </div>
    </button>
  );
}

function PurchaseDetail({
  p,
  onApprove,
  onReject,
}: {
  p: Purchase;
  onApprove: () => void;
  onReject: () => void;
}) {
  const urls = useInvoiceUrls(p.files);
  const st = PURCHASE_STATUS[p.status];
  const v = p.vendor;

  return (
    <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 lg:sticky lg:top-4 lg:self-start">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-2xl font-bold tabular-nums text-gray-900">
              {money(p.total)} د.ل
            </span>
            <Pill tone={st.tone}>{st.label}</Pill>
            {p.phase && <Pill tone="gray">{PHASE_LABEL[p.phase] ?? p.phase}</Pill>}
          </div>
          <div className="text-sm text-gray-700">
            {p.project_name} · أرسلها {p.created_by_name} · {when(p.created_at)}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="primary-outline"
            disabled={!urls.data}
            onClick={() => urls.data && printPurchase(p, urls.data)}
          >
            <Printer className="ml-1 h-4 w-4" />
            طباعة
          </Button>
          {p.status === "pending" && (
            <>
              <Button size="sm" variant="success" onClick={onApprove}>
                <Check className="ml-1 h-4 w-4" />
                قبول
              </Button>
              <Button size="sm" variant="error" onClick={onReject}>
                <X className="ml-1 h-4 w-4" />
                رفض
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-2 rounded-lg bg-gray-50 p-3 text-sm sm:grid-cols-2">
        <Info label="المحل" value={v?.name} />
        <Info label="الهاتف" value={v?.phone} />
        <Info label="المصرف" value={v?.bank_name} />
        <Info label="رقم الحساب" value={v?.bank_number} mono />
        <Info label="صاحب الحساب" value={v?.bank_holder} />
        {v && v.bank_number && !v.bank_approved && (
          <div className="flex items-center gap-1 text-amber-700 sm:col-span-2">
            <AlertTriangle className="h-4 w-4" />
            الحساب أضافه مهندس ولم يُعتمد بعد — تحقّق منه قبل التحويل.
          </div>
        )}
      </div>

      {p.note && (
        <p className="text-sm text-gray-700">
          <span className="font-medium">ملاحظة المهندس: </span>
          {p.note}
        </p>
      )}
      {p.status === "rejected" && p.reject_reason && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          سبب الرفض: {p.reject_reason}
          {p.reviewed_by_name && ` — ${p.reviewed_by_name}`}
        </p>
      )}
      {p.status === "approved" && (
        <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">
          سُجّلت مصروفاً على المشروع
          {p.reviewed_by_name && ` — ${p.reviewed_by_name}`}
          {p.reviewed_at && ` · ${when(p.reviewed_at)}`}
        </p>
      )}

      <div className="space-y-3">
        {urls.isLoading && <Loading />}
        <ErrorLine error={urls.error} />
        {p.files.map((path, i) => {
          const url = urls.data?.[path];
          if (!url) return null;
          return isPdfPath(path) ? (
            <a
              key={path}
              href={url}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-3 text-sm text-primary hover:bg-gray-50"
            >
              <FileText className="h-5 w-5" />
              الفاتورة {p.files.length > 1 ? i + 1 : ""} (PDF)
              <ExternalLink className="mr-auto h-4 w-4" />
            </a>
          ) : (
            <a key={path} href={url} target="_blank" rel="noreferrer" className="block">
              <img
                src={url}
                alt={`الفاتورة ${i + 1}`}
                className="w-full rounded-lg border border-gray-200 bg-gray-50 object-contain"
              />
            </a>
          );
        })}
      </div>
    </div>
  );
}

function Info({
  label,
  value,
  mono,
}: {
  label: string;
  value: string | null | undefined;
  mono?: boolean;
}) {
  return (
    <div>
      <span className="text-gray-500">{label}: </span>
      <span className={`font-medium text-gray-900 ${mono ? "font-mono" : ""}`} dir={mono ? "ltr" : undefined}>
        {value || "—"}
      </span>
    </div>
  );
}

function ApproveDialog({
  purchase,
  onClose,
}: {
  purchase: Purchase;
  onClose: () => void;
}) {
  const { addExpense } = useBookProject(purchase.project_id);
  const approve = useApprovePurchase();
  const [phase, setPhase] = useState<PurchasePhase>(
    purchase.phase === "finishing" ? "finishing" : "construction",
  );
  const [method, setMethod] = useState<"bank" | "cash">("bank");
  const [paid, setPaid] = useState(String(purchase.total));
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [description, setDescription] = useState(
    [`مشتريات من ${purchase.vendor?.name ?? "محل"}`, purchase.note?.trim()]
      .filter(Boolean)
      .join(" — "),
  );
  // Kept once recorded, so a retry after a failed link doesn't record it twice.
  const [expenseId, setExpenseId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  const paidN = Number(paid.replace(/,/g, ""));
  const valid =
    !!purchase.vendor?.id &&
    Number.isFinite(paidN) &&
    paidN >= 0 &&
    paidN <= purchase.total &&
    !!date &&
    !!description.trim();

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      let id = expenseId;
      if (!id) {
        const { data, error } = await addExpense({
          project_id: purchase.project_id,
          description: description.trim(),
          type: "material",
          vendor_id: purchase.vendor?.id,
          phase,
          total_amount: Number(purchase.total),
          paid_amount: paidN,
          payment_method: method,
          date,
          currency: "LYD",
        });
        if (error || !data) throw error ?? new Error("تعذّر تسجيل المصروف");
        id = (data as { id: string }).id;
        setExpenseId(id);
      }
      await approve.mutateAsync({ id: purchase.id, expenseId: id });
      onClose();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onClose={busy ? () => undefined : onClose}>
      <div className="space-y-4" dir="rtl">
        <h3 className="text-lg font-bold text-gray-900">قبول طلب الشراء</h3>
        <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">
          {purchase.vendor?.name} · {money(purchase.total)} د.ل ·{" "}
          {purchase.project_name} — يُسجَّل مصروف مواد على المشروع باسم المحل.
        </p>
        {expenseId && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            المصروف سُجّل؛ بقي ربطه بالطلب — اضغط «قبول» مرة أخرى.
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="المرحلة">
            <select
              className={selectCls}
              value={phase}
              disabled={!!expenseId}
              onChange={(e) => setPhase(e.target.value as PurchasePhase)}
            >
              <option value="construction">بناء</option>
              <option value="finishing">تشطيب</option>
            </select>
          </Field>
          <Field label="طريقة الدفع">
            <select
              className={selectCls}
              value={method}
              disabled={!!expenseId}
              onChange={(e) => setMethod(e.target.value as "bank" | "cash")}
            >
              <option value="bank">تحويل مصرفي</option>
              <option value="cash">نقداً</option>
            </select>
          </Field>
          <Field
            label="المدفوع للمحل الآن"
            hint={`من ${money(purchase.total)} د.ل — اكتب 0 لو سيُدفع لاحقاً`}
          >
            <input
              className={inputCls}
              inputMode="decimal"
              value={paid}
              disabled={!!expenseId}
              onChange={(e) => setPaid(e.target.value)}
            />
          </Field>
          <Field label="التاريخ">
            <input
              type="date"
              className={inputCls}
              value={date}
              disabled={!!expenseId}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
        </div>
        <Field label="الوصف">
          <input
            className={inputCls}
            value={description}
            disabled={!!expenseId}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        {!purchase.vendor?.id && (
          <p className="text-sm text-red-700">الطلب بدون محل — لا يمكن تسجيله.</p>
        )}
        {paidN > purchase.total && (
          <p className="text-sm text-red-700">المدفوع أكبر من قيمة الفاتورة.</p>
        )}
        <ErrorLine error={err} />
        <div className="flex gap-2">
          <Button variant="success" loading={busy} disabled={!valid} onClick={submit}>
            قبول وتسجيل المصروف
          </Button>
          <Button variant="muted" disabled={busy} onClick={onClose}>
            رجوع
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

// ---------- print ----------

const esc = (s: unknown) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** A4 print: request details on top, then every invoice image full width. */
function printPurchase(p: Purchase, urls: Record<string, string>) {
  const v = p.vendor;
  const rows: [string, unknown][] = [
    ["المشروع", p.project_name],
    ["المحل", v?.name],
    ["الهاتف", v?.phone],
    ["المصرف", v?.bank_name],
    ["رقم الحساب", v?.bank_number],
    ["صاحب الحساب", v?.bank_holder],
    ["القيمة", `${money(p.total)} د.ل`],
    ["المرحلة", p.phase ? PHASE_LABEL[p.phase] ?? p.phase : ""],
    ["المهندس", p.created_by_name],
    ["التاريخ", when(p.created_at)],
    ["الحالة", PURCHASE_STATUS[p.status].label],
    ["ملاحظة", p.note],
  ];
  const images = p.files
    .filter((f) => !isPdfPath(f) && urls[f])
    .map((f) => `<div class="inv"><img src="${esc(urls[f])}"/></div>`)
    .join("");
  const pdfs = p.files.filter((f) => isPdfPath(f)).length;
  const html = `<!DOCTYPE html><html dir="rtl" lang="ar"><head><meta charset="utf-8"/>
<title>طلب شراء</title>
<style>
@page { size: A4; margin: 12mm; }
body { font-family: Tahoma, Arial, sans-serif; color: #111; margin: 0; }
h1 { font-size: 20px; margin: 0 0 8px; }
table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 10px; }
td { border: 1px solid #bbb; padding: 5px 8px; }
td.k { width: 28%; background: #f3f3f3; font-weight: bold; }
.inv { page-break-before: always; text-align: center; }
.inv img { max-width: 100%; max-height: 265mm; object-fit: contain; }
.note { font-size: 12px; color: #555; }
</style></head><body>
<h1>طلب شراء — ${esc(v?.name)}</h1>
<table>${rows
    .filter(([, val]) => val)
    .map(([k, val]) => `<tr><td class="k">${esc(k)}</td><td>${esc(val)}</td></tr>`)
    .join("")}</table>
${pdfs ? `<p class="note">مرفق ${pdfs} ملف PDF — يُطبع من الملف نفسه.</p>` : ""}
${images}
</body></html>`;

  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0;";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) return;
  doc.open();
  doc.write(html);
  doc.close();
  // Print once every image has loaded (or failed), so none prints blank.
  const imgs = Array.from(doc.images);
  Promise.all(
    imgs.map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((res) => {
            img.onload = () => res();
            img.onerror = () => res();
          }),
    ),
  ).then(() => {
    win.focus();
    win.print();
    setTimeout(() => frame.remove(), 1000);
  });
}

