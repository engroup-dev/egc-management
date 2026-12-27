import assert from "node:assert/strict";
import { test } from "node:test";
import { evalQuantity } from "./quantityFormula";

const value = (text: string) => {
  const r = evalQuantity(text);
  return r.ok ? r.value : null;
};

test("a plain number stays a number", () => {
  assert.deepEqual(evalQuantity("12.5"), { ok: true, value: 12.5, formula: null });
  assert.deepEqual(evalQuantity("  "), { ok: true, value: 0, formula: null });
  assert.equal(value("١٢٫٥"), 12.5);
});

test("a formula gives its result and is kept in one spelling", () => {
  assert.deepEqual(evalQuantity("= 2 × (3.5+4) * 0.2"), { ok: true, value: 3, formula: "2*(3.5+4)*0.2" });
  assert.equal(value("7÷2"), 3.5);
  assert.equal(value("10--2"), 12);
});

test("a comma that could be thousands or a decimal is refused", () => {
  for (const text of ["1,500", "1,500*2", "2*(1,500+3)", "١,٥٠٠", "1,500,000", "1,500.5", "10,250"]) {
    assert.equal(value(text), null, text);
  }
  const r = evalQuantity("1,500");
  assert.ok(!r.ok && r.message.includes("1500") && r.message.includes("1.500"));
});

test("a comma that can only be a decimal point is accepted", () => {
  assert.equal(value("12,5"), 12.5);
  assert.equal(value("0,125"), 0.125);
  assert.equal(value("1,2345"), 1.2345);
  assert.equal(value("1٫500"), 1.5);
});

test("a formula that can't be worked out is refused", () => {
  for (const text of ["=", "(2+3", "5/0", "2-9", "1.2.3", "2**3", "abs(3)"]) assert.equal(value(text), null, text);
});
