import { test } from "node:test";
import assert from "node:assert/strict";
import {
  recordableMethods,
  canConfirmPayment,
  libyaToday,
  pairSignedUrls,
  isOnHold,
  differsFromHeld,
} from "./clientAppHelpers";

test("pairs each receipt with its own signed url, in the paths' order", () => {
  const paths = ["u/a.jpg", "u/b.pdf", "u/c.jpg"];
  const signed = [
    { path: "u/c.jpg", signedUrl: "https://x/c" },
    { path: "u/a.jpg", signedUrl: "https://x/a" },
    { path: "u/b.pdf", signedUrl: "https://x/b" },
  ];
  assert.deepEqual(pairSignedUrls(paths, signed), [
    { path: "u/a.jpg", url: "https://x/a" },
    { path: "u/b.pdf", url: "https://x/b" },
    { path: "u/c.jpg", url: "https://x/c" },
  ]);
});

test("a receipt whose link failed is left out without shifting the others", () => {
  // Before: failed links were filtered from a urls array that was still
  // indexed by paths, so a PDF could be shown as a photo or vice versa.
  const paths = ["u/a.jpg", "u/b.pdf", "u/c.jpg"];
  const signed = [
    { path: "u/a.jpg", signedUrl: "https://x/a" },
    { path: "u/b.pdf", signedUrl: null },
    { path: "u/c.jpg", signedUrl: "https://x/c" },
  ];
  assert.deepEqual(pairSignedUrls(paths, signed), [
    { path: "u/a.jpg", url: "https://x/a" },
    { path: "u/c.jpg", url: "https://x/c" },
  ]);
  assert.deepEqual(pairSignedUrls(paths, null), []);
});

test("libyaToday gives the date in Tripoli, not UTC", () => {
  // 2026-12-12 23:30 UTC is already 2026-12-13 01:30 in Tripoli (UTC+2)
  assert.equal(libyaToday(new Date("2026-12-12T23:30:00Z")), "2026-12-13");
  assert.equal(libyaToday(new Date("2026-12-12T10:00:00Z")), "2026-12-12");
});

test("an entry waiting for review holds its payment; a decided one does not", () => {
  assert.equal(isOnHold({ status: "pending" }), true);
  assert.equal(isOnHold({ status: "returned" }), true);
  assert.equal(isOnHold({ status: "accepted" }), false);
  assert.equal(isOnHold({ status: "declined" }), false);
  // none, or a server that doesn't send the field
  assert.equal(isOnHold(null), false);
  assert.equal(isOnHold(undefined), false);
});

const sent = {
  method: "bank" as const,
  amount: 1500,
  date: "2026-12-28",
  partyName: "سالم",
  transferNumber: "77",
  description: "دفعة",
};
const saved = {
  status: "pending" as const,
  kind: "bank" as const,
  amount: 1500,
  date: "2026-12-28",
  party_name: "سالم",
  transfer_number: "77",
  description: "دفعة",
  files: ["u/1.pdf"],
};

test("an entry that holds what was just sent is not a different one", () => {
  assert.equal(differsFromHeld(saved, sent, ["u/1.pdf"]), false);
  // the server trims and stores blanks as null
  assert.equal(
    differsFromHeld(
      { ...saved, transfer_number: null, description: null, files: [] },
      { ...sent, partyName: " سالم ", transferNumber: "", description: "  " },
      [],
    ),
    false,
  );
});

test("a resend answered with the first entry is told apart by any field", () => {
  const changes = [
    { kind: "cash" as const },
    { amount: 1501 },
    { date: "2026-12-27" },
    { party_name: "علي" },
    { transfer_number: "78" },
    { description: "غيرها" },
    { files: ["u/2.pdf"] },
  ];
  for (const change of changes) {
    assert.equal(
      differsFromHeld({ ...saved, ...change }, sent, ["u/1.pdf"]),
      true,
      JSON.stringify(change),
    );
  }
});

test("a bank request without a receipt can be confirmed only when that goes to review", () => {
  for (const status of ["sent", "seen"]) {
    assert.equal(canConfirmPayment({ status, method: "bank" }, false), false);
    assert.equal(canConfirmPayment({ status, method: "bank" }, true), true);
    assert.equal(canConfirmPayment({ status, method: "cash" }, false), true);
  }
});

test("confirming needs an open payment that is not already on hold", () => {
  for (const on of [false, true]) {
    for (const method of ["cash", "bank"] as const) {
      assert.equal(canConfirmPayment({ status: "submitted", method }, on), true);
      for (const status of ["received", "rejected", "cancelled"]) {
        assert.equal(canConfirmPayment({ status, method }, on), false);
      }
      assert.equal(canConfirmPayment({ status: "submitted", method, movement: { status: "returned" } }, on), false);
      assert.equal(canConfirmPayment({ status: "submitted", method, movement: { status: "declined" } }, on), true);
    }
  }
});

test("a client's payment is recorded only by the methods the person holds", () => {
  const on = { in_enabled: true, review: false };
  assert.deepEqual(recordableMethods({ ...on, cash: true, bank: true }), ["cash", "bank"]);
  assert.deepEqual(recordableMethods({ ...on, cash: true, bank: false }), ["cash"]);
  assert.deepEqual(recordableMethods({ ...on, cash: false, bank: true }), ["bank"]);
  assert.deepEqual(recordableMethods({ ...on, cash: false, bank: false }), []);
  // switch off, or no answer: as before, and the server decides
  assert.deepEqual(recordableMethods({ ...on, in_enabled: false, cash: false, bank: false }), ["cash", "bank"]);
  assert.deepEqual(recordableMethods(undefined), ["cash", "bank"]);
});
