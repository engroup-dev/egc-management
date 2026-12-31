import { useEffect, useId, useRef, useState } from "react";
import Button from "../../ui/Button";
import ConfirmDialog from "../../ui/ConfirmDialog";
import { SearchableSelectField } from "../../ui/inputs/SearchableSelectField";
import { Card, CardHeader, ErrorLine, Field, inputCls } from "../../performance/PerfUi";
import {
  checkDuplicates,
  useMoneyAccess,
  useMoneyProjects,
  useSendMoney,
  type MoneyCurrency,
  type MoneyEdit,
  type MoneyFile,
  type MoneyInput,
  type MoneyKind,
  type MoneyMovement,
  type MoneyStatus,
} from "../../../hooks/finance/useMoney";
import {
  amountForKind,
  canChangeKind,
  cleanMoneyText,
  duplicateTitle,
  isUsedKey,
  parseAmount,
  sendOutcome,
} from "../../../hooks/finance/moneyHelpers";
import { KIND_LABEL } from "../../../hooks/finance/moneyReviewHelpers";
import { libyaToday } from "../../../hooks/finance/clientAppHelpers";
import { saveErrorText } from "../../../utils/failedSave";
import { DuplicateDialog } from "./DuplicateDialog";
import { MoneyFilesField } from "./MoneyFilesField";
import { MoneyReceipts } from "./MoneyReceipts";

/** «غير معروف» is a choice; "" is nothing chosen yet. */
const UNKNOWN = "unknown";

/** Said above an emptied form: the entry holds what was typed. */
const ANSWER = {
  sent: "أُرسلت الحركة للمراجعة",
  returned:
    "الحركة مُرجعة للتصحيح. وصلت من قبل وأرجعها المراجع. اضغط «تعديل» عليها في القائمة وصحّحها.",
  accepted: "سبق قبول هذه الحركة. وصلت من قبل وقبلها المراجع. لم يُرسل شيء الآن.",
};

type Sending = MoneyInput & { edit?: MoneyEdit };

/**
 * A new entry, or with `movement` the sender's correction of it. A new entry
 * keeps one key from the moment the form opens until it is saved, so sending
 * again after a lost reply can't record the money twice.
 */
export function MoneyInForm({
  kind: pageKind,
  movement,
  onSaved,
  onConflict,
  onCancel,
  onState,
}: {
  kind: MoneyKind;
  movement?: MoneyMovement;
  /** An edit was saved, perhaps as the other kind. */
  onSaved?: (kind: MoneyKind) => void;
  /** The entry changed since the edit was opened; the list is refreshing. */
  onConflict?: (message: string, unanswered: boolean) => void;
  onCancel?: () => void;
  /** What replacing an edit would lose; pass a stable function. */
  onState?: (state: { busy: boolean; dirty: boolean }) => void;
}) {
  const projects = useMoneyProjects();
  const send = useSendMoney();
  const access = useMoneyAccess();
  // Unique: during an edit a second, hidden form is on the page.
  const id = useId();

  const [clientKey, setClientKey] = useState(() => crypto.randomUUID());
  const [kind, setKind] = useState<MoneyKind>(movement?.kind ?? pageKind);
  const [amountText, setAmountText] = useState(movement ? String(movement.amount) : "");
  const [currency, setCurrency] = useState<MoneyCurrency>(movement?.currency ?? "LYD");
  /** The dollar amount that switching to bank cleared. */
  const [dollars, setDollars] = useState<string | null>(null);
  const [project, setProject] = useState(movement ? (movement.project?.id ?? UNKNOWN) : "");
  const [partyName, setPartyName] = useState(movement?.party_name ?? "");
  const [transferNumber, setTransferNumber] = useState(movement?.transfer_number ?? "");
  const [date, setDate] = useState(movement?.date ?? libyaToday());
  const [description, setDescription] = useState(movement?.description ?? "");
  const [files, setFiles] = useState<MoneyFile[]>(() => (movement?.files ?? []).map((path) => ({ path })));

  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<keyof typeof ANSWER | null>(null);
  const [duplicate, setDuplicate] = useState<{ input: Sending; title: string } | null>(null);
  const [usedKey, setUsedKey] = useState<string | null>(null);
  /** A resend answered with the first entry, not with what is typed here: its status. */
  const [older, setOlder] = useState<MoneyStatus | null>(null);
  const [unanswered, setUnanswered] = useState(false);

  // A client's payment: its project and currency stay, and the receipt the
  // client sent is enough for a bank entry.
  const linked = !!movement?.client_payment_id;
  const receiptNeeded = kind === "bank" && !movement?.client_receipts.length;

  const dirty =
    !!movement &&
    (unanswered ||
      amountText !== String(movement.amount) ||
      kind !== movement.kind ||
      currency !== movement.currency ||
      project !== (movement.project?.id ?? UNKNOWN) ||
      partyName !== (movement.party_name ?? "") ||
      transferNumber !== (movement.transfer_number ?? "") ||
      date !== movement.date ||
      description !== (movement.description ?? "") ||
      files.map((x) => ("path" in x ? x.path : x.file.name)).join("\n") !== movement.files.join("\n"));
  useEffect(() => onState?.({ busy, dirty }), [onState, busy, dirty]);

  const amount = parseAmount(amountText);
  const unknown = project === UNKNOWN;

  const options = [
    { value: UNKNOWN, label: "غير معروف" },
    ...(projects.data ?? []).map((p) => ({ value: p.id, label: `${p.name} (${p.code})` })),
  ];
  // A project that closed since the entry was recorded may stay on it.
  const own = movement?.project;
  if (own && !options.some((o) => o.value === own.id)) {
    options.push({ value: own.id, label: `${own.name} (${own.code})` });
  }
  const clientName =
    projects.data?.find((p) => p.id === project)?.client_name ??
    (own?.id === project ? movement?.client_name : null);

  const problem = (): string | null => {
    if (amount === null) return "اكتب مبلغاً أكبر من صفر، بخانتين عشريتين على الأكثر";
    if (!project) return "اختر المشروع أو «غير معروف»";
    if (!cleanMoneyText(partyName)) return kind === "cash" ? "اكتب اسم من سلّم المبلغ" : "اكتب اسم المحوّل";
    if (!date) return "اكتب التاريخ";
    if (date > libyaToday()) return "التاريخ لا يمكن أن يكون في المستقبل";
    if (unknown && !cleanMoneyText(description, true)) return "اكتب ملاحظة عن مصدر المبلغ";
    if (receiptNeeded && files.length === 0) return "إيصال التحويل مطلوب";
    return null;
  };

  const changeKind = (to: MoneyKind) => {
    const next = amountForKind({ amountText, currency, dollars }, to);
    setKind(to);
    setAmountText(next.amountText);
    setCurrency(next.currency);
    setDollars(next.dollars);
  };

  const reset = () => {
    setClientKey(crypto.randomUUID());
    setAmountText("");
    setCurrency("LYD");
    setProject("");
    setPartyName("");
    setTransferNumber("");
    setDate(libyaToday());
    setDescription("");
    setFiles([]);
  };

  /** One send at a time, its failure shown on the form. */
  const once = async (work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setSaved(null);
    // Read before the send: its own lost reply isn't an earlier one.
    const lostBefore = send.hasUnanswered();
    try {
      await work();
    } catch (e) {
      const message = saveErrorText(e as Error);
      if (!isUsedKey(e)) setError(message);
      else if (movement) onConflict?.(message, lostBefore);
      else setUsedKey(message);
    } finally {
      setUnanswered(send.hasUnanswered());
      inFlight.current = false;
      setBusy(false);
    }
  };

  const deliver = async (input: Sending) => {
    const result = await send.mutateAsync(input);
    if (input.edit) {
      onSaved?.(input.kind);
      return;
    }
    // Keep what was typed: it may be another handover, not a correction.
    // A declined one counts nowhere, so nothing was sent even if it matches.
    const outcome = sendOutcome(result);
    if (outcome === "older") {
      setOlder(result.status);
      return;
    }
    setSaved(outcome);
    reset();
  };

  const sendAsNew = () => {
    const key = crypto.randomUUID();
    setClientKey(key);
    void submit(key);
  };

  const submit = (key: string) =>
    once(async () => {
      const wrong = problem();
      if (wrong || amount === null) {
        setError(wrong);
        return;
      }
      const input: Sending = {
        clientKey: key,
        kind,
        currency: kind === "bank" ? "LYD" : currency,
        amount,
        projectId: unknown ? null : project,
        date,
        partyName: cleanMoneyText(partyName) ?? "",
        transferNumber: kind === "bank" ? cleanMoneyText(transferNumber) : null,
        description: cleanMoneyText(description, true),
        files,
        edit: movement && { id: movement.id, version: movement.version },
      };
      // After a lost reply the entry would match itself; the key covers it.
      if (!send.mayBeSaved(input)) {
        const title = duplicateTitle(await checkDuplicates(input));
        if (title) {
          setDuplicate({ input, title });
          return;
        }
      }
      await deliver(input);
    });

  return (
    <Card className="max-w-xl">
      <CardHeader title={movement ? "تعديل الحركة" : "حركة جديدة"} />
      <fieldset disabled={busy} className="space-y-3 p-4">
        {canChangeKind(movement, access.data) && (
          <div className="space-y-1">
            <span className="block text-sm font-medium text-gray-700">النوع</span>
            <div className="flex gap-4">
              {(["cash", "bank"] as const).map((k) => (
                <label key={k} className="flex items-center gap-1 text-sm">
                  <input type="radio" name={`${id}-kind`} checked={kind === k} onChange={() => changeKind(k)} />
                  {KIND_LABEL[k]}
                </label>
              ))}
            </div>
          </div>
        )}

        <Field
          label="المبلغ"
          hint={amountText && amount === null ? "مبلغ غير صالح" : undefined}
        >
          <input
            className={inputCls}
            inputMode="decimal"
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
          />
        </Field>

        <div className="space-y-1">
          <span className="block text-sm font-medium text-gray-700">العملة</span>
          {kind === "bank" || linked ? (
            <p className="text-sm text-gray-900">{currency === "USD" ? "$" : "د.ل"}</p>
          ) : (
            <div className="flex gap-4">
              {(["LYD", "USD"] as const).map((c) => (
                <label key={c} className="flex items-center gap-1 text-sm">
                  <input type="radio" name={`${id}-currency`} checked={currency === c} onChange={() => setCurrency(c)} />
                  {c === "LYD" ? "د.ل" : "$"}
                </label>
              ))}
            </div>
          )}
          {kind === "bank" && dollars !== null && (
            <p className="text-xs text-amber-700">الحركة كانت بالدولار، والمصرفي بالدينار فقط: اكتب المبلغ بالدينار.</p>
          )}
        </div>

        <div className="space-y-1">
          {linked ? (
            <>
              <span className="block text-sm font-medium text-gray-700">المشروع</span>
              <p className="text-sm text-gray-900">{own ? `${own.name} (${own.code})` : "غير معروف"}</p>
            </>
          ) : (
            <SearchableSelectField
              id={`${id}-project`}
              label="المشروع"
              placeholder="اختر المشروع"
              options={options}
              loading={projects.isLoading}
              value={project}
              onChange={setProject}
            />
          )}
          {clientName && <p className="text-xs text-gray-600">الزبون: {clientName}</p>}
          {projects.error && <ErrorLine error={new Error("تعذّر تحميل المشاريع")} />}
        </div>

        <Field label={kind === "cash" ? "سلّمها" : "اسم المحوّل"}>
          <input className={inputCls} maxLength={200} value={partyName} onChange={(e) => setPartyName(e.target.value)} />
        </Field>

        {kind === "bank" && (
          <Field label="رقم الحوالة (اختياري)">
            <input
              className={inputCls}
              maxLength={100}
              value={transferNumber}
              onChange={(e) => setTransferNumber(e.target.value)}
            />
          </Field>
        )}

        <Field label="التاريخ">
          <input type="date" className={inputCls} max={libyaToday()} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>

        {/* The bank form has no «البيان», but an unknown project needs one. */}
        {(kind === "cash" || unknown || description || movement?.description) && (
          <Field label="البيان" hint={unknown ? "مطلوب: ملاحظة عن مصدر المبلغ" : undefined}>
            <textarea
              className={inputCls}
              rows={2}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
        )}

        {/* Keyed: a sent entry takes its file warning with it. */}
        <MoneyFilesField key={clientKey} value={files} onChange={setFiles} required={receiptNeeded} disabled={busy} />
        {!!movement?.client_receipts.length && (
          <div className="space-y-1">
            <span className="block text-sm font-medium text-gray-700">إيصال الزبون</span>
            <MoneyReceipts movement={{ ...movement, files: [] }} />
          </div>
        )}

        {error && <ErrorLine error={new Error(error)} />}
        {saved && (
          <p
            className={`rounded-lg px-3 py-2 text-sm ${saved === "returned" ? "bg-amber-50 text-amber-800" : "bg-green-50 text-green-800"}`}
          >
            {ANSWER[saved]}
          </p>
        )}

        <div className="flex gap-2">
          <Button type="button" loading={busy} onClick={() => void submit(clientKey)}>
            إرسال للمراجعة
          </Button>
          {onCancel && (
            <Button type="button" variant="muted" onClick={onCancel}>
              إلغاء
            </Button>
          )}
        </div>
      </fieldset>

      <DuplicateDialog
        title={duplicate?.title}
        onCancel={() => setDuplicate(null)}
        onConfirm={() => {
          const input = duplicate?.input;
          setDuplicate(null);
          if (input) void once(() => deliver(input));
        }}
      />
      <ConfirmDialog
        open={usedKey !== null}
        title="الحركة مسجّلة من قبل"
        message={`${usedKey}. إرسال هذه القيم كحركة جديدة يضيف حركة ثانية. إن كنت تصحّح الحركة الأولى فاضغط «رجوع» ثم «تعديل» عليها إن كانت ما زالت في القائمة ومعها «تعديل».`}
        confirmLabel="إرسال كحركة جديدة"
        cancelLabel="رجوع"
        onCancel={() => setUsedKey(null)}
        onConfirm={() => {
          setUsedKey(null);
          sendAsNew();
        }}
      />
      <ConfirmDialog
        open={older !== null}
        title={older === "declined" ? "المحاولة السابقة سبق رفضها" : "حُفظت المحاولة الأولى ببياناتها السابقة"}
        message={
          older === "declined"
            ? "لم يُرسل شيء الآن، وما كتبته باقٍ في النموذج. لإرساله من جديد أرسله كحركة جديدة."
            : "لم يُحفظ ما كتبته الآن. إن كانت هذه حركة أخرى (تسليم منفصل) فأرسلها كحركة منفصلة. " +
              (older === "accepted"
                ? "وقد قُبلت الأولى، فإن كانت خاطئة فاطلب من المراجع إلغاء قبولها."
                : "وإن كانت تصحيحاً للأولى فاضغط «رجوع» ثم «تعديل» عليها في القائمة.")
        }
        confirmLabel={older === "declined" ? "إرسال كحركة جديدة" : "إرسال كحركة منفصلة"}
        cancelLabel="رجوع"
        onCancel={() => setOlder(null)}
        onConfirm={() => {
          setOlder(null);
          sendAsNew();
        }}
      />
    </Card>
  );
}
