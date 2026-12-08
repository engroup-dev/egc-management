import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, CheckCircle2, FileSignature } from "lucide-react";
import Dialog from "../../ui/Dialog";
import Button from "../../ui/Button";
import { SearchableSelectField } from "../../ui/inputs/SearchableSelectField";
import { useContractorsQuery } from "../../../hooks/useContractors";
import { useProjectAgreements, useUnits } from "../../../hooks/agreements/useAgreements";
import {
  AddBoqTypeResult,
  useAddBoqTypeToAgreement,
  useBoqTypePreview,
} from "../../../hooks/operations/boq/useBoqAgreement";

const money = (n: number) =>
  `${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} LYD`;

// The desktop's title rule is 10–80 characters; a short type name ("كهرباء")
// gets "أعمال" in front so the agreement can be edited later as is.
const defaultTitle = (name: string) => (name.trim().length >= 10 ? name.trim() : `أعمال ${name.trim()}`);

type Props = {
  projectId: string;
  type: { id: string; name: string } | null;
  onClose: () => void;
};

export default function AddTypeToAgreementDialog({ projectId, type, onClose }: Props) {
  if (!type) return null;
  return <Body key={type.id} projectId={projectId} type={type} onClose={onClose} />;
}

function Body({ projectId, type, onClose }: { projectId: string; type: { id: string; name: string }; onClose: () => void }) {
  const navigate = useNavigate();
  const preview = useBoqTypePreview(type.id);
  const { data: contractors = [], isLoading: contractorsLoading } = useContractorsQuery();
  const { data: agreements = [] } = useProjectAgreements(projectId);
  const { data: units = [] } = useUnits();
  const add = useAddBoqTypeToAgreement(projectId);

  const [contractorId, setContractorId] = useState("");
  // while the contractor list is open, the dialog grows so a few names show
  const [pickerOpen, setPickerOpen] = useState(false);
  const [title, setTitle] = useState(defaultTitle(type.name));
  const [unitMap, setUnitMap] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<AddBoqTypeResult | null>(null);

  const p = preview.data;
  const existing = useMemo(
    () => agreements.find((a) => a.contractor_id === contractorId) ?? null,
    [agreements, contractorId],
  );
  const unmatched = (p?.units ?? []).filter((u) => !u.unit_id);
  const missingUnits = unmatched.filter((u) => !unitMap[u.unit]);
  const hasBad = (p?.bad.length ?? 0) > 0;
  const titleOk = !!existing || title.trim().length >= 10;

  const canSubmit =
    !!p && !p.linked && !!contractorId && !hasBad && missingUnits.length === 0 && titleOk && !add.isPending;

  const submit = () => {
    setError(null);
    add.mutate(
      { typeId: type.id, contractorId, title: title.trim(), unitMap },
      { onSuccess: setDone, onError: (e) => setError(e instanceof Error ? e.message : "حدث خطأ") },
    );
  };

  const openAgreements = () => {
    onClose();
    navigate(`/operations/agreements/project/${projectId}`);
  };

  return (
    <Dialog isOpen onClose={onClose}>
      <div dir="rtl" className="space-y-5 max-h-[85vh] overflow-y-auto px-1 min-w-[min(560px,90vw)]">
        <div>
          <h2 className="text-xl font-semibold text-gray-900 flex items-center gap-2">
            <FileSignature size={20} />
            إضافة "{type.name}" لاتفاقية
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            كل بنود النوع تنزل في اتفاقية المقاول بالكمية والوحدة والسعر، بنفس ترتيب الحصر.
          </p>
        </div>

        {done ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-green-50 border border-green-200 p-4 flex items-start gap-3">
              <CheckCircle2 className="text-green-600 shrink-0" size={22} />
              <div className="text-sm text-green-800">
                {done.created ? "تنشأت اتفاقية جديدة" : `تضافت البنود للاتفاقية (إصدار ${done.version})`}
                {" — "}
                {done.items} بند بإجمالي {money(done.total)}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={onClose}>
                إغلاق
              </Button>
              <Button onClick={openAgreements}>فتح الاتفاقيات</Button>
            </div>
          </div>
        ) : preview.isLoading ? (
          <div className="py-10 text-center text-sm text-gray-500">جاري التحميل…</div>
        ) : preview.error ? (
          <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700">
            {(preview.error as Error).message}
          </div>
        ) : p?.linked ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-blue-50 border border-blue-200 p-4 text-sm text-blue-800">
              النوع هذا مضاف من قبل لاتفاقية "{p.linked.title}"
              {p.linked.contractor ? ` — ${p.linked.contractor}` : ""}.
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={onClose}>
                إغلاق
              </Button>
              <Button onClick={openAgreements}>فتح الاتفاقيات</Button>
            </div>
          </div>
        ) : p ? (
          <>
            {/* summary */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-gray-50 px-4 py-3">
                <div className="text-2xl font-bold text-gray-900">{p.items}</div>
                <div className="text-xs text-gray-500">بند</div>
              </div>
              <div className="rounded-xl bg-gray-50 px-4 py-3">
                <div className="text-2xl font-bold text-gray-900">{money(p.total)}</div>
                <div className="text-xs text-gray-500">الإجمالي</div>
              </div>
            </div>

            {hasBad && (
              <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle size={16} />
                  فيه {p.bad.length} بند لازم يتصلّح في الحصر قبل ما ينقل:
                </div>
                <ul className="list-disc pr-5 space-y-0.5 max-h-32 overflow-y-auto">
                  {p.bad.map((b, i) => (
                    <li key={i}>
                      {b.name} — <span className="font-semibold">{b.problem}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* contractor */}
            <SearchableSelectField
              id="boq-agreement-contractor"
              label="المقاول *"
              placeholder="ابحث واختر المقاول"
              loading={contractorsLoading}
              options={contractors
                .filter((c) => c.status === "active")
                .map((c) => ({ value: c.id, label: `${c.first_name} ${c.last_name ?? ""}`.trim() }))}
              value={contractorId}
              onChange={setContractorId}
              onOpenChange={setPickerOpen}
            />
            {pickerOpen && <div className="h-56" aria-hidden />}

            {contractorId &&
              (existing ? (
                <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-800">
                  المقاول هذا عنده اتفاقية في المشروع: <strong>{existing.title}</strong> (
                  {money(existing.total)}). البنود تنضاف عليها كإصدار جديد.
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  <label className="text-sm font-medium text-gray-700">عنوان الاتفاقية الجديدة *</label>
                  <input
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    value={title}
                    maxLength={80}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                  {!titleOk && <span className="text-xs text-red-600">10 أحرف على الأقل</span>}
                </div>
              ))}

            {/* units the system didn't recognise */}
            {unmatched.length > 0 && (
              <div className="space-y-2">
                <div className="text-sm font-medium text-gray-700">
                  وحدات مكتوبة في الحصر ما عرفناهاش — اختار شن تقابل:
                </div>
                {unmatched.map((u) => (
                  <div key={u.unit} className="flex items-center gap-3">
                    <span className="w-28 shrink-0 text-sm font-semibold text-gray-800">
                      "{u.unit || "فاضية"}"
                      <span className="text-xs font-normal text-gray-400"> ({u.count})</span>
                    </span>
                    <select
                      className="flex-1 px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white"
                      value={unitMap[u.unit] ?? ""}
                      onChange={(e) => setUnitMap((m) => ({ ...m, [u.unit]: e.target.value }))}
                    >
                      <option value="">اختار الوحدة</option>
                      {units.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            )}

            {error && (
              <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>
            )}

            <div className="sticky bottom-0 z-[60] bg-white flex justify-end gap-2 pt-3 pb-1 border-t border-gray-100">
              <Button variant="secondary" onClick={onClose}>
                إلغاء
              </Button>
              <Button onClick={submit} disabled={!canSubmit} loading={add.isPending}>
                {existing ? "إضافة للاتفاقية" : "إنشاء الاتفاقية"}
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
