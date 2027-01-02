import type { Account, ProjectBalances } from "../../types/global.type";
import { formatCurrency } from "../helpper";

// Project money comes in dinars and in dollars. Every total here is per
// currency: two currencies are never added together. A row with no currency
// is an old one, in dinars.

type WithCurrency = { currency: string | null };

export const currencyOf = (row: WithCurrency) => row.currency ?? "LYD";

/**
 * Totals per currency, LYD first. Every project has empty USD and EUR
 * balances, so a currency that comes to nothing is left out, LYD too.
 */
export function totalsByCurrency<T extends WithCurrency>(
  rows: readonly T[] | null | undefined,
  amount: (row: T) => number | null,
) {
  const totals = new Map<string, number>([["LYD", 0]]);
  for (const row of rows ?? []) {
    const currency = currencyOf(row);
    totals.set(currency, (totals.get(currency) ?? 0) + Number(amount(row) ?? 0));
  }
  return [...totals]
    .filter(([, total]) => Math.round(total * 100) !== 0)
    .map(([currency, total]) => ({ currency, total }));
}

/** The same for a card: one text, a list when there is more than one currency, or LYD 0. */
export function amountsByCurrency<T extends WithCurrency>(
  rows: readonly T[] | null | undefined,
  amount: (row: T) => number | null,
): string | string[] {
  const texts = totalsByCurrency(rows, amount).map((t) => formatCurrency(t.total, t.currency));
  if (texts.length > 1) return texts;
  return texts[0] ?? formatCurrency(0);
}

/** An expense row's amount: "4,000 LYD" as always, or "$200.00". */
export function amountLabel(amount: number, currency: string | null | undefined): string {
  return (currency ?? "LYD") === "LYD"
    ? `${amount.toLocaleString()} LYD`
    : formatCurrency(amount, currency as string);
}

type IncomeRow = WithCurrency & { amount: number; payment_method: string };

/** The income cards: everything, cash and bank. */
export function incomeStats(incomes: readonly IncomeRow[] | null | undefined) {
  const of = (method?: string) =>
    amountsByCurrency(
      incomes?.filter((i) => !method || i.payment_method === method),
      (i) => i.amount,
    );
  return { total: of(), cash: of("cash"), bank: of("bank") };
}

type BookProject = {
  project_balances: readonly Pick<ProjectBalances, "currency" | "balance" | "total_transactions" | "total_expense">[];
  accounts: readonly Pick<Account, "currency" | "type" | "balance" | "total_expense">[];
  project_incomes: readonly IncomeRow[];
};

/** The four cards over a project's book: balance, income, expenses, accounts. */
export function bookStats(project: BookProject | null) {
  const balances = project?.project_balances ?? [];
  const accounts = project?.accounts ?? [];
  const cash = accounts.filter((a) => a.type === "cash");
  const bank = accounts.filter((a) => a.type === "bank");
  const income = incomeStats(project?.project_incomes);
  const accountBalance = amountsByCurrency(accounts, (a) => a.balance);
  const difference = [
    ...balances.map((b) => ({ currency: b.currency, amount: b.balance })),
    ...accounts.map((a) => ({ currency: a.currency, amount: -a.balance })),
  ];

  return [
    {
      label: "الرصيد",
      value: amountsByCurrency(balances, (b) => b.balance),
      secondaryLabel: "رصيد الحالي",
      secondaryValue: accountBalance,
      tertiaryLabel: "الفرق (غير مدفوع)",
      tertiaryValue: amountsByCurrency(difference, (d) => d.amount),
    },
    {
      label: "اجمالي الدخل",
      value: amountsByCurrency(balances, (b) => b.total_transactions),
      secondaryLabel: "نقدي",
      secondaryValue: income.cash,
      tertiaryLabel: "بنكي",
      tertiaryValue: income.bank,
    },
    {
      label: "اجمالي المصروفات",
      value: amountsByCurrency(balances, (b) => b.total_expense),
      secondaryLabel: "كاش",
      secondaryValue: amountsByCurrency(cash, (a) => a.total_expense),
      tertiaryLabel: "بنك",
      tertiaryValue: amountsByCurrency(bank, (a) => a.total_expense),
    },
    {
      label: "رصيد الحسابات",
      value: accountBalance,
      secondaryLabel: "كاش",
      secondaryValue: amountsByCurrency(cash, (a) => a.balance),
      tertiaryLabel: "بنك",
      tertiaryValue: amountsByCurrency(bank, (a) => a.balance),
    },
  ];
}

const CURRENCY_NAME: Record<string, string> = { USD: "الدولار", EUR: "اليورو" };

/** The currencies other than LYD, in words: "الدولار واليورو". Empty when all is LYD. */
const foreignNames = (rows: readonly WithCurrency[]) =>
  [...new Set(rows.map(currencyOf))]
    .filter((c) => c !== "LYD")
    .map((c) => CURRENCY_NAME[c] ?? c)
    .join(" و");

/**
 * Said where the client statement (invoicePayload.ts, LYD only) is printed or
 * published, given the project's incomes. Null when they are all in LYD.
 */
export function statementNotice(incomes: readonly WithCurrency[] | null | undefined): string | null {
  const names = foreignNames(incomes ?? []);
  return names ? `كشف الحساب بالدينار فقط: إيداعات ${names} غير مشمولة فيه.` : null;
}

/** The same for several projects: each notice once, then the projects it is about. */
export function statementNoticeFor(projects: readonly { name: string; notice: string | null }[]) {
  const names = new Map<string, string[]>();
  for (const { name, notice } of projects) {
    if (notice) names.set(notice, [...(names.get(notice) ?? []), name]);
  }
  return [...names].map(([notice, list]) => ` ${notice} (${list.join("، ")})`).join("");
}

/**
 * What the client statement of these projects contains, as the publish question
 * says it. `undefined` is a project whose balances aren't loaded.
 */
export function statementContents(
  projects: readonly (
    | { project_balances: readonly Pick<ProjectBalances, "currency" | "total_transactions" | "total_expense">[] }
    | undefined
  )[],
): string {
  const allInLyd = projects.every(
    (p) =>
      p &&
      [
        ...totalsByCurrency(p.project_balances, (b) => b.total_transactions),
        ...totalsByCurrency(p.project_balances, (b) => b.total_expense),
      ].every((t) => t.currency === "LYD"),
  );
  return allInLyd
    ? "كل المصروفات والإيداعات ونسبة الشركة"
    : "المصروفات والإيداعات بالدينار ونسبة الشركة";
}

// ─── The printed expenses report (pdf-service expenses/pdf) ──────────────

/**
 * That paper also adds everything up as "LYD" and takes no currency, so only
 * LYD rows go on it. `notice` says what was left out.
 */
export function lydRowsToPrint<T extends WithCurrency>(rows: readonly T[]) {
  const lyd = rows.filter((r) => currencyOf(r) === "LYD");
  const foreign = rows.filter((r) => currencyOf(r) !== "LYD");
  const names = foreignNames(foreign);
  return {
    rows: lyd,
    notice:
      foreign.length === 0
        ? null
        : lyd.length === 0
          ? `لم يُطبع التقرير: كل الحركات ب${names}، والتقرير المطبوع بالدينار فقط.`
          : `التقرير المطبوع بالدينار فقط: حركات ${names} (${foreign.length}) غير مشمولة فيه.`,
  };
}

// ─── The printed incomes list (pdf-service incomes-list/pdf) ─────────────

export type PrintableIncome = IncomeRow & {
  serial_number: number | null;
  fund: string;
  description: string | null;
  client_name: string | null;
  income_date: string;
};

/**
 * The paper prints "LYD" after every amount and takes no currency, so only
 * LYD incomes go on it. `notice` says what was left out; `payload` is null
 * when that leaves nothing to print.
 */
export function buildIncomesListPrint(
  projectName: string,
  incomes: readonly PrintableIncome[],
  reportDate: string,
) {
  const lyd = incomes.filter((i) => currencyOf(i) === "LYD");
  const foreign = incomes.filter((i) => currencyOf(i) !== "LYD");
  const items = lyd.map((i) => ({
    name: i.client_name ?? i.fund ?? "—",
    serial_number: i.serial_number?.toString() ?? "—",
    description: i.description ?? "",
    method: i.payment_method ?? "",
    date: i.income_date,
    amount: Number(i.amount ?? 0),
  }));
  const names = foreignNames(foreign);

  return {
    payload:
      foreign.length > 0 && lyd.length === 0
        ? null
        : {
            project_name: projectName,
            report_date: reportDate,
            incomes: items,
            total_amount:
              Math.round(items.reduce((sum, i) => sum + i.amount, 0) * 100) / 100,
          },
    notice:
      foreign.length === 0
        ? null
        : lyd.length === 0
          ? `لم يُطبع الكشف: كل الإيرادات ب${names}، والكشف المطبوع بالدينار فقط.`
          : `الكشف المطبوع بالدينار فقط: إيرادات ${names} (${foreign.length}) غير مشمولة فيه.`,
  };
}
