import { useMoneyFileUrls, type MoneyMovement } from "../../../hooks/finance/useMoney";
import { ReceiptGallery } from "./ReceiptGallery";

/** Every file of an entry, the client's receipts included; each opens full screen. */
export function MoneyReceipts({ movement }: { movement: MoneyMovement }) {
  const { data, isLoading, error } = useMoneyFileUrls(movement);
  const paths = [...movement.files, ...movement.client_receipts];

  if (paths.length === 0) return null;

  return (
    <ReceiptGallery
      paths={paths}
      files={data ?? []}
      isLoading={isLoading}
      error={error && new Error("تعذّر تحميل الإيصالات")}
      className="flex flex-wrap gap-2"
    />
  );
}
