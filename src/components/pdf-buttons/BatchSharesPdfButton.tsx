import { useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED } from "../../lib/apiClient";
import { fetchManagementApi } from "../../lib/managementApiClient";
import { DistributionBatch } from "../../hooks/company/useDistributionBatches";

// ─── Types ────────────────────────────────────────────────────────────────────

interface ShareHolder {
  name: string;
  amount: number;
  bank_account_number: string | null;
  bank_name: string | null;
}
type EarningsEntry = {
  name: string;
  amount: number;
  bank_account_number: string | null;
  bank_name: string | null;
};

interface SharesReportPayload {
  report_date: string;
  total_amount: number;
  shareholders: ShareHolder[];
}

interface Props {
  batch: DistributionBatch;
}

type ItemEmployee = {
  first_name: string;
  last_name: string | null;
  bank_account_number: string | null;
  bank_name: string | null;
};

type EmployeeItem = {
  period_id: string;
  user_id: string | null;
  item_type: string;
  total: number | null;
  employee: ItemEmployee | null;
};

/** Employee items of the given periods, with the employee's name and bank. */
async function fetchEmployeeItems(periodIds: string[]): Promise<EmployeeItem[]> {
  if (API_ENABLED) {
    // api.get's `query` sets one value per key, so the repeated
    // period_id[] keys go in the path.
    const qs = new URLSearchParams(
      periodIds.map((id) => ["period_id[]", id]),
    ).toString();
    const { data } = await api.get<{
      data: { items: EmployeeItem[] }[];
    }>(`/distribution/periods?${qs}`);
    return (data ?? []).flatMap((period) =>
      (period.items ?? [])
        .filter((i) => i.item_type === "employee")
        .map((i) => ({
          period_id: i.period_id,
          user_id: i.user_id,
          item_type: i.item_type,
          total: i.total,
          employee: i.employee
            ? {
                first_name: i.employee.first_name,
                last_name: i.employee.last_name,
                bank_account_number: i.employee.bank_account_number,
                bank_name: i.employee.bank_name,
              }
            : null,
        })),
    );
  }

  // Fetch all employee items for every period in the batch, joining employee names
  const { data, error } = await supabase
    .from("project_percentage_period_items")
    .select(
      `period_id, user_id, item_type, total,
       employee:employees!project_percentage_period_items_user_id_fkey(
         first_name, last_name, bank_account_number, bank_name
       )`,
    )
    .in("period_id", periodIds)
    .eq("item_type", "employee");

  if (error) throw new Error(error.message);
  return (data ?? []) as EmployeeItem[];
}

// ─── Data Fetching ────────────────────────────────────────────────────────────

async function fetchBatchPayload(
  batch: DistributionBatch,
): Promise<SharesReportPayload> {
  const periodIds = batch.periods
    .filter((p) => p.status !== "reversed")
    .map((p) => p.id);

  if (periodIds.length === 0) {
    return {
      report_date: batch.date,
      total_amount: 0,
      shareholders: [],
    };
  }

  const data = await fetchEmployeeItems(periodIds);

  // Aggregate total per employee across all periods in this batch
  const earningsMap = new Map<string, EarningsEntry>();

  for (const item of data) {
    if (!item.user_id) continue;

    const amount = Number(item.total ?? 0);
    if (amount <= 0) continue;

    const emp = item.employee as {
      first_name: string;
      last_name: string | null;
      bank_account_number: string | null;
      bank_name: string | null;
    } | null;

    const name = emp
      ? `${emp.first_name} ${emp.last_name ?? ""}`.trim()
      : item.user_id;

    const prev = earningsMap.get(item.user_id) ?? {
      name,
      amount: 0,
      bank_account_number: emp?.bank_account_number ?? null,
      bank_name: emp?.bank_name ?? null,
    };

    prev.amount += amount;
    earningsMap.set(item.user_id, prev);
  }

  const shareholders: ShareHolder[] = Array.from(earningsMap.values()).map(
    (e) => ({
      name: e.name,
      amount: Math.round(e.amount * 100) / 100,
      bank_name: e.bank_name,
      bank_account_number: e.bank_account_number,
    }),
  );

  const total = shareholders.reduce((sum, s) => sum + s.amount, 0);

  return {
    report_date: batch.date,
    total_amount: Math.round(total * 100) / 100,
    shareholders,
  };
}

// ─── Component ────────────────────────────────────────────────────────────────

const BatchSharesPdfButton = ({ batch }: Props) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleGenerate() {
    setLoading(true);
    setError(null);
    try {
      const payload = await fetchBatchPayload(batch);

      const res = await fetchManagementApi(
        "/api/v1/egc/management/shares/pdf",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank");
      // Delay revoke so the new tab has time to actually load the blob
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err: unknown) {
      console.error("Error generating PDF:", err);
      setError(
        err instanceof Error
          ? "فشل إنشاء التقرير: " + err.message
          : "فشل إنشاء التقرير: خطأ غير معروف",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <button
        onClick={handleGenerate}
        disabled={loading}
        className={[
          "px-4 py-2 rounded-md text-white text-sm font-medium flex items-center gap-2",
          loading
            ? "bg-gray-400 cursor-not-allowed"
            : "bg-indigo-600 hover:bg-indigo-700",
        ].join(" ")}
      >
        <span>🖨️</span>
        {loading ? "جاري الإنشاء..." : "طباعة كشف الحصص"}
      </button>
      {error && <p className="text-red-500 text-sm mt-1">{error}</p>}
    </div>
  );
};

export default BatchSharesPdfButton;
