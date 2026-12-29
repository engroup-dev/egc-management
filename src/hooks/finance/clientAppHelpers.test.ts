import { test } from "node:test";
import assert from "node:assert/strict";
import {
  libyaToday,
  pairSignedUrls,
  isOnHold,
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
