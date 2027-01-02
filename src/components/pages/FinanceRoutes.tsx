import { Navigate, Routes, Route } from "react-router-dom";
import RequirePermission from "../auth/RequirePermission";
import FinanceLayout from "../sidebar/FinanceLayout";
import FinancePage from "../../pages/finance/FinancePage";
import TreasuryPage from "../../pages/finance/treasury/TreasuryPage";
import TreasuryProjectPage from "../../pages/finance/treasury/TreasuryProjectPage";
import BookkeepingRoutes from "./BookkeepingRoutes";
import BookkeepingPage from "../../pages/finance/bookkeeper/BookkeepingPage";
import NewProjectFinance from "../../pages/finance/NewProjectFinance";
import CompanyPage from "../../pages/finance/company/CompanyPage";
import ComapnyExpensePayments from "../../pages/finance/company/payments/ComapnyExpensePayments";
import NotPiadExpensePage from "../../pages/finance/payments/NotPiadExpensePage";
import ContractorPaymentsPage from "../../pages/finance/payments/ContractorPaymentsPage";
import OrdersPage from "../../pages/finance/orders/OrdersPage";
import FinanceTrackingPage from "../../pages/finance/FinanceTrackingPage";
import UndistributedExpensePaymentsPage from "../../pages/finance/UndistributedExpensePaymentsPage";
import DeductionsPage from "../../pages/performance/DeductionsPage";
import ClientAppPage from "../../pages/finance/ClientAppPage";
import PurchasesPage from "../../pages/finance/PurchasesPage";
import MoneyInPage from "../../pages/finance/money/MoneyInPage";
import MoneyReviewPage from "../../pages/finance/money/MoneyReviewPage";
import { FINANCE_SECTION_PERMISSIONS } from "../../config/navigation/finance";

const FinanceRoutes = () => {
  return (
    <Routes>
      {/* The outer guard (App.tsx) also lets in people who hold only a money
          permission, so everything but the menu and the money screens asks
          for view_finance_section again here. */}

      {/* ✅ Bookkeeping section خارج FinanceLayout */}
      <Route element={<RequirePermission permission="view_finance_section" />}>
        <Route element={<RequirePermission permission="view_bookkeeping" />}>
          <Route path="bookkeeping/*" element={<BookkeepingRoutes />} />
        </Route>
      </Route>

      {/* ✅ باقي صفحات Finance داخل FinanceLayout */}
      <Route element={<FinanceLayout />}>
        <Route
          element={<RequirePermission permission={FINANCE_SECTION_PERMISSIONS} />}
        >
          <Route index element={<FinancePage />} />
          {/* The breadcrumb of the two money-in pages links here. */}
          <Route path="money-in" element={<Navigate to="/finance" replace />} />
        </Route>

        {/* Money in. The keys keep one form's state out of the other. */}
        <Route element={<RequirePermission permission="money_in_cash" />}>
          <Route
            path="money-in/cash"
            element={<MoneyInPage key="cash" kind="cash" />}
          />
        </Route>
        <Route element={<RequirePermission permission="money_in_bank" />}>
          <Route
            path="money-in/bank"
            element={<MoneyInPage key="bank" kind="bank" />}
          />
        </Route>
        <Route element={<RequirePermission permission="money_review" />}>
          <Route path="money-review" element={<MoneyReviewPage />} />
        </Route>

        <Route element={<RequirePermission permission="view_finance_section" />}>
          <Route element={<RequirePermission permission="view_treasury" />}>
            <Route path="treasury" element={<TreasuryPage />} />
            <Route
              path="treasury/project/:id"
              element={<TreasuryProjectPage />}
            />
          </Route>

          <Route
            element={<RequirePermission permission="view_company_finance" />}
          >
            <Route path="company" element={<CompanyPage />} />
            <Route
              path="company/expense/:expenseId"
              element={<ComapnyExpensePayments />}
            />
          </Route>

          <Route element={<RequirePermission permission="view_bookkeeping" />}>
            <Route path="bookkeeping" element={<BookkeepingPage />} />
          </Route>
          <Route element={<RequirePermission permission="view_projects" />}>
            <Route path="projects/add" element={<NewProjectFinance />} />
          </Route>
          <Route element={<RequirePermission permission="view_payments" />}>
            <Route path="payments" element={<NotPiadExpensePage />} />
          </Route>

          <Route element={<RequirePermission permission="view_payments" />}>
            <Route
              path="contractor-payments"
              element={<ContractorPaymentsPage />}
            />
            <Route path="tracking" element={<FinanceTrackingPage />} />
            <Route path="orders" element={<OrdersPage />} />
          </Route>

          <Route
            element={<RequirePermission permission="view_pending_distribution" />}
          >
            <Route
              path="pending-distribution"
              element={<UndistributedExpensePaymentsPage />}
            />
          </Route>

          {/* Engineers' money deductions — finance marks them taken. */}
          <Route element={<RequirePermission permission="manage_employee_deductions" />}>
            <Route path="employee-deductions" element={<DeductionsPage />} />
          </Route>

          {/* Clients' app — payment requests + publishing numbers. Its own
              permission: the page sends requests, receives money (writes
              incomes) and publishes to clients, which view_payments (held by
              engineers too) shouldn't open. Server checks the same name. */}
          <Route element={<RequirePermission permission="manage_client_app" />}>
            <Route path="client-app" element={<ClientAppPage />} />
          </Route>

          {/* Shop invoices sent by engineers from the builder app. */}
          <Route element={<RequirePermission permission="view_payments" />}>
            <Route path="purchases" element={<PurchasesPage />} />
          </Route>
        </Route>
      </Route>
    </Routes>
  );
};

export default FinanceRoutes;
