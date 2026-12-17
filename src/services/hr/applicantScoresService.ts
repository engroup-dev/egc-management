import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED, asResult } from "../../lib/apiClient";
import type { ApplicantScore } from "../../types/hr.type";

const hrDb = () => supabase.schema("hr");

/** Reads the `hr.applicant_scores` view — totals are computed in the DB. */
export const listApplicantScores = async () => {
  if (API_ENABLED) return asResult<ApplicantScore[]>(api.get("/hr/applicant-scores"));
  return hrDb().from("applicant_scores").select("*");
};

export const getApplicantScore = async (applicantId: string) => {
  if (API_ENABLED) {
    const { data, error } = await asResult<ApplicantScore[]>(
      api.get("/hr/applicant-scores", { query: { applicant_id: applicantId } }),
    );
    return { data: data?.[0] ?? null, error };
  }
  return hrDb()
    .from("applicant_scores")
    .select("*")
    .eq("applicant_id", applicantId)
    .maybeSingle();
};
