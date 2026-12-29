import MenuGrid from "../../components/ui/MenuGrid";
import { financeItemsFor } from "../../config/navigation/finance";
import { usePendingContractorPaymentsCount } from "../../hooks/finance/payments/usePendingContractorPaymentsCount";
import { usePendingOrdersCount } from "../../hooks/finance/orders/usePendingOrdersCount";
import { useCan } from "../../hooks/permissions/useCan";

const FinancePage = () => {
  const { can: hasFinanceSection } = useCan("view_finance_section");
  const { can: canViewPayments } = useCan("view_payments");
  const showPending = hasFinanceSection && canViewPayments;
  const { count: pendingContractorPaymentsCount } =
    usePendingContractorPaymentsCount(showPending);
  const { count: pendingOrdersCount } = usePendingOrdersCount(showPending);

  // A disabled query still hands back what it has cached.
  const trackingBadgeCount = showPending
    ? pendingContractorPaymentsCount + pendingOrdersCount
    : 0;

  const menuItems = financeItemsFor(hasFinanceSection).filter(
    (item) => item.showInMenuGrid !== false,
  ).map((item) =>
    item.path === "/finance/tracking"
      ? {
          ...item,
          badge: trackingBadgeCount === 0 ? undefined : trackingBadgeCount,
        }
      : item,
  );

  return (
    <MenuGrid
      title="المالية"
      items={menuItems}
      columns={{ base: 1, sm: 2, md: 3 }}
    />
  );
};

export default FinancePage;
