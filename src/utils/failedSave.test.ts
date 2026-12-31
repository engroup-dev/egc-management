import assert from "node:assert/strict";
import { test } from "node:test";
import { changePasswordErrorText, dropSaved, saveErrorText } from "./failedSave";

test("an Arabic message is shown as it is, anything else is replaced", () => {
  assert.equal(saveErrorText({ message: "تعذر الاتصال بالخادم" }), "تعذر الاتصال بالخادم");
  assert.equal(saveErrorText({ message: "Server Error" }), "حدث خطأ في الخادم");
  assert.equal(saveErrorText({ message: "" }), "حدث خطأ في الخادم");
  assert.equal(saveErrorText(null), "حدث خطأ في الخادم");
});

test("a save clears what it sent and keeps what was typed meanwhile", () => {
  assert.deepEqual(dropSaved({ a: "5", b: "7" }, { a: "5", b: "7" }), {});
  assert.deepEqual(dropSaved({ a: "55", b: "7", c: "1" }, { a: "5", b: "7" }), { a: "55", c: "1" });
});

test("choosing the password one already has is explained; other failures are as before", () => {
  const same = "اختر كلمة مرور جديدة تختلف عن الحالية";
  // the same code from the API and from Supabase
  assert.equal(changePasswordErrorText({ code: "same_password", message: "New password should be different from the old password." }), same);
  assert.equal(changePasswordErrorText({ code: "weak_password", message: "Weak" }), "حدث خطأ أثناء تغيير كلمة المرور");
  assert.equal(changePasswordErrorText(new Error("x")), "حدث خطأ أثناء تغيير كلمة المرور");
  assert.equal(changePasswordErrorText(null), "حدث خطأ أثناء تغيير كلمة المرور");
});
