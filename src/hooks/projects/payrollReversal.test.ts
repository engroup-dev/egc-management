import { test } from "node:test";
import assert from "node:assert/strict";
import { planPayrollReversal } from "./payrollReversal";

const row = (id: string, percentage: number | null, total = percentage ?? 0, created_at = "2026-12-01T10:00:00Z") => ({
  id, created_at, percentage_salary: percentage, total_salary: total,
});

test("a row that holds only this period goes", () => {
  assert.deepEqual(planPayrollReversal([row("a", 40)], 40), { deleteIds: ["a"], updates: [] });
});

test("another project's share in the same row stays", () => {
  assert.deepEqual(planPayrollReversal([row("a", 100)], 40), {
    deleteIds: [], updates: [{ id: "a", percentage_salary: 60, total_salary: 60 }],
  });
});

test("a basic salary in the row stays", () => {
  assert.deepEqual(planPayrollReversal([row("a", 40, 540)], 40), {
    deleteIds: [], updates: [{ id: "a", percentage_salary: 0, total_salary: 500 }],
  });
  assert.deepEqual(planPayrollReversal([row("a", null, 500)], 40), { deleteIds: [], updates: [] });
});

test("with several rows, the exact one is taken before the newest", () => {
  const rows = [row("old", 40, 40, "2026-12-01T08:00:00Z"), row("new", 70, 70, "2026-12-01T12:00:00Z")];
  assert.deepEqual(planPayrollReversal(rows, 40), { deleteIds: ["old"], updates: [] });
  assert.deepEqual(planPayrollReversal(rows, 80), {
    deleteIds: ["new"], updates: [{ id: "old", percentage_salary: 30, total_salary: 30 }],
  });
});

test("rounding leaves no empty row, and a zero share changes nothing", () => {
  assert.deepEqual(planPayrollReversal([row("a", 0.1 + 0.2)], 0.3), { deleteIds: ["a"], updates: [] });
  assert.deepEqual(planPayrollReversal([row("a", 40)], 0), { deleteIds: [], updates: [] });
});
