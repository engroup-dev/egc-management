import type {
  MoneyCurrency,
  MoneyKind,
  MoneyMovement,
} from "./useMoney";

// Pure pieces of the money review page. Type imports only, so the tests can
// run them in plain Node.

export const KIND_LABEL: Record<MoneyKind, string> = {
  cash: "نقدي",
  bank: "مصرفي",
};
export const CURRENCY_LABEL: Record<MoneyCurrency, string> = {
  LYD: "د.ل",
  USD: "$",
};
export const UNKNOWN_PROJECT = "غير معروف";
export const CHECK_FAILED = "تعذّر التحقق من تكرار الحركة";

export const formatAmount = (n: number) =>
  Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });

export const formatWhen = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export type MoneyActionName = "accept" | "return" | "decline" | "undo";
/** An action, or the reviewer's correction. */
export type MoneySent = MoneyActionName | "edit";

export type MoneyEvent = {
  action: string;
  actor_id: string | null;
};

const OUTCOME: Record<MoneySent, string> = {
  edit: "review_edited",
  accept: "accepted",
  return: "returned",
  decline: "declined",
  undo: "undone",
};

/**
 * After a lost reply: whether the entry as it is now shows that this action,
 * sent by this person on that version, was applied.
 */
export function outcomeWasApplied(
  sent: { action: MoneySent; version: number },
  now: { version: number; events: MoneyEvent[] },
  userId: string,
): boolean {
  const last = now.events[now.events.length - 1];
  return (
    now.version === sent.version + 1 &&
    last?.action === OUTCOME[sent.action] &&
    last.actor_id === userId
  );
}

/**
 * What the detail shows while an entry is being opened. A cached copy isn't
 * shown: the first copy on screen is the one the fetch brought, and its version
 * is the one "read" ("fetched": record it now).
 */
export function openingState(f: {
  read: number | null;
  /** A fetch has finished, well or badly, since the entry was opened. */
  fetched: boolean;
  failed: boolean;
  fetching: boolean;
  /** The fetch is waiting for a connection. */
  offline: boolean;
}): "open" | "fetched" | "loading" | "failed" {
  if (f.read !== null) return "open";
  if (f.offline) return "failed";
  if (f.fetching || !f.fetched) return "loading";
  return f.failed ? "failed" : "fetched";
}

/**
 * Whether the open entry is still the one the reviewer read. "read" is the
 * version first shown, moved on only by their own actions.
 */
export function readState(
  read: number | null,
  live: number,
): "loading" | "current" | "changed" {
  if (read === null) return "loading";
  return live > read ? "changed" : "current";
}

/** The ticked entries still in the list, at the version that was ticked. */
export function stillTicked(
  rows: MoneyMovement[],
  ticked: Record<string, number>,
): MoneyMovement[] {
  return rows.filter((m) => ticked[m.id] === m.version);
}

/** How many receipt images a print would leave out for want of a link. */
export function missingImages(
  m: MoneyMovement,
  links: { path: string }[],
): number {
  const have = new Set(links.map((l) => l.path));
  return [...m.files, ...m.client_receipts].filter(
    (p) => !isPdf(p) && !have.has(p),
  ).length;
}

/** Accepts one after another; a failure is noted and the rest still go. */
export async function acceptMany(
  items: { id: string; version: number }[],
  accept: (i: { id: string; version: number }) => Promise<void>,
): Promise<{ done: string[]; failed: { id: string; message: string }[] }> {
  const done: string[] = [];
  const failed: { id: string; message: string }[] = [];
  for (const item of items) {
    try {
      await accept(item);
      done.push(item.id);
    } catch (e) {
      failed.push({
        id: item.id,
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return { done, failed };
}

/**
 * The duplicate warning of each entry that has one, by id, a few checks at a
 * time. A check that fails is a warning too: it never stops the others.
 */
export async function findWarnings<T extends { id: string }>(
  items: T[],
  check: (item: T) => Promise<string | null>,
): Promise<Record<string, string>> {
  const AT_ONCE = 5;
  const warnings: Record<string, string> = {};
  for (let i = 0; i < items.length; i += AT_ONCE) {
    await Promise.all(
      items.slice(i, i + AT_ONCE).map(async (item) => {
        const warning = await check(item).catch(() => CHECK_FAILED);
        if (warning) warnings[item.id] = warning;
      }),
    );
  }
  return warnings;
}

/** Why bulk accept leaves this entry out, or null when it goes in. */
export function bulkSkipReason(m: MoneyMovement, userId: string): string | null {
  if (m.status !== "pending") return "ليست معلّقة";
  if (m.created_by === userId) return "سجّلتها بنفسك، يراجعها شخص آخر";
  if (!m.project) return "المشروع غير محدد، حدده قبل القبول";
  return null;
}

/** One total per currency, added in cents. */
export function sumByCurrency(
  rows: { currency: MoneyCurrency; amount: number }[],
): { LYD: number; USD: number } {
  const cents = { LYD: 0, USD: 0 };
  for (const r of rows) cents[r.currency] += Math.round(Number(r.amount) * 100);
  return { LYD: cents.LYD / 100, USD: cents.USD / 100 };
}

/** The search text as sent: the server's amount search reads 0-9 only. */
export function normalizeSearch(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, ".")
    .trim();
}

export const isPdf = (pathOrUrl: string) => /\.pdf($|\?)/i.test(pathOrUrl);

const esc = (s: unknown) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** A4 print of one entry: its details, then every receipt image on its own page. */
export function movementPrintHtml(
  m: MoneyMovement,
  urls: string[],
  statusLabel: string,
): string {
  const title = m.kind === "cash" ? "إيداع نقدي" : "إيداع مصرفي";
  const rows: [string, unknown][] = [
    ["المبلغ", `${formatAmount(m.amount)} ${CURRENCY_LABEL[m.currency]}`],
    ["النوع", KIND_LABEL[m.kind]],
    ["الحالة", statusLabel],
    [
      "المشروع",
      m.project ? `${m.project.name} (${m.project.code})` : UNKNOWN_PROJECT,
    ],
    ["الزبون", m.client_name],
    [m.kind === "cash" ? "سلّمها" : "اسم المحوّل", m.party_name],
    ["رقم الحوالة", m.transfer_number],
    ["التاريخ", m.date],
    ["البيان", m.description],
    ["سجّلها", m.created_by_name],
    ["وقت التسجيل", formatWhen(m.created_at)],
    ["آخر إرسال", formatWhen(m.submitted_at)],
    ["راجعها", m.reviewed_by_name],
    ["وقت المراجعة", formatWhen(m.reviewed_at)],
    ["السبب", m.reason],
  ];
  const images = urls
    .filter((u) => !isPdf(u))
    .map((u) => `<div class="inv"><img src="${esc(u)}"/></div>`)
    .join("");
  const pdfs = [...m.files, ...m.client_receipts].filter(isPdf).length;
  return `<!DOCTYPE html><html dir="rtl" lang="ar"><head><meta charset="utf-8"/>
<title>${esc(title)}</title>
<style>
@page { size: A4; margin: 12mm; }
body { font-family: Tahoma, Arial, sans-serif; color: #111; margin: 0; }
h1 { font-size: 20px; margin: 0 0 8px; }
table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 10px; }
td { border: 1px solid #bbb; padding: 5px 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
td.k { width: 28%; background: #f3f3f3; font-weight: bold; }
.inv { page-break-before: always; text-align: center; }
.inv img { max-width: 100%; max-height: 265mm; object-fit: contain; }
.note { font-size: 12px; color: #555; }
</style></head><body>
<h1>${esc(title)}</h1>
<table>${rows
    .filter(([, val]) => val)
    .map(([k, val]) => `<tr><td class="k">${esc(k)}</td><td>${esc(val)}</td></tr>`)
    .join("")}</table>
${pdfs ? `<p class="note">مرفق ${pdfs} ملف PDF — يُطبع من الملف نفسه.</p>` : ""}
${images}
</body></html>`;
}
