import { Award, ChevronLeft } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Avatar,
  Empty,
  ErrorLine,
  FilterBar,
  Kpi,
  KpiRow,
  Loading,
  MonthPicker,
  PageShell,
  Pill,
  RatingBadge,
  SearchBox,
  selectCls,
} from "../../components/performance/PerfUi";
import { matches, monthKey, money, useEngineers, type EngineerPoints } from "../../hooks/performance/usePerformance";

// =====================================================================
// المهندسين — who is doing well this month, who needs a word.
// Numbers on top, search + sort + "needs attention", one card per
// engineer: rating, points bar, what pulled him down, the admin's hand.
// =====================================================================

type Sort = "rating_desc" | "rating_asc" | "name" | "money";
type Show = "all" | "low" | "money";

const PointsBar = ({ e }: { e: EngineerPoints }) => {
  const pct = e.possible > 0 ? Math.max(0, Math.min(100, e.percent ?? 0)) : 0;
  const color = pct >= 85 ? "bg-green-500" : pct >= 65 ? "bg-amber-500" : "bg-red-500";
  return (
    <div className="w-40">
      <div className="h-1.5 overflow-hidden rounded-full bg-gray-100">
        <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-[11px] text-gray-500">{e.possible > 0 ? `${e.earned} من ${e.possible} نقطة` : "ما فيش نقاط محسوبة"}</p>
    </div>
  );
};

export default function EngineersPage() {
  const [back, setBack] = useState(0);
  const month = monthKey(back);
  const { data, isLoading, error } = useEngineers(month);
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("rating_desc");
  const [show, setShow] = useState<Show>("all");

  const all = data ?? [];
  const list = useMemo(() => {
    const rows = all.filter(
      (e) =>
        matches(q, e.name) &&
        (show === "all" || (show === "low" && Number(e.rating) < 3.3) || (show === "money" && e.money_due > 0)),
    );
    return [...rows].sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name, "ar")
        : sort === "money"
          ? b.money_due - a.money_due
          : sort === "rating_asc"
            ? a.rating - b.rating
            : b.rating - a.rating,
    );
  }, [all, q, sort, show]);

  const avg = all.length ? all.reduce((s, e) => s + Number(e.rating), 0) / all.length : 0;
  const low = all.filter((e) => Number(e.rating) < 3.3).length;
  const due = all.reduce((s, e) => s + Number(e.money_due), 0);

  return (
    <PageShell
      title="المهندسين"
      subtitle="التقييم من 5 يطلع من النقاط. اضغط على أي مهندس تشوف مهامه وتعدل نقاطه ولا تخصم عليه."
      actions={<MonthPicker back={back} setBack={setBack} />}
    >
      <ErrorLine error={error} />
      <KpiRow>
        <Kpi label="مهندسين محسوبين" value={all.length} />
        <Kpi label="متوسط التقييم" value={all.length ? avg.toFixed(1) : "—"} tone="amber" />
        <Kpi label="تقييمهم ضعيف (تحت 3.3)" value={low} tone={low > 0 ? "red" : "gray"} />
        <Kpi label="خصومات مستحقة" value={money(due)} tone={due > 0 ? "red" : "gray"} />
      </KpiRow>

      <FilterBar>
        <SearchBox value={q} onChange={setQ} placeholder="ابحث باسم المهندس" />
        <select className={selectCls} value={show} onChange={(e) => setShow(e.target.value as Show)}>
          <option value="all">الكل</option>
          <option value="low">تقييمهم ضعيف بس</option>
          <option value="money">عليهم خصم مستحق</option>
        </select>
        <select className={selectCls} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="rating_desc">الأحسن تقييم أول</option>
          <option value="rating_asc">الأضعف تقييم أول</option>
          <option value="name">بالاسم</option>
          <option value="money">الخصومات الأكثر أول</option>
        </select>
      </FilterBar>

      {isLoading ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty
          icon={Award}
          title={all.length === 0 ? "ما فيش مهندسين عندهم نقاط في الشهر هذا" : "ما فيش نتايج"}
          hint={all.length === 0 ? "المهندس يظهر هنا لما تكون عليه مهام تبدا ولا تنتهي في الشهر" : "جرب بحث ثاني ولا شيل الفلتر"}
        />
      ) : (
        <div className="space-y-2">
          {list.map((e, i) => (
            <button
              key={e.user_id}
              onClick={() => navigate(`/performance/engineers/${e.user_id}?back=${back}`)}
              className="flex w-full items-center gap-4 rounded-xl border border-gray-200 bg-white px-4 py-3 text-right transition hover:border-blue-300 hover:shadow-sm"
            >
              <span className="w-5 text-xs text-gray-400">{sort === "rating_desc" ? i + 1 : ""}</span>
              <Avatar name={e.name} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-gray-900">{e.name}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {/* 2026-11-28: registered (of the 6-a-week target) and finished on time */}
                  <Pill tone={(e.registered ?? 0) >= (e.registered_target ?? 0) ? "green" : "amber"}>
                    {`سجّل ${e.registered ?? 0} من ${e.registered_target ?? 0}`}
                  </Pill>
                  {(e.bonus_tasks ?? 0) > 0 && <Pill tone="green">{`+${e.bonus_tasks} زيادة`}</Pill>}
                  {(e.on_time ?? 0) > 0 && <Pill tone="green">{`في وقتها ${e.on_time}`}</Pill>}
                  {(e.late_done ?? 0) > 0 && <Pill tone="red">{`كمّل متأخر ${e.late_done}`}</Pill>}
                  {(e.overdue_open ?? 0) > 0 && <Pill tone="red">{`فات وقتها ${e.overdue_open}`}</Pill>}
                  {(e.workers_missed_days ?? 0) > 0 && <Pill tone="red">{`ما سجّل العمال ${e.workers_missed_days} يوم`}</Pill>}
                  {(e.workers_days ?? 0) > 0 && <Pill tone="green">{`سجّل العمال ${e.workers_days} يوم`}</Pill>}
                  {e.adjust_points !== 0 && (
                    <Pill tone={e.adjust_points > 0 ? "green" : "red"}>
                      {`الإدارة ${e.adjust_points > 0 ? "+" : ""}${e.adjust_points}`}
                    </Pill>
                  )}
                  {e.money_due > 0 && <Pill tone="red">{`خصم ${money(e.money_due)}`}</Pill>}
                </div>
              </div>
              <PointsBar e={e} />
              {e.possible > 0 ? <RatingBadge value={Number(e.rating)} /> : <Pill>ما عليهش تقييم</Pill>}
              <ChevronLeft className="h-4 w-4 text-gray-400" />
            </button>
          ))}
        </div>
      )}
    </PageShell>
  );
}
