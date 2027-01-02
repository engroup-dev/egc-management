import { test } from "node:test";
import assert from "node:assert/strict";
import {
  acceptMany,
  bulkSkipReason,
  CHECK_FAILED,
  findWarnings,
  missingImages,
  openingState,
  readState,
  stillTicked,
  movementPrintHtml,
  normalizeSearch,
  outcomeWasApplied,
  sumByCurrency,
} from "./moneyReviewHelpers";
import type { MoneyMovement } from "./useMoney";

const entry = (over: Partial<MoneyMovement> = {}): MoneyMovement => ({
  id: "m1",
  kind: "cash",
  currency: "LYD",
  amount: 100,
  status: "pending",
  version: 1,
  date: "2026-12-29",
  party_name: "سالم",
  transfer_number: null,
  description: null,
  reason: null,
  files: [],
  client_receipts: [],
  project: { id: "p1", name: "مشروع", code: "P-1" },
  client_name: "زبون",
  client_payment_id: null,
  income_id: null,
  created_by: "sender",
  created_by_name: "المسجّل",
  created_at: "2026-12-29T10:00:00Z",
  submitted_at: "2026-12-29T10:00:00Z",
  reviewed_by_name: null,
  reviewed_at: null,
  ...over,
});

test("acceptMany carries on past a failure and says which failed and why", async () => {
  const tried: string[] = [];
  const result = await acceptMany(
    [
      { id: "a", version: 1 },
      { id: "b", version: 1 },
      { id: "c", version: 2 },
    ],
    async (i) => {
      tried.push(i.id);
      if (i.id === "b") throw new Error("تغيّرت الحركة");
    },
  );
  assert.deepEqual(tried, ["a", "b", "c"]);
  assert.deepEqual(result.done, ["a", "c"]);
  assert.deepEqual(result.failed, [{ id: "b", message: "تغيّرت الحركة" }]);
});

test("acceptMany sends one at a time", async () => {
  let running = 0;
  let most = 0;
  await acceptMany(
    [
      { id: "a", version: 1 },
      { id: "b", version: 1 },
    ],
    async () => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 1));
      running--;
    },
  );
  assert.equal(most, 1);
});

test("sumByCurrency never mixes currencies, and doesn't drift on cents", () => {
  assert.deepEqual(
    sumByCurrency([
      { currency: "LYD", amount: 0.1 },
      { currency: "USD", amount: 50 },
      { currency: "LYD", amount: 0.2 },
    ]),
    { LYD: 0.3, USD: 50 },
  );
  assert.deepEqual(sumByCurrency([]), { LYD: 0, USD: 0 });
});

test("bulk accept leaves out your own entries and those without a project", () => {
  assert.equal(bulkSkipReason(entry(), "me"), null);
  assert.match(bulkSkipReason(entry({ created_by: "me" }), "me") ?? "", /بنفسك/);
  assert.match(bulkSkipReason(entry({ project: null }), "me") ?? "", /المشروع/);
  assert.notEqual(bulkSkipReason(entry({ status: "returned" }), "me"), null);
});

test("search digits typed in Arabic are sent as 0-9", () => {
  assert.equal(normalizeSearch("  ١٢٬٥٠٠٫٥ "), "12٬500.5");
  assert.equal(normalizeSearch("۴۵۶"), "456");
  assert.equal(normalizeSearch("سالم"), "سالم");
});

test("a lost reply counts as done only if the entry moved as asked, by me", () => {
  const after = (status: MoneyMovement["status"], actor: string, version = 2) => ({
    ...entry({ status, version }),
    events: [{ action: "accepted", actor_id: actor }],
  });
  const sent = { action: "accept" as const, version: 1 };
  assert.equal(outcomeWasApplied(sent, after("accepted", "me"), "me"), true);
  assert.equal(outcomeWasApplied(sent, after("accepted", "other"), "me"), false);
  assert.equal(outcomeWasApplied(sent, after("pending", "me", 1), "me"), false);
  assert.equal(outcomeWasApplied(sent, after("accepted", "me", 3), "me"), false);
  const edited = {
    version: 2,
    events: [{ action: "review_edited", actor_id: "me" }],
  };
  assert.equal(
    outcomeWasApplied({ action: "edit", version: 1 }, edited, "me"),
    true,
  );
});

test("print escapes everything people typed", () => {
  const bad = `<img src=x onerror="a('b')">`;
  const html = movementPrintHtml(
    entry({
      party_name: bad,
      description: bad,
      reason: bad,
      transfer_number: bad,
      created_by_name: bad,
      client_name: bad,
      project: { id: "p", name: bad, code: bad },
    }),
    [`https://x/a.jpg?t=1&u="2`],
    "معلّقة",
  );
  assert.equal(html.includes("<img src=x"), false);
  assert.equal(html.includes("a('b')"), false);
  assert.ok(html.includes("&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;"));
  assert.ok(html.includes(`<img src="https://x/a.jpg?t=1&amp;u=&quot;2"/>`));
});

test("print shows images and counts the PDFs it can't embed", () => {
  const html = movementPrintHtml(
    entry({ files: ["u/a.pdf", "u/b.jpg"], client_receipts: ["c/d.PDF"] }),
    ["https://x/a.pdf?token=1", "https://x/b.jpg?token=2"],
    "معلّقة",
  );
  assert.equal(html.match(/<img /g)?.length, 1);
  assert.ok(html.includes("مرفق 2 ملف PDF"));
});

test("an entry that moved on since it was read needs reading again", () => {
  assert.equal(readState(null, 3), "loading");
  assert.equal(readState(3, 3), "current");
  assert.equal(readState(3, 4), "changed");
  // the reload after an own action hasn't arrived: the server will refuse
  assert.equal(readState(4, 3), "current");
});

test("a tick is dropped once its entry changes or leaves the list", () => {
  const rows = [entry({ id: "a", version: 1 }), entry({ id: "b", version: 2 })];
  assert.deepEqual(
    stillTicked(rows, { a: 1, b: 1, gone: 1 }).map((m) => m.id),
    ["a"],
  );
});

test("receipt images without a link are counted; PDFs are never embedded", () => {
  const m = entry({ files: ["u/a.jpg", "u/b.pdf"], client_receipts: ["c/d.png"] });
  assert.equal(missingImages(m, []), 2);
  assert.equal(missingImages(m, [{ path: "u/a.jpg" }]), 1);
  assert.equal(missingImages(m, [{ path: "u/a.jpg" }, { path: "c/d.png" }]), 0);
});

test("an entry is shown only once the fetch made on opening it has answered", () => {
  const fetch = { read: null, fetched: false, failed: false, fetching: true, offline: false };
  // a cached copy may be there, and is not shown
  assert.equal(openingState(fetch), "loading");
  assert.equal(openingState({ ...fetch, fetched: true, fetching: false }), "fetched");
  const failed = { ...fetch, fetched: true, failed: true, fetching: false };
  assert.equal(openingState(failed), "failed");
  assert.equal(openingState({ ...failed, fetching: true }), "loading");
  assert.equal(openingState({ ...fetch, fetching: false, offline: true }), "failed");
  // once read, a failed or running reload doesn't take the entry away
  assert.equal(openingState({ ...failed, read: 2 }), "open");
  assert.equal(openingState({ ...fetch, read: 2 }), "open");
});

test("findWarnings checks every entry once, a few at a time, and a failed check is a warning", async () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ id: `m${i}` }));
  const checked: string[] = [];
  let running = 0;
  let most = 0;
  const warnings = await findWarnings(items, async ({ id }) => {
    checked.push(id);
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 1));
    running--;
    if (id === "m3") throw new Error("offline");
    return id === "m7" ? "مكررة" : null;
  });
  assert.deepEqual(checked, items.map((i) => i.id));
  assert.equal(most, 5);
  assert.deepEqual(warnings, { m3: CHECK_FAILED, m7: "مكررة" });
});
