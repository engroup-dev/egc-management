import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../../lib/supabaseClient";
import { API_ENABLED } from "../../../lib/apiClient";
import { apiRpc } from "../../../lib/apiRpc";

// RPCs from 20261206100000_boq_type_to_agreement.sql (contracts schema,
// not in the generated types yet).
type RpcResult = PromiseLike<{ data: unknown; error: { message: string } | null }>;
const contracts = () =>
  (supabase as unknown as {
    schema: (s: string) => { rpc: (fn: string, args?: Record<string, unknown>) => RpcResult };
  }).schema("contracts");

// The three boq_type functions stay on Supabase with the API on too: it has
// no route for them yet.
async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await contracts().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export interface BoqTypeLink {
  type_id: string;
  agreement_id: string;
  title: string;
  contractor: string | null;
  items: number;
  total: number;
  added_at: string;
}

export interface BoqTypePreview {
  type_id: string;
  name: string;
  project_id: string;
  items: number;
  total: number;
  bad: { work: string; name: string; problem: string }[];
  units: { unit: string; count: number; unit_id: string | null }[];
  linked: { agreement_id: string; title: string; contractor: string | null } | null;
}

export interface AddBoqTypeResult {
  agreement_id: string;
  created: boolean;
  version: number;
  items: number;
  total: number;
}

const linksKey = (projectId: string) => ["boq", "agreement-links", projectId];

/** Which types of this project already went into an agreement. Empty when
 *  the user has no agreements permission here (or the SQL isn't there yet). */
export function useBoqTypeLinks(projectId: string) {
  return useQuery({
    queryKey: linksKey(projectId),
    enabled: !!projectId,
    queryFn: async () => {
      try {
        return (await call<BoqTypeLink[]>("boq_type_links", { p_project_id: projectId })) ?? [];
      } catch {
        return [] as BoqTypeLink[];
      }
    },
  });
}

export function useBoqTypePreview(typeId: string | null) {
  return useQuery({
    queryKey: ["boq", "agreement-preview", typeId],
    enabled: !!typeId,
    queryFn: () => call<BoqTypePreview>("boq_type_preview", { p_type_id: typeId }),
  });
}

export function useAddBoqTypeToAgreement(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      typeId: string;
      contractorId: string;
      title: string;
      unitMap: Record<string, string>;
    }) =>
      call<AddBoqTypeResult>("add_boq_type_to_agreement", {
        p_type_id: v.typeId,
        p_contractor_id: v.contractorId,
        p_title: v.title,
        p_unit_map: v.unitMap,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: linksKey(projectId) });
      qc.invalidateQueries({ queryKey: ["agreements"] });
    },
  });
}

/** {item_id: section} of an agreement's items (20261206110000). Empty when
 *  the SQL isn't there yet, so the list just shows without headings. */
export function useAgreementSections(agreementId: string | null) {
  return useQuery({
    queryKey: ["agreements", "sections", agreementId],
    enabled: !!agreementId,
    queryFn: async () => {
      try {
        return (
          (API_ENABLED
            ? await apiRpc<Record<string, string>>("agreement_item_sections", { p_agreement_id: agreementId })
            : await call<Record<string, string>>("agreement_item_sections", { p_agreement_id: agreementId })) ?? {}
        );
      } catch {
        return {} as Record<string, string>;
      }
    },
  });
}
