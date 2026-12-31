import { test } from "node:test";
import assert from "node:assert/strict";
import { cellCopyText } from "./cellCopyText";

test("copies a text cell's text, trimmed and on one line", () => {
  assert.equal(cellCopyText("  مول الخطوط المصرية  "), "مول الخطوط المصرية");
  assert.equal(cellCopyText("فيلا الجنينة\n( الحديقة )"), "فيلا الجنينة ( الحديقة )");
  assert.equal(cellCopyText("نشط"), "نشط");
  // capitals followed by a number are a name, not an amount
  assert.equal(cellCopyText("ABC 12 tower"), "ABC 12 tower");
});

test("copies only the number of an amount, without the currency", () => {
  assert.equal(cellCopyText("LYD 383.90"), "383.90");
  assert.equal(cellCopyText("LYD 5,000.00"), "5000.00");
  assert.equal(cellCopyText("LYD 0.00"), "0.00");
});

test("drops the percentage next to an amount", () => {
  // the percentage cell renders the amount and the rate side by side
  assert.equal(cellCopyText("LYD 383.90\n10%"), "383.90");
  assert.equal(cellCopyText("12.5% LYD 6,067.63"), "6067.63");
});

test("keeps the minus sign of a negative amount", () => {
  assert.equal(cellCopyText("-LYD 2,400.00"), "-2400.00");
  assert.equal(cellCopyText("‏-LYD 10,479.08"), "-10479.08");
  assert.equal(cellCopyText("−LYD 6,965.20"), "-6965.20");
  assert.equal(cellCopyText("LYD 2,400.00-"), "-2400.00");
});

test("copies a bare number or percentage as just the number", () => {
  assert.equal(cellCopyText("91"), "91");
  assert.equal(cellCopyText("12.5%"), "12.5");
});

test("gives nothing to copy for an empty cell or a dash placeholder", () => {
  assert.equal(cellCopyText(""), null);
  assert.equal(cellCopyText("   "), null);
  assert.equal(cellCopyText("—"), null);
  assert.equal(cellCopyText(" - "), null);
  assert.equal(cellCopyText(null), null);
});

test("copies a dollar amount as just the number", () => {
  assert.equal(cellCopyText("$500.00"), "500.00");
  assert.equal(cellCopyText("-$1,500.00"), "-1500.00");
});

test("copies both amounts of a cell in two currencies, each with its currency", () => {
  assert.equal(cellCopyText("LYD 1,000.00\n$500.00"), "LYD 1000.00 USD 500.00");
  assert.equal(cellCopyText("LYD 1,000.00\n-$500.00"), "LYD 1000.00 USD -500.00");
  assert.equal(cellCopyText("-LYD 1,000.00\n$500.00"), "LYD -1000.00 USD 500.00");
});

test("a dollar sign inside a name is text, not an amount", () => {
  assert.equal(cellCopyText("دفعة $500 من علي"), "دفعة $500 من علي");
  assert.equal(cellCopyText("مشروع $5"), "مشروع $5");
  assert.equal(cellCopyText("$500.00 10%"), "500.00");
});
