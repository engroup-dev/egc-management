import type { MeetingAttendee } from "../../hooks/meetings/useMeetings";
import { attendanceOf, timeLabel, type AttendanceState } from "./summaryModel";

// Who came to a meeting and when; read only (the review and the summary).

const STATE_CLS: Record<AttendanceState, string> = {
  ontime: "bg-emerald-100 text-emerald-700",
  late: "bg-amber-100 text-amber-700",
  excused: "bg-slate-100 text-slate-600",
  absent: "bg-rose-100 text-rose-700",
};

/** `pending`: the meeting has not started, so nobody is absent yet. */
export default function AttendanceList({ attendees, pending }: { attendees: MeetingAttendee[]; pending?: boolean }) {
  return (
    <div className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
      {attendees.map((a) => {
        const { state, label } = attendanceOf(a);
        return (
          <div key={a.id} className="flex items-center gap-3 text-sm">
            <span className="min-w-0 flex-1 truncate text-slate-800">{a.name}</span>
            {!pending && (
              <>
                {a.present && a.arrived_at && <span className="font-semibold text-slate-700">{timeLabel(a.arrived_at)}</span>}
                <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold ${STATE_CLS[state]}`}>
                  {label}
                </span>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
