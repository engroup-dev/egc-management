import { useState } from "react";
import { Check, Minus, Plus, UserPlus, Users, X } from "lucide-react";
import {
  type SiteContractor,
  useAddSiteContractor,
  useContractorOptions,
  useRecordWorkers,
  useRemoveSiteContractor,
  useTaskSiteWorkers,
} from "../../../hooks/tasks/useSiteWorkers";
import { agreementErrorMessage } from "../../../hooks/agreements/useAgreements";

// =====================================================================
// "العمال اليوم" on the task panel — same as the phone: per contractor,
// today's number; the contractor of the agreement, or the ones put on the
// task from the site; the last 14 days.
// =====================================================================

function Row({ taskId, c, canEdit }: { taskId: string; c: SiteContractor; canEdit: boolean }) {
  const record = useRecordWorkers();
  const remove = useRemoveSiteContractor();
  const saved = c.today ?? null;
  const [value, setValue] = useState<number>(saved ?? 0);
  const [lastSaved, setLastSaved] = useState<number | null>(saved);
  if (saved !== lastSaved) {
    setLastSaved(saved);
    setValue(saved ?? 0);
  }
  const dirty = saved == null || value !== saved;
  const fail = (e: unknown) => alert(agreementErrorMessage(e));

  return (
    <div className="flex items-center gap-2">
      <span className="flex-1 truncate text-sm text-gray-800">{c.name}</span>
      {canEdit && c.via === "site" && (
        <button
          type="button"
          title="شيله من المهمة"
          className="text-gray-400 hover:text-red-600"
          onClick={() => {
            if (confirm(`تشيل ${c.name} من المهمة؟ الأيام اللي تسجّلت تقعد.`))
              remove.mutate({ taskId, contractorId: c.contractor_id }, { onError: fail });
          }}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
      {canEdit ? (
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="rounded-md border border-gray-200 p-1 hover:bg-gray-50 disabled:opacity-40"
            disabled={value === 0}
            onClick={() => setValue((v) => Math.max(0, v - 1))}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <input
            type="number"
            min={0}
            max={500}
            value={value}
            onChange={(e) => setValue(Math.max(0, Math.min(500, Number(e.target.value) || 0)))}
            className="w-12 rounded-md border border-gray-200 py-0.5 text-center text-sm font-semibold"
          />
          <button
            type="button"
            className="rounded-md border border-gray-200 p-1 hover:bg-gray-50"
            onClick={() => setValue((v) => Math.min(500, v + 1))}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!dirty || record.isPending}
            onClick={() =>
              record.mutate({ taskId, contractorId: c.contractor_id, workers: value }, { onError: fail })
            }
            className={`rounded-md px-2 py-1 text-xs font-semibold ${
              dirty ? "bg-amber-500 text-white hover:bg-amber-600" : "bg-emerald-50 text-emerald-700"
            }`}
          >
            {dirty ? "حفظ" : <Check className="h-3.5 w-3.5" />}
          </button>
        </div>
      ) : (
        <span className="text-xs text-gray-500">{saved == null ? "ما تسجلش" : `${saved} عمال`}</span>
      )}
    </div>
  );
}

function AddContractor({ taskId, exclude, first }: { taskId: string; exclude: string[]; first: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const { data, isLoading } = useContractorOptions(q, open);
  const add = useAddSiteContractor();
  const list = (data ?? []).filter((c) => !exclude.includes(c.id));

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`flex items-center gap-1.5 text-xs font-semibold text-amber-700 hover:underline ${
          first ? "w-full justify-center rounded-lg border border-dashed border-amber-400 py-2" : ""
        }`}
      >
        <UserPlus className="h-3.5 w-3.5" /> {first ? "اختار المقاول" : "زيد مقاول"}
      </button>
    );
  }
  return (
    <div className="space-y-1 rounded-lg border border-gray-200 p-2">
      <div className="flex items-center gap-2">
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="دوّر بالاسم"
          className="flex-1 rounded-md border border-gray-200 px-2 py-1 text-sm"
        />
        <button type="button" className="text-gray-400 hover:text-gray-700" onClick={() => setOpen(false)}>
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="max-h-48 overflow-y-auto">
        {isLoading ? (
          <p className="p-2 text-xs text-gray-400">...</p>
        ) : list.length === 0 ? (
          <p className="p-2 text-xs text-gray-400">ما لقيناش مقاول بالاسم هذا</p>
        ) : (
          list.map((c) => (
            <button
              key={c.id}
              type="button"
              disabled={add.isPending}
              onClick={() =>
                add.mutate(
                  { taskId, contractorId: c.id },
                  {
                    onSuccess: () => {
                      setOpen(false);
                      setQ("");
                    },
                    onError: (e) => alert(agreementErrorMessage(e)),
                  },
                )
              }
              className="block w-full rounded px-2 py-1.5 text-right text-sm hover:bg-gray-50"
            >
              {c.name}
            </button>
          ))
        )}
      </div>
    </div>
  );
}

export default function TaskSiteWorkersSection({ taskId }: { taskId: string }) {
  const { data } = useTaskSiteWorkers(taskId);
  if (!data) return null;
  const children = data.children ?? [];
  if (data.parent && children.length === 0) return null;
  if (!data.parent && !data.can_edit && data.contractors.length === 0 && data.history.length === 0) return null;

  const fixed = data.contractors.some((c) => c.via === "agreement");
  const past = data.history.filter((h) => h.day !== data.today);
  const days = Array.from(new Set(past.map((h) => h.day)));

  return (
    <div className="pt-2 border-t border-gray-200 space-y-2">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-700">
        <Users className="w-4 h-4 text-amber-600" />
        العمال اليوم
      </div>
      <div className="rounded-xl border border-gray-200 bg-white p-3 space-y-2">
        {/* a main task: each subtask with its contractor(s), filled here too */}
        {children.map((ch) => (
          <div key={ch.task_id} className="space-y-1.5 rounded-lg bg-gray-50 p-2">
            <div className="truncate text-xs font-semibold text-gray-700">{ch.title}</div>
            {ch.contractors.map((c) => (
              <Row key={c.contractor_id} taskId={ch.task_id} c={c} canEdit={ch.can_edit} />
            ))}
            {ch.contractors.length === 0 &&
              (ch.can_edit ? (
                <AddContractor taskId={ch.task_id} exclude={[]} first />
              ) : (
                <p className="text-xs text-gray-400">ما فيش مقاول مربوط</p>
              ))}
            {ch.can_edit && ch.contractors.length > 0 && ch.contractors.every((c) => c.via === "site") && (
              <AddContractor taskId={ch.task_id} exclude={ch.contractors.map((c) => c.contractor_id)} first={false} />
            )}
          </div>
        ))}
        {data.contractors.map((c) => (
          <Row key={c.contractor_id} taskId={taskId} c={c} canEdit={data.can_edit} />
        ))}
        {!data.parent && data.contractors.length === 0 && !data.can_edit && (
          <p className="text-xs text-gray-400">ما فيش مقاول مربوط بالمهمة</p>
        )}
        {!data.parent && data.can_edit && !fixed && (
          <AddContractor
            taskId={taskId}
            exclude={data.contractors.map((c) => c.contractor_id)}
            first={data.contractors.length === 0}
          />
        )}
        {days.length > 0 && (
          <div className="border-t border-gray-100 pt-2">
            <div className="mb-1 text-[11px] font-semibold text-gray-500">الأيام اللي فاتت</div>
            <div className="space-y-1">
              {days.map((d) => (
                <div key={d} className="flex gap-2 rounded bg-gray-50 px-2 py-1 text-xs">
                  <span className="w-20 shrink-0 text-gray-500">{d}</span>
                  <span className="text-gray-800">
                    {past
                      .filter((h) => h.day === d)
                      .map((h) => `${h.name}: ${h.workers}`)
                      .join(" · ")}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
