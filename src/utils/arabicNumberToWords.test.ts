import { test } from "node:test";
import assert from "node:assert/strict";
import { amountToArabicWords, incomeAmountInWords } from "./arabicNumberToWords";

test("a dollar receipt spells dollars, never dinars", () => {
  assert.equal(incomeAmountInWords(500, "USD"), "فقط خمسمائة دولار لا غير");
  assert.match(incomeAmountInWords(5.5, "USD"), /خمسة دولارات وخمسون سنت/);
  assert.doesNotMatch(incomeAmountInWords(1234.56, "USD"), /دينار|درهم/);
});

test("LYD and no currency read as before", () => {
  assert.equal(incomeAmountInWords(3500.5, "LYD"), amountToArabicWords(3500.5));
  assert.equal(incomeAmountInWords(3500.5, null), amountToArabicWords(3500.5));
});
