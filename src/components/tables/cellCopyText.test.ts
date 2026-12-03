import { test } from "node:test";
import assert from "node:assert/strict";
import { cellCopyText } from "./cellCopyText";

test("copies the cell's text, trimmed", () => {
  assert.equal(cellCopyText("  مول الخطوط المصرية  "), "مول الخطوط المصرية");
  assert.equal(cellCopyText("LYD 5,000.00"), "LYD 5,000.00");
});

test("joins text split over lines with single spaces", () => {
  // e.g. the percentage cell renders "10%" and "LYD 383.90" as two pieces
  assert.equal(cellCopyText("10%\n  LYD 383.90"), "10% LYD 383.90");
});

test("gives nothing to copy for an empty cell or a dash placeholder", () => {
  assert.equal(cellCopyText(""), null);
  assert.equal(cellCopyText("   "), null);
  assert.equal(cellCopyText("—"), null);
  assert.equal(cellCopyText(" - "), null);
  assert.equal(cellCopyText(null), null);
});
