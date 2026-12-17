import { queryOptions, useQuery } from "@tanstack/react-query";
import { Contractors } from "../types/global.type";
import { contractorWithSpecializations } from "../types/extended.type";
import { supabase } from "../lib/supabaseClient";
import { api, API_ENABLED, asResult } from "../lib/apiClient";
import { PostgrestError } from "@supabase/supabase-js";

const fetchContractors = async (): Promise<
  contractorWithSpecializations[]
> => {
  const { data, error } = API_ENABLED
    ? await asResult(api.get<{ data: contractorWithSpecializations[] }>("/contractors"))
    : await supabase
        .from("contractors")
        .select(
          `
      *,
      contractor_specialities (
        speciality_id,
        speciality:specialities (
          id,
          name
        )
      )
    `,
        )
        .neq("status", "merged");

  if (error) throw new Error(error.message);

  const contractorsList: contractorWithSpecializations[] = (data ?? []) as unknown as contractorWithSpecializations[];

  // Auto-sync: Also fetch any employees registered with role 'مقاول' / 'Contractor'
  // so they appear immediately in contractor dropdowns and lists!
  try {
    const { data: empData } = API_ENABLED
      ? await asResult(api.get<{ data: unknown[] }>("/employees", { query: { with_role: 1 } }))
      : await supabase
          .from("employees")
          .select("*, users(roles!users_role_id_fkey(*))");

    if (empData && empData.length > 0) {
      for (const emp of empData as any[]) {
        const roleName = emp.users?.roles?.name;
        if (roleName === "مقاول" || roleName === "Contractor" || emp.job_title === "مقاول") {
          const empPhone = emp.phone_number || emp.phone || emp.users?.phone || "";
          const empEmail = emp.email || emp.users?.email || "";
          
          const alreadyExists = contractorsList.some(
            (c) =>
              c.id === emp.id ||
              (empPhone && c.phone_number === empPhone) ||
              (empEmail && c.email === empEmail)
          );

          if (!alreadyExists) {
            const newContractor = {
              id: emp.id,
              first_name: emp.first_name || "مقاول",
              last_name: emp.last_name || "",
              email: empEmail || null,
              phone_number: empPhone || "0900000000",
              status: "active",
              user_id: emp.users?.id || emp.id,
              contractor_specialities: [],
            } as unknown as contractorWithSpecializations;

            // Attempt upsert into contractors table so foreign key constraints always succeed
            if (API_ENABLED) {
              api
                .put(`/contractors/${newContractor.id}/from-employee`, {
                  first_name: newContractor.first_name,
                  last_name: newContractor.last_name,
                  email: newContractor.email,
                  phone_number: newContractor.phone_number,
                })
                .catch(() => undefined);
            } else {
              supabase
                .from("contractors")
                .upsert({
                  id: newContractor.id,
                  first_name: newContractor.first_name,
                  last_name: newContractor.last_name,
                  email: newContractor.email,
                  phone_number: newContractor.phone_number,
                  status: "active",
                  user_id: newContractor.user_id,
                }, { onConflict: "id" })
                .then(() => {})
                .catch(() => {});
            }

            contractorsList.push(newContractor);
          }
        }
      }
    }
  } catch (syncErr) {
    console.warn("Contractor auto-sync note:", syncErr);
  }

  return contractorsList;
};

// Exported for the background prefetcher (src/lib/prefetch).
export const contractorsQueryOptions = () =>
  queryOptions({ queryKey: ["contractors"], queryFn: fetchContractors });

export const useContractorsQuery = () => useQuery(contractorsQueryOptions());

export function useContractors() {
  const { data = [], isPending: loading, error } = useContractorsQuery();
  return {
    contractors: data,
    loading,
    error: (error as PostgrestError | null) ?? null,
  };
}

async function fetchContractorsNoUser(): Promise<Contractors[]> {
  if (API_ENABLED) {
    return (
      await api.get<{ data: Contractors[] }>("/contractors", {
        query: { no_user: 1 },
      })
    ).data;
  }
  const { data, error } = await supabase
    .from("contractors")
    .select("*")
    .is("user_id", null)
    .neq("status", "merged");
  if (error) throw error;
  return data ?? [];
}

export function useContractorsNoUser() {
  const {
    data = [],
    isPending: loading,
    error,
  } = useQuery({
    queryKey: ["contractors-no-user"],
    queryFn: fetchContractorsNoUser,
  });
  return {
    contractors: data,
    loading,
    error: (error as PostgrestError | null) ?? null,
  };
}
