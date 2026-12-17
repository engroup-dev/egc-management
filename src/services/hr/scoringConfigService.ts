import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED, asResult } from "../../lib/apiClient";
import type { ExperienceLevelScore, GpaTier, University, UniversityTier } from "../../types/hr.type";

const hrDb = () => supabase.schema("hr");

// ── university tiers ─────────────────────────────────────────────────

export const listUniversityTiers = async () =>
  API_ENABLED
    ? asResult<UniversityTier[]>(api.get("/hr/university-tiers"))
    : hrDb().from("university_tiers").select("*").order("sort_order");

export const createUniversityTier = async (
  tierName: string,
  score: number,
  sortOrder: number,
) =>
  API_ENABLED
    ? asResult(api.post("/hr/university-tiers", { tier_name: tierName.trim(), score, sort_order: sortOrder }))
    : hrDb()
    .from("university_tiers")
    .insert({ tier_name: tierName.trim(), score, sort_order: sortOrder });

export const updateUniversityTier = async (
  id: string,
  fields: { tier_name?: string; score?: number },
) =>
  API_ENABLED ? asResult(api.patch(`/hr/university-tiers/${id}`, fields)) : hrDb().from("university_tiers").update(fields).eq("id", id);

// ── universities ─────────────────────────────────────────────────────

export const listUniversities = async () =>
  API_ENABLED
    ? asResult<University[]>(api.get("/hr/universities"))
    : hrDb().from("universities").select("*").order("sort_order").order("name");

export const createUniversity = async (name: string, tierId: string | null) =>
  API_ENABLED
    ? asResult(api.post("/hr/universities", { name: name.trim(), tier_id: tierId }))
    : hrDb().from("universities").insert({ name: name.trim(), tier_id: tierId });

export const updateUniversity = async (
  id: string,
  fields: { name?: string; tier_id?: string | null },
) =>
  API_ENABLED ? asResult(api.patch(`/hr/universities/${id}`, fields)) : hrDb().from("universities").update(fields).eq("id", id);

export const deleteUniversity = async (id: string) =>
  API_ENABLED
    ? asResult(api.delete(`/hr/universities/${id}`))
    : hrDb().from("universities").delete().eq("id", id);

// ── GPA tiers ────────────────────────────────────────────────────────

export const listGpaTiers = async () =>
  API_ENABLED
    ? asResult<GpaTier[]>(api.get("/hr/gpa-tiers"))
    : hrDb().from("gpa_tiers").select("*").order("sort_order");

export const createGpaTier = async (
  label: string,
  score: number,
  sortOrder: number,
) =>
  API_ENABLED
    ? asResult(api.post("/hr/gpa-tiers", { label: label.trim(), score, sort_order: sortOrder }))
    : hrDb()
    .from("gpa_tiers")
    .insert({ label: label.trim(), score, sort_order: sortOrder });

export const updateGpaTier = async (
  id: string,
  fields: { label?: string; score?: number },
) =>
  API_ENABLED ? asResult(api.patch(`/hr/gpa-tiers/${id}`, fields)) : hrDb().from("gpa_tiers").update(fields).eq("id", id);

// ── experience level scores (fixed levels, editable scores) ──────────

export const listExperienceLevelScores = async () =>
  API_ENABLED
    ? asResult<ExperienceLevelScore[]>(api.get("/hr/experience-level-scores"))
    : hrDb().from("experience_level_scores").select("*");

export const updateExperienceLevelScore = async (
  level: string,
  score: number,
) =>
  API_ENABLED
    ? asResult(api.patch(`/hr/experience-level-scores/${encodeURIComponent(level)}`, { score }))
    : hrDb().from("experience_level_scores").update({ score }).eq("level", level);
