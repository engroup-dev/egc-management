import { Pill } from "../../performance/PerfUi";
import { MONEY_STATUS, type MoneyMovement } from "../../../hooks/finance/useMoney";

export function MoneyStatusPill({ status }: { status: MoneyMovement["status"] }) {
  const { label, tone } = MONEY_STATUS[status];
  return <Pill tone={tone}>{label}</Pill>;
}
