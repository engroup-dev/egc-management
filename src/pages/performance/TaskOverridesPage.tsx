import { ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import Button from "../../components/ui/Button";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import Dialog from "../../components/ui/Dialog";
import LoadingSpinner from "../../components/ui/LoadingSpinner";
import { Empty, ErrorLine, Field, FilterBar, inputCls, Loading, PageShell, Pill, SearchBox } from "../../components/performance/PerfUi";
import { useCan } from "../../hooks/permissions/useCan";
import {
  dateAr,
  matches,
  useClearTaskOverride,
  useFindTasks,
  useSetTaskOverride,
  useTaskOverrides,
  type FoundTask,
  type TaskOverride,
} from "../../hooks/performance/usePerformance";

// =====================================================================
// استثناءات المهام — every task follows the rules; here the few that
// don't: their own points, left out of points, free of the delay
// penalty, or their own penalty rate. Always with a reason.
// =====================================================================

const describe = (o: TaskOverride) =>
  [
    o.points_total != null && `تسوى ${o.points_total} نقطة`,
    o.exempt_points && "ما تتحسبش في النقاط",
    o.exempt_penalty && "ما عليهاش غرامة تأخير",
    o.penalty_rate != null && `غرامتها ${+(o.penalty_rate * 100).toFixed(2)}% في اليوم`,
  ].filter(Boolean) as string[];

export default function TaskOverridesPage() {
  const { data, isLoading, error } = useTaskOverrides();
  const { can: canManage } = useCan("manage_performance");
  const clear = useClearTaskOverride();
  const [editing, setEditing] = useState<{ task: FoundTask; current?: TaskOverride } | null>(null);
  const [searching, setSearching] = useState(false);
  const [removing, setRemoving] = useState<TaskOverride | null>(null);
  const [q, setQ] = useState("");
  const all = data ?? [];
  const list = all.filter((o) => matches(q, o.title, o.project_name));

  return (
    <PageShell
      title="استثناءات المهام"
      subtitle="الكل يمشي على القواعد. هنا بس المهام اللي ليها وضع خاص — مثلاً تأخرت بسبب العميل، ولا مهمة كبيرة تستاهل نقاط أكثر."
      actions={
        canManage ? (
          <Button size="sm" onClick={() => setSearching(true)}>
            <Plus className="ml-1 h-4 w-4" /> استثناء جديد
          </Button>
        ) : undefined
      }
    >
      <ErrorLine error={error ?? clear.error} />
      {all.length > 5 && (
        <FilterBar>
          <SearchBox value={q} onChange={setQ} placeholder="ابحث باسم المهمة ولا المشروع" />
        </FilterBar>
      )}

      {isLoading ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty icon={ListChecks} title={all.length === 0 ? "ما فيش استثناءات" : "ما فيش نتايج"} hint={all.length === 0 ? "كل المهام ماشية على القواعد" : undefined} />
      ) : (
        <div className="space-y-2">
          {list.map((o) => (
            <div key={o.task_id} className="rounded-xl border border-gray-200 bg-white px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900">{o.title}</p>
                  <p className="text-xs text-gray-500">{o.project_name}</p>
                </div>
                {canManage && (
                  <div className="flex items-center gap-1">
                    <button
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-blue-700 hover:bg-blue-50"
                      onClick={() => setEditing({ task: { id: o.task_id, title: o.title, project_name: o.project_name, assignees: null }, current: o })}
                    >
                      <Pencil size={13} /> عدّل
                    </button>
                    <button
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-red-600 hover:bg-red-50"
                      onClick={() => setRemoving(o)}
                    >
                      <Trash2 size={13} /> رجّعها للقواعد
                    </button>
                  </div>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {describe(o).map((t) => (
                  <Pill key={t} tone="blue">
                    {t}
                  </Pill>
                ))}
              </div>
              <p className="mt-1 text-sm text-gray-700">{`السبب: ${o.reason}`}</p>
              <p className="text-[11px] text-gray-400">{`${o.updated_by_name ?? ""} · ${dateAr(o.updated_at)}`}</p>
            </div>
          ))}
        </div>
      )}

      {searching && (
        <FindTaskDialog
          onClose={() => setSearching(false)}
          onPick={(task) => {
            setSearching(false);
            setEditing({ task, current: all.find((o) => o.task_id === task.id) });
          }}
        />
      )}
      {editing && <OverrideDialog task={editing.task} current={editing.current} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!removing}
        title="ترجّعها للقواعد؟"
        message={removing ? `«${removing.title}» ترجع تتحسب زي أي مهمة.` : undefined}
        confirmLabel="رجّعها"
        confirmVariant="error"
        loading={clear.isPending}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && clear.mutate(removing.task_id, { onSuccess: () => setRemoving(null) })}
      />
    </PageShell>
  );
}

function FindTaskDialog({ onClose, onPick }: { onClose: () => void; onPick: (t: FoundTask) => void }) {
  const [q, setQ] = useState("");
  const { data, isFetching } = useFindTasks(q);
  const list = data ?? [];
  return (
    <Dialog isOpen onClose={onClose}>
      <div className="space-y-3" dir="rtl">
        <h3 className="text-lg font-bold text-gray-900">أنهي مهمة؟</h3>
        <input className={inputCls} autoFocus placeholder="اكتب اسم المهمة ولا المشروع (حرفين على الأقل)" value={q} onChange={(e) => setQ(e.target.value)} />
        {isFetching && (
          <div className="flex justify-center py-2">
            <LoadingSpinner />
          </div>
        )}
        {q.trim().length >= 2 && !isFetching && list.length === 0 && <p className="py-4 text-center text-sm text-gray-500">ما لقيناش مهمة بالاسم هذا</p>}
        <ul className="max-h-80 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-100">
          {list.map((t) => (
            <li key={t.id}>
              <button className="w-full px-3 py-2 text-right hover:bg-blue-50" onClick={() => onPick(t)}>
                <div className="font-medium text-gray-900">{t.title}</div>
                <div className="text-xs text-gray-500">{[t.project_name, t.assignees].filter(Boolean).join(" — ")}</div>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}

function OverrideDialog({ task, current, onClose }: { task: FoundTask; current?: TaskOverride; onClose: () => void }) {
  const save = useSetTaskOverride();
  const [points, setPoints] = useState(current?.points_total != null ? String(current.points_total) : "");
  const [exemptPoints, setExemptPoints] = useState(current?.exempt_points ?? false);
  const [exemptPenalty, setExemptPenalty] = useState(current?.exempt_penalty ?? false);
  const [rate, setRate] = useState(current?.penalty_rate != null ? String(+(current.penalty_rate * 100).toFixed(3)) : "");
  const [reason, setReason] = useState(current?.reason ?? "");
  const anything = points.trim() !== "" || exemptPoints || exemptPenalty || rate.trim() !== "";
  const ok = anything && reason.trim().length >= 3;

  return (
    <Dialog isOpen onClose={onClose}>
      <div className="space-y-4" dir="rtl">
        <div>
          <h3 className="text-lg font-bold text-gray-900">{task.title}</h3>
          <p className="text-xs text-gray-500">{task.project_name}</p>
        </div>

        <div className="space-y-3 rounded-lg border border-gray-200 p-3">
          <p className="text-sm font-semibold text-gray-800">للمهندس</p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={exemptPoints} onChange={(e) => setExemptPoints(e.target.checked)} />
            ما تتحسبش في نقاطه (لا ليه لا عليه)
          </label>
          {!exemptPoints && (
            <Field label="تسوى كم نقطة؟" hint="فاضي = حسب القواعد. تتقسم بين البداية والانتهاء بنفس نسبة القواعد.">
              <input className={inputCls} type="number" min={0} value={points} onChange={(e) => setPoints(e.target.value)} />
            </Field>
          )}
        </div>

        <div className="space-y-3 rounded-lg border border-gray-200 p-3">
          <p className="text-sm font-semibold text-gray-800">للمقاول</p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={exemptPenalty} onChange={(e) => setExemptPenalty(e.target.checked)} />
            ما عليهاش غرامة تأخير
          </label>
          {!exemptPenalty && (
            <Field label="نسبة غرامة خاصة % في اليوم" hint="فاضي = حسب القواعد">
              <input className={inputCls} type="number" step="0.1" min={0} max={10} value={rate} onChange={(e) => setRate(e.target.value)} />
            </Field>
          )}
        </div>

        <Field label="السبب">
          <textarea className={inputCls} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلاً: تأخرت بسبب العميل" />
        </Field>
        <ErrorLine error={save.error} />
        <div className="flex gap-2">
          <Button
            loading={save.isPending}
            disabled={!ok}
            onClick={() =>
              save.mutate(
                {
                  taskId: task.id,
                  pointsTotal: exemptPoints || points.trim() === "" ? null : Number(points),
                  exemptPoints,
                  exemptPenalty,
                  penaltyRate: exemptPenalty || rate.trim() === "" ? null : Number(rate) / 100,
                  reason,
                },
                { onSuccess: onClose },
              )
            }
          >
            حفظ
          </Button>
          <Button variant="muted" onClick={onClose}>
            رجوع
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
