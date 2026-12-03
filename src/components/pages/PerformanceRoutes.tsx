import { Routes, Route } from "react-router-dom";
import PerformanceLayout from "../sidebar/PerformanceLayout";
import PerformancePage from "../../pages/performance/PerformancePage";
import EngineersPage from "../../pages/performance/EngineersPage";
import EngineerDetailPage from "../../pages/performance/EngineerDetailPage";
import ContractorsPage from "../../pages/performance/ContractorsPage";
import ContractorDetailPage from "../../pages/performance/ContractorDetailPage";
import TaskOverridesPage from "../../pages/performance/TaskOverridesPage";
import DeductionsPage from "../../pages/performance/DeductionsPage";
import RulesPage from "../../pages/performance/RulesPage";

// The section itself is gated in App.tsx (view_performance_section).
export default function PerformanceRoutes() {
  return (
    <Routes>
      <Route element={<PerformanceLayout />}>
        <Route index element={<PerformancePage />} />
        <Route path="engineers" element={<EngineersPage />} />
        <Route path="engineers/:id" element={<EngineerDetailPage />} />
        <Route path="contractors" element={<ContractorsPage />} />
        <Route path="contractors/:id" element={<ContractorDetailPage />} />
        <Route path="tasks" element={<TaskOverridesPage />} />
        <Route path="deductions" element={<DeductionsPage />} />
        <Route path="rules" element={<RulesPage />} />
      </Route>
    </Routes>
  );
}
