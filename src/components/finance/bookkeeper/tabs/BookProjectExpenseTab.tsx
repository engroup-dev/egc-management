import {
  Expense,
  ProjectWithDetailsForBook,
} from "../../../../types/projects.type";
import { ProjectsExpensesColumns } from "../../../tables/columns/ProjectExpenseColumns";
import GenericTable from "../../../tables/table";
import ProjectExpenseForm from "../../form/ProjectExpenseForm";
import { ProjectExpenseFormValues } from "../../../../types/schema/ProjectBook.schema";
import { PostgrestError } from "@supabase/supabase-js";
import { ProjectExpenses } from "../../../../types/global.type";
import OverviewStatus from "../../../ui/OverviewStatus";
import Button from "../../../ui/Button";
import { Link } from "react-router-dom";
import { bookStats } from "../../../../utils/finance/currencyTotals";
import PrintProjectDialog from "../PrintProjectDialog";
import ExpenseTableFilters from "../../../tables/filters/ExpenseTableFilters";

interface BookProjectExpenseTabProps {
  project: ProjectWithDetailsForBook | null;
  addExpense: (data: ProjectExpenseFormValues) => Promise<{
    data: ProjectExpenses | null;
    error: PostgrestError | null;
  }>;
}

const BookProjectExpenseTab = ({
  project,
  addExpense,
}: BookProjectExpenseTabProps) => {
  const filteredProject = project?.project_expenses.filter(
    (expense) => expense.deleted_at === null,
  );

  return (
    <div className="space-y-4">
      <div className="flex gap-4">
        <Button variant="secondary">
          <Link to={`./bulk-expenses`}>إضافة مصروفات بالجملة</Link>
        </Button>
        <PrintProjectDialog project={project} />
      </div>

      <div>
        <OverviewStatus stats={bookStats(project)} />
      </div>

      <div>
        <ProjectExpenseForm
          projectId={project?.id || ""}
          addExpense={addExpense}
        />
      </div>

      <div>
        <GenericTable<Expense>
          enableFiltering
          showGlobalFilter
          enableSorting
          enableRowSelection
          initialSorting={[{ id: "serial_number", desc: true }]}
          data={filteredProject || []}
          columns={ProjectsExpensesColumns}
          // ── Filter panel wired to the live table instance ──────────────
          headerActions={(table) => <ExpenseTableFilters table={table} />}
        />
      </div>
    </div>
  );
};

export default BookProjectExpenseTab;
