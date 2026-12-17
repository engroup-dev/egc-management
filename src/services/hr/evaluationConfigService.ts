import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED, asResult } from "../../lib/apiClient";
import type { EvaluationCategory, EvaluationCriteria, RatingScale } from "../../types/hr.type";

const hrDb = () => supabase.schema("hr");

// ── evaluation_criteria ──────────────────────────────────────────────

export const getCriteria = async (
  category: EvaluationCategory,
  { activeOnly = true }: { activeOnly?: boolean } = {},
) => {
  if (API_ENABLED) {
    return asResult<EvaluationCriteria[]>(
      api.get("/hr/evaluation-criteria", { query: { category, is_active: activeOnly ? true : undefined } }),
    );
  }
  let query = hrDb()
    .from("evaluation_criteria")
    .select("*")
    .eq("category", category)
    .order("sort_order", { ascending: true });
  if (activeOnly) query = query.eq("is_active", true);
  return query;
};

export const addCriterion = async (
  category: EvaluationCategory,
  nameAr: string,
  nextSortOrder: number,
) => {
  if (API_ENABLED) {
    return asResult<EvaluationCriteria>(
      api.post("/hr/evaluation-criteria", { category, name_ar: nameAr.trim(), sort_order: nextSortOrder }),
    );
  }
  return hrDb()
    .from("evaluation_criteria")
    .insert({ category, name_ar: nameAr.trim(), sort_order: nextSortOrder })
    .select()
    .single();
};

export const updateCriterion = async (
  id: string,
  fields: { name_ar?: string; description?: string | null },
) => {
  if (API_ENABLED) return asResult(api.patch(`/hr/evaluation-criteria/${id}`, fields));
  return hrDb().from("evaluation_criteria").update(fields).eq("id", id);
};

export const setCriterionActive = async (id: string, isActive: boolean) => {
  if (API_ENABLED) return asResult(api.patch(`/hr/evaluation-criteria/${id}`, { is_active: isActive }));
  return hrDb()
    .from("evaluation_criteria")
    .update({ is_active: isActive })
    .eq("id", id);
};

export const reorderCriteria = async (
  rows: { id: string; sort_order: number }[],
) => {
  if (API_ENABLED) return asResult(api.put("/hr/evaluation-criteria/order", { rows }));
  return hrDb()
    .from("evaluation_criteria")
    .upsert(
      rows.map((r) => ({ id: r.id, sort_order: r.sort_order })),
      { onConflict: "id" },
    );
};

// ── rating_scale ─────────────────────────────────────────────────────

export const getRatingScale = async (
  category: EvaluationCategory,
  { activeOnly = true }: { activeOnly?: boolean } = {},
) => {
  if (API_ENABLED) {
    return asResult<RatingScale[]>(
      api.get("/hr/rating-scale", { query: { category, is_active: activeOnly ? true : undefined } }),
    );
  }
  let query = hrDb()
    .from("rating_scale")
    .select("*")
    .eq("category", category)
    .order("sort_order", { ascending: true });
  if (activeOnly) query = query.eq("is_active", true);
  return query;
};

export const addRatingLevel = async (
  category: EvaluationCategory,
  labelAr: string,
  score: number,
  nextSortOrder: number,
) => {
  if (API_ENABLED) {
    return asResult<RatingScale>(
      api.post("/hr/rating-scale", { category, label_ar: labelAr.trim(), score, sort_order: nextSortOrder }),
    );
  }
  return hrDb()
    .from("rating_scale")
    .insert({
      category,
      label_ar: labelAr.trim(),
      score,
      sort_order: nextSortOrder,
    })
    .select()
    .single();
};

export const updateRatingLevel = async (
  id: string,
  fields: { label_ar?: string; score?: number },
) => {
  if (API_ENABLED) return asResult(api.patch(`/hr/rating-scale/${id}`, fields));
  return hrDb().from("rating_scale").update(fields).eq("id", id);
};

export const setRatingLevelActive = async (id: string, isActive: boolean) => {
  if (API_ENABLED) return asResult(api.patch(`/hr/rating-scale/${id}`, { is_active: isActive }));
  return hrDb()
    .from("rating_scale")
    .update({ is_active: isActive })
    .eq("id", id);
};

export const reorderRatingScale = async (
  rows: { id: string; sort_order: number }[],
) => {
  if (API_ENABLED) return asResult(api.put("/hr/rating-scale/order", { rows }));
  return hrDb()
    .from("rating_scale")
    .upsert(
      rows.map((r) => ({ id: r.id, sort_order: r.sort_order })),
      { onConflict: "id" },
    );
};
