import { useMemo, useState } from "react";
import { Plus, Trash2, Undo2, X, Lock } from "lucide-react";
import Dialog from "../ui/Dialog";
import Button from "../ui/Button";
import { SearchableSelectField } from "../ui/inputs/SearchableSelectField";
import { useContractorsQuery } from "../../hooks/useContractors";
import {
  agreementErrorMessage,
  useContractorProjectMoney,
  useCreateAgreement,
  useEditAgreement,
  useUnits,
} from "../../hooks/agreements/useAgreements";
import { isValidPhone, lengthError } from "../../utils/agreements/rules";
import LimitedField, { inputClass } from "./LimitedField";
import type { AgreementDetail, AgreementItem } from "../../types/agreements.types";
import { currentItems } from "../../utils/agreements/versions";
import { formatCurrency } from "../../utils/helpper";
import { useProjectTaskTree } from "../../hooks/agreements/useItemCompletion";

// =====================================================================
// New agreement / edit agreement — one dialog
// =====================================================================
// Same rules as the field app's form: title, description, item rows
// (description + price, note optional), a general note, a live total.
// Every text has a length rule (utils/agreements/rules.ts); only notes are
// optional. A contractor without a phone is asked for one; one who took
// money here before (as expenses) starts this agreement from it.
// Editing never deletes: removing an existing row strikes it through
// (with undo); the server records it as removed in the new version.
// =====================================================================

type Row = {
  key: string;
  id?: string;
  /** The (sub)task this item pays for (milestone payment). */
  taskId: string | null;
  description: string;
  quantity: string;
  /** null = the default unit (مقطوعية) */
  unitId: string | null;
  unitPrice: string;
  note: string;
  removed: boolean;
  /** Already paid: the database refuses to change or remove it. */
  paid: boolean;
  original?: {
    description: string;
    quantity: number;
    unitId: string | null;
    unitPrice: number;
    price: number;
    note: string;
    taskId: string | null;
  };
};

/** The lump-sum unit new rows start with, so a simple item is one price. */
const DEFAULT_UNIT = "مقطوعية";

/** Accepts Arabic-Indic digits and thousands separators as typed. */
export function parseAmount(text: string): number {
  const ascii = text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, ".")
    .replace(/[,،\s]/g, "");
  const n = Number(ascii);
  return Number.isFinite(n) ? n : 0;
}

let keySeq = 0;
const emptyRow = (): Row => ({
  key: `row-${++keySeq}`,
  taskId: null,
  description: "",
  quantity: "1",
  unitId: null,
  unitPrice: "",
  note: "",
  removed: false,
  paid: false,
});

const rowFromItem = (item: AgreementItem): Row => ({
  key: item.id,
  id: item.id,
  taskId: item.task_id ?? null,
  description: item.description,
  quantity: String(item.quantity),
  unitId: item.unit_id,
  unitPrice: String(item.unit_price),
  note: item.note ?? "",
  removed: false,
  paid: !!item.is_paid,
  original: {
    description: item.description,
    quantity: Number(item.quantity),
    unitId: item.unit_id,
    unitPrice: Number(item.unit_price),
    price: Number(item.price),
    note: item.note ?? "",
    taskId: item.task_id ?? null,
  },
});

const lineTotal = (r: Row) => parseAmount(r.quantity) * parseAmount(r.unitPrice);

const isEdited = (r: Row) =>
  !!r.original &&
  (r.description.trim() !== r.original.description ||
    parseAmount(r.quantity) !== r.original.quantity ||
    (r.unitId ?? null) !== r.original.unitId ||
    parseAmount(r.unitPrice) !== r.original.unitPrice ||
    r.note.trim() !== r.original.note ||
    r.taskId !== r.original.taskId);

type Props = {
  projectId: string;
  isOpen: boolean;
  onClose: () => void;
  /** Present = edit this agreement; absent = create a new one. */
  detail?: AgreementDetail | null;
  /** New mode: start with this contractor (from a "took money" card). */
  presetContractor?: { id: string; name: string | null } | null;
  onSaved?: (agreementId: string) => void;
};

// The item description box grows with its text (about 60 characters a
// line at this width), two lines at least and six at most.
const descriptionRows = (text: string) => Math.min(6, Math.max(2, Math.ceil(text.length / 60)));

export default function AgreementFormDialog(props: Props) {
  // Remount on open so the form always starts from the latest data.
  if (!props.isOpen) return null;
  return <AgreementFormDialogBody {...props} />;
}

function AgreementFormDialogBody({ projectId, isOpen, onClose, detail, presetContractor, onSaved }: Props) {
  const isEdit = !!detail;
  const a = detail?.agreement;
  const { data: contractors = [], isLoading: contractorsLoading } = useContractorsQuery();
  const create = useCreateAgreement(projectId);
  const { data: units = [] } = useUnits();
  const fallbackUnit = units.find((u) => u.name === DEFAULT_UNIT)?.id ?? units[0]?.id ?? null;
  const unitOf = (r: Row) => r.unitId ?? fallbackUnit;
  const unitName = (id: string | null) => units.find((u) => u.id === id)?.name ?? "";
  // attachments chosen while creating; uploaded once the agreement exists
  const [files, setFiles] = useState<File[]>([]);
  const edit = useEditAgreement(a?.id ?? "");

  const [contractorId, setContractorId] = useState(a?.contractor_id ?? presetContractor?.id ?? "");
  const [phone, setPhone] = useState("");
  // what the picked contractor already took here, and whether they have a phone
  const money = useContractorProjectMoney(projectId, isEdit ? null : contractorId || null);
  const m = money.data;
  const openingPaid = !isEdit && m?.counts_as_opening ? m.paid : 0;
  const needsPhone = !isEdit && !!m && !m.has_phone;
  const [title, setTitle] = useState(a?.title ?? "");
  const [description, setDescription] = useState(a?.description ?? "");
  const [note, setNote] = useState(a?.note ?? "");
  const [changeNote, setChangeNote] = useState("");
  const [rows, setRows] = useState<Row[]>(() =>
    detail ? currentItems(detail.items).map(rowFromItem) : [emptyRow()],
  );
  const [error, setError] = useState<string | null>(null);

  // ── Milestone links ──────────────────────────────────────────────────
  // The agreement covers one main task of the project; each item pays
  // for one of its subtasks (or for the main task itself when it has
  // none). Approving a subtask's completion pays exactly its item.
  const { data: tree } = useProjectTaskTree(projectId);
  const projectTasks = useMemo(() => tree?.tasks ?? [], [tree]);
  const taskById = useMemo(() => new Map(projectTasks.map((t) => [t.id, t])), [projectTasks]);
  const update = (key: string, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const removeRow = (row: Row) => {
    if (row.paid) return;
    if (row.id) update(row.key, { removed: true });
    else setRows((rs) => rs.filter((r) => r.key !== row.key));
  };

  const activeRows = rows.filter((r) => !r.removed);
  const total = activeRows.reduce((sum, r) => sum + lineTotal(r), 0);
  const hasChanges =
    !isEdit ||
    title.trim() !== (a?.title ?? "") ||
    description.trim() !== (a?.description ?? "") ||
    note.trim() !== (a?.note ?? "") ||
    rows.some((r) => r.removed || !r.id || isEdited(r));

  // The first thing still wrong, in the order the form reads.
  const missing =
    (!contractorId ? "اختر المقاول" : null) ??
    (!isEdit && money.isLoading ? "..." : null) ??
    lengthError(title, "title") ??
    lengthError(description, "description") ??
    (needsPhone && !isValidPhone(phone) ? "اكتب رقم هاتف المقاول (9 إلى 15 رقماً)" : null) ??
    (activeRows.length === 0 ? "أضف بنداً واحداً على الأقل" : null) ??
    activeRows.map((r) => lengthError(r.description, "item")).find(Boolean) ??
    (activeRows.some((r) => parseAmount(r.quantity) <= 0) ? "اكتب كمية كل بند" : null) ??
    (activeRows.some((r) => !unitOf(r)) ? "اختر وحدة القياس لكل بند" : null) ??
    (activeRows.some((r) => parseAmount(r.unitPrice) <= 0) ? "اكتب سعر الوحدة لكل بند" : null) ??
    activeRows.map((r) => lengthError(r.note, "note")).find(Boolean) ??
    lengthError(note, "note") ??
    lengthError(changeNote, "note") ??
    (openingPaid > 0 && total <= openingPaid
      ? `الإجمالي يجب أن يكون أكثر من ${formatCurrency(openingPaid)} (المستلم سابقاً)`
      : null) ??
    (!hasChanges ? "لم تقم بأي تغيير بعد" : null);

  const saving = create.isPending || edit.isPending;

  const handleSave = () => {
    if (missing || saving) return;
    setError(null);
    const values = {
      title,
      description,
      note,
      changeNote,
      items: activeRows.map((r) => ({
        ...(r.id ? { id: r.id } : {}),
        description: r.description,
        quantity: parseAmount(r.quantity),
        unit_id: unitOf(r) as string,
        unit_price: parseAmount(r.unitPrice),
        note: r.note,
        // always sent: null unlinks
        task_id: r.taskId,
      })),
    };
    const onError = (err: unknown) => setError(agreementErrorMessage(err));
    if (a) {
      edit.mutate(values, { onSuccess: () => { onSaved?.(a.id); onClose(); }, onError });
    } else {
      create.mutate(
        { ...values, contractorId, contractorPhone: phone, files },
        {
          onSuccess: ({ agreementId, failedFiles }) => {
            if (failedFiles > 0) window.alert(`تم حفظ الاتفاقية، لكن تعذر رفع ${failedFiles} من المرفقات`);

            onSaved?.(agreementId);
            onClose();
          },
          onError,
        },
      );
    }
  };

  // Numbers skip struck-through rows: 1, 2, 3 over what remains.
  const numberOf = new Map(activeRows.map((r, i) => [r.key, i + 1]));

  return (
    <Dialog isOpen={isOpen} onClose={onClose} wide>
      <div dir="rtl" className="space-y-5 max-h-[85vh] overflow-y-auto px-1">
        <h2 className="text-xl font-semibold text-gray-900">
          {isEdit ? "تعديل الاتفاقية" : "اتفاقية جديدة"}
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {isEdit ? (
            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium text-gray-700">المقاول</label>
              <div className="px-3 py-2 rounded-lg bg-gray-50 text-sm font-medium">
                {a?.contractor_name ?? "—"}
              </div>
            </div>
          ) : presetContractor ? (
            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium text-gray-700">المقاول</label>
              <div className="px-3 py-2 rounded-lg bg-gray-50 text-sm font-medium">
                {presetContractor.name ?? "—"}
              </div>
            </div>
          ) : (
            <SearchableSelectField
              id="agreement-contractor"
              label="المقاول *"
              placeholder="ابحث واختر المقاول"
              loading={contractorsLoading}
              options={contractors
                .filter((c) => c.status === "active")
                .map((c) => ({ value: c.id, label: `${c.first_name} ${c.last_name ?? ""}`.trim() }))}
              value={contractorId}
              onChange={setContractorId}
            />
          )}
          <div className="relative flex flex-col gap-1">
            <label className="text-sm font-medium text-gray-700 flex items-center justify-between">
              {/* 2026-11-25: an agreement is not tied to tasks any more — its own
                  title and items named as agreed with the contractor. */}
              <span>عنوان الاتفاقية *</span>
            </label>
            <div className="relative">
              <input
                className={`${inputClass} pl-16 pr-3`}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={(openingPaid > 0 && m?.title_hint) || "مثلاً: أعمال الطلاء — الدور الأول"}
              />
              <div className="absolute left-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                {title && (
                  <button
                    type="button"
                    onClick={() => {
                      setTitle("");
                    }}
                    className="p-0.5 text-gray-400 hover:text-gray-600 rounded"
                    title="مسح"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

          </div>
        </div>

        {openingPaid > 0 && m && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            استلم هذا المقاول {formatCurrency(openingPaid)} في {m.payments_count} دفعات في هذا المشروع سابقاً
            (مصروفات). تُحسب ضمن هذه الاتفاقية، ويجب أن يكون الإجمالي أكثر من ذلك.
          </div>
        )}

        {needsPhone && (
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-gray-700">رقم هاتف المقاول *</label>
            <input
              className={inputClass}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="مثال: 0912345678"
              inputMode="tel"
            />
            <span className="text-xs text-gray-500">لا يوجد رقم هاتف لهذا المقاول، يُحفظ مع الاتفاقية</span>
          </div>
        )}

        <LimitedField
          limit="description"
          label="وصف الاتفاقية"
          rows={3}
          value={description}
          onChange={setDescription}
          placeholder="ما الأعمال المتفق عليها، وأين، وأي تفاصيل مهمة"
        />

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-800">البنود</h3>
          </div>
          <div className="rounded-lg border border-gray-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500">
                <tr>
                  <th className="p-2 w-8">#</th>
                  <th className="p-2 text-right">الوصف</th>
                  <th className="p-2 text-right w-24">الكمية</th>
                  <th className="p-2 text-right w-28">الوحدة</th>
                  <th className="p-2 text-right w-32 whitespace-nowrap">سعر الوحدة</th>
                  <th className="p-2 text-right w-28">الإجمالي</th>
                  <th className="p-2 text-right w-44">ملاحظة</th>
                  <th className="p-2 w-10" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  if (row.removed) {
                    return (
                      <tr key={row.key} className="bg-gray-50 text-gray-400">
                        <td className="p-2" />
                        <td className="p-2 line-through">{row.original?.description}</td>
                        <td className="p-2 line-through">{row.original?.quantity}</td>
                        <td className="p-2 line-through">{unitName(row.original?.unitId ?? null)}</td>
                        <td className="p-2 line-through">{formatCurrency(row.original?.unitPrice ?? 0)}</td>
                        <td className="p-2 line-through">{formatCurrency(row.original?.price ?? 0)}</td>
                        <td className="p-2 text-xs">سيُحذف في الإصدار الجديد</td>
                        <td className="p-2">
                          <button
                            type="button"
                            title="تراجع"
                            onClick={() => update(row.key, { removed: false })}
                            className="text-blue-600 hover:text-blue-800"
                          >
                            <Undo2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  }
                  if (row.paid) {
                    return (
                      <tr key={row.key} className="border-t border-gray-100 bg-gray-50 text-gray-600">
                        <td className="p-2 text-center text-gray-500">{numberOf.get(row.key)}</td>
                        <td className="p-2">
                          <div className="font-medium">{row.description}</div>
                          {row.taskId && (
                            <div className="text-xs text-gray-500">
                              المهمة: {taskById.get(row.taskId)?.title ?? "—"}
                            </div>
                          )}
                        </td>
                        <td className="p-2">{row.quantity}</td>
                        <td className="p-2">{unitName(unitOf(row))}</td>
                        <td className="p-2">{formatCurrency(parseAmount(row.unitPrice))}</td>
                        <td className="p-2 font-semibold whitespace-nowrap">{formatCurrency(lineTotal(row))}</td>
                        <td className="p-2 text-xs">{row.note}</td>
                        <td className="p-2" title="تم دفع هذا البند، لا يمكن تعديله أو حذفه">
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                            <Lock className="w-3 h-3" /> مدفوع
                          </span>
                        </td>
                      </tr>
                    );
                  }
                  const edited = isEdited(row);
                  const isNew = isEdit && !row.id;
                  return (
                    <tr
                      key={row.key}
                      className={`border-t border-gray-100 ${edited ? "bg-amber-50" : isNew ? "bg-emerald-50" : ""}`}
                    >
                      <td className="p-2 text-center text-gray-500">{numberOf.get(row.key)}</td>
                      <td className="p-2">
                        <div className="space-y-1">
                          {row.taskId && (
                            <div className="text-xs text-gray-500">
                              المهمة: {taskById.get(row.taskId)?.title ?? "—"}
                            </div>
                          )}
                          <LimitedField
                            limit="item"
                            value={row.description}
                            onChange={(v) => update(row.key, { description: v })}
                            placeholder="وصف البند"
                            rows={descriptionRows(row.description)}
                          />
                        </div>
                      </td>
                      <td className="p-2">
                        <input
                          className={inputClass}
                          inputMode="decimal"
                          value={row.quantity}
                          onChange={(e) => update(row.key, { quantity: e.target.value })}
                          placeholder="1"
                        />
                      </td>
                      <td className="p-2">
                        <select
                          className={inputClass}
                          value={unitOf(row) ?? ""}
                          onChange={(e) => update(row.key, { unitId: e.target.value })}
                        >
                          {units.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2">
                        <input
                          className={inputClass}
                          inputMode="decimal"
                          value={row.unitPrice}
                          onChange={(e) => update(row.key, { unitPrice: e.target.value })}
                          placeholder="سعر الوحدة"
                        />
                      </td>
                      <td className="p-2 font-semibold whitespace-nowrap">
                        {formatCurrency(lineTotal(row))}
                        {edited && row.original && lineTotal(row) !== row.original.price && (
                          <div className="text-xs font-normal text-amber-700 mt-1">
                            كان: {formatCurrency(row.original.price)}
                          </div>
                        )}
                      </td>
                      <td className="p-2">
                        <LimitedField
                          limit="note"
                          value={row.note}
                          onChange={(v) => update(row.key, { note: v })}
                          placeholder="اختياري"
                        />
                      </td>
                      <td className="p-2">
                        <button
                          type="button"
                          title="حذف البند"
                          onClick={() => removeRow(row)}
                          className="text-red-600 hover:text-red-800"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <button
            type="button"
            onClick={() => setRows((rs) => [...rs, emptyRow()])}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg border-2 border-dashed border-blue-300 text-blue-700 font-medium hover:bg-blue-50 transition"
          >
            <Plus className="w-4 h-4" /> إضافة بند
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <LimitedField limit="note" label="ملاحظة عامة" rows={2} value={note} onChange={setNote} />
          {isEdit && (
            <LimitedField
              limit="note"
              label="سبب التعديل"
              rows={2}
              value={changeNote}
              onChange={setChangeNote}
              placeholder="يظهر للإدارة مع الإصدار الجديد"
            />
          )}
        </div>

        {!isEdit && (
          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium text-gray-700">مرفقات (اختياري)</label>
            <div className="flex flex-wrap items-center gap-2">
              {files.map((f, i) => (
                <span key={`${f.name}-${i}`} className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-3 py-1 text-xs">
                  {f.name}
                  <button
                    type="button"
                    title="إزالة"
                    onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))}
                    className="text-gray-500 hover:text-red-600"
                  >
                    ×
                  </button>
                </span>
              ))}
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border-2 border-dashed border-blue-300 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50">
                <Plus className="w-3.5 h-3.5" /> صور أو PDF
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const picked = Array.from(e.target.files ?? []);
                    setFiles((fs) => [...fs, ...picked]);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between rounded-lg bg-blue-50 px-4 py-3">
          <span className="text-sm font-medium text-gray-600">الإجمالي</span>
          <span className="text-xl font-bold text-blue-800">
            {isEdit && a && a.total !== total && (
              <span className="text-sm text-gray-400 line-through ml-3">{formatCurrency(a.total)}</span>
            )}
            {formatCurrency(total)}
          </span>
        </div>

        {error && <p className="text-sm text-red-600 text-center">{error}</p>}

        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-gray-500">{missing ?? ""}</span>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              إلغاء
            </Button>
            <Button type="button" onClick={handleSave} disabled={!!missing} loading={saving}>
              {isEdit ? "حفظ كإصدار جديد" : "حفظ الاتفاقية"}
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
