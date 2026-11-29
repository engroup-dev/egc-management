import { useState } from "react";
import { Banknote, CheckCircle2, Clock, Lock, Pencil, XCircle } from "lucide-react";
import { Link as RouterLink } from "react-router-dom";
import {
  useApprovalPreview,
  useApproveItemCompletion,
  useRejectItemCompletion,
  useRequestItemCompletion,
  useTaskItem,
} from "../../../hooks/agreements/useItemCompletion";
import { agreementErrorMessage, uploadFiles } from "../../../hooks/agreements/useAgreements";
import { useAuthUserId, useCan } from "../../../hooks/permissions/useCan";
import { formatCurrency } from "../../../utils/helpper";
import type { PaymentMethod, TaskItemPaymentInfo } from "../../../types/agreements.types";
import Dialog from "../../ui/Dialog";
import Button from "../../ui/Button";
import LoadingSpinner from "../../ui/LoadingSpinner";

// =====================================================================
// The task's agreement item (milestone payment)
// =====================================================================
// An item is linked to a task from the agreement form. Here: what the
// item pays, and the completion flow — the contractor (or the engineer
// for them) reports it done, the engineer approves — a receipt where he
// decides the delay and lie penalties and whether the rest is taken now —
// or sends it back (reason, optional deadline, optional "بلاغ كاذب").
// Every rule is enforced by the database; this only shows and asks.
// =====================================================================

type Props = { taskId: string; projectId: string | null };

export default function TaskAgreementLinkSection({ taskId, projectId }: Props) {
  const { data: info, isLoading } = useTaskItem(taskId);
  const { userId } = useAuthUserId();
  const viewAll = useCan("view_all_project_agreements", projectId ?? undefined);
  const viewOwn = useCan("view_project_agreements", projectId ?? undefined);
  const request = useRequestItemCompletion();
  const [dialog, setDialog] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 p-3 text-xs text-gray-400">
        <LoadingSpinner /> جاري تحميل بند الاتفاقية...
      </div>
    );
  }
  if (!info) return null;

  const canDecide = viewAll.can || (info.engineer_id === userId && viewOwn.can);
  const req = info.request;
  const paid = !!info.payment;
  const pending = !paid && req?.status === "pending";

  return (
    <div className="pt-2 border-t border-gray-200 space-y-2">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-700">
        <Banknote className="w-4 h-4 text-emerald-600" />
        <span>دفعة المقاول على هذه المهمة</span>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-3 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-gray-800 truncate">{info.description}</div>
            <div className="text-xs text-gray-500">
              {info.contractor_name ?? "—"} ·{" "}
              {projectId ? (
                <RouterLink
                  to={`/operations/agreements/project/${projectId}`}
                  className="text-blue-600 hover:underline"
                >
                  {info.agreement_title}
                </RouterLink>
              ) : (
                info.agreement_title
              )}
            </div>
          </div>
          <div className="text-lg font-bold text-emerald-800 whitespace-nowrap">{formatCurrency(info.price)}</div>
        </div>

        <StatusLine info={info} />

        {error && <p className="text-xs text-red-600">{error}</p>}

        {!paid && !pending && (
          <Button
            type="button"
            size="sm"
            variant="primary-outline"
            loading={request.isPending}
            onClick={() => {
              setError(null);
              request.mutate({ taskId }, { onError: (e) => setError(agreementErrorMessage(e)) });
            }}
          >
            تم الإنجاز — إرسال للاعتماد
          </Button>
        )}

        {pending && canDecide && (
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="success" onClick={() => setDialog("approve")}>
              موافق — صرف الدفعة
            </Button>
            <Button type="button" size="sm" variant="error" onClick={() => setDialog("reject")}>
              رفض
            </Button>
          </div>
        )}
      </div>

      {req && (
        <ApproveDialog
          isOpen={dialog === "approve"}
          onClose={() => setDialog(null)}
          info={info}
          requestId={req.id}
        />
      )}
      {req && (
        <RejectDialog isOpen={dialog === "reject"} onClose={() => setDialog(null)} requestId={req.id} />
      )}
    </div>
  );
}

function StatusLine({ info }: { info: TaskItemPaymentInfo }) {
  const req = info.request;
  if (info.payment) {
    return (
      <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
        <Lock className="w-3.5 h-3.5" />
        مدفوع — دفعة رقم {info.payment.payments_number}
        {info.payment.penalty_amount > 0 && (
          <span className="font-normal text-gray-600">
            (خُصمت غرامات {formatCurrency(info.payment.penalty_amount)}، الصافي{" "}
            {formatCurrency(info.payment.grand_total ?? info.payment.amount)})
          </span>
        )}
      </div>
    );
  }
  if (req?.status === "pending") {
    return (
      <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700">
        <Clock className="w-3.5 h-3.5" /> بانتظار اعتماد المهندس
        {req.note && <span className="font-normal text-gray-600">— {req.note}</span>}
      </div>
    );
  }
  if (req?.status === "rejected") {
    return (
      <div className="flex items-center gap-1.5 text-xs font-semibold text-red-700">
        <XCircle className="w-3.5 h-3.5" /> رُفض آخر طلب: {req.reject_reason}
      </div>
    );
  }
  return <div className="text-xs text-gray-500">لم يُطلب الاعتماد بعد</div>;
}

// ─── Paying: a receipt the engineer decides on ───────────────────────
// Same rules as the phone app: the suggested delay penalty and each lie
// penalty of this agreement → زي ما هي / مبلغ ثاني / ألغيها (a reason when
// changed); manual penalties (and lie ones of other agreements) are
// taken now or postponed — postponing only while the agreement's
// remainder after this payment covers them. The database checks it all.

type Mode = "keep" | "edit" | "cancel";
type Decision = { mode: Mode; text: string; note: string };
const KEEP: Decision = { mode: "keep", text: "", note: "" };
const amountOf = (d: Decision, base: number) =>
  d.mode === "keep" ? base : d.mode === "cancel" ? 0 : Number(d.text.replace(/[^\d.]/g, "")) || 0;
const shortDate = (d: string | null) => {
  if (!d) return "—";
  const [, m, day] = d.split("-");
  return `${Number(day)}/${Number(m)}`;
};

function ApproveDialog({
  isOpen,
  onClose,
  info,
  requestId,
}: {
  isOpen: boolean;
  onClose: () => void;
  info: TaskItemPaymentInfo;
  requestId: string;
}) {
  const preview = useApprovalPreview(isOpen ? requestId : null);
  const approve = useApproveItemCompletion();
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [postpone, setPostpone] = useState(false);
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [bankName, setBankName] = useState("");
  const [bankNumber, setBankNumber] = useState("");
  const [bankHolderName, setBankHolderName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const p = preview.data;
  const price = info.price;
  const dec = (k: string) => decisions[k] ?? KEEP;
  const setDec = (k: string, d: Decision) => setDecisions((all) => ({ ...all, [k]: d }));

  const lies = (p?.due ?? []).filter((x) => x.kind === "lie" && x.own !== false);
  const others = (p?.due ?? []).filter((x) => x.kind !== "lie" || x.own === false);
  const suggested = p?.delay?.suggested ?? 0;
  const hasDelay = suggested > 0;

  const othersTotal = others.reduce((s, x) => s + Number(x.amount), 0);
  const liesTotal = lies.reduce((s, x) => s + amountOf(dec(x.id), Number(x.amount)), 0);
  const delayAmount = hasDelay ? amountOf(dec("delay"), suggested) : null;
  const groupTotal = othersTotal + liesTotal;
  const remainingAfter = (p?.remaining ?? 0) - price;
  const canPostpone = remainingAfter >= groupTotal;
  const choice: "deduct" | "postpone" | null = groupTotal <= 0 ? null : canPostpone && postpone ? "postpone" : "deduct";
  const net = price - (choice === "deduct" ? groupTotal : 0) - (delayAmount ?? 0);
  const bankMissing = method === "bank" && (!bankName.trim() || !bankNumber.trim() || !bankHolderName.trim());

  const missing = [...lies.map((x) => x.id), ...(hasDelay ? ["delay"] : [])].some((k) => {
    const d = dec(k);
    return d.mode !== "keep" && (d.note.trim().length < 3 || (d.mode === "edit" && d.text.trim() === ""));
  });
  const blocker = preview.isLoading
    ? "جاري حساب الغرامات…"
    : preview.error
      ? agreementErrorMessage(preview.error)
      : missing
        ? "اكتب سبب كل غرامة عدّلتها ولا لغيتها"
        : net < 0
          ? "الغرامات أكبر من قيمة الدفعة — نقّص ولا ألغي وحدة"
          : bankMissing
            ? "أكمل بيانات الحساب البنكي"
            : null;

  const submit = () => {
    setError(null);
    approve.mutate(
      {
        requestId,
        delayAmount,
        delayNote: dec("delay").mode === "keep" ? "" : dec("delay").note,
        lieChanges: lies
          .filter((x) => dec(x.id).mode !== "keep")
          .map((x) => ({ id: x.id, amount: amountOf(dec(x.id), Number(x.amount)), note: dec(x.id).note.trim() })),
        penaltyChoice: choice,
        method,
        bankName,
        bankNumber,
        bankHolderName,
      },
      { onSuccess: onClose, onError: (e) => setError(agreementErrorMessage(e)) },
    );
  };

  const delay = p?.delay;
  const delayDays = delay ? delay.start_days + delay.finish_days : 0;

  return (
    <Dialog isOpen={isOpen} onClose={onClose}>
      <div dir="rtl" className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">اعتماد الإنجاز وصرف الدفعة</h2>
          <p className="text-sm text-gray-500">{`${info.description} · ${info.contractor_name ?? "—"}`}</p>
        </div>

        {preview.isLoading ? (
          <LoadingSpinner />
        ) : (
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-2 text-sm">
            <Row label="قيمة البند" value={formatCurrency(price)} strong />

            {lies.map((x) => (
              <PenRow
                key={x.id}
                title="بلاغ كاذب"
                sub={x.reason}
                base={Number(x.amount)}
                d={dec(x.id)}
                setD={(d) => setDec(x.id, d)}
                open={openRow === x.id}
                onToggle={() => setOpenRow(openRow === x.id ? null : x.id)}
                postponed={choice === "postpone"}
              />
            ))}
            {others.map((x) => (
              <PenRow
                key={x.id}
                title={x.kind === "lie" ? "بلاغ كاذب (اتفاقية ثانية)" : "غرامة"}
                sub={x.reason}
                base={Number(x.amount)}
                d={KEEP}
                postponed={choice === "postpone"}
              />
            ))}
            {hasDelay && delay && (
              <PenRow
                title={`تأخير ${delayDays} ${delayDays === 1 ? "يوم" : "أيام"}`}
                sub={[
                  delay.start_days > 0 ? `بدا متأخر ${delay.start_days} (كان ${shortDate(delay.start_planned)})` : null,
                  delay.finish_days > 0 ? `كمّل متأخر ${delay.finish_days} (كان ${shortDate(delay.due_planned)})` : null,
                  `${formatCurrency(delay.per_day)} على اليوم${delay.capped ? " · وصلت السقف" : ""}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                base={suggested}
                d={dec("delay")}
                setD={(d) => setDec("delay", d)}
                open={openRow === "delay"}
                onToggle={() => setOpenRow(openRow === "delay" ? null : "delay")}
              />
            )}

            <div className="border-t border-gray-200 pt-2">
              <Row label="يستلم المقاول" value={formatCurrency(Math.max(0, net))} total />
            </div>
          </div>
        )}

        {groupTotal > 0 && !preview.isLoading && (
          <label
            className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
              canPostpone ? "cursor-pointer border-gray-200" : "border-gray-200 bg-gray-50 opacity-70"
            }`}
          >
            <input
              type="checkbox"
              className="mt-1"
              checked={canPostpone && postpone}
              disabled={!canPostpone}
              onChange={(e) => setPostpone(e.target.checked)}
            />
            <span>
              {`أجّل الغرامات (${formatCurrency(groupTotal)}) لدفعة جاية`}
              {!canPostpone && (
                <span className="block text-xs text-gray-500">
                  {`ما تتأجلش: الباقي في الاتفاقية بعد الدفعة هذي ${formatCurrency(Math.max(0, remainingAfter))} — أقل من الغرامات`}
                </span>
              )}
            </span>
          </label>
        )}

        <div className="flex flex-col gap-2 text-sm">
          <label className="font-medium text-gray-700">طريقة الدفع</label>
          <select
            className="rounded-lg border border-gray-200 px-3 py-2"
            value={method}
            onChange={(e) => setMethod(e.target.value as PaymentMethod)}
          >
            <option value="cash">نقداً</option>
            <option value="bank">تحويل بنكي</option>
          </select>
          {method === "bank" && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input className="rounded-lg border border-gray-200 px-3 py-2" placeholder="اسم المصرف" value={bankName} onChange={(e) => setBankName(e.target.value)} />
              <input className="rounded-lg border border-gray-200 px-3 py-2" placeholder="رقم الحساب" value={bankNumber} onChange={(e) => setBankNumber(e.target.value)} />
              <input className="rounded-lg border border-gray-200 px-3 py-2" placeholder="اسم صاحب الحساب" value={bankHolderName} onChange={(e) => setBankHolderName(e.target.value)} />
            </div>
          )}
        </div>

        {(error || blocker) && <p className={`text-sm ${error ? "text-red-600" : "text-amber-700"}`}>{error ?? blocker}</p>}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            إلغاء
          </Button>
          <Button type="button" variant="success" loading={approve.isPending} disabled={!!blocker} onClick={submit}>
            <CheckCircle2 className="w-4 h-4 ml-1 inline" /> اعتماد وصرف
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function Row({ label, value, strong, total }: { label: string; value: string; strong?: boolean; total?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className={total ? "font-bold text-emerald-800" : strong ? "font-semibold text-gray-800" : "text-gray-700"}>{label}</span>
      <span className={total ? "text-xl font-bold text-emerald-800" : "font-bold text-gray-900"}>{value}</span>
    </div>
  );
}

function PenRow({
  title,
  sub,
  base,
  d,
  setD,
  open,
  onToggle,
  postponed,
}: {
  title: string;
  sub: string;
  base: number;
  d: Decision;
  setD?: (d: Decision) => void;
  open?: boolean;
  onToggle?: () => void;
  postponed?: boolean;
}) {
  const amount = amountOf(d, base);
  const off = d.mode === "cancel" || postponed;
  return (
    <div>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className={`font-medium ${off ? "text-gray-400 line-through" : "text-gray-800"}`}>{title}</div>
          <div className="truncate text-xs text-gray-500">{sub}</div>
        </div>
        <span className={`whitespace-nowrap font-bold ${off ? "text-xs text-gray-400" : "text-red-600"}`}>
          {d.mode === "cancel" ? "ملغية" : postponed ? `${formatCurrency(amount)} مؤجلة` : `−${formatCurrency(amount)}`}
        </span>
        {setD && (
          <button
            type="button"
            onClick={onToggle}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
              open ? "border-gray-900 bg-gray-900 text-white" : "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
            }`}
          >
            {open ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
            {open ? "تم" : "تعديل"}
          </button>
        )}
      </div>
      {open && setD && (
        <div className="mt-2 space-y-2 rounded-lg border border-gray-200 bg-white p-2">
          <div className="flex gap-1">
            {(
              [
                ["keep", "زي ما هي"],
                ["edit", "مبلغ ثاني"],
                ["cancel", "ألغيها"],
              ] as [Mode, string][]
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setD({ ...d, mode: m })}
                className={`flex-1 rounded-md border px-2 py-1.5 text-xs font-semibold ${
                  d.mode === m ? "border-gray-900 bg-gray-900 text-white" : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {d.mode === "edit" && (
            <input
              className="w-full rounded-md border border-gray-200 px-2 py-1.5 text-sm"
              type="number"
              min={0}
              placeholder={`المبلغ بالدينار (كانت ${formatCurrency(base)})`}
              value={d.text}
              onChange={(e) => setD({ ...d, text: e.target.value })}
            />
          )}
          {d.mode !== "keep" && (
            <textarea
              className="w-full rounded-md border border-gray-200 px-2 py-1.5 text-sm"
              rows={2}
              placeholder={d.mode === "cancel" ? "ليش ألغيتها؟" : "ليش بدلت المبلغ؟"}
              value={d.note}
              onChange={(e) => setD({ ...d, note: e.target.value })}
            />
          )}
        </div>
      )}
    </div>
  );
}

// ─── Sending it back: reason, optional deadline, optional "بلاغ كاذب" ──

const FIX_DAYS = [1, 3, 7, 10, 14];

function RejectDialog({ isOpen, onClose, requestId }: { isOpen: boolean; onClose: () => void; requestId: string }) {
  const reject = useRejectItemCompletion();
  const [reason, setReason] = useState("");
  const [fixDays, setFixDays] = useState<number | null>(null);
  const [lie, setLie] = useState(false);
  const [photos, setPhotos] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const ok = reason.trim().length >= 3 && (!lie || photos.length > 0);

  const send = () => {
    setError(null);
    reject.mutate(
      { requestId, reason, fixDays, lie },
      {
        onSuccess: async (penaltyId) => {
          // a lie: the photos go on its penalty (the contractor sees them)
          if (penaltyId && photos.length) await uploadFiles("contractor_penalty", penaltyId, photos);
          onClose();
        },
        onError: (e) => setError(agreementErrorMessage(e)),
      },
    );
  };

  return (
    <Dialog isOpen={isOpen} onClose={onClose}>
      <div dir="rtl" className="space-y-4">
        <h2 className="text-lg font-semibold text-gray-900">رفض طلب الاعتماد</h2>
        <textarea
          className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm"
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="سبب الرفض — يظهر للمقاول"
        />

        <div className="space-y-1 text-sm">
          <div className="font-medium text-gray-700">مهلة للتصليح (اختياري)</div>
          <div className="flex flex-wrap gap-1">
            {FIX_DAYS.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setFixDays(fixDays === n ? null : n)}
                className={`rounded-md border px-3 py-1 text-sm font-semibold ${
                  fixDays === n ? "border-gray-900 bg-gray-900 text-white" : "border-gray-200 bg-white text-gray-700"
                }`}
              >
                {`${n} ${n === 1 ? "يوم" : "أيام"}`}
              </button>
            ))}
            <input
              type="number"
              min={1}
              max={60}
              placeholder="غير"
              className="w-20 rounded-md border border-gray-200 px-2 py-1 text-sm"
              value={fixDays != null && !FIX_DAYS.includes(fixDays) ? fixDays : ""}
              onChange={(e) => {
                const n = Number(e.target.value);
                setFixDays(n >= 1 && n <= 60 ? n : null);
              }}
            />
          </div>
          <p className="text-xs text-gray-500">أيام عمل — الجمعة ما تتحسبش. أيام المهلة ما تتحسبش عليه تأخير.</p>
        </div>

        <label className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${lie ? "border-red-300 bg-red-50" : "border-gray-200"}`}>
          <input type="checkbox" className="mt-1" checked={lie} onChange={(e) => setLie(e.target.checked)} />
          <span>
            <span className={`font-semibold ${lie ? "text-red-700" : "text-gray-800"}`}>بلاغ كاذب — الشغل مش كامل أصلاً</span>
            <span className="block text-xs text-gray-500">مش نقص صغير: قال كملت والشغل بعيد. تنزل عليه غرامة كذب حسب القواعد. لازم صورة.</span>
          </span>
        </label>
        {lie && (
          <input
            type="file"
            accept="image/*"
            multiple
            className="block w-full text-sm"
            onChange={(e) => setPhotos(Array.from(e.target.files ?? []))}
          />
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            إلغاء
          </Button>
          <Button type="button" variant="error" loading={reject.isPending} disabled={!ok} onClick={send}>
            {lie ? "رفض وبلاغ كاذب" : "رفض الطلب"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
