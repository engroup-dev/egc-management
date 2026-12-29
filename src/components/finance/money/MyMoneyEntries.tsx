import { useState } from "react";
import { Wallet } from "lucide-react";
import Button from "../../ui/Button";
import { Card, Empty, ErrorLine, Loading } from "../../performance/PerfUi";
import { useMyMoney, type MoneyKind, type MoneyMovement } from "../../../hooks/finance/useMoney";
import { saveErrorText } from "../../../utils/failedSave";
import { MoneyReceipts } from "./MoneyReceipts";
import { MoneyStatusPill } from "./MoneyStatusPill";

/** The person's own entries of this kind, under the form. */
export function MyMoneyEntries({
  kind,
  onEdit,
  editDisabled,
}: {
  kind: MoneyKind;
  onEdit: (movement: MoneyMovement) => void;
  /** While an edit is sending. */
  editDisabled?: boolean;
}) {
  const { data, isLoading, error } = useMyMoney(kind);

  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-gray-900">حركاتي</h2>
      {error && <ErrorLine error={new Error(saveErrorText(error))} />}
      {isLoading ? (
        <Loading />
      ) : data?.length ? (
        data.map((m) => <Entry key={m.id} movement={m} onEdit={() => onEdit(m)} editDisabled={editDisabled} />)
      ) : (
        data && <Empty icon={Wallet} title="لا توجد حركات بعد" />
      )}
    </section>
  );
}

function Entry({
  movement: m,
  onEdit,
  editDisabled,
}: {
  movement: MoneyMovement;
  onEdit: () => void;
  editDisabled?: boolean;
}) {
  // Links are signed only when asked for: the list can hold 100 entries.
  const [showFiles, setShowFiles] = useState(false);
  const files = m.files.length + m.client_receipts.length;
  const details = [
    `${m.kind === "cash" ? "سلّمها" : "المحوّل"}: ${m.party_name ?? ""}`,
    m.client_name && `الزبون: ${m.client_name}`,
    m.transfer_number && `رقم الحوالة: ${m.transfer_number}`,
  ].filter(Boolean);

  return (
    <Card className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-base font-bold text-gray-900">
          <span dir="ltr">{m.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>{" "}
          {m.currency === "USD" ? "$" : "د.ل"}
        </p>
        <div className="flex items-center gap-2">
          <span className="text-xs text-gray-500">{m.date}</span>
          <MoneyStatusPill status={m.status} />
        </div>
      </div>
      <p className="text-sm font-medium text-gray-800">
        {m.project ? `${m.project.name} (${m.project.code})` : "غير معروف"}
      </p>
      <p className="text-xs text-gray-600">{details.join(" · ")}</p>
      {m.description && <p className="text-xs text-gray-600">{m.description}</p>}
      {m.reason && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">ملاحظة المراجع: {m.reason}</p>
      )}
      {showFiles && <MoneyReceipts movement={m} />}
      <div className="flex gap-2">
        {files > 0 && (
          <Button type="button" variant="muted" size="xs" onClick={() => setShowFiles((v) => !v)}>
            {showFiles ? "إخفاء الإيصال" : `عرض الإيصال (${files})`}
          </Button>
        )}
        {(m.status === "pending" || m.status === "returned") && (
          <Button type="button" variant="primary-outline" size="xs" disabled={editDisabled} onClick={onEdit}>
            تعديل
          </Button>
        )}
      </div>
    </Card>
  );
}
