import {
  Ban,
  CheckCircle2,
  FileText,
  Receipt,
  Image as ImageIcon,
  Pencil,
  Wallet,
  XCircle,
  ChevronLeft,
  ChevronRight,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Button from "../../components/ui/Button";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import Dialog from "../../components/ui/Dialog";
import {
  Empty,
  ErrorLine,
  Field,
  Loading,
  Pill,
  ReasonDialog,
  SegTabs,
  inputCls,
  selectCls,
} from "../../components/performance/PerfUi";
import {
  METHOD_LABEL,
  defaultReceiptReason,
  newHoldAttempt,
  openStatement,
  useCashReceipts,
  useIssueCashReceipt,
  useCancelPayment,
  useClientPayments,
  useReceivePayment,
  useReceiptUrls,
  useRejectPayment,
  type FinancePayment,
  type HoldAttempt,
  type PaymentMethod,
  type PaymentStatus,
} from "../../hooks/finance/useClientApp";
import { isOnHold, libyaToday } from "../../hooks/finance/clientAppHelpers";
import { useMoneyAccess } from "../../hooks/finance/useMoney";
import { useAuthUserId } from "../../lib/authUser";
import { MoneyStatusPill } from "../../components/finance/money/MoneyStatusPill";
import {
  EditHeldPaymentDialog,
  HoldPaymentDialog,
} from "./ClientPaymentHoldDialog";

// =====================================================================
// "الدفعات" in تطبيق الزبائن — finance reviews what clients paid:
//   رفع الإيصال → «تأكيد الاستلام» (records the income, then links it)
//                 or «رفض» with a reason (the client uploads again)
//   cash request → «تأكيد الاستلام» directly when the client pays at the office
//   any open request → «إلغاء» if sent by mistake
// With the money_in switch on, «تأكيد الاستلام» only sends the money to review
// (ClientPaymentHoldDialog); the income is recorded when a reviewer accepts.
// =====================================================================

const STATUS: Record<
  PaymentStatus,
  { label: string; tone: "gray" | "blue" | "amber" | "green" | "red" }
> = {
  sent: { label: "أُرسل", tone: "gray" },
  seen: { label: "تم الاطلاع", tone: "blue" },
  submitted: { label: "أُرفق الإيصال", tone: "amber" },
  received: { label: "استُلمت", tone: "green" },
  rejected: { label: "مرفوضة", tone: "red" },
  cancelled: { label: "ملغية", tone: "gray" },
};

type Tab = "review" | "open" | "done" | "all";

const money = (n: number) =>
  Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
const when = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getDate()}/${d.getMonth() + 1} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export default function ClientPaymentsTab({ search }: { search: string }) {
  const { data, isLoading, error } = useClientPayments();
  const cancel = useCancelPayment();
  const reject = useRejectPayment();
  const [tab, setTab] = useState<Tab>("review");
  // Which dialog is chosen on opening, so an open form is never swapped out:
  // with `hold`, the send to review; without, the old receive.
  const [confirming, setConfirming] = useState<{
    payment: FinancePayment;
    hold: HoldAttempt | null;
  } | null>(null);
  // Holds not yet saved, by payment id.
  const attempts = useRef(new Map<string, HoldAttempt>());
  const [rejecting, setRejecting] = useState<FinancePayment | null>(null);
  const [cancelling, setCancelling] = useState<FinancePayment | null>(null);
  const [issuing, setIssuing] = useState<FinancePayment | null>(null);
  const [openErr, setOpenErr] = useState<unknown>(null);
  const [editing, setEditing] = useState<FinancePayment | null>(null);
  // A failed check (or an older server) counts as off: the server refuses the
  // old receive by itself when the switch is on.
  const access = useMoneyAccess();
  const { userId } = useAuthUserId();
  // No answer yet, offline included. After a failure the old screens stay.
  const checking = access.isPending && !access.errorUpdatedAt;

  const confirm = (payment: FinancePayment) => {
    let hold: HoldAttempt | null = null;
    if (access.data?.in_enabled) {
      hold = attempts.current.get(payment.id) ?? newHoldAttempt();
      attempts.current.set(payment.id, hold);
    }
    setConfirming({ payment, hold });
  };

  const all = data ?? [];
  const groups = useMemo(() => {
    const s = search.trim();
    const hit = (p: FinancePayment) =>
      !s || p.client_name.includes(s) || p.project_name.includes(s);
    const xs = all.filter(hit);
    return {
      review: xs.filter((p) => p.status === "submitted"),
      open: xs.filter(
        (p) =>
          p.status === "sent" || p.status === "seen" || p.status === "rejected",
      ),
      done: xs.filter((p) => p.status === "received"),
      all: xs,
    };
  }, [all, search]);
  const list = groups[tab];
  // Cash receipts already issued (payment id → file).
  const receiptsQ = useCashReceipts(
    all.filter((p) => p.status === "received" && p.handed_by).map((p) => p.id),
  );

  return (
    <div className="space-y-3">
      <ErrorLine error={error ?? cancel.error ?? openErr} />
      <SegTabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "review", label: "تحت المراجعة", count: groups.review.length },
          { id: "open", label: "بانتظار الزبون", count: groups.open.length },
          { id: "done", label: "استُلمت", count: groups.done.length },
          { id: "all", label: "الكل", count: groups.all.length },
        ]}
      />

      {isLoading ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty
          icon={Wallet}
          title={
            tab === "review"
              ? "لا توجد إيصالات بانتظار المراجعة"
              : "لا توجد دفعات"
          }
        />
      ) : (
        <div className="space-y-2">
          {list.map((p) => (
            <PaymentCard
              key={p.id}
              p={p}
              onConfirm={() => confirm(p)}
              confirmDisabled={checking}
              onEdit={
                p.movement?.status === "returned" &&
                p.movement.created_by === userId
                  ? () => setEditing(p)
                  : undefined
              }
              onReject={() => setRejecting(p)}
              onCancel={() => setCancelling(p)}
              receiptPath={receiptsQ.data?.get(p.id) ?? null}
              onIssueReceipt={() => setIssuing(p)}
              onOpenReceipt={(path) => {
                setOpenErr(null);
                openStatement(path).catch(setOpenErr);
              }}
            />
          ))}
        </div>
      )}

      {confirming &&
        (confirming.hold ? (
          <HoldPaymentDialog
            payment={confirming.payment}
            attempt={confirming.hold}
            receipts={<Receipts paths={confirming.payment.receipt_paths} />}
            onSaved={() => attempts.current.delete(confirming.payment.id)}
            onClose={() => setConfirming(null)}
          />
        ) : (
          <ConfirmReceiveDialog
            payment={confirming.payment}
            onClose={() => setConfirming(null)}
          />
        ))}
      {editing?.movement && (
        <EditHeldPaymentDialog
          payment={editing}
          movementId={editing.movement.id}
          receipts={<Receipts paths={editing.receipt_paths} />}
          onClose={() => setEditing(null)}
        />
      )}
      {issuing && (
        <IssueReceiptDialog
          payment={issuing}
          onClose={() => setIssuing(null)}
        />
      )}

      <ReasonDialog
        open={!!rejecting}
        title="رفض الإيصال"
        message={
          rejecting
            ? `${rejecting.client_name} · ${money(rejecting.amount)} د.ل — سيصل السبب إلى الزبون، ويمكنه رفع إيصال جديد.`
            : undefined
        }
        confirmLabel="رفض"
        loading={reject.isPending}
        error={reject.error}
        onClose={() => setRejecting(null)}
        onConfirm={(reason) =>
          rejecting &&
          reject.mutate(
            { paymentId: rejecting.id, reason },
            { onSuccess: () => setRejecting(null) },
          )
        }
      />

      <ConfirmDialog
        open={!!cancelling}
        onCancel={() => setCancelling(null)}
        onConfirm={() =>
          cancelling &&
          cancel.mutate(cancelling.id, { onSettled: () => setCancelling(null) })
        }
        loading={cancel.isPending}
        title="إلغاء الطلب"
        message={
          cancelling
            ? `سيُحذف طلب ${money(cancelling.amount)} د.ل من تطبيق ${cancelling.client_name}. هل تريد المتابعة؟`
            : ""
        }
        confirmLabel="إلغاء الطلب"
        cancelLabel="رجوع"
        confirmVariant="error"
      />
    </div>
  );
}

function PaymentCard({
  p,
  onConfirm,
  confirmDisabled,
  onEdit,
  onReject,
  onCancel,
  receiptPath,
  onIssueReceipt,
  onOpenReceipt,
}: {
  p: FinancePayment;
  onConfirm: () => void;
  confirmDisabled: boolean;
  /** Set on a returned entry, for the person who sent it. */
  onEdit?: () => void;
  onReject: () => void;
  onCancel: () => void;
  /** Cash receipt PDF given to the client, if issued. */
  receiptPath: string | null;
  onIssueReceipt: () => void;
  onOpenReceipt: (path: string) => void;
}) {
  const st = STATUS[p.status];
  const held = isOnHold(p.movement);
  // While an entry is active, show what was typed into it.
  const entry = p.movement?.status === "declined" ? null : p.movement;
  const canConfirm =
    !held &&
    (p.status === "submitted" ||
      ((p.status === "sent" || p.status === "seen") && p.method === "cash"));
  const canReject = !held && p.status === "submitted";
  const canCancel =
    !held && p.status !== "received" && p.status !== "cancelled";
  // handed_by is only set when the money was received in cash.
  const cashReceived = p.status === "received" && !!p.handed_by && !!p.income_id;

  return (
    <div
      className={`rounded-xl border bg-white px-4 py-3 ${p.status === "submitted" ? "border-amber-300" : "border-gray-200"}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-bold tabular-nums text-gray-900">
              {money(entry?.amount ?? p.amount)}{" "}
              {entry?.currency === "USD" ? "$" : "د.ل"}
            </span>
            {/* On hold the payment is "submitted", receipt or not. */}
            {!held && <Pill tone={st.tone}>{st.label}</Pill>}
            {p.movement && <MoneyStatusPill status={p.movement.status} />}
            <Pill tone="gray">{METHOD_LABEL[entry?.kind ?? p.method]}</Pill>
            {p.kind === "client" && <Pill tone="blue">دفعة من الزبون</Pill>}
          </div>
          <div className="text-sm text-gray-700">
            {p.client_name} ·{" "}
            <span className="text-gray-500">{p.project_name}</span>
          </div>
          <div className="text-xs text-gray-400">
            {p.kind === "request"
              ? `أُرسل ${when(p.created_at)}`
              : `أضافها الزبون ${when(p.created_at)}`}
            {p.seen_at && p.kind === "request" && ` · اطّلع ${when(p.seen_at)}`}
            {p.submitted_at && ` · أُرفق الإيصال ${when(p.submitted_at)}`}
            {p.decided_at &&
              ` · ${p.status === "received" ? "أُكِّدت" : p.status === "rejected" ? "رُفضت" : "أُلغيت"} ${when(p.decided_at)}`}
            {p.decided_by_name && ` (${p.decided_by_name})`}
          </div>
          {p.status === "received" && (
            <div className="text-sm text-gray-700">
              {p.handed_by && <>سلّمها: {p.handed_by}</>}
              {p.handed_by && p.decided_by_name && " · "}
              {p.decided_by_name && <>استلمها: {p.decided_by_name}</>}
            </div>
          )}
          {p.client_note && (
            <div className="text-sm text-gray-700">
              ملاحظة الزبون: {p.client_note}
            </div>
          )}
          {held && p.movement?.reason && (
            <div className="text-sm text-red-600">
              ملاحظة المراجع: {p.movement.reason}
            </div>
          )}
          {p.reject_reason && (
            <div className="text-sm text-red-600">
              سبب الرفض: {p.reject_reason}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {cashReceived &&
            (receiptPath ? (
              <Button
                size="sm"
                variant="primary-light"
                onClick={() => onOpenReceipt(receiptPath)}
              >
                <Receipt className="ml-1 h-4 w-4" />
                إيصال الاستلام
              </Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={onIssueReceipt}>
                <Receipt className="ml-1 h-4 w-4" />
                إصدار إيصال الاستلام
              </Button>
            ))}
          {onEdit && (
            <Button size="sm" variant="primary-light" onClick={onEdit}>
              <Pencil className="ml-1 h-4 w-4" />
              تعديل
            </Button>
          )}
          {canConfirm && (
            <Button
              size="sm"
              variant="success"
              onClick={onConfirm}
              disabled={confirmDisabled}
            >
              <CheckCircle2 className="ml-1 h-4 w-4" />
              تأكيد الاستلام
            </Button>
          )}
          {canReject && (
            <Button size="sm" variant="error" onClick={onReject}>
              <XCircle className="ml-1 h-4 w-4" />
              رفض
            </Button>
          )}
          {canCancel && (
            <Button size="sm" variant="ghost" onClick={onCancel}>
              <Ban className="ml-1 h-4 w-4" />
              إلغاء
            </Button>
          )}
        </div>
      </div>
      {p.receipt_paths.length > 0 && <Receipts paths={p.receipt_paths} />}
    </div>
  );
}

/** Bank receipts may be PDF files; everything else is a photo. */
const isPdfPath = (path: string) => /\.pdf$/i.test(path);

function Receipts({ paths }: { paths: string[] }) {
  const { data, isLoading, error } = useReceiptUrls(paths);
  const [open, setOpen] = useState<number | null>(null);
  // Each link travels with its own receipt; one whose link failed is left out.
  const files = data ?? [];
  const urls = files.map((f) => f.url);
  const shownPaths = files.map((f) => f.path);
  if (error) return <ErrorLine error={error} />;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {isLoading
        ? paths.map((x) => (
            <div
              key={x}
              className="flex h-20 w-20 items-center justify-center rounded-lg bg-gray-100"
            >
              <ImageIcon className="h-5 w-5 text-gray-300" />
            </div>
          ))
        : urls.map((url, i) => (
            <button
              key={url}
              type="button"
              onClick={() => setOpen(i)}
              title={`إيصال ${i + 1}`}
            >
              {isPdfPath(shownPaths[i] ?? "") ? (
                <div className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border border-red-200 bg-red-50 text-red-600 hover:opacity-80">
                  <FileText className="h-7 w-7" />
                  <span className="text-xs font-semibold">PDF</span>
                </div>
              ) : (
                <img
                  src={url}
                  alt={`إيصال ${i + 1}`}
                  className="h-20 w-20 rounded-lg border border-gray-200 object-cover hover:opacity-80"
                />
              )}
            </button>
          ))}
      {!isLoading && files.length < paths.length && (
        <p className="w-full text-xs text-amber-700">
          تعذّر تحميل {paths.length - files.length} من الإيصالات.
        </p>
      )}
      {open !== null && urls[open] && (
        <Lightbox
          urls={urls}
          paths={shownPaths}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

/** A receipt full screen: ✕ / Esc / click outside closes, arrows move between photos. */
function Lightbox({
  urls,
  paths,
  index,
  onIndex,
  onClose,
}: {
  urls: string[];
  paths: string[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const many = urls.length > 1;
  const prev = () => onIndex((index - 1 + urls.length) % urls.length);
  const next = () => onIndex((index + 1) % urls.length);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (many && e.key === "ArrowLeft") next();
      else if (many && e.key === "ArrowRight") prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-6"
      onClick={onClose}
      dir="rtl"
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute left-5 top-5 rounded-full bg-white/15 p-2 text-white hover:bg-white/30"
        aria-label="إغلاق"
      >
        <X className="h-6 w-6" />
      </button>
      <a
        href={urls[index]}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="absolute right-5 top-5 rounded-full bg-white/15 px-3 py-2 text-sm text-white hover:bg-white/30"
      >
        فتح في نافذة جديدة
      </a>
      {many && (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              prev();
            }}
            className="absolute right-5 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-2 text-white hover:bg-white/30"
            aria-label="السابق"
          >
            <ChevronRight className="h-7 w-7" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              next();
            }}
            className="absolute left-5 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-2 text-white hover:bg-white/30"
            aria-label="التالي"
          >
            <ChevronLeft className="h-7 w-7" />
          </button>
          <div className="absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full bg-white/15 px-3 py-1 text-sm text-white">
            {index + 1} / {urls.length}
          </div>
        </>
      )}
      {isPdfPath(paths[index] ?? "") ? (
        <iframe
          src={urls[index]}
          title={`إيصال ${index + 1}`}
          onClick={(e) => e.stopPropagation()}
          className="h-[85vh] w-[min(900px,85vw)] rounded-lg bg-white shadow-2xl"
        />
      ) : (
        <img
          src={urls[index]}
          alt={`إيصال ${index + 1}`}
          onClick={(e) => e.stopPropagation()}
          className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
        />
      )}
    </div>,
    document.body,
  );
}

/**
 * Receives the payment: the server records the income and marks the payment
 * received in one transaction (client_payment_receive), so the money can't
 * be recorded twice. For cash it then issues the receipt the client gets.
 */
function ConfirmReceiveDialog({
  payment,
  onClose,
}: {
  payment: FinancePayment;
  onClose: () => void;
}) {
  const receive = useReceivePayment();
  const [amount, setAmount] = useState(String(payment.amount));
  const [method, setMethod] = useState<PaymentMethod>(payment.method);
  const [date, setDate] = useState(libyaToday());
  const [clientName, setClientName] = useState(payment.client_name);
  // Cash: who handed the money over (the client himself or someone for him).
  const [handedBy, setHandedBy] = useState(payment.client_name);
  const [description, setDescription] = useState(
    payment.kind === "request"
      ? "طلب دفعة · تطبيق الزبائن"
      : "دفعة من الزبون · تطبيق الزبائن",
  );
  // Cash only: «سبب الدفع» printed on the receipt the client receives.
  const [reason, setReason] = useState(
    defaultReceiptReason(payment.project_name),
  );
  // Set once the payment is received: a retry then only issues the receipt.
  const [receivedIncomeId, setReceivedIncomeId] = useState<string | null>(null);
  const issue = useIssueCashReceipt();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  const n = Number(amount.replace(/,/g, ""));
  const isCash = method === "cash";
  const valid =
    Number.isFinite(n) &&
    n > 0 &&
    !!date &&
    (!isCash || (!!handedBy.trim() && !!reason.trim()));

  // Not closable while saving: closing mid-way used to lose track of an
  // income already recorded.
  const close = () => {
    if (!busy) onClose();
  };

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      let id = receivedIncomeId;
      if (!id) {
        id = await receive.mutateAsync({
          paymentId: payment.id,
          amount: n,
          method,
          incomeDate: date,
          clientName: clientName.trim() || null,
          description:
            [
              isCash && handedBy.trim() ? `سلّمها: ${handedBy.trim()}` : "",
              description.trim(),
            ]
              .filter(Boolean)
              .join(" — ") || null,
          handedBy: isCash ? handedBy.trim() : null,
        });
        setReceivedIncomeId(id);
      }
      if (isCash) {
        try {
          await issue.mutateAsync({
            paymentId: payment.id,
            projectId: payment.project_id,
            incomeId: id,
            reason,
          });
        } catch (e) {
          throw new Error(
            `تم تأكيد الاستلام، لكن تعذّر إصدار إيصال الاستلام: ${e instanceof Error ? e.message : String(e)}. يمكنك إعادة المحاولة الآن أو لاحقاً من كارت الدفعة.`,
          );
        }
      }
      onClose();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onClose={close}>
      <div className="space-y-4" dir="rtl">
        <h3 className="text-lg font-bold text-gray-900">تأكيد استلام الدفعة</h3>
        <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">
          سيُسجَّل إيداع في مشروع <b>{payment.project_name}</b> ويُضاف إلى
          رصيده، وتصبح حالة الطلب «استُلمت»، ويُرسَل إشعار إلى الزبون.
        </p>
        {payment.receipt_paths.length > 0 && (
          <Receipts paths={payment.receipt_paths} />
        )}

        {receivedIncomeId ? (
          <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">
            تم تأكيد الاستلام. اضغط «إصدار الإيصال» لإعادة المحاولة.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field label="المبلغ (د.ل)">
              <input
                className={inputCls}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <Field label="طريقة الدفع">
              <select
                className={`${selectCls} w-full`}
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
              >
                <option value="cash">نقداً</option>
                <option value="bank">عن طريق البنك</option>
              </select>
            </Field>
            <Field label="التاريخ">
              <input
                type="date"
                className={inputCls}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
            <Field label="اسم العميل">
              <input
                className={inputCls}
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
              />
            </Field>
            {isCash && (
              <div className="md:col-span-2">
                <Field
                  label="اسم من سلّم المبلغ"
                  hint="الزبون نفسه أو من سلّم المبلغ نيابةً عنه."
                >
                  <input
                    className={inputCls}
                    value={handedBy}
                    onChange={(e) => setHandedBy(e.target.value)}
                  />
                </Field>
              </div>
            )}
            {isCash && (
              <div className="md:col-span-2">
                <Field
                  label="سبب الدفع"
                  hint="يُطبع في إيصال الاستلام الذي يصل إلى الزبون."
                >
                  <input
                    className={inputCls}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </Field>
              </div>
            )}
            <div className="md:col-span-2">
              <Field label="الوصف">
                <input
                  className={inputCls}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </Field>
            </div>
          </div>
        )}
        {!receivedIncomeId && n !== Number(payment.amount) && valid && (
          <p className="text-xs text-amber-700">
            المبلغ يختلف عن مبلغ الطلب ({money(payment.amount)} د.ل). سيُسجَّل
            المبلغ الذي أدخلته ويُبلَّغ الزبون به.
          </p>
        )}

        <ErrorLine error={err} />
        <div className="flex gap-2">
          <Button
            variant="success"
            loading={busy}
            disabled={!valid}
            onClick={submit}
          >
            {receivedIncomeId ? "إصدار الإيصال" : "تأكيد"}
          </Button>
          <Button variant="muted" onClick={close} disabled={busy}>
            رجوع
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Issues (or re-issues) the cash receipt of an already confirmed payment. */
function IssueReceiptDialog({
  payment,
  onClose,
}: {
  payment: FinancePayment;
  onClose: () => void;
}) {
  const issue = useIssueCashReceipt();
  const [reason, setReason] = useState(
    defaultReceiptReason(payment.project_name),
  );

  return (
    <Dialog isOpen onClose={onClose}>
      <div className="space-y-4" dir="rtl">
        <h3 className="text-lg font-bold text-gray-900">إصدار إيصال الاستلام</h3>
        <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">
          {payment.client_name} · {money(payment.amount)} د.ل نقداً — يصل
          الإيصال إلى الزبون في التطبيق.
        </p>
        <Field label="سبب الدفع" hint="يُطبع في الإيصال.">
          <input
            className={inputCls}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <ErrorLine error={issue.error} />
        <div className="flex gap-2">
          <Button
            variant="success"
            loading={issue.isPending}
            disabled={!reason.trim() || !payment.income_id}
            onClick={() =>
              payment.income_id &&
              issue.mutate(
                {
                  paymentId: payment.id,
                  projectId: payment.project_id,
                  incomeId: payment.income_id,
                  reason,
                },
                { onSuccess: onClose },
              )
            }
          >
            إصدار
          </Button>
          <Button variant="muted" onClick={onClose} disabled={issue.isPending}>
            رجوع
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
