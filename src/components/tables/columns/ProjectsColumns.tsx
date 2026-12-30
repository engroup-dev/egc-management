import { ColumnDef } from "@tanstack/react-table";
import { Link } from "react-router-dom";
import { Account, Projects } from "../../../types/global.type";
import { statusColor } from "../../../utils/colors/status";
import { totalsByCurrency } from "../../../utils/finance/currencyTotals";
import { formatCurrency } from "../../../utils/helpper";
import { FullProject } from "../../../types/extended.type";
import {
  createCountColumns,
  DynamicCountColumnConfig,
} from "./createCountColumn";

/** A project's total, one line per currency that has any (LYD first). */
const AccountTotals = ({
  accounts,
  field,
}: {
  accounts: Account[] | null;
  field: "total_transactions" | "balance";
}) => {
  const totals = totalsByCurrency(accounts, (a) => a[field]);
  if (totals.length === 0) return "—";
  return (
    <div className={totals.length > 1 ? "flex flex-col" : "flex items-center gap-3"}>
      {totals.map(({ currency, total }) => (
        <div
          key={currency}
          className={`text-sm font-medium ${total < 0 ? "text-red-600" : ""}`}
        >
          {formatCurrency(total, currency)}
        </div>
      ))}
    </div>
  );
};

// Convert to a function that accepts the link path builder and version
export const createProjectsColumns = (
  getLinkPath: (id: string | number) => string,
  version = "default",
  countColumns: DynamicCountColumnConfig[] = [],
): ColumnDef<FullProject>[] => {
  const allColumns: ColumnDef<FullProject>[] = [
    {
      id: "select",
      header: ({ table }) => (
        <div className="flex items-center">
          <input
            type="checkbox"
            aria-label="Select all rows"
            onChange={table.getToggleAllPageRowsSelectedHandler()}
            checked={table.getIsAllPageRowsSelected()}
            className="w-4 h-4 rounded border-gray-300"
          />
        </div>
      ),
      cell: ({ row }) => (
        <div className="flex items-center">
          <input
            type="checkbox"
            aria-label={`Select row ${row.index + 1}`}
            onChange={row.getToggleSelectedHandler()}
            checked={row.getIsSelected()}
            className="w-4 h-4 rounded border-gray-300"
          />
        </div>
      ),
      size: 32,
    },
    {
      accessorKey: "serial_number",
      header: "الرقم",
      size: 32,
    },

    {
      accessorKey: "name",
      header: "الاسم",
      accessorFn: (row) => row.name,
      cell: ({ row }) => (
        <Link
          to={getLinkPath(row.original.id)}
          className="font-medium hover:underline"
        >
          {row.original.name}
        </Link>
      ),
    },

    // {
    //   accessorKey: "code",
    //   header: "الكود",
    // },

    {
      accessorKey: "percentage",
      header: "احمالي النسية",
      accessorFn: (row) => {
        const accounts = row.accounts;
        return (
          accounts
            ?.filter((acc) => acc.currency === "LYD")
            .reduce((sum, item) => sum + (item.total_percentage ?? 0), 0) || 0
        );
      },
      cell: ({ row }) => {
        const data = row.original.project_percentage;
        const accounts = row.original.accounts;
        const lydItem = data.find((item) => item.currency === "LYD");
        const lydItems = accounts?.filter(
          (account) => account.currency === "LYD",
        );
        const totalPercentage =
          lydItems?.reduce(
            (sum, item) => sum + (item.total_percentage ?? 0),
            0,
          ) || 0;

        return (
          <div className="flex items-center gap-3">
            <div className="text-sm font-medium">
              {formatCurrency(totalPercentage, "LYD")}
            </div>
            <div className="text-xs text-gray-500">{lydItem?.percentage}%</div>
          </div>
        );
      },
    },
    {
      accessorKey: "expenses",
      header: "اجمالي المصاريف",
      accessorFn: (row) => {
        return (
          row.accounts
            ?.filter((acc) => acc.currency === "LYD")
            .reduce((sum, item) => sum + (item.total_expense ?? 0), 0) || 0
        );
      },
      cell: ({ row }) => {
        const accounts = row.original.accounts;
        const lydItems = accounts?.filter(
          (account) => account.currency === "LYD",
        );
        const totalExpense =
          lydItems?.reduce((sum, item) => sum + (item.total_expense ?? 0), 0) ||
          0;

        return totalExpense ? (
          <div className="flex items-center gap-3">
            <div
              className={`text-sm font-medium ${totalExpense < 0 ? "text-red-600" : ""}`}
            >
              {formatCurrency(totalExpense, "LYD")}
            </div>
          </div>
        ) : (
          "—"
        );
      },
    },
    {
      accessorKey: "income",
      header: "اجمالي المدفوع",
      accessorFn: (row) => {
        return (
          row.accounts
            ?.filter((acc) => acc.currency === "LYD")
            .reduce((sum, item) => sum + (item.total_transactions ?? 0), 0) || 0
        );
      },
      cell: ({ row }) => <AccountTotals accounts={row.original.accounts} field="total_transactions" />,
    },
    {
      accessorKey: "balance",
      header: "الرصيد الحالي",
      accessorFn: (row) => {
        return (
          row.accounts
            ?.filter((acc) => acc.currency === "LYD")
            .reduce((sum, item) => sum + (item.balance ?? 0), 0) || 0
        );
      },
      cell: ({ row }) => <AccountTotals accounts={row.original.accounts} field="balance" />,
    },

    ...createCountColumns<FullProject>(countColumns),

    {
      accessorKey: "status",
      header: "الحالة",
      accessorFn: (row) => row.status,
      cell: ({ row }) => {
        const statusMap: Record<Projects["status"], string> = {
          active: "نشط",
          paused: "متوقف",
          completed: "مكتمل",
          cancelled: "ملغي",
        };
        const statusColorClass = statusColor(row.original.status);
        return (
          <span
            className={`px-2 py-1 rounded-full text-xs font-medium ${statusColorClass}`}
          >
            {statusMap[row.original.status]}
          </span>
        );
      },
    },

    {
      accessorKey: "address",
      header: "العنوان",
      accessorFn: (row) => row.address,
      cell: ({ row }) => row.original.address ?? "—",
    },

    // {
    //   accessorKey: "created_at",
    //   header: "تاريخ الإنشاء",
    //   cell: ({ row }) => {
    //     const date = new Date(row.original.created_at);
    //     return date.toLocaleDateString("ar-LY");
    //   },
    // },
  ];

  // Dynamic count columns (e.g. contracts_count) opt themselves into a
  // version via their own `show` flag, so every preset below allows them
  // through instead of hardcoding specific count-column ids.
  const shownCountColumnIds = countColumns
    .filter((c) => c.show !== false)
    .map((c) => c.id);

  // Filter columns based on version
  if (version === "compact") {
    // Show only essential columns for compact view
    return allColumns.filter((col) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const key = col.id || (col as any).accessorKey;
      return ["select", "serial_number", "name", "status", ...shownCountColumnIds].includes(
        key,
      );
    });
  }
  if (version === "orders") {
    // Compact view + any shown count columns, for the shop/orders project
    // list only.
    return allColumns.filter((col) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const key = col.id || (col as any).accessorKey;
      return [
        "select",
        "serial_number",
        "name",
        "status",
        ...shownCountColumnIds,
      ].includes(key);
    });
  }
  if (version === "finance") {
    // Show only essential columns for finance view
    return allColumns.filter((col) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const key = col.id || (col as any).accessorKey;
      return [
        "select",
        "serial_number",
        "name",
        "percentage",
        "expenses",
        "income",
        "balance",
        "status",
        ...shownCountColumnIds,
      ].includes(key);
    });
  }

  if (version === "minimal") {
    // Show minimal columns
    return allColumns.filter((col) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const key = col.id || (col as any).accessorKey;
      return ["serial_number", "name", ...shownCountColumnIds].includes(key);
    });
  }

  // Default: return all columns
  return allColumns;
};
