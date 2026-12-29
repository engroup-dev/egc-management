import SidebarLayout from "./SidebarLayout";
import { financeItemsFor } from "../../config/navigation/finance";
import { useCan } from "../../hooks/permissions/useCan";

const FinanceLayout = () => {
  const { can: hasFinanceSection } = useCan("view_finance_section");

  return (
    <SidebarLayout
      title="المالية"
      subtitle="إدارة الشؤون المالية والمحاسبية"
      items={financeItemsFor(hasFinanceSection).filter(
        (item) => item.showInSidebar !== false,
      )}
    />
  );
};

export default FinanceLayout;
