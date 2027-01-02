import assert from "node:assert/strict";
import { test } from "node:test";
import { asksBeforeRoleChange, roleLabel, roleMatches } from "./roles";
import { roleTranslations } from "./translations";

const cash = { code: "CASHIN", name: "Cash Entry" };
const reviewer = { code: "MREV", name: "Money Reviewer" };
const engineer = { code: "ENG", name: "Engineer" };
const manager = { code: "M", name: "Manager" };

test("the money roles have Arabic names, by code in the employees table and by name elsewhere", () => {
  assert.equal(roleTranslations.CASHIN, "مسؤول الإيداع النقدي");
  assert.equal(roleTranslations.BANKIN, "مسؤول الإيداع المصرفي");
  assert.equal(roleTranslations.MREV, "مراجع الحركات المالية");
  assert.equal(roleLabel("Cash Entry"), "مسؤول الإيداع النقدي");
  assert.equal(roleLabel("Bank Entry"), "مسؤول الإيداع المصرفي");
  assert.equal(roleLabel("Money Reviewer"), "مراجع الحركات المالية");
});

test("every other role is shown as it was, and a renamed one by its new name", () => {
  for (const name of ["Admin", "Head Finance", "Engineer", "user", "toString", "مسؤول الصندوق"]) assert.equal(roleLabel(name), name);
  assert.equal(roleLabel(null), "");
  assert.equal(roleLabel(undefined), "");
});

test("a search finds a role by the name shown and by the stored one", () => {
  assert.equal(roleMatches("Cash Entry", "النقدي"), true);
  assert.equal(roleMatches("Cash Entry", "cash"), true);
  assert.equal(roleMatches("Engineer", "النقدي"), false);
  assert.equal(roleMatches(null, "x"), false);
});

test("asks only when an existing role is replaced and one of the two is a money role", () => {
  assert.equal(asksBeforeRoleChange(engineer, cash), true);
  assert.equal(asksBeforeRoleChange(reviewer, engineer), true);
  assert.equal(asksBeforeRoleChange(cash, reviewer), true);
  assert.equal(asksBeforeRoleChange(undefined, cash), false);
  assert.equal(asksBeforeRoleChange(engineer, manager), false);
  // renamed in the settings: still that role
  assert.equal(asksBeforeRoleChange(engineer, { code: "CASHIN", name: "أمين الصندوق" }), true);
});
