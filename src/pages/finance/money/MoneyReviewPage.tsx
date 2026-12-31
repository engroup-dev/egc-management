import { AlertTriangle, Check, Printer, Receipt, Undo2, X } from "lucide-react";
import { useEffect, useState } from "react";
import Button from "../../../components/ui/Button";
import Dialog from "../../../components/ui/Dialog";
import PrintDepositButton from "../../../components/PrintDepositButton";
import { SearchableSelectField } from "../../../components/ui/inputs/SearchableSelectField";
import { DuplicateDialog } from "../../../components/finance/money/DuplicateDialog";
import { MoneyReceipts } from "../../../components/finance/money/MoneyReceipts";
import { MoneyStatusPill } from "../../../components/finance/money/MoneyStatusPill";
import {
  Card,
  Empty,
  ErrorLine,
  Field,
  FilterBar,
  Loading,
  PageShell,
  ReasonDialog,
  SearchBox,
  SegTabs,
  inputCls,
  selectCls,
} from "../../../components/performance/PerfUi";
import { useAuth } from "../../../hooks/useAuth";
import { libyaToday } from "../../../hooks/finance/clientAppHelpers";
import { cleanMoneyText } from "../../../hooks/finance/moneyHelpers";
import { ApiError } from "../../../lib/apiClient";
import {
  MONEY_STATUS,
  useMoneyFileUrls,
  useMoneyProjects,
  type MoneyCurrency,
  type MoneyKind,
  type MoneyMovement,
  type MoneyStatus,
} from "../../../hooks/finance/useMoney";
import {
  REVIEW_PAGE,
  findDuplicates,
  useBulkDuplicates,
  useMoneyAction,
  useMoneyBulkAccept,
  useMoneyCheck,
  useMoneyMovement,
  useMoneyReview,
  useMoneyReviewEdit,
  useMoneyTotals,
  type MoneyDifference,
  type MoneyHistoryEvent,
  type MoneyMovementDetail,
  type MoneyReviewFilters,
} from "../../../hooks/finance/useMoneyReview";
import {
  CURRENCY_LABEL,
  KIND_LABEL,
  UNKNOWN_PROJECT,
  bulkSkipReason,
  formatAmount,
  formatWhen,
  isPdf,
  missingImages,
  openingState,
  normalizeSearch,
  readState,
  stillTicked,
  sumByCurrency,
  type MoneyActionName,
} from "../../../hooks/finance/moneyReviewHelpers";
import { printMovement } from "./printMovement";

// «مراجعة الحركات المالية» — every recorded entry, on the layout of
// «المشتريات»: the list on one side, the entry and its history on the other.

const NO_FILTERS: MoneyReviewFilters = {
  status: "pending",
  kind: "",
  currency: "",
  project_id: "",
  created_by: "",
  from: "",
  to: "",
  search: "",
  offset: 0,
};

const TABS: { id: MoneyStatus | "all"; label: string }[] = [
  ...(["pending", "returned", "accepted", "declined"] as const).map((id) => ({
    id,
    label: MONEY_STATUS[id].label,
  })),
  { id: "all", label: "الكل" },
];

const money = (amount: number, currency: MoneyCurrency) =>
  `${formatAmount(amount)} ${CURRENCY_LABEL[currency]}`;

export default function MoneyReviewPage() {
  const { user } = useAuth();
  const [filters, setFilters] = useState(NO_FILTERS);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // the version each entry had when ticked: a changed entry loses its tick
  const [ticked, setTicked] = useState<Record<string, number>>({});
  const [bulk, setBulk] = useState<MoneyMovement[] | null>(null);
  // counts the times the open entry was opened afresh
  const [opening, setOpening] = useState(0);

  const list = useMoneyReview(filters);
  const projects = useMoneyProjects();
  const rows = list.data?.rows ?? [];
  const total = list.data?.total ?? 0;
  // only what is still on screen, unchanged: nothing is accepted unseen
  const tickedRows = stillTicked(rows, ticked);

  // another filter is another list: nothing stays picked unseen
  const filter = (patch: Partial<MoneyReviewFilters>) => {
    setFilters((f) => ({ ...f, offset: 0, ...patch }));
    setSelectedId(null);
    setTicked({});
  };

  useEffect(() => {
    const next = normalizeSearch(search).slice(0, 200);
    if (next === filters.search) return;
    const t = setTimeout(() => filter({ search: next }), 300);
    return () => clearTimeout(t);
  }, [search, filters.search]);

  // The first entry opens by itself, then stays open: after an action it has
  // left the tab, and the next one must not slide under the cursor.
  const firstId = list.isPlaceholderData ? undefined : list.data?.rows[0]?.id;
  useEffect(() => {
    if (!selectedId && firstId) setSelectedId(firstId);
  }, [selectedId, firstId]);

  const toggle = (m: MoneyMovement) =>
    setTicked(({ [m.id]: was, ...rest }) =>
      was === m.version ? rest : { ...rest, [m.id]: m.version },
    );

  return (
    <PageShell title="مراجعة الحركات المالية">
      <Totals />
      <BookCheck onSelect={setSelectedId} />
      <SegTabs<MoneyStatus | "all">
        value={filters.status}
        onChange={(status) => filter({ status })}
        tabs={TABS}
      />
      <FilterBar>
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder="بحث بالمبلغ أو الاسم أو رقم الحوالة أو المشروع…"
        />
        <select
          className={selectCls}
          value={filters.kind}
          onChange={(e) => filter({ kind: e.target.value as MoneyKind | "" })}
        >
          <option value="">نقدي ومصرفي</option>
          <option value="cash">{KIND_LABEL.cash}</option>
          <option value="bank">{KIND_LABEL.bank}</option>
        </select>
        <select
          className={selectCls}
          value={filters.currency}
          onChange={(e) =>
            filter({ currency: e.target.value as MoneyCurrency | "" })
          }
        >
          <option value="">كل العملات</option>
          <option value="LYD">{CURRENCY_LABEL.LYD}</option>
          <option value="USD">{CURRENCY_LABEL.USD}</option>
        </select>
        <SearchableSelectField
          id="money-filter-project"
          hideLabel
          placeholder="كل المشاريع"
          value={filters.project_id}
          onChange={(project_id) => filter({ project_id })}
          options={[
            { value: "", label: "كل المشاريع" },
            ...(projects.data ?? []).map((p) => ({
              value: p.id,
              label: `${p.name} (${p.code})`,
            })),
          ]}
        />
        <select
          className={selectCls}
          value={filters.created_by}
          onChange={(e) => filter({ created_by: e.target.value })}
        >
          <option value="">كل الأشخاص</option>
          {list.data?.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm text-gray-600">
          من
          <input
            type="date"
            className={inputCls}
            value={filters.from}
            onChange={(e) => filter({ from: e.target.value })}
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-gray-600">
          إلى
          <input
            type="date"
            className={inputCls}
            value={filters.to}
            onChange={(e) => filter({ to: e.target.value })}
          />
        </label>
      </FilterBar>

      {tickedRows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="success" onClick={() => setBulk(tickedRows)}>
            <Check className="ml-1 h-4 w-4" />
            قبول المحدد ({tickedRows.length})
          </Button>
          <Button size="sm" variant="muted" onClick={() => setTicked({})}>
            إلغاء التحديد
          </Button>
        </div>
      )}

      <ErrorLine error={list.error} />
      {list.isLoading ? (
        <Loading />
      ) : rows.length === 0 && !selectedId ? (
        !list.error && <Empty icon={Receipt} title="لا توجد حركات" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="space-y-2">
            {rows.length === 0 && <Empty title="لا توجد حركات" />}
            {rows.map((m) => (
              <div key={m.id} className="flex items-center gap-2">
                {m.status === "pending" && (
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0"
                    aria-label="تحديد للقبول"
                    checked={ticked[m.id] === m.version}
                    disabled={list.isPlaceholderData}
                    onChange={() => toggle(m)}
                  />
                )}
                <MovementRow
                  m={m}
                  active={selectedId === m.id}
                  onClick={() => setSelectedId(m.id)}
                />
              </div>
            ))}
            {(total > REVIEW_PAGE || filters.offset > 0) && (
              <div className="flex items-center justify-between gap-2 text-sm text-gray-600">
                <Button
                  size="sm"
                  variant="muted"
                  disabled={filters.offset === 0}
                  onClick={() =>
                    filter({ offset: Math.max(filters.offset - REVIEW_PAGE, 0) })
                  }
                >
                  السابق
                </Button>
                <span>
                  {rows.length ? filters.offset + 1 : 0}–
                  {filters.offset + rows.length} من {total}
                </span>
                <Button
                  size="sm"
                  variant="muted"
                  disabled={filters.offset + REVIEW_PAGE >= total}
                  onClick={() => filter({ offset: filters.offset + REVIEW_PAGE })}
                >
                  التالي
                </Button>
              </div>
            )}
          </div>
          {selectedId && (
            <Detail key={`${selectedId}:${opening}`} id={selectedId} />
          )}
        </div>
      )}

      {bulk && (
        <BulkDialog
          entries={bulk}
          userId={user?.id ?? ""}
          onClose={(done) => {
            setBulk(null);
            if (!done) return;
            setTicked({});
            // their own accept is no surprise change to the open entry
            if (selectedId && done.includes(selectedId)) setOpening((n) => n + 1);
          }}
        />
      )}
    </PageShell>
  );
}

// ---------- totals and the book check ----------

/** Three totals, never added together. */
function Totals() {
  const totals = useMoneyTotals();
  return (
    <div className="space-y-1">
      <ErrorLine error={totals.error} />
      <div className="grid gap-3 sm:grid-cols-3">
        {totals.data?.map((t) => (
          <Card key={`${t.kind}-${t.currency}`} className="px-4 py-3">
            <p className="text-xs text-gray-600">
              {KIND_LABEL[t.kind]} {CURRENCY_LABEL[t.currency]}
            </p>
            <p className="mt-0.5 text-xl font-bold tabular-nums text-gray-900">
              دخل {formatAmount(t.total)}
            </p>
            <p className="text-sm tabular-nums text-amber-600">
              منه معلّق {formatAmount(t.on_hold)}
            </p>
          </Card>
        ))}
      </div>
      <p className="text-xs text-gray-500">
        أموال المشاريع المسجّلة منذ بداية النظام الجديد — ليست رصيد الخزينة
      </p>
    </div>
  );
}

const PROBLEM: Record<MoneyDifference["problem"], string> = {
  missing_income: "حركة مقبولة بلا إيراد",
  mismatch: "الإيراد لا يطابق الحركة",
  unreviewed_income: "إيراد سُجّل بلا مراجعة",
  payment_not_received: "حركة مقبولة ودفعة الزبون غير مستلمة",
  payment_received_early: "دفعة الزبون مستلمة والحركة غير مقبولة",
};

/** Silent when there are no differences, or the server has no check yet. */
function BookCheck({ onSelect }: { onSelect: (id: string) => void }) {
  const check = useMoneyCheck();
  const missing = check.error instanceof ApiError && check.error.status === 404;
  if (check.error && !missing)
    return <ErrorLine error={new Error("تعذّرت مطابقة الحركات مع الدفاتر")} />;
  if (!check.data?.length) return null;
  return (
    <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
      <p className="flex items-center gap-1 font-semibold">
        <AlertTriangle className="h-4 w-4" />
        فروقات بين الحركات والدفاتر ({check.data.length})
      </p>
      <ul className="max-h-32 overflow-y-auto">
        {check.data.map((d) => {
          const text = `${PROBLEM[d.problem] ?? d.problem} · ${money(d.amount, d.currency)} · ${KIND_LABEL[d.kind]} · ${d.project_name ?? UNKNOWN_PROJECT}`;
          const id = d.movement_id;
          return (
            <li key={`${d.problem}-${id ?? d.income_id}`}>
              {id ? (
                <button className="underline" onClick={() => onSelect(id)}>
                  {text}
                </button>
              ) : (
                text
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------- list ----------

function MovementRow({
  m,
  active,
  onClick,
}: {
  m: MoneyMovement;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`block min-w-0 flex-1 rounded-xl border bg-white px-4 py-3 text-right transition ${
        active
          ? "border-primary ring-1 ring-primary"
          : m.status === "pending"
            ? "border-amber-300 hover:border-amber-400"
            : "border-gray-200 hover:border-gray-300"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-semibold text-gray-900">
          {m.project?.name ?? UNKNOWN_PROJECT}
        </span>
        <span className="shrink-0 font-bold tabular-nums text-gray-900">
          {money(m.amount, m.currency)}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
        <MoneyStatusPill status={m.status} />
        <span>{KIND_LABEL[m.kind]}</span>
        <span className="truncate">· {m.party_name}</span>
        <span>· {m.created_by_name}</span>
        <span>· {m.date}</span>
      </div>
    </button>
  );
}

// ---------- detail ----------

type Reasoned = Exclude<MoneyActionName, "accept">;

const REASON_DIALOG: Record<Reasoned, { title: string; confirm: string }> = {
  return: { title: "إرجاع للتصحيح", confirm: "إرجاع" },
  decline: { title: "رفض الحركة", confirm: "رفض" },
  undo: { title: "إلغاء القبول", confirm: "إلغاء القبول" },
};

/** The reviewer's unsaved changes, and the entry they were typed over. */
interface Draft {
  base: MoneyMovement;
  project_id: string;
  date: string;
  description: string;
}

const draftOf = (base: MoneyMovement): Draft => ({
  base,
  project_id: base.project?.id ?? "",
  date: base.date,
  description: base.description ?? "",
});

const differs = (form: Draft, m: MoneyMovement) =>
  form.project_id !== (m.project?.id ?? "") ||
  form.date !== m.date ||
  form.description !== (m.description ?? "");

const isConflict = (e: unknown) => e instanceof ApiError && e.status === 409;

function Detail({ id }: { id: string }) {
  const { user } = useAuth();
  const entry = useMoneyMovement(id);
  const urls = useMoneyFileUrls(entry.data ?? null);
  const action = useMoneyAction();
  const edit = useMoneyReviewEdit();
  const [draft, setDraft] = useState<Draft | null>(null);
  // the entry as it was when the dialog opened
  const [asking, setAsking] = useState<{
    action: Reasoned;
    m: MoneyMovement;
  } | null>(null);
  const [checking, setChecking] = useState(false);
  // the entry as it was when «قبول» was pressed, and what looks like it
  const [duplicate, setDuplicate] = useState<{
    m: MoneyMovement;
    title: string;
  } | null>(null);
  // the version the reviewer has read: the first one shown for this opening
  const [read, setRead] = useState<number | null>(null);

  const m = entry.data;
  const opening = openingState({
    read,
    fetched: entry.isFetchedAfterMount,
    failed: entry.isError,
    fetching: entry.isFetching,
    offline: entry.fetchStatus === "paused",
  });
  if (opening === "fetched" && m) setRead(m.version);
  if (opening === "failed")
    return (
      <div className="space-y-2 lg:self-start">
        {/* Retries also pause in a hidden window, so "paused" isn't "offline". */}
        <ErrorLine
          error={
            entry.error ??
            new Error(navigator.onLine ? "تعذّر تحميل الحركة" : "لا يوجد اتصال بالإنترنت")
          }
        />
        <Button size="sm" variant="muted" onClick={() => void entry.refetch()}>
          إعادة المحاولة
        </Button>
      </div>
    );
  if (opening !== "open" || !m) return <Loading />;

  const own = m.created_by === user?.id;
  const editable = !own && m.status === "pending";
  // a draft that matches what it was typed over, or what is now saved (a lost
  // reply), is no change
  const dirty = !!draft && differs(draft, draft.base) && differs(draft, m);
  const form = dirty ? draft : draftOf(m);
  const busy = checking || action.isPending || edit.isPending;
  const state = readState(read, m.version);
  const unread = state !== "current";
  const locked = busy || unread || (editable && dirty);
  const hasFiles = m.files.length + m.client_receipts.length > 0;

  const ask = (name: Reasoned) => {
    action.reset();
    edit.reset();
    setAsking({ action: name, m });
  };

  const accept = (seen: MoneyMovement) =>
    action.mutate(
      { action: "accept", id, version: seen.version },
      { onSuccess: setRead },
    );

  const checkAndAccept = async () => {
    action.reset();
    edit.reset();
    setChecking(true);
    const title = (await findDuplicates([m]))[id];
    setChecking(false);
    if (title) setDuplicate({ m, title });
    else accept(m);
  };

  return (
    <>
      <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:self-start lg:overflow-y-auto">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-2xl font-bold tabular-nums text-gray-900">
              {money(m.amount, m.currency)}
            </span>
            <MoneyStatusPill status={m.status} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary-outline"
              disabled={hasFiles && urls.isLoading}
              onClick={() => {
                const links = urls.data ?? [];
                const missing = missingImages(m, links);
                if (
                  missing &&
                  !window.confirm(
                    `تعذّر تحميل ${missing} من صور المرفقات، ستُطبع الحركة بدونها. هل تريد المتابعة؟`,
                  )
                )
                  return;
                printMovement(
                  m,
                  links.filter((f) => !isPdf(f.path)).map((f) => f.url),
                );
              }}
            >
              <Printer className="ml-1 h-4 w-4" />
              طباعة
            </Button>
            {m.income_id && (
              <PrintDepositButton incomeId={m.income_id} overlayOnBody />
            )}
            {!own && m.status === "pending" && (
              <>
                <Button
                  size="sm"
                  variant="success"
                  loading={
                    checking ||
                    (action.isPending && action.variables?.action === "accept")
                  }
                  disabled={locked || !m.project}
                  onClick={() => void checkAndAccept()}
                >
                  <Check className="ml-1 h-4 w-4" />
                  قبول
                </Button>
                <Button
                  size="sm"
                  variant="warning"
                  disabled={locked}
                  onClick={() => ask("return")}
                >
                  <Undo2 className="ml-1 h-4 w-4" />
                  إرجاع للتصحيح
                </Button>
              </>
            )}
            {!own && (m.status === "pending" || m.status === "returned") && (
              <Button
                size="sm"
                variant="error"
                disabled={locked}
                onClick={() => ask("decline")}
              >
                <X className="ml-1 h-4 w-4" />
                رفض
              </Button>
            )}
            {!own && m.status === "accepted" && (
              <Button
                size="sm"
                variant="error"
                disabled={busy || unread}
                onClick={() => ask("undo")}
              >
                إلغاء القبول
              </Button>
            )}
          </div>
        </div>

        {state === "changed" && !busy && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <AlertTriangle className="h-4 w-4" />
            <span className="font-semibold">تغيّرت الحركة</span>
            <span>راجع تفاصيلها وسجلها قبل أي إجراء.</span>
            <Button size="sm" variant="muted" onClick={() => setRead(m.version)}>
              اطّلعت على التغيير
            </Button>
          </div>
        )}
        {own && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            سجّلت هذه الحركة بنفسك، يراجعها شخص آخر
          </p>
        )}
        {editable && !m.project && (
          <p className="text-sm text-amber-700">حدد المشروع واحفظه قبل القبول.</p>
        )}
        <ErrorLine error={action.error ?? edit.error ?? entry.error} />

        <div className="grid gap-2 rounded-lg bg-gray-50 p-3 text-sm sm:grid-cols-2">
          <Info label="النوع" value={KIND_LABEL[m.kind]} />
          <Info label="العملة" value={CURRENCY_LABEL[m.currency]} />
          <Info
            label="المشروع"
            value={
              m.project
                ? `${m.project.name} (${m.project.code})`
                : UNKNOWN_PROJECT
            }
          />
          <Info label="الزبون" value={m.client_name} />
          <Info
            label={m.kind === "cash" ? "سلّمها" : "اسم المحوّل"}
            value={m.party_name}
          />
          <Info label="رقم الحوالة" value={m.transfer_number} />
          <Info label="التاريخ" value={m.date} />
          <Info label="البيان" value={m.description} />
          <Info label="سجّلها" value={m.created_by_name} />
          <Info label="وقت التسجيل" value={formatWhen(m.created_at)} />
          <Info label="آخر إرسال" value={formatWhen(m.submitted_at)} />
          <Info label="راجعها" value={m.reviewed_by_name} />
          <Info label="وقت المراجعة" value={formatWhen(m.reviewed_at)} />
          <Info
            label="المصدر"
            value={m.client_payment_id ? "دفعة من تطبيق الزبائن" : null}
          />
          {m.reason && (
            <div className="text-red-700 sm:col-span-2">السبب: {m.reason}</div>
          )}
        </div>

        {editable && (
          <ReviewEdit
            m={m}
            form={form}
            dirty={dirty}
            saving={edit.isPending}
            disabled={busy || unread}
            onChange={(patch) => setDraft({ ...form, ...patch })}
            onRevert={() => setDraft(null)}
            onSave={() => {
              action.reset();
              edit.mutate(
                {
                  id,
                  version: form.base.version,
                  project_id: form.project_id || null,
                  date: form.date,
                  description: cleanMoneyText(form.description, true),
                },
                {
                  onSuccess: (version) => {
                    setRead(version);
                    setDraft(null);
                  },
                  onError: (e) => {
                    if (isConflict(e)) setDraft(null);
                  },
                },
              );
            }}
          />
        )}

        <MoneyReceipts movement={m} />
        <History m={m} />
      </div>

      {/* outside the panel: sticky would trap the dialog's z-index inside it */}
      <DuplicateDialog
        title={duplicate?.title}
        message="تأكد أنه ليس المبلغ نفسه مسجّلاً مرتين قبل القبول."
        confirmLabel="قبول على أي حال"
        onCancel={() => setDuplicate(null)}
        onConfirm={() => {
          setDuplicate(null);
          if (duplicate) accept(duplicate.m);
        }}
      />
      {asking && (
        <ReasonDialog
          open
          title={REASON_DIALOG[asking.action].title}
          confirmLabel={REASON_DIALOG[asking.action].confirm}
          message={`${money(asking.m.amount, asking.m.currency)} · ${asking.m.project?.name ?? UNKNOWN_PROJECT} · ${asking.m.created_by_name ?? ""}`}
          loading={action.isPending}
          error={action.error}
          onClose={() => setAsking(null)}
          onConfirm={(reason) =>
            action.mutate(
              { action: asking.action, id, version: asking.m.version, reason },
              {
                onSuccess: (version) => {
                  setRead(version);
                  setAsking(null);
                },
                // out of date: back to the reloaded entry, which says why
                onError: (e) => {
                  if (isConflict(e)) setAsking(null);
                },
              },
            )
          }
        />
      )}
    </>
  );
}

function Info({
  label,
  value,
}: {
  label: string;
  value: string | null | undefined;
}) {
  return (
    <div className="break-words">
      <span className="text-gray-500">{label}: </span>
      <span className="font-medium text-gray-900">{value || "—"}</span>
    </div>
  );
}

/** Project, date and note: what a reviewer may correct while the entry waits. */
function ReviewEdit({
  m,
  form,
  dirty,
  saving,
  disabled,
  onChange,
  onRevert,
  onSave,
}: {
  m: MoneyMovement;
  form: Draft;
  dirty: boolean;
  saving: boolean;
  disabled: boolean;
  onChange: (patch: Partial<Draft>) => void;
  onRevert: () => void;
  onSave: () => void;
}) {
  const projects = useMoneyProjects();
  const options = (projects.data ?? []).map((p) => ({
    value: p.id,
    label: `${p.name} (${p.code})`,
  }));
  // a project closed since the entry was recorded may stay on it
  if (m.project && !options.some((o) => o.value === m.project?.id)) {
    options.push({
      value: m.project.id,
      label: `${m.project.name} (${m.project.code})`,
    });
  }
  const needsNote = !form.project_id && !cleanMoneyText(form.description, true);

  return (
    <div className="space-y-3 rounded-lg border border-gray-200 p-3">
      <ErrorLine error={projects.error} />
      <div className="grid gap-3 sm:grid-cols-2">
        {m.client_payment_id ? (
          // the server refuses another project on a client's payment
          <div className="space-y-1">
            <span className="block text-sm font-medium text-gray-700">المشروع</span>
            <p className="text-sm text-gray-900">
              {m.project ? `${m.project.name} (${m.project.code})` : UNKNOWN_PROJECT}
            </p>
          </div>
        ) : (
          // the picker ignores its own disabled: a fieldset stops its button
          <fieldset disabled={disabled} className="min-w-0 disabled:opacity-50">
            <SearchableSelectField
              id="money-edit-project"
              label="المشروع"
              placeholder={UNKNOWN_PROJECT}
              value={form.project_id}
              onChange={(project_id) => onChange({ project_id })}
              options={[{ value: "", label: UNKNOWN_PROJECT }, ...options]}
            />
          </fieldset>
        )}
        <Field label="التاريخ">
          <input
            type="date"
            className={inputCls}
            value={form.date}
            max={libyaToday()}
            disabled={disabled}
            onChange={(e) => onChange({ date: e.target.value })}
          />
        </Field>
      </div>
      <Field
        label="البيان"
        hint={needsNote ? "المشروع غير المعروف يحتاج بياناً" : undefined}
      >
        <textarea
          className={inputCls}
          rows={2}
          maxLength={1000}
          value={form.description}
          disabled={disabled}
          onChange={(e) => onChange({ description: e.target.value })}
        />
      </Field>
      {dirty && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            loading={saving}
            disabled={disabled || needsNote || !form.date}
            onClick={onSave}
          >
            حفظ التعديلات
          </Button>
          <Button size="sm" variant="muted" disabled={disabled} onClick={onRevert}>
            تراجع
          </Button>
          <span className="text-xs text-amber-700">
            {form.base.version === m.version
              ? "احفظ التعديلات أو تراجع عنها قبل المراجعة"
              : "تغيّرت الحركة أثناء تعديلك، تراجع ثم عدّل من جديد"}
          </span>
        </div>
      )}
    </div>
  );
}

// ---------- history ----------

const EVENT_LABEL: Record<string, string> = {
  submitted: "تسجيل",
  edited: "تعديل من المرسل",
  resent: "إعادة إرسال",
  accepted: "قبول",
  returned: "إرجاع للتصحيح",
  declined: "رفض",
  undone: "إلغاء القبول",
  review_edited: "تعديل من المراجع",
};

const FIELD_LABEL: Record<string, string> = {
  kind: "النوع",
  currency: "العملة",
  amount: "المبلغ",
  project_id: "المشروع",
  date: "التاريخ",
  party_name: "الاسم",
  transfer_number: "رقم الحوالة",
  description: "البيان",
  files: "المرفقات",
};

function History({ m }: { m: MoneyMovementDetail }) {
  const projects = useMoneyProjects();

  const show = (field: string, value: unknown): string => {
    if (field === "project_id") {
      if (!value) return UNKNOWN_PROJECT;
      const p =
        m.project?.id === value
          ? m.project
          : projects.data?.find((x) => x.id === value);
      return p ? `${p.name} (${p.code})` : "مشروع مغلق";
    }
    if (field === "files")
      return `${Array.isArray(value) ? value.length : 0} ملف`;
    if (value === null || value === undefined || value === "") return "—";
    if (field === "kind") return KIND_LABEL[value as MoneyKind];
    if (field === "currency") return CURRENCY_LABEL[value as MoneyCurrency];
    if (field === "amount") return formatAmount(Number(value));
    return String(value);
  };

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-gray-900">السجل</h3>
      {m.events.map((e: MoneyHistoryEvent, i) => (
        <div key={i} className="border-r-2 border-gray-200 pr-3 text-sm">
          <p className="text-gray-700">
            <span className="font-medium">
              {EVENT_LABEL[e.action] ?? e.action}
            </span>
            {` · ${e.actor_name ?? "—"} · ${formatWhen(e.at)}`}
          </p>
          {e.reason && <p className="text-red-700">السبب: {e.reason}</p>}
          {Object.keys(e.new ?? {}).map((field) => (
            <p key={field} className="break-words text-gray-600">
              {FIELD_LABEL[field] ?? field}:{" "}
              <span className="line-through">{show(field, e.old?.[field])}</span>
              {" ← "}
              <span className="font-medium">{show(field, e.new?.[field])}</span>
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}

// ---------- bulk accept ----------

/** The list and its totals, confirm, then which entries failed and why. */
function BulkDialog({
  entries,
  userId,
  onClose,
}: {
  entries: MoneyMovement[];
  userId: string;
  /** The ids it accepted, or null when nothing was sent. */
  onClose: (done: string[] | null) => void;
}) {
  const bulk = useMoneyBulkAccept();
  const included = entries.filter((m) => !bulkSkipReason(m, userId));
  const excluded = entries.filter((m) => bulkSkipReason(m, userId));
  const sum = sumByCurrency(included);
  const duplicates = useBulkDuplicates(included, bulk.isIdle);
  const result = bulk.data;
  const line = (m: MoneyMovement) =>
    `${money(m.amount, m.currency)} · ${KIND_LABEL[m.kind]} · ${m.project?.name ?? UNKNOWN_PROJECT} · ${m.party_name ?? ""}`;
  const close = () => {
    if (!bulk.isPending) onClose(bulk.isIdle ? null : (result?.done ?? []));
  };

  return (
    <Dialog isOpen onClose={close}>
      <div className="space-y-4" dir="rtl">
        <h3 className="text-lg font-bold text-gray-900">قبول عدة حركات</h3>
        <div className="max-h-[50vh] space-y-3 overflow-y-auto text-sm">
          {result ? (
            <>
              <p className="rounded-lg bg-green-50 px-3 py-2 text-green-800">
                قُبلت {result.done.length} من {included.length}
              </p>
              {result.failed.map((f) => {
                const m = included.find((x) => x.id === f.id);
                return (
                  <p key={f.id} className="rounded-lg bg-red-50 px-3 py-2 text-red-700">
                    {m && line(m)} — {f.message}
                  </p>
                );
              })}
            </>
          ) : (
            <>
              <ul className="space-y-1">
                {included.map((m) => (
                  <li key={m.id}>
                    {line(m)}
                    {duplicates.data?.[m.id] && (
                      <span className="text-amber-700">
                        {" "}
                        — تنبيه: {duplicates.data[m.id]}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              <p className="rounded-lg bg-gray-50 px-3 py-2 font-semibold">
                {included.length} حركة · {money(sum.LYD, "LYD")} ·{" "}
                {money(sum.USD, "USD")}
              </p>
              {duplicates.isLoading && (
                <p className="text-gray-500">جارٍ التحقق من التكرار…</p>
              )}
            </>
          )}
          {excluded.length > 0 && (
            <div className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">
              <p className="font-semibold">لن تُقبل:</p>
              {excluded.map((m) => (
                <p key={m.id}>
                  {line(m)} — {bulkSkipReason(m, userId)}
                </p>
              ))}
            </div>
          )}
        </div>
        <ErrorLine error={bulk.error} />
        <div className="flex gap-2">
          {!result && (
            <Button
              variant="success"
              loading={bulk.isPending}
              disabled={included.length === 0 || duplicates.isLoading}
              onClick={() =>
                bulk.mutate(
                  included.map(({ id, version }) => ({ id, version })),
                )
              }
            >
              تأكيد القبول
            </Button>
          )}
          <Button variant="muted" disabled={bulk.isPending} onClick={close}>
            {result ? "إغلاق" : "رجوع"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
