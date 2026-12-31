import { useRef, useState, type ReactNode } from "react";
import Button from "../../components/ui/Button";
import Dialog from "../../components/ui/Dialog";
import {
  ErrorLine,
  Field,
  Loading,
  inputCls,
  selectCls,
} from "../../components/performance/PerfUi";
import { saveErrorText } from "../../utils/failedSave";
import { DuplicateDialog } from "../../components/finance/money/DuplicateDialog";
import { MoneyFilesField } from "../../components/finance/money/MoneyFilesField";
import {
  useHeldEntry,
  useHoldPayment,
  useRefreshClientPayments,
  type FinancePayment,
  type HoldAttempt,
} from "../../hooks/finance/useClientApp";
import { libyaToday, recordableMethods } from "../../hooks/finance/clientAppHelpers";
import {
  cleanMoneyText,
  duplicateTitle,
  holdCore,
  isUsedKey,
  parseAmount,
} from "../../hooks/finance/moneyHelpers";
import {
  checkDuplicates,
  useMoneyAccess,
  useSendMoney,
  type MoneyAccess,
  type MoneyCurrency,
  type MoneyEdit,
  type MoneyFile,
  type MoneyInput,
  type MoneyKind,
  type MoneyMovement,
} from "../../hooks/finance/useMoney";

const METHODS: Record<MoneyKind, { option: string; needs: string }> = {
  cash: { option: "نقداً", needs: "تحتاج إلى صلاحية «إيداع نقدي» لتسجيل هذه الدفعة" },
  bank: { option: "عن طريق البنك", needs: "تحتاج إلى صلاحية «إيداع مصرفي» لتسجيل هذه الدفعة" },
};

interface Props {
  payment: FinancePayment;
  /** What the client uploaded, if anything. */
  receipts: ReactNode;
  onClose: () => void;
}

/** The form, or what the person is missing to use it. */
function PaymentEntry(props: FormProps) {
  const access = useMoneyAccess();
  if (access.isPending && !access.errorUpdatedAt) {
    return (
      <Dialog isOpen onClose={props.onClose}>
        <Loading />
      </Dialog>
    );
  }
  return <PaymentEntryForm {...props} access={access.data} />;
}

/** «تعديل» on a returned entry: loads it, then opens the same form. */
export function EditHeldPaymentDialog({
  movementId,
  ...props
}: Props & { movementId: string }) {
  const { data, error } = useHeldEntry(movementId);
  if (data) return <PaymentEntry {...props} entry={data} />;
  return (
    <Dialog isOpen onClose={props.onClose}>
      <div dir="rtl">{error ? <ErrorLine error={error} /> : <Loading />}</div>
    </Dialog>
  );
}

/**
 * «إرسال للمراجعة»: what «تأكيد الاستلام» does with the money_in switch on.
 * The parent keeps `attempt` until `onSaved`.
 */
export function HoldPaymentDialog(
  props: Props & { attempt: HoldAttempt; onSaved: () => void },
) {
  return <PaymentEntry {...props} />;
}

type Sending = Omit<MoneyInput, "clientKey"> & {
  edit?: MoneyEdit;
};

/** The correction of `entry` as the money form sends it. */
const editOf = (
  entry: MoneyMovement,
  input: Sending,
): MoneyInput & { edit?: MoneyEdit } => ({
  ...input,
  // Only a new entry reads the key; an edit goes by id and version.
  clientKey: entry.id,
});

type FormProps = Props & {
  entry?: MoneyMovement;
  attempt?: HoldAttempt;
  onSaved?: () => void;
};

/** One form: a new hold, or with `entry` the correction of a returned one. */
function PaymentEntryForm({
  payment,
  receipts,
  onClose,
  entry,
  attempt,
  onSaved,
  access,
}: FormProps & { access: MoneyAccess | undefined }) {
  // As it was on opening: a later answer must not take away what was typed.
  const [methods] = useState(() => recordableMethods(access));
  const kind = entry?.kind ?? payment.method;
  const hold = useHoldPayment();
  const send = useSendMoney();
  const refreshPayments = useRefreshClientPayments();
  // The check and the send it leads to: no gap in which to press again.
  const [working, setWorking] = useState(false);
  const inFlight = useRef(false);
  const [checkError, setCheckError] = useState<unknown>(null);
  const [duplicate, setDuplicate] = useState<{
    input: Sending;
    title: string;
  } | null>(null);
  /** Set when the send was answered with something else than was sent. */
  const [notSaved, setNotSaved] = useState<string | null>(null);
  // The version these fields were filled from.
  const [version] = useState(entry?.version ?? 0);
  const [amount, setAmount] = useState(String(entry?.amount ?? payment.amount));
  // Not switched for the person: another method is theirs to choose.
  const [method, setMethod] = useState<MoneyKind | null>(
    methods.includes(kind) ? kind : null,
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

  const busy = working || hold.isPending || send.isPending;
  const n = parseAmount(amount);
  const isBank = method === "bank";
  const receiptNeeded = isBank && payment.receipt_paths.length === 0;
  const valid =
    n !== null &&
    !!method &&
    !!date &&
    date <= libyaToday() &&
    !!cleanMoneyText(partyName) &&
    (!receiptNeeded || files.length > 0);

  // Escape on the duplicate warning closes only the warning.
  const close = () => {
    if (!busy && !duplicate) onClose();
  };

  /** One send at a time, the check before it included. */
  const once = async (work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setWorking(true);
    setCheckError(null);
    hold.reset();
    send.reset();
    try {
      await work();
    } finally {
      inFlight.current = false;
      setWorking(false);
    }
  };

  const submit = () =>
    once(async () => {
      if (n === null || !method) return;
      const input: Sending = {
        amount: n,
        date,
        partyName: cleanMoneyText(partyName) ?? "",
        transferNumber: isBank ? cleanMoneyText(transferNumber) : null,
        description: cleanMoneyText(description, true),
        files,
        kind: method,
        // A client payment's project never changes.
        projectId: entry?.project?.id ?? payment.project_id,
        currency: entry?.currency ?? (payment.currency as MoneyCurrency),
        edit: entry && { id: entry.id, version },
      };
      // After a lost reply the entry would match itself; the key covers it.
      const mayBeSaved = attempt
        ? attempt.unanswered.has(
            holdCore(attempt.clientKey, {
              ...input,
              method,
              paymentId: payment.id,
            }),
          )
        : !!entry && send.mayBeSaved(editOf(entry, input));
      if (!mayBeSaved) {
        try {
          const title = duplicateTitle(await checkDuplicates(input));
          if (title) {
            setDuplicate({ input, title });
            return;
          }
        } catch (e) {
          setCheckError(new Error(saveErrorText(e as Error)));
          return;
        }
      }
      await deliver(input);
    });

  const deliver = async (input: Sending) => {
    // A failure shows through the mutation's error.
    const failed = (): void => undefined;
    if (attempt) {
      await hold
        .mutateAsync({
          ...input,
          attempt,
          paymentId: payment.id,
          method: input.kind,
        })
        .then((saved) => {
          onSaved?.();
          if (saved.status === "declined") {
            setNotSaved(
              "المحاولة السابقة سبق رفضها ولم يُرسل شيء الآن. أغلق النافذة وأرسل من جديد.",
            );
          } else if (saved.differs) {
            setNotSaved(
              "حُفظت هذه الدفعة من المحاولة الأولى بالبيانات السابقة، لا بما أرسلته الآن. " +
                (saved.status === "accepted"
                  ? "وقد قُبلت، فإن كانت خاطئة فاطلب من المراجع إلغاء قبولها."
                  : "إن كانت خاطئة فاطلب من المراجع إرجاعها لتعدّلها."),
            );
          } else onClose();
        }, failed);
      return;
    }
    if (!entry) return;
    await send
      .mutateAsync(editOf(entry, input))
      .then(onClose, failed)
      // Also after a failure: the entry may have changed all the same.
      .finally(refreshPayments);
  };

  if (methods.length === 0) {
    return (
      <Dialog isOpen onClose={onClose}>
        <div className="space-y-4" dir="rtl">
          <p className="text-sm text-gray-700">{METHODS[kind].needs}</p>
          <Button variant="muted" onClick={onClose}>
            رجوع
          </Button>
        </div>
      </Dialog>
    );
  }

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
          {method === "cash" && " إيصال الاستلام يُصدَر من كارت الدفعة بعد القبول."}
        </p>
        {entry?.reason && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            ملاحظة المراجع: {entry.reason}
          </p>
        )}
        {payment.receipt_paths.length > 0 && receipts}
        {!methods.includes(kind) && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            {METHODS[kind].needs}
          </p>
        )}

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
              value={method ?? ""}
              onChange={(e) => setMethod(e.target.value as MoneyKind)}
            >
              {!method && <option value="">اختر</option>}
              {methods.map((m) => (
                <option key={m} value={m}>
                  {METHODS[m].option}
                </option>
              ))}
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

        <ErrorLine error={checkError ?? hold.error ?? send.error} />
        {attempt && isUsedKey(hold.error) && (
          <div className="space-y-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <p>
              هذه المحاولة مسجّلة من قبل ببيانات أخرى. إن كانت السابقة قد رُفضت
              فأرسل هذه كحركة جديدة.
            </p>
            <Button
              size="sm"
              variant="warning"
              disabled={!valid || busy}
              onClick={() => {
                // The attempt outlives the dialog, so the new key does too.
                attempt.clientKey = crypto.randomUUID();
                void submit();
              }}
            >
              إرسال كحركة جديدة
            </Button>
          </div>
        )}
        {notSaved && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            {notSaved}
          </p>
        )}
        <div className="flex gap-2">
          <Button
            variant="success"
            loading={busy}
            disabled={!valid || !!notSaved}
            onClick={() => void submit()}
          >
            إرسال للمراجعة
          </Button>
          <Button variant="muted" onClick={close} disabled={busy}>
            رجوع
          </Button>
        </div>
      </div>
      <DuplicateDialog
        title={duplicate?.title}
        onCancel={() => setDuplicate(null)}
        onConfirm={() => {
          const input = duplicate?.input;
          setDuplicate(null);
          if (input) void once(() => deliver(input));
        }}
      />
    </Dialog>
  );
}
