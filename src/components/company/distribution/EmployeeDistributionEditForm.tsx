import React, { useMemo, useState } from "react";
import { useForm, useFieldArray } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  calcDistribution,
  calcEmployeeEarnings,
  DistributionProject,
} from "../../../hooks/projects/useProjectsDistribute";
import { formatCurrency } from "../../../utils/helpper";
import { Currency } from "../../../types/global.type";
import EmployeePicker from "./EmployeePicker";
import { supabase } from "../../../lib/supabaseClient";
import { permissionsDb } from "../../../lib/permissionsDb";
import { api, API_ENABLED, asResult } from "../../../lib/apiClient";
import { useAuth } from "../../../hooks/useAuth";

// =====================================================================
// Phase 5 follow-up — this editor writes project_distributions only.
// =====================================================================
// It used to read and write project_assignments, where a row meant BOTH
// "has a share" and "is on the team in this project role". Those are
// now separate facts in separate tables. This screen owns the money
// half only; team membership is managed on the project's Team tab.
//
// Issue #18 retired the project_assignments mirror this screen used to
// write on every change — nothing reads that table for payout or team
// numbers anymore, so there's nothing left for the mirror to keep in
// step with.
// =====================================================================

const CURRENCIES: Currency[] = ["LYD", "USD", "EUR"];

// ─── Schema ──────────────────────────────────────────────────────────────────

const rowSchema = z.object({
  id: z.string(),
  label: z.string(),
  type: z.enum(["bank", "company", "employee"]),
  employeeId: z.string().optional(),
  currency: z.enum(["LYD", "USD", "EUR"]),
  total: z.number(),
  percentage: z
    .number()
    .min(0, "النسبة لا يمكن أن تكون سالبة")
    .max(100, "النسبة لا تتجاوز 100"),
  amount: z.number().min(0),
});

const formSchema = z
  .object({ rows: z.array(rowSchema) })
  .superRefine((data, ctx) => {
    CURRENCIES.forEach((currency) => {
      const indices = data.rows
        .map((r, i) => ({ r, i }))
        .filter(({ r }) => r.currency === currency);

      if (indices.length === 0) return;

      const sum = indices.reduce(
        (acc, { r }) => acc + (Number(r.percentage) || 0),
        0,
      );
      const rounded = Math.round(sum * 100) / 100;

      if (rounded !== 100) {
        const lastIndex = indices[indices.length - 1].i;
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `مجموع نسب ${currency} يجب أن يساوي 100% (الحالي: ${rounded.toFixed(2)}%)`,
          path: ["rows", lastIndex, "percentage"],
        });
      }
    });
  });

type FormValues = z.infer<typeof formSchema>;

// ─── Main Form ────────────────────────────────────────────────────────────────

interface Props {
  project: DistributionProject;
  onSave?: (rows: FormValues["rows"]) => void;
}

const EmployeeDistributionEditForm = ({ project, onSave }: Props) => {
  const { user } = useAuth();
  const [pickerCurrency, setPickerCurrency] = useState<Currency | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRemoving, setIsRemoving] = useState<number | null>(null); // rowIndex being removed

  // ── Build default rows ────────────────────────────────────────────────────
  const defaultRows = useMemo<FormValues["rows"]>(() => {
    const rows: FormValues["rows"] = [];

    CURRENCIES.forEach((currency) => {
      const dist = calcDistribution(project, currency);
      if (dist.total === 0) return;

      const employees = calcEmployeeEarnings(project, currency);

      rows.push({
        id: `${currency}-bank`,
        label: "🏦 البنك / الاحتياطي",
        type: "bank",
        currency,
        total: dist.total,
        percentage: project.default_bank_percentage,
        amount: dist.bank,
      });

      rows.push({
        id: `${currency}-company`,
        label: "🏢 الشركة",
        type: "company",
        currency,
        total: dist.total,
        percentage: project.default_company_percentage,
        amount: dist.company,
      });

      employees.forEach((emp) => {
        rows.push({
          id: `${currency}-employee-${emp.employeeId}`,
          label: `👤 ${emp.name}`,
          type: "employee",
          employeeId: emp.employeeId,
          currency,
          total: dist.total,
          percentage: Number(emp.assignmentPct || 0),
          amount: emp.earning,
        });
      });
    });

    return rows;
  }, [project]);

  const {
    control,
    register,
    watch,
    setValue,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { rows: defaultRows },
    mode: "onChange",
  });

  const { fields, append, remove } = useFieldArray({ control, name: "rows" });

  const watchedRows = watch("rows");

  // ── Group rows by currency ────────────────────────────────────────────────
  const groupedByCurrency = CURRENCIES.map((currency) => ({
    currency,
    rows: fields
      .map((field, index) => ({ ...field, index }))
      .filter((row) => row.currency === currency),
  })).filter((group) => group.rows.length > 0);

  // ── Add employee ──────────────────────────────────────────────────────────
  const handleAddEmployee = async (
    currency: Currency,
    employeeId: string,
    name: string,
    percentage: number,
  ) => {
    // upsert, not insert: UNIQUE (project_id, person_id) means there is
    // exactly one row per person here, so adding someone who already has
    // a share updates it rather than failing or duplicating.
    // The API upserts too and sets updated_by from the signed-in user.
    const { error } = API_ENABLED
      ? await asResult(
          api.put(`/projects/${project.id}/shares/${employeeId}`, {
            percentage,
          }),
        )
      : await permissionsDb.from("project_distributions").upsert(
          {
            project_id: project.id,
            person_id: employeeId,
            percentage,
            updated_by: user?.id ?? null,
            updated_at: new Date().toISOString(),
          } as never,
          { onConflict: "project_id,person_id" },
        );

    if (error) {
      console.error("Error adding project distribution:", error);
      window.alert("حدث خطأ أثناء إضافة الموظف. الرجاء المحاولة مرة أخرى.");
      return;
    }

    const total = watchedRows.find((r) => r.currency === currency)?.total ?? 0;
    append({
      id: `${currency}-employee-${employeeId}-${Date.now()}`,
      label: `👤 ${name}`,
      type: "employee",
      employeeId,
      currency,
      total,
      percentage,
      amount: Number(((percentage / 100) * total).toFixed(2)),
    });
  };

  // ── Remove employee ───────────────────────────────────────────────────────
  const handleRemove = async (rowIndex: number) => {
    const row = watchedRows[rowIndex];
    if (row.type !== "employee" || !row.employeeId) return;

    setIsRemoving(rowIndex);
    const { error } = API_ENABLED
      ? await asResult(
          api.delete(`/projects/${project.id}/shares/${row.employeeId}`),
        )
      : await permissionsDb
          .from("project_distributions")
          .delete()
          .eq("project_id", project.id)
          .eq("person_id", row.employeeId);

    if (error) {
      setIsRemoving(null);
      console.error("Error removing project distribution:", error);
      window.alert("حدث خطأ أثناء حذف الموظف. الرجاء المحاولة مرة أخرى.");
      return;
    }

    setIsRemoving(null);
    remove(rowIndex);
  };

  // ── Submit ────────────────────────────────────────────────────────────────
  const onSubmit = async (values: FormValues) => {
    setIsSubmitting(true);

    try {
      // 1. Update every person's share.
      //
      // The form shows one row per person PER CURRENCY, but the table
      // stores a single percentage per person per project. So the same
      // person can appear up to three times here. Collapse them first,
      // and refuse to guess if the currencies disagree — the old code
      // fired one update per row in parallel, which meant whichever
      // request happened to land last silently won.
      const byPerson = new Map<string, number>();
      for (const row of values.rows) {
        if (row.type !== "employee" || !row.employeeId) continue;
        const existing = byPerson.get(row.employeeId);
        if (existing !== undefined && existing !== row.percentage) {
          window.alert(
            `النسبة مختلفة بين العملات لنفس الشخص (${existing}% و ${row.percentage}%). ` +
              "النسبة مخزنة مرة واحدة لكل شخص، فوحّد القيمة قبل الحفظ.",
          );
          return;
        }
        byPerson.set(row.employeeId, row.percentage);
      }

      for (const [personId, percentage] of byPerson) {
        const { error: shareError } = API_ENABLED
          ? await asResult(
              api.put(`/projects/${project.id}/shares/${personId}`, {
                percentage,
              }),
            )
          : await permissionsDb
              .from("project_distributions")
              .upsert(
                {
                  project_id: project.id,
                  person_id: personId,
                  percentage,
                  updated_by: user?.id ?? null,
                  updated_at: new Date().toISOString(),
                } as never,
                { onConflict: "project_id,person_id" },
              );

        if (shareError) {
          console.error("Error updating distribution:", shareError);
          window.alert(
            "حدث خطأ أثناء تحديث بيانات الموظفين. الرجاء المحاولة مرة أخرى.",
          );
          return;
        }
      }

      // 2. Update project-level bank / company percentages
      // These are shared across currencies so we read from the first match
      const bankPct =
        values.rows.find((r) => r.type === "bank")?.percentage ?? 0;
      const companyPct =
        values.rows.find((r) => r.type === "company")?.percentage ?? 0;

      const { error: projectError } = API_ENABLED
        ? await asResult(
            api.patch(`/projects/${project.id}`, {
              default_bank_percentage: bankPct,
              default_company_percentage: companyPct,
            }),
          )
        : await supabase
            .from("projects")
            .update({
              default_bank_percentage: bankPct,
              default_company_percentage: companyPct,
            })
            .eq("id", project.id);

      if (projectError) {
        console.error("Error updating project:", projectError);
        window.alert(
          "حدث خطأ أثناء تحديث بيانات المشروع. الرجاء المحاولة مرة أخرى.",
        );
        return;
      }

      onSave?.(values.rows);
    } finally {
      setIsSubmitting(false);
    }
  };

  const onInvalid = (errs: unknown) => {
    console.warn("❌ Zod blocked submit — errors:", errs);
  };

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <>
      {pickerCurrency && (
        <EmployeePicker
          currency={pickerCurrency}
          total={
            watchedRows.find((r) => r.currency === pickerCurrency)?.total ?? 0
          }
          existingIds={watchedRows
            .filter(
              (r) => r.currency === pickerCurrency && r.type === "employee",
            )
            .map((r) => r.employeeId)
            .filter((id): id is string => Boolean(id))}
          onAdd={(empId, name, pct) => {
            void handleAddEmployee(pickerCurrency, empId, name, pct);
          }}
          onClose={() => setPickerCurrency(null)}
        />
      )}

      <form
        onSubmit={handleSubmit(onSubmit, onInvalid)}
        className="space-y-4"
        dir="rtl"
      >
        {groupedByCurrency.map((group) => {
          const currencyRows =
            watchedRows?.filter((r) => r.currency === group.currency) ?? [];
          const total = currencyRows[0]?.total ?? 0;
          const currentSum = currencyRows.reduce(
            (sum, row) => sum + (Number(row.amount) || 0),
            0,
          );
          const percentageSum = currencyRows.reduce(
            (sum, row) => sum + (Number(row.percentage) || 0),
            0,
          );
          const roundedPctSum = Math.round(percentageSum * 100) / 100;
          const isValid = roundedPctSum === 100;

          return (
            <div key={group.currency} className="rounded-md border p-3">
              {/* Header */}
              <div className="mb-2 flex items-center justify-between">
                <span className="rounded bg-gray-100 px-2 py-0.5 text-xs font-bold text-gray-700">
                  {group.currency}
                </span>
                <div className="text-xs font-semibold text-gray-700 space-y-0.5 text-left">
                  <div>الإجمالي: {formatCurrency(total, group.currency)}</div>
                  <div
                    className={`font-bold ${isValid ? "text-green-600" : "text-red-500"}`}
                  >
                    مجموع النسب: {roundedPctSum.toFixed(2)}%{" "}
                    {isValid
                      ? "✓"
                      : `(${(100 - roundedPctSum).toFixed(2)}% متبقي)`}
                  </div>
                </div>
              </div>

              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-gray-50 text-right text-gray-500">
                    <th className="px-2 py-2">الجهة</th>
                    <th className="px-2 py-2 w-28">النسبة %</th>
                    <th className="px-2 py-2 w-32">المبلغ</th>
                    <th className="px-2 py-2 w-8" />
                  </tr>
                </thead>

                <tbody className="divide-y">
                  {group.rows.map((row) => {
                    const rowIndex = row.index;
                    const rowData = watchedRows?.[rowIndex];
                    const rowType = rowData?.type;
                    const percentageError =
                      errors.rows?.[rowIndex]?.percentage?.message;
                    const removing = isRemoving === rowIndex;

                    return (
                      <tr
                        key={row.id}
                        className={
                          removing
                            ? "opacity-40 pointer-events-none text-right"
                            : rowType === "bank"
                              ? "bg-yellow-50 text-right"
                              : rowType === "company"
                                ? "bg-green-50 text-right"
                                : "text-right"
                        }
                      >
                        <td className="px-2 py-2 font-medium">
                          {rowData?.label}
                        </td>

                        {/* Percentage — drives amount on change */}
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="100"
                            {...register(`rows.${rowIndex}.percentage`, {
                              valueAsNumber: true,
                              onChange: (e) => {
                                const pct = parseFloat(e.target.value) || 0;
                                const t = watchedRows?.[rowIndex]?.total ?? 0;
                                setValue(
                                  `rows.${rowIndex}.amount`,
                                  Number(((pct / 100) * t).toFixed(2)),
                                  { shouldDirty: true },
                                );
                              },
                            })}
                            className={`w-full rounded border px-2 py-1 text-right tabular-nums outline-none focus:ring-1 ${
                              percentageError
                                ? "border-red-400 focus:ring-red-400"
                                : "border-gray-300 focus:border-blue-500 focus:ring-blue-500"
                            }`}
                          />
                          {percentageError && (
                            <p className="mt-1 text-[10px] text-red-500 leading-tight">
                              {percentageError}
                            </p>
                          )}
                        </td>

                        {/* Amount — read-only, auto-calculated */}
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="0.01"
                            readOnly
                            {...register(`rows.${rowIndex}.amount`, {
                              valueAsNumber: true,
                            })}
                            className="w-full rounded border border-gray-200 bg-gray-50 px-2 py-1 text-right tabular-nums outline-none cursor-default"
                          />
                        </td>

                        {/* Remove — employee rows only */}
                        <td className="px-1 py-2 text-center">
                          {rowType === "employee" && (
                            <button
                              type="button"
                              disabled={removing}
                              onClick={() => handleRemove(rowIndex)}
                              className="text-gray-300 hover:text-red-500 disabled:opacity-30 transition-colors text-sm leading-none"
                              title="حذف"
                            >
                              {removing ? "…" : "✕"}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>

                <tfoot>
                  <tr className="bg-gray-50 text-right font-semibold">
                    <td className="px-2 py-2">المجموع</td>
                    <td className="px-2 py-2 tabular-nums">
                      {formatCurrency(currentSum, group.currency)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>

              <button
                type="button"
                onClick={() => setPickerCurrency(group.currency as Currency)}
                className="mt-2 flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 font-medium"
              >
                <span className="text-base leading-none">+</span> إضافة موظف
              </button>
            </div>
          );
        })}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={
              isSubmitting ||
              !groupedByCurrency.every((group) => {
                const currencyRows =
                  watchedRows?.filter((r) => r.currency === group.currency) ??
                  [];
                const percentageSum = currencyRows.reduce(
                  (sum, row) => sum + (Number(row.percentage) || 0),
                  0,
                );
                const roundedPctSum = Math.round(percentageSum * 100) / 100;
                return roundedPctSum === 100;
              })
            }
            className="rounded-md bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-1 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isSubmitting ? "جاري الحفظ..." : "حفظ التعديلات"}
          </button>
        </div>
      </form>
    </>
  );
};

export default EmployeeDistributionEditForm;
