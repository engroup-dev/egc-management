import { test } from "node:test";
import assert from "node:assert/strict";
import {
  amountLabel,
  lydRowsToPrint,
  statementContents,
  amountsByCurrency,
  bookStats,
  buildIncomesListPrint,
  incomeStats,
  statementNotice,
  statementNoticeFor,
  type PrintableIncome,
} from "./currencyTotals";
import { formatCurrency } from "../helpper";

const row = (amount: number, currency: string | null, payment_method = "cash") => ({
  amount,
  currency,
  payment_method,
});
const amount = (r: ReturnType<typeof row>) => r.amount;

test("one LYD total reads exactly as before", () => {
  const rows = [row(1000, "LYD"), row(250.5, "LYD")];
  assert.equal(amountsByCurrency(rows, amount), formatCurrency(1250.5));
  assert.equal(amountsByCurrency([], amount), formatCurrency(0));
  assert.equal(amountsByCurrency(undefined, amount), formatCurrency(0));
});

test("no currency counts as LYD", () => {
  assert.equal(
    amountsByCurrency([row(100, null), row(50, "LYD")], amount),
    formatCurrency(150),
  );
});

test("currencies are never added together; LYD comes first", () => {
  assert.deepEqual(
    amountsByCurrency([row(500, "USD"), row(1000, "LYD"), row(20, "USD")], amount),
    [formatCurrency(1000, "LYD"), formatCurrency(520, "USD")],
  );
});

test("dollars only shows dollars only", () => {
  assert.equal(amountsByCurrency([row(500, "USD")], amount), "$500.00");
});

test("the empty USD and EUR rows every project has show nothing", () => {
  const rows = [row(0, "USD"), row(0, "EUR"), row(75, "LYD")];
  assert.equal(amountsByCurrency(rows, amount), formatCurrency(75));
  assert.equal(
    amountsByCurrency([row(0, "USD"), row(0, "LYD")], amount),
    formatCurrency(0),
  );
});

test("a rounding leftover is not an amount", () => {
  const rows = [row(0.1, "USD"), row(0.2, "USD"), row(-0.3, "USD"), row(5, "LYD")];
  assert.equal(amountsByCurrency(rows, amount), formatCurrency(5));
});

test("a negative dollar balance is shown", () => {
  assert.deepEqual(amountsByCurrency([row(5, "LYD"), row(-3, "USD")], amount), [
    formatCurrency(5),
    "-$3.00",
  ]);
});

test("income cards: total, cash and bank, each per currency", () => {
  const stats = incomeStats([
    row(1000, "LYD"),
    row(300, null, "bank"),
    row(500, "USD"),
  ]);
  assert.deepEqual(stats.total, [formatCurrency(1300), "$500.00"]);
  assert.deepEqual(stats.cash, [formatCurrency(1000), "$500.00"]);
  assert.equal(stats.bank, formatCurrency(300));
});

test("the statement notice shows only with income outside LYD, and names it", () => {
  assert.equal(statementNotice([row(1, "LYD"), row(1, null)]), null);
  assert.equal(statementNotice(null), null);
  assert.match(statementNotice([row(1, "USD"), row(1, "LYD"), row(1, "USD")]) ?? "", /إيداعات الدولار غير/);
  assert.match(statementNotice([row(1, "USD"), row(1, "EUR")]) ?? "", /إيداعات الدولار واليورو غير/);
});

test("many projects share one notice, said once with their names", () => {
  const usd = statementNotice([row(1, "USD")]);
  assert.equal(statementNoticeFor([]), "");
  assert.equal(statementNoticeFor([{ name: "أ", notice: null }]), "");
  assert.equal(
    statementNoticeFor([
      { name: "أ", notice: usd },
      { name: "ب", notice: null },
      { name: "ج", notice: usd },
    ]),
    ` ${usd} (أ، ج)`,
  );
});

test("the book's cards keep each currency apart, and LYD alone as before", () => {
  const balance = (currency: "LYD" | "USD" | "EUR", balance = 0, total_transactions = 0, total_expense = 0) => ({
    currency, balance, total_transactions, total_expense,
  });
  const account = (currency: "LYD" | "USD" | "EUR", type: "cash" | "bank", balance = 0, total_expense = 0) => ({
    currency, type, balance, total_expense,
  });
  const lyd = {
    project_balances: [balance("USD"), balance("EUR"), balance("LYD", 600, 1000, 400)],
    accounts: [account("USD", "cash"), account("EUR", "cash"), account("LYD", "cash", 500, 100), account("LYD", "bank", 200, 200)],
    project_incomes: [row(800, "LYD"), row(200, null, "bank")],
  };
  const values = (p: Parameters<typeof bookStats>[0]) =>
    bookStats(p).map((s) => [s.value, s.secondaryValue, s.tertiaryValue]);
  assert.deepEqual(values(lyd), [
    [600, 700, -100],
    [1000, 800, 200],
    [400, 100, 200],
    [700, 500, 200],
  ].map((card) => card.map((n) => formatCurrency(n))));

  const both = {
    project_balances: [balance("USD", 500, 500), balance("LYD", 600, 1000, 400)],
    accounts: [account("USD", "cash", 500), ...lyd.accounts.slice(2)],
    project_incomes: [...lyd.project_incomes, row(500, "USD")],
  };
  assert.deepEqual(values(both).slice(0, 2), [
    [["LYD 600.00", "$500.00"], ["LYD 700.00", "$500.00"], "-LYD 100.00"],
    [["LYD 1,000.00", "$500.00"], ["LYD 800.00", "$500.00"], "LYD 200.00"],
  ].map((card) => card.map((v) => (Array.isArray(v) ? v.map((t) => t.replace(" ", "\u00a0")) : v.replace(" ", "\u00a0")))));
  assert.equal(values(null).flat().every((v) => v === formatCurrency(0)), true);
});

const income = (serial: number, value: number, currency: string | null): PrintableIncome => ({
  serial_number: serial,
  amount: value,
  currency,
  payment_method: "cash",
  fund: "client",
  description: null,
  client_name: null,
  income_date: "2026-12-01",
});

test("the printed list, whose paper says LYD, carries LYD incomes only", () => {
  const { payload, notice } = buildIncomesListPrint(
    "مشروع",
    [income(1, 1000, "LYD"), income(2, 500, "USD"), income(3, 50.25, null)],
    "2026",
  );
  assert.deepEqual(payload?.incomes.map((i) => i.serial_number), ["1", "3"]);
  assert.equal(payload?.total_amount, 1050.25);
  assert.match(notice ?? "", /دولار/);
});

test("nothing is printed when every income is in dollars", () => {
  const { payload, notice } = buildIncomesListPrint("مشروع", [income(1, 500, "USD")], "2026");
  assert.equal(payload, null);
  assert.match(notice ?? "", /دولار/);
});

test("LYD-only and empty lists print as before, with no notice", () => {
  const lyd = buildIncomesListPrint("مشروع", [income(1, 1000, "LYD")], "2026");
  assert.deepEqual(lyd, {
    payload: {
      project_name: "مشروع",
      report_date: "2026",
      incomes: [
        { name: "client", serial_number: "1", description: "", method: "cash", date: "2026-12-01", amount: 1000 },
      ],
      total_amount: 1000,
    },
    notice: null,
  });
  const empty = buildIncomesListPrint("مشروع", [], "2026");
  assert.equal(empty.payload?.total_amount, 0);
  assert.equal(empty.notice, null);
});

test("an expense row's amount: dinars as before, others in their own currency", () => {
  assert.equal(amountLabel(4000, "LYD"), "4,000 LYD");
  assert.equal(amountLabel(1234.5, null), "1,234.5 LYD");
  assert.equal(amountLabel(200, "USD"), "$200.00");
  assert.equal(amountLabel(-200, "USD"), "-$200.00");
});

test("the expenses print holds dinar rows only, and says what it left out", () => {
  const lyd = { currency: "LYD", id: 1 };
  const old = { currency: null, id: 2 };
  const usd = { currency: "USD", id: 3 };
  assert.deepEqual(lydRowsToPrint([lyd, old]), { rows: [lyd, old], notice: null });
  assert.deepEqual(lydRowsToPrint([lyd, usd, old]), {
    rows: [lyd, old],
    notice: "التقرير المطبوع بالدينار فقط: حركات الدولار (1) غير مشمولة فيه.",
  });
  assert.deepEqual(lydRowsToPrint([usd]), {
    rows: [],
    notice: "لم يُطبع التقرير: كل الحركات بالدولار، والتقرير المطبوع بالدينار فقط.",
  });
});

test("the publish question claims every deposit only when all are known to be in dinars", () => {
  const all = "كل المصروفات والإيداعات ونسبة الشركة";
  const lydOnly = "المصروفات والإيداعات بالدينار ونسبة الشركة";
  const balance = (currency: "LYD" | "USD", total_transactions: number, total_expense = 0) => ({ currency, total_transactions, total_expense });
  const dinars = { project_balances: [balance("LYD", 500), balance("USD", 0)] };
  assert.equal(statementContents([dinars, dinars]), all);
  assert.equal(statementContents([dinars, { project_balances: [balance("USD", 10)] }]), lydOnly);
  assert.equal(statementContents([{ project_balances: [balance("LYD", 5), balance("USD", 0, 10)] }]), lydOnly);
  // a ticked project whose balances are not loaded
  assert.equal(statementContents([dinars, undefined]), lydOnly);
});
