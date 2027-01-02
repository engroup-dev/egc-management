import { useCan } from "../../../../hooks/permissions/useCan";
import { ProjectIncome } from "../../../../types/global.type";
import { ProjectWithDetailsForBook } from "../../../../types/projects.type";
import { ProjectsIncomeColumns } from "../../../tables/columns/ProjectIncomeColumns";
import GenericTable from "../../../tables/table";
import OverviewStatus from "../../../ui/OverviewStatus";
import ProjectIncomeForm from "../../form/ProjectIncomeForm";
import {
  amountsByCurrency,
  incomeStats,
} from "../../../../utils/finance/currencyTotals";
import IncomesListPdfButton from "../../../pdf-buttons/IncomesListPdfButton";

interface BookProjectIncomeTabProps {
  project: ProjectWithDetailsForBook | null;
}

const BookProjectIncomeTab = ({ project }: BookProjectIncomeTabProps) => {
  // Issue 11/19: this used to compare user.role to the lowercase literal
  // "bookkeeper", which never matched the real role name ("Bookkeeper") —
  // the filter was dead code, and every role saw the full income list.
  // view_project_finance_income already existed in the catalog, granted
  // only to Bookkeeper, unused anywhere in code — clearly meant for
  // exactly this. Wired here to actually restrict, per decision: holding
  // it means refund-only. Defaults to restricted while the permission
  // check is still resolving, since that's the less-exposed state.
  const { can: restrictToRefunds, loading: permissionLoading } = useCan(
    "view_project_finance_income",
  );
  const fillteredIncomes =
    project?.project_incomes?.filter((income: ProjectIncome) => {
      if (permissionLoading || restrictToRefunds) {
        return income.fund === "refund";
      }
      return true;
    }) || [];

  const income = incomeStats(project?.project_incomes);
  return (
    <div className="space-y-4">
      <IncomesListPdfButton projectId={project?.id ?? ""} />

      <div>
        <ProjectIncomeForm projectId={project?.id || ""} />
      </div>

      {/* Overview Stats */}
      <OverviewStatus
        stats={[
          {
            label: "إجمالي الدخل",
            value: income.total,
            secondaryLabel: "عدد الوداعات",
            secondaryValue: project?.project_incomes?.length || 0,
          },
          {
            label: "إجمالي الدخل (نقدي)",
            value: income.cash,
            secondaryLabel: "إجمالي الدخل (بنكي)",
            secondaryValue: income.bank,
          },

          {
            label: "الرصيد المتاح",
            value: amountsByCurrency(project?.project_balances, (b) => b.balance),
          },
        ]}
      />
      <GenericTable
        enableFiltering
        enableSorting
        showGlobalFilter
        enablePagination
        initialSorting={[{ id: "serial_number", desc: true }]}
        data={fillteredIncomes || []}
        columns={ProjectsIncomeColumns}
      />
    </div>
  );
};

export default BookProjectIncomeTab;
