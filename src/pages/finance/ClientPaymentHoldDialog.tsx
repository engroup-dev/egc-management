import { useState, type ReactNode } from "react";
import Button from "../../components/ui/Button";
import Dialog from "../../components/ui/Dialog";
import {
  ErrorLine,
  Field,
  Loading,
  inputCls,
  selectCls,
} from "../../components/performance/PerfUi";
import { MoneyFilesField } from "../../components/finance/money/MoneyFilesField";
import {
  useHeldEntry,
  useHoldPayment,
  useRefreshClientPayments,
  type FinancePayment,
} from "../../hooks/finance/useClientApp";
import { libyaToday } from "../../hooks/finance/clientAppHelpers";
import { parseAmount } from "../../hooks/finance/moneyHelpers";
import {
  useSendMoney,
  type MoneyFile,
  type MoneyKind,
  type MoneyMovement,
} from "../../hooks/finance/useMoney";

interface Props {
  payment: FinancePayment;
  /** What the client uploaded, if anything. */
  receipts: ReactNode;
  onClose: () => void;
}

/** «تعديل» on a returned entry: loads it, then opens the same form. */
export function EditHeldPaymentDialog({
  movementId,
  ...props
}: Props & { movementId: string }) {
  const { data, error } = useHeldEntry(movementId);
  if (data) return <HoldPaymentDialog {...props} entry={data} />;
  return (
    <Dialog isOpen onClose={props.onClose}>
      <div dir="rtl">{error ? <ErrorLine error={error} /> : <Loading />}</div>
    </Dialog>
  );
}

/**
 * «إرسال للمراجعة»: what «تأكيد الاستلام» does with the money_in switch on.
 * With `entry`, corrects that returned entry and sends it again.
 */
export function HoldPaymentDialog({
  payment,
  receipts,
  onClose,
  entry,
}: Props & { entry?: MoneyMovement }) {
  const hold = useHoldPayment();
  const send = useSendMoney();
  const refreshPayments = useRefreshClientPayments();
  // One key per opened form: pressing send again can't record it twice.
  const [clientKey] = useState(() => crypto.randomUUID());
  // The version these fields were filled from.
  const [version] = useState(entry?.version ?? 0);
  const [amount, setAmount] = useState(String(entry?.amount ?? payment.amount));
  const [method, setMethod] = useState<MoneyKind>(
    entry?.kind ?? payment.method,
  );
  const [date, setDate] = useState(entry?.date ?? libyaToday());
  const [partyName, setPartyName] = useState(
    entry?.party_name ?? payment.client_name,
  );
  const [transferNumber, setTransferNumber] = useState(
    entry?.transfer_number ?? "",
  );
  const [description, setDescription] = useState(
    entry
      ? (entry.description ?? "")
      : payment.kind === "request"
        ? "طلب دفعة · تطبيق الزبائن"
        : "دفعة من الزبون · تطبيق الزبائن",
  );
  const [files, setFiles] = useState<MoneyFile[]>(
    () => entry?.files.map((path) => ({ path })) ?? [],
  );

  const busy = hold.isPending || send.isPending;
  const n = parseAmount(amount);
  const isBank = method === "bank";
  const receiptNeeded = isBank && payment.receipt_paths.length === 0;
  const valid =
    n !== null &&
    !!date &&
    date <= libyaToday() &&
    !!partyName.trim() &&
    (!receiptNeeded || files.length > 0);

  const close = () => {
    if (!busy) onClose();
  };

  const submit = () => {
    if (n === null) return;
    const fields = {
      clientKey,
      amount: n,
      date,
      partyName: partyName.trim(),
      transferNumber: isBank ? transferNumber.trim() || null : null,
      description: description.trim() || null,
      files,
    };
    if (!entry) {
      hold.mutate(
        { ...fields, paymentId: payment.id, method },
        { onSuccess: onClose },
      );
      return;
    }
    send.mutate(
      {
        ...fields,
        kind: method,
        currency: entry.currency,
        // A client payment's project never changes.
        projectId: entry.project?.id ?? null,
        edit: { id: entry.id, version },
      },
      {
        onSuccess: () => {
          refreshPayments();
          onClose();
        },
      },
    );
  };

  return (
    <Dialog isOpen onClose={close}>
      <div className="space-y-4" dir="rtl">
        <h3 className="text-lg font-bold text-gray-900">
          {entry ? "تعديل وإعادة الإرسال" : "إرسال للمراجعة"}
        </h3>
        <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">
          دفعة {payment.client_name} على مشروع <b>{payment.project_name}</b>{" "}
          تُرسَل إلى مراجعة المالية. لا يصل الزبونَ إشعار الاستلام إلا بعد
          القبول، ولا يُسجَّل الإيداع في المشروع قبل ذلك.
          {!isBank && " إيصال الاستلام يُصدَر من كارت الدفعة بعد القبول."}
        </p>
        {entry?.reason && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            ملاحظة المراجع: {entry.reason}
          </p>
        )}
        {payment.receipt_paths.length > 0 && receipts}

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
              onChange={(e) => setMethod(e.target.value as MoneyKind)}
            >
              <option value="cash">نقداً</option>
              <option value="bank">عن طريق البنك</option>
            </select>
          </Field>
          <Field label="التاريخ">
            <input
              type="date"
              className={inputCls}
              max={libyaToday()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Field label={isBank ? "اسم المحوّل" : "اسم من سلّم المبلغ"}>
            <input
              className={inputCls}
              value={partyName}
              onChange={(e) => setPartyName(e.target.value)}
            />
          </Field>
          {isBank && (
            <Field label="رقم الحوالة">
              <input
                className={inputCls}
                value={transferNumber}
                onChange={(e) => setTransferNumber(e.target.value)}
              />
            </Field>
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
          {(isBank || files.length > 0) && (
            <div className="space-y-1 md:col-span-2">
              <span className="text-sm font-medium text-gray-700">
                إيصال التحويل
              </span>
              <MoneyFilesField
                value={files}
                onChange={setFiles}
                required={receiptNeeded}
                disabled={busy}
              />
              {receiptNeeded && (
                <span className="block text-xs text-amber-700">
                  لم يرفق الزبون إيصالاً، أرفق إيصال التحويل.
                </span>
              )}
            </div>
          )}
        </div>
        {n !== null && n !== Number(payment.amount) && (
          <p className="text-xs text-amber-700">
            المبلغ يختلف عن مبلغ الطلب (
            {Number(payment.amount).toLocaleString("en-US")} د.ل). عند القبول
            يُسجَّل المبلغ الذي أدخلته ويُبلَّغ الزبون به.
          </p>
        )}

        <ErrorLine error={hold.error ?? send.error} />
        <div className="flex gap-2">
          <Button
            variant="success"
            loading={busy}
            disabled={!valid}
            onClick={submit}
          >
            إرسال للمراجعة
          </Button>
          <Button variant="muted" onClick={close} disabled={busy}>
            رجوع
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
