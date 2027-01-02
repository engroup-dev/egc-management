import { test } from "node:test";
import assert from "node:assert/strict";
import type { PermissionCatalogRow } from "../../types/permissions.types";
import {
  getPermissionNote,
  MODULE_DEFINITIONS,
  classifyPermissionAction,
  departmentCatalog,
  getPermissionShortLabel,
  resolveModuleForPermission,
} from "./userModuleModel";

// Shaped like the prod catalog rows (2026-11-15).
const row = (name: string, description: string): PermissionCatalogRow => ({
  id: name,
  name,
  area: "Project",
  description,
  is_project_scoped: true,
  parent_permission_id: null,
  is_active: true,
});
const view = row("view_inventory", "View project inventory and consumption ledger");
const manage = row("manage_inventory", "Inventory and material management");

test("inventory permissions are filed under operations", () => {
  assert.equal(resolveModuleForPermission(view), "operations");
  assert.equal(resolveModuleForPermission(manage), "operations");
});

test("inventory permissions have Arabic short labels", () => {
  assert.equal(getPermissionShortLabel(view), "مخزون المشروع (عرض)");
  assert.equal(getPermissionShortLabel(manage), "إدارة المخزون (استلام وصرف)");
});

test("inventory permissions classify as view and edit", () => {
  const ops = MODULE_DEFINITIONS.find((m) => m.id === "operations");
  assert.ok(ops);
  assert.equal(classifyPermissionAction(view, ops), "view");
  assert.equal(classifyPermissionAction(manage, ops), "edit");
});

test("money permissions are finance actions with Arabic labels, not gates", () => {
  const finance = MODULE_DEFINITIONS.find((m) => m.id === "finance");
  assert.ok(finance);
  for (const [name, label] of [
    ["money_in_cash", "إيداع نقدي"],
    ["money_in_bank", "إيداع مصرفي"],
    ["money_review", "مراجعة الحركات المالية"],
  ]) {
    // An English description and the "Project" area, so no fallback can pass this.
    const permission = row(name, "Money movements");
    assert.equal(resolveModuleForPermission(permission), "finance");
    assert.equal(getPermissionShortLabel(permission), label);
    assert.notEqual(classifyPermissionAction(permission, finance), "gate");
  }
});

test("a department is not offered the money permissions", () => {
  const catalog = ["money_in_cash", "view_treasury", "money_in_bank", "money_review", "view_payments"].map((n) => row(n, n));
  assert.deepEqual(departmentCatalog(catalog).map((p) => p.name), ["view_treasury", "view_payments"]);
});

test("the client app permission says what confirming a payment also needs", () => {
  const note = getPermissionNote("manage_client_app") ?? "";
  assert.match(note, /صلاحية مالية المشروع/);
  // the deposit permissions only with the new money system on
  assert.match(note, /وعند تشغيل نظام المالية الجديد .*«إيداع نقدي» أو «إيداع مصرفي»/);
  assert.equal(getPermissionNote("view_payments"), null);
});
