import SidebarLayout from "./SidebarLayout";
import { PERFORMANCE_ITEMS } from "../../config/navigation/performance";

const PerformanceLayout = () => (
  <SidebarLayout
    title="الأداء والغرامات"
    subtitle="النقاط والتقييم والغرامات والخصومات"
    items={PERFORMANCE_ITEMS.filter((item) => item.showInSidebar !== false)}
  />
);

export default PerformanceLayout;
