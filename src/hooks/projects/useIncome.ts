import { PostgrestError } from "@supabase/supabase-js";
import { useState } from "react";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { TIERS } from "../../lib/queryClient";
import { useAuth } from "../useAuth";
import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED } from "../../lib/apiClient";
import { ProjectWithIncome } from "../../types/projects.type";

export const projectIncomeKey = (projectId: string) =>
  ["projects", "income", projectId] as const;

export const projectIncomeQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: projectIncomeKey(projectId),
    queryFn: async (): Promise<ProjectWithIncome> => {
      if (API_ENABLED) {
        return (
          await api.get<{ data: ProjectWithIncome }>(`/projects/${projectId}`, {
            query: { embed: "project_incomes" },
          })
        ).data;
      }
      const { data, error } = await supabase
        .from("projects")
        .select("*, project_incomes(*)")
        .eq("id", projectId)
        .single();
      if (error) throw error;
      return data;
    },
    enabled: !!projectId,
    ...TIERS.C,
  });

export function useIncome(projectId: string) {
  const queryClient = useQueryClient();
  const query = useQuery(projectIncomeQueryOptions(projectId));
  const [mutating, setMutating] = useState(false);
  const [mutationError, setMutationError] = useState<PostgrestError | null>(
    null,
  );
  const { user } = useAuth();

  // Balances and the book view moved server-side as well as the row list.
  const refreshProjectMoney = () => {
    void queryClient.invalidateQueries({ queryKey: ["projects"] });
    void queryClient.invalidateQueries({ queryKey: ["projects-list"] });
  };

  const deleteIncome = async (projectId: string, incomeId: string) => {
    try {
      setMutating(true);
      setMutationError(null);

      if (!user?.id) throw new Error("User not authenticated");
      if (!projectId) throw new Error("projectId is required");
      if (!incomeId) throw new Error("incomeId is required");

      // One call: the server reverses the account and the balance too.
      if (API_ENABLED) {
        const incomeRow =
          queryClient
            .getQueryData<ProjectWithIncome>(projectIncomeKey(projectId))
            ?.project_incomes?.find((i) => i.id === incomeId) ?? null;
        await api.delete(`/project-incomes/${incomeId}`);
        queryClient.setQueryData<ProjectWithIncome>(
          projectIncomeKey(projectId),
          (prev) =>
            prev
              ? {
                  ...prev,
                  project_incomes: (prev.project_incomes || []).filter(
                    (i) => i.id !== incomeId,
                  ),
                }
              : prev,
        );
        return { data: incomeRow, error: null };
      }

      // 1) fetch income row (to know amount/currency/payment_method)
      const { data: incomeRow, error: incomeFetchError } = await supabase
        .from("project_incomes")
        .select("id, project_id, amount, currency, payment_method")
        .eq("id", incomeId)
        .eq("project_id", projectId)
        .single();

      if (incomeFetchError) {
        console.error("Error fetching income before delete", incomeFetchError);
        throw incomeFetchError;
      }

      const incomeAmount = Number(incomeRow.amount || 0);
      const incomeCurrency = incomeRow.currency;
      const incomePaymentMethod = incomeRow.payment_method; // "cash" | "bank" (حسب جدولك)

      if (!incomeCurrency) {
        throw new Error("Income currency is required for deletion");
      }

      if (!incomePaymentMethod) {
        throw new Error("Income payment method is required for deletion");
      }

      // 2) delete income
      const { error: deleteError } = await supabase
        .from("project_incomes")
        .delete()
        .eq("id", incomeId);

      if (deleteError) {
        console.error("Error deleting income", deleteError);
        throw deleteError;
      }

      // 3) update local state
      queryClient.setQueryData<ProjectWithIncome>(
        projectIncomeKey(projectId),
        (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            project_incomes: (prev.project_incomes || []).filter(
              (i) => i.id !== incomeId,
            ),
          };
        },
      );

      // 4) update account balance & total_transactions (subtract income)
      const { data: accountData, error: accountError } = await supabase
        .from("accounts")
        .select("id, balance, total_transactions")
        .eq("owner_id", projectId)
        .eq("currency", incomeCurrency)
        .eq("type", incomePaymentMethod) // cash/bank
        .eq("owner_type", "project")
        .single();

      if (accountError) {
        console.error("Error fetching account for income delete", accountError);
        throw accountError;
      }

      const { error: accountUpdateError } = await supabase
        .from("accounts")
        .update({
          balance: Number(accountData.balance || 0) - incomeAmount,
          total_transactions:
            Number(accountData.total_transactions || 0) - incomeAmount,
        })
        .eq("id", accountData.id);

      if (accountUpdateError) {
        console.error(
          "Error updating account after income delete",
          accountUpdateError,
        );
        throw accountUpdateError;
      }

      // 5) update project balance (subtract income)
      const { data: projectBalanceData, error: projectBalanceError } =
        await supabase
          .from("project_balances")
          .select("id, balance, total_transactions")
          .eq("project_id", projectId)
          .eq("currency", incomeCurrency)
          .single();

      if (projectBalanceError) {
        console.error(
          "Error fetching project balance for income delete",
          projectBalanceError,
        );
        throw projectBalanceError;
      }

      const { error: projectBalanceUpdateError } = await supabase
        .from("project_balances")
        .update({
          balance: Number(projectBalanceData.balance || 0) - incomeAmount,
          total_transactions:
            Number(projectBalanceData.total_transactions || 0) - incomeAmount,
        })
        .eq("id", projectBalanceData.id);

      if (projectBalanceUpdateError) {
        console.error(
          "Error updating project balance after income delete",
          projectBalanceUpdateError,
        );
        throw projectBalanceUpdateError;
      }

      return { data: incomeRow, error: null };
    } catch (err) {
      console.error("Error in deleteIncome", err);
      const error = err as PostgrestError;
      setMutationError(error);
      return { data: null, error };
    } finally {
      setMutating(false);
      refreshProjectMoney();
    }
  };

  return {
    project: query.data ?? null,
    loading: query.isPending || mutating,
    error: mutationError ?? (query.error as PostgrestError | null),
    deleteIncome,
  };
}
