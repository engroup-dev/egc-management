import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED } from "../../lib/apiClient";
import { invalidateSchedule } from "../tasks/useTaskSchedule";

// =====================================================================
// «الاجتماعات» — recurring meetings, their occurrences and attendance.
// Functions: egc-api database/changes/20261228100000_project_meetings.sql
// (public.meeting_*), each checking can_i('manage_task_meetings').
// With the EGC API on (API_ENABLED) they are reached through /meetings/...
// (egc-api routes/api/meetings.php).
// =====================================================================

type Rpc = {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};
const db = supabase as unknown as Rpc;

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export type MeetingFreq = "once" | "weekly" | "monthly";
export type MeetingStatus = "scheduled" | "started" | "done" | "cancelled";
export type PersonKind = "user" | "contractor" | "other";

export interface MeetingPerson {
  kind: "user" | "contractor";
  id: string;
  name: string;
  role: string | null;
  projects: number;
  /** The active/paused projects they are on (team, or a contractor's agreement). */
  project_ids?: string[];
}

/** One invitee as the functions take it. */
export type PersonRef =
  | { user_id: string }
  | { contractor_id: string }
  | { other_name: string };

export interface MeetingListItem {
  id: string;
  series_id: string;
  title: string;
  freq: MeetingFreq;
  interval_weeks: number;
  weekday: number | null;
  month_week: number | null;
  series_active: boolean;
  series_project_id: string | null;
  scheduled_at: string;
  status: MeetingStatus;
  edited: boolean;
  projects: { id: string; name: string }[];
  people: number;
  present: number;
}

export interface MeetingAttendee {
  id: string;
  kind: PersonKind;
  user_id: string | null;
  contractor_id: string | null;
  name: string;
  present: boolean;
  excused: boolean;
  arrived_at: string | null;
  late_min: number | null;
}

export interface MeetingDetail {
  id: string;
  series_id: string;
  title: string;
  notes: string | null;
  series_project_id: string | null;
  freq: MeetingFreq;
  interval_weeks: number;
  weekday: number | null;
  month_week: number | null;
  start_time: string;
  starts_on: string;
  ends_on: string | null;
  slot: string;
  scheduled_at: string;
  duration_min: number;
  status: MeetingStatus;
  edited: boolean;
  started_at: string | null;
  ended_at: string | null;
  projects: { id: string; name: string; code: string }[];
  attendees: MeetingAttendee[];
}

export interface SeriesInput {
  title: string;
  notes?: string | null;
  project_id?: string | null;
  freq: MeetingFreq;
  interval_weeks?: number;
  weekday?: number | null;
  month_week?: number | null;
  start_time: string; // HH:MM
  duration_min?: number;
  starts_on: string; // YYYY-MM-DD
  ends_on?: string | null;
  projects: string[];
  people: PersonRef[];
}

export const WEEKDAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const MONTH_WEEKS = ["", "الأول", "الثاني", "الثالث", "الرابع", "الأخير"];

/** "كل خميس الساعة 10:00", "كل أسبوعين يوم الأحد", "أول خميس من كل شهر"… */
export function describeRecurrence(m: {
  freq: MeetingFreq;
  interval_weeks: number;
  weekday: number | null;
  month_week: number | null;
}): string {
  const day = m.weekday != null ? WEEKDAYS[m.weekday] : "";
  if (m.freq === "once") return "مرة واحدة";
  if (m.freq === "monthly") return `${day} ${MONTH_WEEKS[m.month_week ?? 1]} من كل شهر`;
  if (m.interval_weeks === 1) return `كل أسبوع يوم ${day}`;
  if (m.interval_weeks === 2) return `كل أسبوعين يوم ${day}`;
  return `كل ${m.interval_weeks} أسابيع يوم ${day}`;
}

export const STATUS_LABEL: Record<MeetingStatus, { label: string; cls: string }> = {
  scheduled: { label: "مجدول", cls: "bg-slate-100 text-slate-600" },
  started: { label: "جارٍ الآن", cls: "bg-blue-100 text-blue-700" },
  done: { label: "انتهى", cls: "bg-emerald-100 text-emerald-700" },
  cancelled: { label: "ملغى", cls: "bg-rose-50 text-rose-600" },
};

const KEY = ["meetings"] as const;

export function useMeetingPeople() {
  return useQuery({
    // v2: the list now carries project_ids; a cached older one must not be used.
    queryKey: [...KEY, "people", 2],
    staleTime: 0,
    queryFn: async () => {
      if (API_ENABLED) {
        const { data } = await api.get<{ data: MeetingPerson[] | null }>("/meetings/people");
        return data ?? [];
      }
      return (await call<MeetingPerson[] | null>("meeting_people")) ?? [];
    },
  });
}

export function useMeetingList(projectId?: string | null) {
  return useQuery({
    queryKey: [...KEY, "list", projectId ?? ""],
    queryFn: async () => {
      if (API_ENABLED) {
        const { data } = await api.get<{ data: MeetingListItem[] | null }>("/meetings", {
          query: projectId ? { project: projectId } : undefined,
        });
        return data ?? [];
      }
      return (
        (await call<MeetingListItem[] | null>("meeting_list", {
          p_from: null,
          p_to: null,
          p_project_id: projectId ?? null,
        })) ?? []
      );
    },
  });
}

export function useMeeting(id: string | undefined) {
  return useQuery({
    queryKey: [...KEY, "one", id ?? ""],
    enabled: !!id,
    queryFn: async () => {
      if (API_ENABLED) {
        const { data } = await api.get<{ data: MeetingDetail }>(`/meetings/${id}`);
        return data;
      }
      return call<MeetingDetail>("meeting_get", { p_id: id });
    },
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: KEY });
}

/** Returns the first meeting's id (null when every slot is already past). */
export function useCreateSeries() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (v: SeriesInput): Promise<string | null> => {
      if (API_ENABLED) {
        const { data } = await api.post<{ data: string | null }>("/meetings/series", v);
        return data;
      }
      return call<string | null>("meeting_series_create", { p: v });
    },
    onSettled: invalidate,
  });
}

/** The series "from now on". */
export function useUpdateSeries() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (v: { seriesId: string; patch: Partial<SeriesInput> & { active?: boolean } }) => {
      if (API_ENABLED) {
        await api.put(`/meetings/series/${v.seriesId}`, v.patch);
        return;
      }
      await call("meeting_series_update", { p_series_id: v.seriesId, p: v.patch });
    },
    onSettled: invalidate,
  });
}

export function useStopSeries() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (seriesId: string) => {
      if (API_ENABLED) {
        await api.post(`/meetings/series/${seriesId}/stop`);
        return;
      }
      await call("meeting_series_stop", { p_series_id: seriesId });
    },
    onSettled: invalidate,
  });
}

/** This meeting only. */
export function useUpdateMeeting() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (v: {
      id: string;
      patch: { scheduled_at?: string; duration_min?: number; projects?: string[]; people?: PersonRef[] };
    }) => {
      if (API_ENABLED) {
        await api.put(`/meetings/${v.id}`, v.patch);
        return;
      }
      await call("meeting_update_one", { p_id: v.id, p: v.patch });
    },
    onSettled: invalidate,
  });
}

function useMeetingAction(path: string, fn: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (id: string) => {
      if (API_ENABLED) {
        await api.post(`/meetings/${id}/${path}`);
        return;
      }
      await call(fn, { p_id: id });
    },
    onSettled: invalidate,
  });
}

export const useCancelMeeting = () => useMeetingAction("cancel", "meeting_cancel");
export const useRestoreMeeting = () => useMeetingAction("restore", "meeting_restore");
export const useStartMeeting = () => useMeetingAction("start", "meeting_start");
export const useFinishMeeting = () => useMeetingAction("finish", "meeting_finish");

export function useAddAttendee() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (v: { meetingId: string; person: PersonRef }) => {
      if (API_ENABLED) {
        await api.post(`/meetings/${v.meetingId}/attendees`, v.person);
        return;
      }
      await call("meeting_add_attendee", { p_id: v.meetingId, p: v.person });
    },
    onSettled: invalidate,
  });
}

/** The toggle. Optimistic, so the switch moves at once. */
export function useSetAttendance(meetingId: string) {
  const qc = useQueryClient();
  const key = [...KEY, "one", meetingId];
  return useMutation({
    mutationFn: async (v: { attendeeId: string; present: boolean; arrived_at?: string; excused?: boolean }) => {
      const body: Record<string, unknown> = { present: v.present };
      if (v.arrived_at) body.arrived_at = v.arrived_at;
      if (v.excused != null) body.excused = v.excused;
      if (API_ENABLED) {
        await api.put(`/meetings/attendees/${v.attendeeId}`, body);
        return;
      }
      await call("meeting_set_attendance", { p_attendee_id: v.attendeeId, p: body });
    },
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<MeetingDetail>(key);
      if (prev) {
        qc.setQueryData<MeetingDetail>(key, {
          ...prev,
          attendees: prev.attendees.map((a) =>
            a.id === v.attendeeId
              ? {
                  ...a,
                  present: v.present,
                  excused: v.present ? false : (v.excused ?? a.excused),
                  arrived_at: v.present ? (v.arrived_at ?? a.arrived_at ?? new Date().toISOString()) : null,
                }
              : a,
          ),
        });
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

// =====================================================================
// Part 2: planning the coming week (egc-api 20261229120000_meeting_planning.sql).
// Draft tasks live in the meeting until it is finished; then each becomes a
// real task given to its engineer. One workers total per project per week.
// =====================================================================

export interface PlanTask {
  id: string;
  title: string;
  engineer_id: string;
  engineer_name: string;
  board_id: string | null;
  /** Who will do it; null = the engineer picks one in the app. */
  contractor_id: string | null;
  contractor_name: string | null;
  start_date: string; // YYYY-MM-DD
  duration_days: number;
  /** The real task, once the meeting is finished. */
  task_id: string | null;
}

export interface PlanProject {
  id: string;
  name: string;
  boards: { id: string; name: string }[];
  /** can_take false: a task given to them has nobody responsible in the phone app. */
  engineers: { id: string; name: string; can_take?: boolean; admin?: boolean }[];
  /** Contractors with an agreement on the project. */
  contractors: { id: string; name: string }[];
  workers: number | null;
  tasks: PlanTask[];
}

export interface MeetingPlan {
  week_start: string; // the Saturday
  week_end: string; // the Thursday
  projects: PlanProject[];
}

export interface PlanTaskInput {
  id?: string;
  project_id: string;
  title: string;
  engineer_id: string;
  board_id: string | null;
  contractor_id: string | null;
  start_date: string;
  duration_days: number;
}

const planKey = (meetingId: string) => [...KEY, "plan", meetingId];

export function useMeetingPlan(meetingId: string | undefined) {
  return useQuery({
    queryKey: planKey(meetingId ?? ""),
    enabled: !!meetingId,
    staleTime: 0, // the team and its permissions change outside the meeting
    queryFn: async () => {
      if (API_ENABLED) {
        const { data } = await api.get<{ data: MeetingPlan }>(`/meetings/${meetingId}/plan`);
        return data;
      }
      return call<MeetingPlan>("meeting_plan", { p_meeting: meetingId });
    },
  });
}

export function useSavePlanTask(meetingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (t: PlanTaskInput) => {
      const { id, ...body } = t;
      if (API_ENABLED) {
        if (id) await api.put(`/meetings/${meetingId}/plan/tasks/${id}`, body);
        else await api.post(`/meetings/${meetingId}/plan/tasks`, body);
        return;
      }
      await call("meeting_plan_save_task", { p_meeting: meetingId, p: t });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: planKey(meetingId) }),
  });
}

export function useDeletePlanTask(meetingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (API_ENABLED) {
        await api.delete(`/meetings/${meetingId}/plan/tasks/${id}`);
        return;
      }
      await call("meeting_plan_delete_task", { p_meeting: meetingId, p_id: id });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: planKey(meetingId) }),
  });
}

export function useSetPlanWorkers(meetingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { projectId: string; workers: number | null }) => {
      if (API_ENABLED) {
        await api.put(`/meetings/${meetingId}/plan/workers/${v.projectId}`, { workers: v.workers });
        return;
      }
      await call("meeting_plan_set_workers", { p_meeting: meetingId, p_project: v.projectId, p_workers: v.workers });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: planKey(meetingId) }),
  });
}

/**
 * A contractor not in the system yet, added from a meeting: the same quick
 * add as the phone app (public.create_site_contractor: name + phone). They
 * stay a permanent contractor. Returns the new id.
 */
export function useCreateQuickContractor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { name: string; phone: string }) => {
      const [first, ...rest] = v.name.trim().split(/\s+/);
      const last = rest.join(" ") || null;
      if (API_ENABLED) {
        const { data } = await api.post<{ data: string }>("/site-contractors", {
          first_name: first,
          last_name: last,
          phone: v.phone.trim(),
        });
        return data;
      }
      return call<string>("create_site_contractor", {
        p_first_name: first,
        p_last_name: last,
        p_phone: v.phone.trim(),
      });
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: [...KEY, "people"] });
      qc.invalidateQueries({ queryKey: ["contractors"] });
    },
  });
}

// =====================================================================
// Part 3: reviewing the last period (egc-api 20261229160000_meeting_review.sql).
// Changes here are on the real tasks. Once the meeting is finished the server
// returns the review as it stood then.
// =====================================================================

export type ReviewGroup = "late" | "done" | "running" | "upcoming";

export interface ReviewTask {
  id: string;
  title: string;
  group: ReviewGroup;
  board: string;
  parent: string | null;
  engineers: string | null;
  contractors: string | null;
  start_date: string; // YYYY-MM-DD
  due_date: string;
  duration_days: number;
  /** Late: days past the end date. Done: how many days late it finished. */
  late_days: number;
  /** Planned in an earlier meeting. */
  from_meeting: boolean;
  /** An unpaid agreement item: it closes by approving the payment. */
  needs_approval: boolean;
  /** Marked finished in this meeting, so it can be taken back. */
  done_here: boolean;
  /** The dates before this meeting touched the task; null = untouched. */
  old_start: string | null;
  old_due: string | null;
}

export interface ReviewWeek {
  week_start: string; // the Saturday
  week_end: string; // the Thursday
  /** What an earlier meeting asked for that week; null = nothing asked. */
  target: number | null;
  actual: number;
  /** Saturday→Thursday; workers null = nothing recorded that day. */
  days: { day: string; workers: number | null }[];
}

export interface ReviewProject {
  id: string;
  name: string;
  /** Those who record the workers. */
  engineers: string | null;
  /** The weeks ended since the previous meeting (at least the last one), oldest first. */
  weeks: ReviewWeek[];
  done_before: number;
  tasks: ReviewTask[];
}

export interface MeetingReview {
  today: string;
  period_from: string;
  /** The previous meeting: who came and when. */
  last_meeting: { title: string; scheduled_at: string; attendees: MeetingAttendee[] } | null;
  projects: ReviewProject[];
}

const reviewKey = (meetingId: string) => [...KEY, "review", meetingId];

export function useMeetingReview(meetingId: string | undefined) {
  return useQuery({
    queryKey: reviewKey(meetingId ?? ""),
    enabled: !!meetingId,
    staleTime: 0, // tasks and workers change outside the meeting too
    queryFn: async () => {
      if (API_ENABLED) {
        const { data } = await api.get<{ data: MeetingReview }>(`/meetings/${meetingId}/review`);
        return data;
      }
      return call<MeetingReview>("meeting_review", { p_meeting: meetingId });
    },
  });
}

/** Send only what changed: a new start keeps the days, a new end changes them. Returns how many linked tasks moved. */
export function useReviewDates(meetingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { taskId: string; start?: string; due?: string }) => {
      if (API_ENABLED) {
        const { data } = await api.put<{ data: number }>(`/meetings/${meetingId}/review/tasks/${v.taskId}/dates`, {
          start_date: v.start ?? null,
          due_date: v.due ?? null,
        });
        return data;
      }
      return call<number>("meeting_review_dates", {
        p_meeting: meetingId,
        p_task: v.taskId,
        p_start: v.start ?? null,
        p_due: v.due ?? null,
      });
    },
    onSettled: () => {
      invalidateSchedule(qc);
      return qc.invalidateQueries({ queryKey: reviewKey(meetingId) });
    },
  });
}

/** done=false takes back a finish made in this meeting. */
export function useReviewDone(meetingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { taskId: string; done: boolean }) => {
      if (API_ENABLED) {
        await api.put(`/meetings/${meetingId}/review/tasks/${v.taskId}/done`, { done: v.done });
        return;
      }
      await call("meeting_review_done", { p_meeting: meetingId, p_task: v.taskId, p_done: v.done });
    },
    onSettled: () => {
      invalidateSchedule(qc);
      return qc.invalidateQueries({ queryKey: reviewKey(meetingId) });
    },
  });
}
