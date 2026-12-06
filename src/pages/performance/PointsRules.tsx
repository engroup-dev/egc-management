import { History, RotateCcw, Settings2 } from "lucide-react";
import { useState } from "react";
import Button from "../../components/ui/Button";
import { Card, CardHeader, ErrorLine, Loading, Pill } from "../../components/performance/PerfUi";
import { useCan } from "../../hooks/permissions/useCan";
import {
  dateAr,
  useDeletePointsRules,
  usePointsRules,
  useSavePointsRules,
  type PointsDraft,
  type PointsRules as PointsRow,
} from "../../hooks/performance/usePerformance";

// =====================================================================
// "النقاط" tab of the rules page (2026-11-30) — the admin sets how many
// points each thing is worth (migration 20261130110000_points_control_panel).
//   * What counts now, one line per thing, in three groups: registering
//     tasks, finishing them, the day's workers.
//   * "غيّر الأرقام": the same lines with number boxes; what changed lights
//     up. Saved from today — what happened before keeps its own numbers.
//   * Today's change can be undone; older versions, folded.
// A negative number takes points off.
// =====================================================================

type Key = keyof PointsDraft;

const GROUPS: { title: string; hint: string; lines: { key: Key; label: string; unit: string }[] }[] = [
  {
    title: "تسجيل المهام",
    hint: "مهام الموقع اللي هو مهندسها، في الأسبوع من السبت للخميس",
    lines: [
      { key: "reg_task", label: "كل مهمة يسجّلها", unit: "نقطة" },
      { key: "weekly_target", label: "المطلوب في الأسبوع", unit: "مهام" },
      { key: "reg_bonus", label: "زيادة على كل مهمة فوق المطلوب", unit: "نقطة" },
    ],
  },
  {
    title: "تكميل المهام",
    hint: "المهام اللي تسليمها في الشهر",
    lines: [
      { key: "done_on_time", label: "كمّلها في وقتها ولا قبل", unit: "نقطة" },
      { key: "done_late", label: "كمّلها بعد وقتها", unit: "نقطة" },
      { key: "overdue_open", label: "فات وقتها وما كمّلهاش", unit: "نقطة" },
    ],
  },
  {
    title: "عدد العمال",
    hint: "فحص الساعة 5 كل يوم (ما عدا الجمعة) على مشاريعه",
    lines: [
      { key: "workers_day", label: "يوم سجّل فيه عدد العمال", unit: "نقطة" },
      { key: "workers_missed", label: "يوم ما سجّلش فيه", unit: "نقطة" },
    ],
  },
];

const KEYS: Key[] = GROUPS.flatMap((g) => g.lines.map((l) => l.key));

const todayKey = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
const dayLabel = (s: string) => s.slice(0, 10).split("-").reverse().join("/");
const draftOf = (r: PointsRow): PointsDraft =>
  Object.fromEntries(KEYS.map((k) => [k, Number(r[k])])) as PointsDraft;

/** "+3 نقطة", "−1 نقطة", "6 مهام" */
const show = (key: Key, v: number, unit: string) =>
  key === "weekly_target" ? `${v} ${unit}` : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)} ${unit}`;

export default function PointsRules() {
  const { data, isLoading, error } = usePointsRules();
  const { can: canManage } = useCan("manage_performance");
  const save = useSavePointsRules();
  const del = useDeletePointsRules();
  const [now] = useState(todayKey);
  const [draft, setDraft] = useState<PointsDraft | null>(null);
  const [note, setNote] = useState("");
  const [showOld, setShowOld] = useState(false);

  if (isLoading) return <Loading />;
  const versions = data ?? [];
  const current = versions.find((v) => v.effective_day.slice(0, 10) <= now);
  if (!current) {
    return (
      <ErrorLine
        error={
          error ?? "ما لقيناش أرقام النقاط — لازم يتشغّل ملف 20261130110000_points_control_panel.sql على قاعدة البيانات"
        }
      />
    );
  }
  const base = draftOf(current);
  const older = versions.filter((v) => v.id !== current.id && v.effective_day.slice(0, 10) <= now);
  const isToday = current.effective_day.slice(0, 10) === now;

  const changed = (k: Key) => draft !== null && draft[k] !== base[k];
  const anyChange = draft !== null && KEYS.some(changed);
  const bad = draft !== null && KEYS.some((k) => !Number.isInteger(draft[k]) || Math.abs(draft[k]) > 100);

  return (
    <div className="space-y-4">
      <ErrorLine error={error ?? del.error} />

      <Card>
        <CardHeader
          title={draft ? "غيّر الأرقام" : "الشغالة توا"}
          hint={
            draft
              ? "تبدا من اليوم. الرقم بالسالب ينقص نقاط."
              : current.effective_day.startsWith("2000")
                ? "الأرقام الأولى"
                : `من ${dayLabel(current.effective_day)}${current.created_by_name ? ` · ${current.created_by_name}` : ""}`
          }
          extra={
            canManage && !draft ? (
              <div className="flex items-center gap-2">
                {isToday && !current.effective_day.startsWith("2000") && (
                  <button
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-red-600 hover:bg-red-50"
                    onClick={() => del.mutate(current.id)}
                  >
                    <RotateCcw size={13} /> رجّع اللي قبلها
                  </button>
                )}
                <Button
                  size="sm"
                  onClick={() => {
                    setDraft(base);
                    setNote("");
                    save.reset();
                  }}
                >
                  <Settings2 className="ml-1 h-4 w-4" /> غيّر الأرقام
                </Button>
              </div>
            ) : (
              <Pill tone="green">شغالة</Pill>
            )
          }
        />
        {current.note && !draft && <p className="px-4 pb-2 text-xs text-gray-500">{`ملاحظة: ${current.note}`}</p>}

        {GROUPS.map((g) => (
          <div key={g.title} className="border-t border-gray-100">
            <div className="bg-gray-50/70 px-4 py-2">
              <p className="text-xs font-semibold text-gray-800">{g.title}</p>
              <p className="text-[11px] text-gray-500">{g.hint}</p>
            </div>
            <dl className="divide-y divide-gray-100">
              {g.lines.map((l) => (
                <div
                  key={l.key}
                  className={`flex items-center justify-between gap-4 px-4 py-2.5 text-sm ${changed(l.key) ? "bg-amber-50" : ""}`}
                >
                  <dt className="text-gray-700">{l.label}</dt>
                  <dd className="flex items-center gap-2">
                    {draft ? (
                      <>
                        {changed(l.key) && (
                          <span className="text-xs text-amber-700">{`(كانت ${show(l.key, base[l.key], l.unit)})`}</span>
                        )}
                        <input
                          type="number"
                          step={1}
                          min={l.key === "weekly_target" ? 0 : -100}
                          max={l.key === "weekly_target" ? 60 : 100}
                          value={Number.isNaN(draft[l.key]) ? "" : draft[l.key]}
                          onChange={(e) => setDraft({ ...draft, [l.key]: e.target.value === "" ? NaN : Number(e.target.value) })}
                          className="w-20 rounded border px-2 py-1 text-center text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-primary"
                        />
                        <span className="w-10 text-xs text-gray-500">{l.unit}</span>
                      </>
                    ) : (
                      <span
                        className={`font-semibold ${base[l.key] < 0 ? "text-red-600" : base[l.key] > 0 && l.key !== "weekly_target" ? "text-green-700" : "text-gray-900"}`}
                      >
                        {show(l.key, base[l.key], l.unit)}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}

        {draft && (
          <div className="space-y-3 border-t border-gray-100 px-4 py-3">
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="ملاحظة (اختياري): ليش غيّرت"
              className="w-full rounded border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
            />
            {bad && <p className="text-xs text-red-600">كل رقم لازم يكون عدد صحيح بين −100 و100 (المطلوب في الأسبوع من 0 لين 60).</p>}
            <ErrorLine error={save.error} />
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                loading={save.isPending}
                disabled={!anyChange || bad}
                onClick={() => save.mutate({ points: draft, note }, { onSuccess: () => setDraft(null) })}
              >
                احفظ — تبدا من اليوم
              </Button>
              <Button size="sm" variant="muted" onClick={() => setDraft(null)}>
                إلغاء
              </Button>
            </div>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="كيف يطلع التقييم" />
        <div className="space-y-1 px-4 py-3 text-xs leading-6 text-gray-600">
          <p>النقاط اللي جابها = التسجيل + التكميل + العمال + نقاط الأدمن بيده.</p>
          <p>
            الممكن = المطلوب من التسجيل × نقطة المهمة + نقاط «في وقتها» × المهام المحسوبة + نقاط «سجّل العمال» × أيام الفحص.
          </p>
          <p>التقييم من 5 = 5 × اللي جابه ÷ الممكن.</p>
        </div>
      </Card>

      {older.length > 0 && (
        <Card>
          <button className="flex w-full items-center justify-between px-4 py-3 text-sm" onClick={() => setShowOld((s) => !s)}>
            <span className="flex items-center gap-2 font-semibold text-gray-700">
              <History className="h-4 w-4" /> {`الأرقام القديمة (${older.length})`}
            </span>
            <span className="text-xs text-blue-600">{showOld ? "خبّي" : "وري"}</span>
          </button>
          {showOld && (
            <ul className="divide-y divide-gray-100 border-t border-gray-100">
              {older.map((v) => {
                const d = draftOf(v);
                return (
                  <li key={v.id} className="px-4 py-2.5 text-xs text-gray-600">
                    <span className="font-semibold text-gray-800">
                      {v.effective_day.startsWith("2000") ? "الأولى" : `من ${dayLabel(v.effective_day)}`}
                    </span>
                    {` — مهمة ${d.reg_task} · ${d.weekly_target} في الأسبوع · في وقتها ${d.done_on_time} · متأخر ${d.done_late} · فات ${d.overdue_open} · عمال ${d.workers_day}/${d.workers_missed}`}
                    {v.created_by_name ? ` · ${v.created_by_name} ${dateAr(v.created_at)}` : ""}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
