import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../../lib/apiError";
import {
  amountForKind,
  canChangeKind,
  cleanMoneyText,
  differsFromSent,
  duplicateTitle,
  holdCore,
  isRefusal,
  isUsedKey,
  newSendMemory,
  parseAmount,
  pickFiles,
  rememberFailure,
  sendOutcome,
  sendCore,
  shouldRemoveUploads,
} from "./moneyHelpers";
import { saveErrorText } from "../../utils/failedSave";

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

test("a lost reply keeps the uploads, whatever refuses the retry", () => {
  const memory = newSendMemory();
  const file = {} as File;
  memory.stored.set(file, "u/1.pdf");
  assert.deepEqual(rememberFailure(memory, "a", new Error("تعذر الاتصال بالخادم"), true), []);
  assert.deepEqual(rememberFailure(memory, "a", new ApiError("Too Many Attempts.", 429), true), []);
  assert.equal(memory.stored.get(file), "u/1.pdf");
  assert.equal(memory.unanswered.has("a"), true);
  assert.equal(memory.unanswered.has("b"), false);
});

test("a definite refusal gives back the uploads to remove", () => {
  const memory = newSendMemory();
  memory.stored.set({} as File, "u/1.pdf");
  assert.deepEqual(rememberFailure(memory, "a", new ApiError("x", 422), true), ["u/1.pdf"]);
  assert.equal(memory.stored.size, 0);
  assert.equal(memory.unanswered.size, 0);
});

test("only a send that left and got no reply may be saved", () => {
  const memory = newSendMemory();
  memory.stored.set({} as File, "u/1.pdf");
  // The upload itself failed: the entry was never sent.
  rememberFailure(memory, "a", new Error("x"), false);
  // An answer, even «already used», is not a lost reply.
  rememberFailure(memory, "a", new ApiError("x", 409, undefined, "23505"), true);
  assert.equal(memory.unanswered.size, 0);
  assert.equal(memory.stored.size, 1);
  for (const status of [408, 500, 502]) rememberFailure(memory, `s${status}`, new ApiError("x", status), true);
  assert.equal(memory.unanswered.size, 3);
});

test("a send is the same one while key, kind, currency, amount, project and date are", () => {
  const v = { clientKey: "k", kind: "cash", currency: "LYD", amount: 10, projectId: "p", date: "2026-12-29" };
  const core = sendCore(v);
  const changed = { clientKey: "k2", kind: "bank", currency: "USD", amount: 11, projectId: null, date: "2026-12-28" };
  for (const [field, value] of Object.entries(changed)) {
    assert.notEqual(sendCore({ ...v, [field]: value }), core, field);
  }
  assert.equal(sendCore({ ...v, partyName: "x", description: "y", files: [1] } as typeof v), core);
});

test("the duplicate warning names what matches, and is absent when nothing does", () => {
  assert.equal(duplicateTitle({ same_amount: false, same_transfer: false }), null);
  assert.equal(duplicateTitle({ same_amount: true, same_transfer: false }), "توجد حركة بنفس المبلغ والتاريخ");
  assert.equal(
    duplicateTitle({ same_amount: true, same_transfer: true }),
    "توجد حركة بنفس المبلغ والتاريخ، ورقم الحوالة مسجّل من قبل",
  );
});

test("a hold resent after a lost reply skips the check only with the same values and key", () => {
  const memory = newSendMemory();
  const v = { paymentId: "p", method: "cash", amount: 100, date: "2026-12-29" };
  rememberFailure(memory, holdCore("k", v), new Error("no reply"), true);
  assert.equal(memory.unanswered.has(holdCore("k", { ...v })), true);
  assert.equal(memory.unanswered.has(holdCore("k", { ...v, amount: 200 })), false);
  assert.equal(memory.unanswered.has(holdCore("k2", v)), false);
});

test("only an answered 4xx is a refusal", () => {
  for (const status of [403, 404, 422]) assert.equal(isRefusal(new ApiError("x", status)), true);
  for (const e of [new ApiError("x", 500), new Error("تعذر الاتصال بالخادم"), null]) assert.equal(isRefusal(e), false);
});

test("an unchanged resend says what became of the first entry", () => {
  assert.equal(sendOutcome({ status: "pending", differs: false }), "sent");
  assert.equal(sendOutcome({ status: "returned", differs: false }), "returned");
  assert.equal(sendOutcome({ status: "accepted", differs: false }), "accepted");
  assert.equal(sendOutcome({ status: "declined", differs: false }), "older");
  for (const status of ["pending", "returned", "accepted"] as const) {
    assert.equal(sendOutcome({ status, differs: true }), "older");
  }
});

test("cash and bank can be switched only on one's own correction, with both permissions", () => {
  const own = { client_payment_id: null };
  const both = { cash: true, bank: true };
  assert.equal(canChangeKind(own, both), true);
  assert.equal(canChangeKind(own, { cash: true, bank: false }), false);
  assert.equal(canChangeKind(own, { cash: false, bank: true }), false);
  assert.equal(canChangeKind(own, undefined), false);
  assert.equal(canChangeKind(undefined, both), false);
  assert.equal(canChangeKind({ client_payment_id: "c" }, both), false);
});

test("a dollar amount never becomes dinars when cash is switched to bank", () => {
  const cash = { amountText: "500", currency: "USD", dollars: null } as const;
  const bank = amountForKind(cash, "bank");
  assert.deepEqual(bank, { amountText: "", currency: "LYD", dollars: "500" });
  assert.deepEqual(amountForKind(bank, "cash"), cash);
  assert.deepEqual(amountForKind({ ...bank, amountText: "2500" }, "cash"), {
    amountText: "2500",
    currency: "LYD",
    dollars: null,
  });
});

test("a dinar amount stays through a switch of kind", () => {
  const v = { amountText: "500", currency: "LYD", dollars: null } as const;
  assert.deepEqual(amountForKind(v, "bank"), v);
  assert.deepEqual(amountForKind(v, "cash"), v);
});

// The same as public._money_text in egc-api's money_in.sql.
test("text is cleaned the way the server stores it", () => {
  // pasted control characters: C0, delete, C1, null
  assert.equal(cleanMoneyText("a\u0001b\u0007c\u007Fd\u0085e\u009Ff\u0000g"), "abcdefg");
  // a null byte between the two halves of a line end
  assert.equal(cleanMoneyText("أ\r\u0000\nب", true), "أ\nب");
  // one line: new lines and tabs, with the spaces around them, are one space
  assert.equal(cleanMoneyText("  علي \r\n\t محمد\tسالم \n"), "علي محمد سالم");
  // plain spaces inside a line are left alone
  assert.equal(cleanMoneyText("علي  محمد"), "علي  محمد");
  // the description keeps its lines and tabs
  assert.equal(cleanMoneyText("\n سطر أول\r\nسطر\tثانٍ\rثالث\u000B \n", true), "سطر أول\nسطر\tثانٍ\nثالث");
});

test("Arabic text, joiners and direction marks stay", () => {
  for (const t of ["دفعة أولى، ١٢٬٥٠٠ د.ل", "\u200Fعلي\u200E (ABC)", "می\u200Cخواهم", "\u2067نص\u2069", "عَلِيٌّ ـ"]) {
    assert.equal(cleanMoneyText(t), t);
    assert.equal(cleanMoneyText(t, true), t);
  }
});

test("nothing left is null, and cleaning twice changes nothing", () => {
  for (const t of [null, undefined, "", "  ", "\u0001\u0002", " \n\t "]) assert.equal(cleanMoneyText(t), null);
  const once = cleanMoneyText(" \u0001 أ \u0002\n\u0003 ب ", true);
  assert.equal(cleanMoneyText(once, true), once);
});

test("a resend of pasted text is the same entry, not a different one", () => {
  const typed = { partyName: "علي\u0001\tسالم", transferNumber: "12\u0000\u009F3", description: "سطر\r\nثانٍ\u0007" };
  const stored = { party_name: "علي سالم", transfer_number: "123", description: "سطر\nثانٍ", files: ["a"] };
  assert.equal(differsFromSent(stored, typed, ["a"]), false);
  assert.equal(differsFromSent({ ...stored, description: "سطر ثانٍ" }, typed, ["a"]), true);
});

test("a file the server refuses shows its own Arabic message, and nothing counts as sent", () => {
  const refusal = new ApiError("نوع الملف غير مسموح، المسموح: JPEG أو PNG أو WebP أو PDF", 422);
  assert.equal(saveErrorText(refusal), refusal.message);
  const memory = newSendMemory();
  assert.deepEqual(rememberFailure(memory, "core", refusal, false), []);
  assert.equal(memory.unanswered.size, 0);
});
