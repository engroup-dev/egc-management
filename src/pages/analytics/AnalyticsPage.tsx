import { BarChart3, ChevronLeft } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Card,
  CardHeader,
  Empty,
  ErrorLine,
  Kpi,
  KpiRow,
  Loading,
  MonthPicker,
  PageShell,
  Pill,
  SegTabs,
  ratingTone,
} from "../../components/performance/PerfUi";
import { useAnalyticsOverview, type AnalyticsOverview } from "../../hooks/analytics/useAnalyticsData";
import { dateAr, monthKey, money } from "../../hooks/performance/usePerformance";

// =====================================================================
// التحليلات ومؤشرات الأداء — rebuilt 2026-11-29 on real numbers only
// =====================================================================
// One database function (public.analytics_overview) computes the page.
// Nothing estimated: what the app has no data for (devices, trade
// shortages, budgets) is not shown. Five tabs: overview, projects,
// engineers, contractors, money. The month changes the engineers'
// points, the missed workers days, the penalties and "paid this month";
// the rest is as of today.
// =====================================================================

type Tab = "overview" | "projects" | "engineers" | "contractors" | "money";

const th = "px-3 py-2 text-right text-xs font-medium text-gray-500";
const td = "px-3 py-2.5 text-sm text-gray-800";

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead className="border-b border-gray-100 bg-gray-50">
          <tr>
            {head.map((h) => (
              <th key={h} className={th}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">{children}</tbody>
      </table>
    </div>
  );
}

function Bar({ value, tone = "bg-primary" }: { value: number; tone?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-gray-100">
        <div className={`h-full ${tone}`} style={{ width: `${v}%` }} />
      </div>
      <span className="text-xs font-semibold text-gray-700">{v}%</span>
    </div>
  );
}

const daysSince = (iso: string | null, today: string) =>
  iso ? Math.round((new Date(today).getTime() - new Date(iso).getTime()) / 86400000) : null;

function WorkersChart({ rows }: { rows: AnalyticsOverview["field"]["workers_by_day"] }) {
  const max = Math.max(1, ...rows.map((r) => r.workers));
  return (
    <div className="flex h-44 items-end gap-1.5 px-4 pb-2 pt-4">
      {rows.map((r) => {
        const d = new Date(r.day);
        const friday = d.getDay() === 5;
        return (
          <div key={r.day} className="flex flex-1 flex-col items-center gap-1" title={`${dateAr(r.day)}: ${r.workers} عامل`}>
            <span className="text-[10px] text-gray-500">{r.workers || ""}</span>
            <div
              className={`w-full rounded-t ${friday ? "bg-gray-200" : "bg-amber-400"}`}
              style={{ height: `${Math.max(2, (r.workers / max) * 110)}px` }}
            />
            <span className="text-[10px] text-gray-400">{`${d.getDate()}/${d.getMonth() + 1}`}</span>
          </div>
        );
      })}
    </div>
  );
}

export default function AnalyticsPage() {
  const [back, setBack] = useState(0);
  const month = monthKey(back);
  const { data, isLoading, error } = useAnalyticsOverview(month);
  const [tab, setTab] = useState<Tab>("overview");

  const sums = useMemo(() => {
    if (!data) return null;
    const p = data.projects;
    const e = data.engineers;
    const rated = e.filter(
      (x) => x.rating != null && (x.registered_target > 0 || x.on_time + x.late_done + x.overdue_open > 0),
    );
    return {
      projects: p.length,
      lateTasks: p.reduce((s, x) => s + x.late_start + x.overdue, 0),
      noWorkersToday: p.filter((x) => x.workers_today === 0).length,
      workersToday: p.reduce((s, x) => s + x.workers_today, 0),
      avgRating: rated.length ? rated.reduce((s, x) => s + Number(x.rating), 0) / rated.length : null,
      lowEngineers: rated.filter((x) => Number(x.rating) < 3.3).length,
      missedDays: e.reduce((s, x) => s + x.missed_days, 0),
      lateItems: data.contractors.reduce((s, x) => s + x.late_items, 0),
    };
  }, [data]);

  const lateProjects = data ? data.projects.filter((p) => p.late_start + p.overdue > 0) : [];
  const needWord = data
    ? data.engineers
        .filter((e) => (e.rating != null && Number(e.rating) < 3.3) || e.missed_days > 0)
        .sort((a, b) => b.missed_days - a.missed_days || Number(a.rating ?? 0) - Number(b.rating ?? 0))
    : [];

  return (
    <PageShell
      title="التحليلات ومؤشرات الأداء"
      subtitle="أرقام حقيقية من الشغل: الإنجاز من المهام، النقاط، العمال، والفلوس. الشهر يبدّل النقاط والغرامات والمدفوع هالشهر، والباقي على اليوم."
      actions={<MonthPicker back={back} setBack={setBack} />}
    >
      <ErrorLine error={error} />
      {isLoading ? (
        <Loading />
      ) : !data || !sums ? (
        <Empty icon={BarChart3} title="ما فيش بيانات" />
      ) : (
        <>
          <SegTabs<Tab>
            value={tab}
            onChange={setTab}
            tabs={[
              { id: "overview", label: "نظرة عامة" },
              { id: "projects", label: "المشاريع", count: data.projects.length },
              { id: "engineers", label: "المهندسين", count: data.engineers.length },
              { id: "contractors", label: "المقاولين", count: data.contractors.length },
              { id: "money", label: "الفلوس" },
            ]}
          />

          {tab === "overview" && (
            <div className="space-y-4">
              <KpiRow>
                <Kpi label="مشاريع شغّالة" value={sums.projects} hint="نشطة ولا موقوفة مؤقتاً" />
                <Kpi
                  label="مهام متأخرة"
                  value={sums.lateTasks}
                  tone={sums.lateTasks > 0 ? "red" : "gray"}
                  hint="ما بدتش في وقتها ولا فات تسليمها"
                />
                <Kpi label="عمال في المواقع اليوم" value={sums.workersToday} tone="amber" />
                <Kpi
                  label="مشاريع بلا عمال اليوم"
                  value={sums.noWorkersToday}
                  tone={sums.noWorkersToday > 0 ? "amber" : "gray"}
                />
              </KpiRow>
              <KpiRow>
                <Kpi
                  label="متوسط تقييم المهندسين"
                  value={sums.avgRating == null ? "—" : sums.avgRating.toFixed(1)}
                  tone={sums.avgRating == null ? "gray" : ratingTone(sums.avgRating)}
                />
                <Kpi label="تقييمهم ضعيف (تحت 3.3)" value={sums.lowEngineers} tone={sums.lowEngineers > 0 ? "red" : "gray"} />
                <Kpi
                  label="أيام ما تسجّلش فيها العمال"
                  value={sums.missedDays}
                  tone={sums.missedDays > 0 ? "red" : "gray"}
                  hint="فحص الساعة 5، هالشهر"
                />
                <Kpi label="بنود مقاولين متأخرة" value={sums.lateItems} tone={sums.lateItems > 0 ? "red" : "gray"} />
              </KpiRow>

              <Card>
                <CardHeader title="العمال في المواقع — آخر 14 يوم" hint="مجموع العمال اللي سجّلهم المهندسين كل يوم. الجمعة بالرمادي." />
                <WorkersChart rows={data.field.workers_by_day} />
              </Card>

              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader title="مشاريع تحتاج متابعة" hint="أكثر مهام متأخرة أول" />
                  {lateProjects.length === 0 ? (
                    <p className="px-4 py-6 text-center text-sm text-gray-500">ما فيش مشاريع فيها مهام متأخرة</p>
                  ) : (
                    <ul className="divide-y divide-gray-100">
                      {lateProjects.slice(0, 6).map((p) => (
                        <li key={p.id}>
                          <Link to={`/projects/${p.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50">
                            <span className="min-w-0 flex-1 truncate text-sm font-medium text-gray-900">{p.name}</span>
                            <Pill tone="red">{p.late_start + p.overdue} متأخرة</Pill>
                            <Bar value={p.progress} />
                            <ChevronLeft size={14} className="text-gray-400" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
                <Card>
                  <CardHeader title="مهندسين يحتاجوا كلمة" hint="تقييم تحت 3.3 ولا فاتهم تسجيل العمال" />
                  {needWord.length === 0 ? (
                    <p className="px-4 py-6 text-center text-sm text-gray-500">كلهم ماشيين مزيان</p>
                  ) : (
                    <ul className="divide-y divide-gray-100">
                      {needWord.slice(0, 6).map((e) => (
                        <li key={e.user_id}>
                          <Link
                            to={`/performance/engineers/${e.user_id}`}
                            className="flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50"
                          >
                            <span className="min-w-0 flex-1 truncate text-sm font-medium text-gray-900">{e.name}</span>
                            {e.missed_days > 0 && <Pill tone="red">ما سجّلش العمال {e.missed_days} يوم</Pill>}
                            {e.rating != null && <Pill tone={ratingTone(Number(e.rating))}>{Number(e.rating).toFixed(1)}</Pill>}
                            <ChevronLeft size={14} className="text-gray-400" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>

              <KpiRow>
                <Kpi label="الباقي للمقاولين" value={money(data.money.remaining)} hint="الاتفاقيات ناقص المدفوع عليها" />
                <Kpi label="مدفوع هالشهر" value={money(data.money.paid_month)} tone="green" />
                <Kpi label="طلبات مواد هالشهر" value={data.field.orders_month} />
                <Kpi
                  label="طلبات تستنى أسعار ولا مراجعة"
                  value={data.field.orders_waiting}
                  tone={data.field.orders_waiting > 0 ? "amber" : "gray"}
                />
              </KpiRow>
            </div>
          )}

          {tab === "projects" && (
            <Card>
              <CardHeader
                title="المشاريع الشغّالة"
                hint="الإنجاز = المهام المنجزة من كل المهام (نفس اللي في مشاريعي). الأكثر تأخير أول."
              />
              {data.projects.length === 0 ? (
                <Empty title="ما فيش مشاريع شغّالة" />
              ) : (
                <Table head={["المشروع", "الإنجاز", "المهام", "متأخرة", "العمال اليوم", "الاتفاقيات", "المدفوع", "غرامات تستنى", "التسليم"]}>
                  {data.projects.map((p) => {
                    const since = daysSince(p.last_workers_day, data.today);
                    return (
                      <tr key={p.id} className="hover:bg-gray-50">
                        <td className={td}>
                          <Link to={`/projects/${p.id}`} className="font-medium text-gray-900 hover:underline">
                            {p.name}
                          </Link>
                          {p.status === "paused" && (
                            <span className="mr-2">
                              <Pill tone="amber">موقوف</Pill>
                            </span>
                          )}
                        </td>
                        <td className={td}>
                          <Bar value={p.progress} />
                        </td>
                        <td className={td}>{`${p.tasks_done} من ${p.tasks_total}`}</td>
                        <td className={td}>
                          {p.late_start + p.overdue > 0 ? (
                            <span className="font-semibold text-red-600">{p.late_start + p.overdue}</span>
                          ) : (
                            <span className="text-gray-400">0</span>
                          )}
                        </td>
                        <td className={td}>
                          {p.workers_today > 0 ? (
                            p.workers_today
                          ) : (
                            <span className="text-xs text-amber-700">
                              {since == null ? "ما تسجّلوش أبداً" : since === 0 ? "0" : `آخر مرة قبل ${since} يوم`}
                            </span>
                          )}
                        </td>
                        <td className={td}>{money(p.agreements)}</td>
                        <td className={td}>{money(p.paid)}</td>
                        <td className={td}>{p.penalties_waiting > 0 ? money(p.penalties_waiting) : "—"}</td>
                        <td className={td}>{dateAr(p.due_date)}</td>
                      </tr>
                    );
                  })}
                </Table>
              )}
            </Card>
          )}

          {tab === "engineers" && (
            <Card>
              <CardHeader
                title="المهندسين"
                hint="التقييم من النقاط: تسجيل المهام (6 في الأسبوع) وتكميلها في وقتها. اضغط على أي واحد تشوف التفاصيل."
              />
              {data.engineers.length === 0 ? (
                <Empty title="ما فيش مهندسين في فرق المشاريع" />
              ) : (
                <Table head={["المهندس", "التقييم", "سجّل مهام", "في وقتها", "متأخر", "فات وقتها", "ما سجّلش العمال", "مشاريع"]}>
                  {data.engineers.map((e) => (
                    <tr key={e.user_id} className="hover:bg-gray-50">
                      <td className={td}>
                        <Link to={`/performance/engineers/${e.user_id}`} className="font-medium text-gray-900 hover:underline">
                          {e.name}
                        </Link>
                      </td>
                      <td className={td}>
                        {e.rating == null ? "—" : <Pill tone={ratingTone(Number(e.rating))}>{Number(e.rating).toFixed(1)}</Pill>}
                      </td>
                      <td className={td}>
                        <span className={e.registered < e.registered_target ? "font-semibold text-red-600" : ""}>
                          {`${e.registered} من ${e.registered_target}`}
                        </span>
                      </td>
                      <td className={td}>{e.on_time}</td>
                      <td className={td}>{e.late_done}</td>
                      <td className={td}>
                        {e.overdue_open > 0 ? <span className="font-semibold text-red-600">{e.overdue_open}</span> : 0}
                      </td>
                      <td className={td}>
                        {e.missed_days > 0 ? <span className="font-semibold text-red-600">{e.missed_days} يوم</span> : "—"}
                      </td>
                      <td className={td}>{e.projects}</td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
          )}

          {tab === "contractors" && (
            <Card>
              <CardHeader
                title="المقاولين في المشاريع الشغّالة"
                hint="البنود المفتوحة = ما خلصتش وما تدفعتش. المتأخرة = فات تاريخها. الأكثر تأخير أول."
              />
              {data.contractors.length === 0 ? (
                <Empty title="ما فيش مقاولين عندهم اتفاقيات في مشاريع شغّالة" />
              ) : (
                <Table head={["المقاول", "الحرفة", "مشاريع", "بنود مفتوحة", "متأخرة", "غرامات هالشهر"]}>
                  {data.contractors.map((c) => (
                    <tr key={c.id} className="hover:bg-gray-50">
                      <td className={`${td} font-medium text-gray-900`}>{c.name}</td>
                      <td className={td}>{c.trade ?? "—"}</td>
                      <td className={td}>{c.projects}</td>
                      <td className={td}>{c.open_items}</td>
                      <td className={td}>
                        {c.late_items > 0 ? <span className="font-semibold text-red-600">{c.late_items}</span> : 0}
                      </td>
                      <td className={td}>{c.penalties_month > 0 ? money(c.penalties_month) : "—"}</td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
          )}

          {tab === "money" && (
            <div className="space-y-4">
              <KpiRow>
                <Kpi label="إجمالي الاتفاقيات" value={money(data.money.agreements)} />
                <Kpi label="مدفوع عليها" value={money(data.money.paid)} tone="green" hint="قبل الاتفاقية + دفعاتها المعتمدة" />
                <Kpi label="الباقي" value={money(data.money.remaining)} tone="amber" />
                <Kpi label="مدفوع هالشهر" value={money(data.money.paid_month)} tone="green" hint="كل الدفعات المعتمدة" />
              </KpiRow>
              <KpiRow>
                <Kpi label="غرامات انخصمت" value={money(data.money.penalties_deducted)} />
                <Kpi
                  label="غرامات تستنى الخصم"
                  value={money(data.money.penalties_waiting)}
                  tone={data.money.penalties_waiting > 0 ? "amber" : "gray"}
                  hint="معتمدة، تنخصم من الدفعة الجاية"
                />
                <Kpi
                  label="غرامات تستنى مراجعة"
                  value={data.money.penalties_pending_review}
                  tone={data.money.penalties_pending_review > 0 ? "amber" : "gray"}
                />
                <Kpi
                  label="نسبة المدفوع"
                  value={data.money.agreements > 0 ? `${Math.round((100 * data.money.paid) / data.money.agreements)}%` : "—"}
                />
              </KpiRow>
              <Card>
                <CardHeader title="حسب المشروع" hint="الأكثر باقي أول" />
                <Table head={["المشروع", "الاتفاقيات", "المدفوع", "الباقي", "غرامات تستنى"]}>
                  {[...data.projects]
                    .filter((p) => p.agreements > 0)
                    .sort((a, b) => b.agreements - b.paid - (a.agreements - a.paid))
                    .map((p) => (
                      <tr key={p.id} className="hover:bg-gray-50">
                        <td className={td}>
                          <Link to={`/projects/${p.id}`} className="font-medium text-gray-900 hover:underline">
                            {p.name}
                          </Link>
                        </td>
                        <td className={td}>{money(p.agreements)}</td>
                        <td className={td}>{money(p.paid)}</td>
                        <td className={td}>{money(Math.max(0, p.agreements - p.paid))}</td>
                        <td className={td}>{p.penalties_waiting > 0 ? money(p.penalties_waiting) : "—"}</td>
                      </tr>
                    ))}
                </Table>
              </Card>
            </div>
          )}
        </>
      )}
    </PageShell>
  );
}
