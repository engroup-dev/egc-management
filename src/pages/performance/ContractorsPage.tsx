import { ChevronLeft, HardHat } from "lucide-react";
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
  PageShell,
  Pill,
  SearchBox,
  selectCls,
} from "../../components/performance/PerfUi";
import { dateAr, matches, money, useContractors } from "../../hooks/performance/usePerformance";

// =====================================================================
// المقاولين — penalties across every project. Numbers on top, search,
// "عليهم غرامات" filter, one card per contractor.
// =====================================================================

type Show = "all" | "due" | "any";
type Sort = "due" | "name" | "count";

export default function ContractorsPage() {
  const { data, isLoading, error } = useContractors();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [sort, setSort] = useState<Sort>("due");

  const all = data ?? [];
  const list = useMemo(() => {
    const rows = all.filter(
      (c) => matches(q, c.name) && (show === "all" || (show === "due" && c.due > 0) || (show === "any" && c.count > 0)),
    );
    return [...rows].sort((a, b) =>
      sort === "name" ? a.name.localeCompare(b.name, "ar") : sort === "count" ? b.count - a.count : b.due - a.due,
    );
  }, [all, q, show, sort]);

  const due = all.reduce((s, c) => s + Number(c.due), 0);
  const taken = all.reduce((s, c) => s + Number(c.deducted), 0);
  const withDue = all.filter((c) => c.due > 0).length;

  return (
    <PageShell title="المقاولين" subtitle="الغرامات في كل المشاريع. كل غرامة تنخصم من دفعات مشروعها. اضغط على مقاول تشوف غراماته وتزيد ولا تلغي.">
      <ErrorLine error={error} />
      <KpiRow>
        <Kpi label="مقاولين" value={all.length} />
        <Kpi label="عليهم غرامات مستحقة" value={withDue} tone={withDue > 0 ? "amber" : "gray"} />
        <Kpi label="غرامات مستحقة" value={money(due)} tone={due > 0 ? "red" : "gray"} hint="ما انخصمتش لين توا" />
        <Kpi label="انخصمت" value={money(taken)} tone="green" />
      </KpiRow>

      <FilterBar>
        <SearchBox value={q} onChange={setQ} placeholder="ابحث باسم المقاول" />
        <select className={selectCls} value={show} onChange={(e) => setShow(e.target.value as Show)}>
          <option value="all">الكل</option>
          <option value="due">عليهم غرامة مستحقة</option>
          <option value="any">عندهم أي غرامة</option>
        </select>
        <select className={selectCls} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="due">المستحق الأكثر أول</option>
          <option value="count">عدد الغرامات</option>
          <option value="name">بالاسم</option>
        </select>
      </FilterBar>

      {isLoading ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty icon={HardHat} title={all.length === 0 ? "ما فيش مقاولين عندهم اتفاقيات" : "ما فيش نتايج"} />
      ) : (
        <div className="space-y-2">
          {list.map((c) => (
            <button
              key={c.id}
              onClick={() => navigate(`/performance/contractors/${c.id}`)}
              className="flex w-full items-center gap-4 rounded-xl border border-gray-200 bg-white px-4 py-3 text-right transition hover:border-blue-300 hover:shadow-sm"
            >
              <Avatar name={c.name} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-gray-900">{c.name}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  <Pill>{`${c.agreements} اتفاقية`}</Pill>
                  {c.count > 0 ? <Pill tone="amber">{`${c.count} غرامة`}</Pill> : <Pill tone="green">ما عليه غرامات</Pill>}
                  {c.cancelled > 0 && <Pill>{`${c.cancelled} ملغية`}</Pill>}
                  {c.last_at && <Pill>{`آخر غرامة ${dateAr(c.last_at)}`}</Pill>}
                </div>
              </div>
              <div className="text-left">
                <p className={`text-lg font-bold ${c.due > 0 ? "text-red-600" : "text-gray-300"}`}>{c.due > 0 ? money(c.due) : "—"}</p>
                <p className="text-[11px] text-gray-500">مستحقة</p>
              </div>
              <ChevronLeft className="h-4 w-4 text-gray-400" />
            </button>
          ))}
        </div>
      )}
    </PageShell>
  );
}
