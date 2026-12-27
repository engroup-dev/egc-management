import assert from "node:assert/strict";
import { test } from "node:test";
import { dropSaved, saveErrorText } from "./failedSave";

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
