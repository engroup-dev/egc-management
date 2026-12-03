import MenuGrid from "../../components/ui/MenuGrid";
import { PERFORMANCE_ITEMS } from "../../config/navigation/performance";

const PerformancePage = () => (
  <MenuGrid
    title="الأداء والغرامات"
    items={PERFORMANCE_ITEMS.filter((item) => item.showInMenuGrid !== false)}
    columns={{ base: 1, sm: 2, md: 3 }}
  />
);

export default PerformancePage;
