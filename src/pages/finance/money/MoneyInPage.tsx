import { PageShell } from "../../../components/performance/PerfUi";
import type { MoneyKind } from "../../../hooks/finance/useMoney";

const TITLE: Record<MoneyKind, string> = {
  cash: "إيداع نقدي",
  bank: "إيداع مصرفي",
};

const MoneyInPage = ({ kind }: { kind: MoneyKind }) => (
  <PageShell title={TITLE[kind]}>{null}</PageShell>
);

export default MoneyInPage;
