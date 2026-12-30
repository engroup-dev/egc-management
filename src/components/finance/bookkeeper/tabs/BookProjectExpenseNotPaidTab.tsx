import React from "react";
import { ProjectWithDetailsForBook } from "../../../../types/projects.type";
import GenericTable from "../../../tables/table";
import { ProjectsExpensesColumns } from "../../../tables/columns/ProjectExpenseColumns";
import OverviewStatus from "../../../ui/OverviewStatus";
import { bookStats } from "../../../../utils/finance/currencyTotals";

interface BookProjectExpenseNotPaidTabProps {
  project: ProjectWithDetailsForBook | null;
}
const BookProjectExpenseNotPaidTab = ({
  project,
}: BookProjectExpenseNotPaidTabProps) => {
  const filteredProject = project?.project_expenses.filter(
    (expense) =>
      expense.deleted_at === null &&
      Number(expense.amount_paid) < Number(expense.total_amount),
  );

  return (
    <div className="space-y-4">
      <div>
        <OverviewStatus stats={bookStats(project)} />
      </div>
      <div>
        <GenericTable
          enableFiltering
          showGlobalFilter
          enableSorting
          enableRowSelection
          initialSorting={[{ id: "serial_number", desc: true }]}
          data={filteredProject || []}
          columns={ProjectsExpensesColumns}
        />
      </div>
    </div>
  );
};

export default BookProjectExpenseNotPaidTab;
