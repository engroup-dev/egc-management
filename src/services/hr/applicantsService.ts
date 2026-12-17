import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED, asResult } from "../../lib/apiClient";
import type { Applicant, ApplicationStatus } from "../../types/hr.type";
import type { ApplicantFormValues } from "../../types/schema/applicant.schema";

const hrDb = () => supabase.schema("hr");

const normalize = (v?: string | null) => {
  if (v === undefined || v === null) return null;
  const t = v.trim();
  return t === "" ? null : t;
};

export const createApplicant = async (data: ApplicantFormValues) => {
  if (API_ENABLED) {
    try {
      const { data: applicant } = await api.post<{ data: Applicant }>("/hr/applicants", {
        full_name: data.fullName.trim(),
        gender: data.gender ?? null,
        birth_date: normalize(data.birthDate),
        phone_whatsapp: normalize(data.phoneWhatsapp),
        specialization: normalize(data.specialization),
        university: normalize(data.university),
        university_id: normalize(data.universityId),
        gpa_grade: normalize(data.gpaGrade),
        gpa_tier_id: normalize(data.gpaTierId),
        graduation_year: data.graduationYear ?? null,
        job_request_id: data.jobRequestId,
        experience_level: data.experienceLevel ?? null,
        current_employment_status: data.currentEmploymentStatus ?? null,
        application_source: normalize(data.applicationSource),
        general_notes: normalize(data.generalNotes),
      });
      return { success: true, data: applicant, message: "تم تسجيل بيانات المتقدم بنجاح" };
    } catch (error) {
      console.error("Error creating applicant:", error);
      const missingJob = (error as Error).message === "الوظيفة الشاغرة المختارة غير موجودة";
      return {
        success: false,
        error,
        message: missingJob ? "الوظيفة الشاغرة المختارة غير موجودة" : "فشل في تسجيل بيانات المتقدم",
      };
    }
  }

  const { data: jobRequest, error: jobRequestError } = await hrDb()
    .from("job_requests")
    .select("position_title")
    .eq("id", data.jobRequestId)
    .single();

  if (jobRequestError || !jobRequest) {
    console.error("Error resolving job request:", jobRequestError);
    return {
      success: false,
      error: jobRequestError,
      message: "الوظيفة الشاغرة المختارة غير موجودة",
    };
  }

  const { data: applicant, error } = await hrDb()
    .from("applicants")
    .insert({
      full_name: data.fullName.trim(),
      gender: data.gender ?? null,
      birth_date: normalize(data.birthDate),
      phone_whatsapp: normalize(data.phoneWhatsapp),
      specialization: normalize(data.specialization),
      university: normalize(data.university),
      university_id: normalize(data.universityId),
      gpa_grade: normalize(data.gpaGrade),
      gpa_tier_id: normalize(data.gpaTierId),
      graduation_year: data.graduationYear ?? null,
      job_request_id: data.jobRequestId,
      applied_position: jobRequest.position_title,
      experience_level: data.experienceLevel ?? null,
      current_employment_status: data.currentEmploymentStatus ?? null,
      application_source: normalize(data.applicationSource),
      general_notes: normalize(data.generalNotes),
    })
    .select()
    .single();

  if (error) {
    console.error("Error creating applicant:", error);
    return {
      success: false,
      error,
      message: "فشل في تسجيل بيانات المتقدم",
    };
  }

  return {
    success: true,
    data: applicant,
    message: "تم تسجيل بيانات المتقدم بنجاح",
  };
};

export const listApplicants = async () => {
  if (API_ENABLED) return asResult<Applicant[]>(api.get("/hr/applicants"));
  return hrDb()
    .from("applicants")
    .select("*")
    .order("created_at", { ascending: false });
};

export const getApplicant = async (id: string) => {
  if (API_ENABLED) return asResult<Applicant>(api.get(`/hr/applicants/${id}`));
  return hrDb().from("applicants").select("*").eq("id", id).single();
};

export const updateApplicantStatus = async (
  id: string,
  status: ApplicationStatus,
) => {
  if (API_ENABLED) return asResult(api.patch(`/hr/applicants/${id}`, { application_status: status }));
  return hrDb()
    .from("applicants")
    .update({ application_status: status })
    .eq("id", id);
};

/** Attaches/replaces the applicant's CV, uploaded separately after they submitted their info. */
export const updateApplicantCv = async (id: string, cvFileUrl: string) => {
  if (API_ENABLED) return asResult(api.patch(`/hr/applicants/${id}`, { cv_file_url: cvFileUrl }));
  return hrDb()
    .from("applicants")
    .update({ cv_file_url: cvFileUrl })
    .eq("id", id);
};

/** Links an applicant to the employee record created for them and marks them hired. */
export const linkHiredEmployee = async (
  applicantId: string,
  employeeId: string,
) => {
  if (API_ENABLED) {
    return asResult(
      api.patch(`/hr/applicants/${applicantId}`, { hired_employee_id: employeeId, application_status: "hired" }),
    );
  }
  return hrDb()
    .from("applicants")
    .update({ hired_employee_id: employeeId, application_status: "hired" })
    .eq("id", applicantId);
};
