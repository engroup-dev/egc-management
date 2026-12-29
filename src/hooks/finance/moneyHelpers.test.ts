import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../../lib/apiError";
import {
  differsFromSent,
  isUsedKey,
  parseAmount,
  pickFiles,
  shouldRemoveUploads,
} from "./moneyHelpers";

test("reads amounts the way people type them", () => {
  for (const t of ["25000.50", "25,000.50", "٢٥٬٠٠٠٫٥٠", " ۲۵۰۰۰٫۵ "]) assert.equal(parseAmount(t), 25000.5);
  for (const t of ["", "0", "-5", "12.345", "abc"]) assert.equal(parseAmount(t), null);
});

test("a thousands separator out of place is refused, not swallowed", () => {
  for (const t of ["25,50", "1,0000", ",500", "1.000,50"]) assert.equal(parseAmount(t), null);
  assert.equal(parseAmount("1،234،567"), 1234567);
});

test("keeps the receipt when the server may have saved the entry", () => {
  assert.equal(shouldRemoveUploads(new ApiError("x", 422)), true);
  for (const e of [new Error("تعذر الاتصال بالخادم"), new ApiError("x", 500), new ApiError("x", 409)]) assert.equal(shouldRemoveUploads(e), false);
  assert.equal(shouldRemoveUploads(new ApiError("x", 408)), false);
});

test("tells a used one-time key from an upload that found its file there", () => {
  assert.equal(isUsedKey(new ApiError("x", 409, undefined, "23505")), true);
  assert.equal(isUsedKey(new ApiError("The resource already exists", 409)), false);
  assert.equal(isUsedKey(new Error("x")), false);
});

test("notices when a resend was answered with the first, older entry", () => {
  const saved = { party_name: "علي", transfer_number: null, description: "دفعة", files: ["u/1.pdf"] };
  const sent = { partyName: " علي ", transferNumber: "", description: "دفعة\n" };
  assert.equal(differsFromSent(saved, sent, ["u/1.pdf"]), false);
  assert.equal(differsFromSent(saved, { ...sent, partyName: "سالم" }, ["u/1.pdf"]), true);
  assert.equal(differsFromSent(saved, { ...sent, transferNumber: "77" }, ["u/1.pdf"]), true);
  assert.equal(differsFromSent(saved, { ...sent, description: null }, ["u/1.pdf"]), true);
  assert.equal(differsFromSent(saved, sent, ["u/1.pdf", "u/2.pdf"]), true);
});

test("takes only the accepted types, up to 10 MB, six at most", () => {
  const file = (type: string, size = 100) => ({ name: "a", type, size }) as File;
  for (const t of ["image/jpeg", "image/png", "image/webp", "application/pdf"]) {
    assert.equal(pickFiles([], [file(t)]).files.length, 1);
  }
  assert.equal(pickFiles([], [file("image/gif")]).files.length, 0);
  assert.ok(pickFiles([], [file("image/gif")]).problem);
  assert.equal(pickFiles([], [file("image/png", 10 * 1024 * 1024)]).problem, null);
  assert.equal(pickFiles([], [file("image/png", 10 * 1024 * 1024 + 1)]).files.length, 0);
  const five = Array.from({ length: 5 }, (_, i) => ({ path: `u/${i}.pdf` }));
  const picked = pickFiles(five, [file("image/png"), file("image/png")]);
  assert.equal(picked.files.length, 6);
  assert.ok(picked.problem);
});
