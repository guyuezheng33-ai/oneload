// The ledger and the 48-hour window, tested as rules rather than as markup.
//
// What has to hold:
//   1. a receipt carries a window, and a lapsed receipt verifies but cannot lock;
//   2. the chain recomputes, and any edit or removal is located, not merely noticed;
//   3. the message the buyer sends carries the same numbers the receipt does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const DESK_DIR = join(HERE, "..", "deploy", "public", "quote-desk");

const {
  canonical, appendEntry, verifyChain, supplierMessage, LEDGER_VERSION,
} = await import(new URL(`file://${join(DESK_DIR, "ledger.js").replace(/\\/g, "/")}`));
const { validUntil, isLapsed, hoursLeft, receiptState, VALIDITY_HOURS } = await import(
  new URL(`file://${join(DESK_DIR, "expiry.js").replace(/\\/g, "/")}`)
);
const { QuoteDeskPage } = await import(new URL(`file://${join(DESK_DIR, "script.js").replace(/\\/g, "/")}`));
const { DESK } = await import(new URL(`file://${join(DESK_DIR, "data", "quotes.js").replace(/\\/g, "/")}`));

test("canonical serialisation does not depend on key order", () => {
  const a = canonical({ b: 1, a: [1, { d: 2, c: 3 }], e: null });
  const b = canonical({ a: [1, { c: 3, d: 2 }], e: null, b: 1 });
  assert.equal(a, b);
  assert.equal(canonical({ x: undefined, y: 1 }), '{"y":1}');
});

test("a receipt states a 48-hour window and lapses after it", () => {
  assert.equal(VALIDITY_HOURS, 48);
  assert.equal(validUntil("2026-11-20T09:00:00.000Z"), "2026-11-22T09:00:00.000Z");
  assert.equal(isLapsed("2026-11-22T09:00:00.000Z", "2026-11-22T09:00:00.000Z"), false);
  assert.equal(isLapsed("2026-11-22T09:00:00.000Z", "2026-11-22T09:00:01.000Z"), true);
  assert.equal(isLapsed(null, "2030-01-01T00:00:00.000Z"), false, "an old receipt has no window, not a broken one");
  assert.equal(hoursLeft("2026-11-22T09:00:00.000Z", "2026-11-20T09:30:00.000Z"), 47);
  assert.equal(receiptState("2026-11-22T09:00:00.000Z", "2026-11-21T00:00:00.000Z"), "current");
  assert.equal(receiptState("2026-11-22T09:00:00.000Z", "2026-11-30T00:00:00.000Z"), "lapsed");
  assert.equal(receiptState(null, "2026-11-30T00:00:00.000Z"), "no-window");
});

test("settle stamps the window; a lapsed receipt verifies but cannot lock", () => {
  let now = "2026-11-20T09:00:00.000Z";
  const page = new QuoteDeskPage(DESK, () => now, null);
  const res = page.settleCustom({ unitPrice: "1.50", freight: "0.35", coldChain: "0.15", certificate: true });
  assert.equal(res.ok, true);
  assert.equal(res.receipt.validUntil, "2026-11-22T09:00:00.000Z");
  assert.deepEqual(res.receipt.validity.hours, 48);
  assert.equal(page.checkOrder({ quoteId: "Y-001" }).ok, true);

  now = "2026-11-22T10:00:00.000Z";
  const lapsed = page.checkOrder({ quoteId: "Y-001" });
  assert.equal(lapsed.ok, false);
  assert.match(lapsed.reason, /lapsed/);
  const relock = page.lockOrder({ quoteId: "Y-001", receiptId: "R-001", expectedVersion: page.version });
  assert.equal(relock.ok, false);

  // Settling again is the way back: a new receipt, a new window, the same rule.
  const again = page.settleCustom({ unitPrice: "1.50", freight: "0.35", coldChain: "0.15", certificate: true });
  assert.equal(again.receipt.receiptId, "R-002");
  assert.equal(page.checkOrder({ quoteId: again.receipt.quoteId }).ok, true);
});

test("the chain recomputes, and an edit is located rather than merely noticed", async () => {
  const page = new QuoteDeskPage(DESK, () => "2026-11-20T09:00:00.000Z", null);
  let entries = [];
  for (const id of ["Q-114", "Q-116", "Q-117"]) {
    entries = await appendEntry(entries, page.settle(id).receipt);
  }
  assert.equal(entries.length, 3);
  assert.equal(entries[0].prev, "genesis");
  assert.equal(entries[1].prev, entries[0].hash);
  const good = await verifyChain(entries);
  assert.deepEqual(good, { ok: true, count: 3 });

  const edited = entries.map((e, i) => (i === 1 ? { ...e, landed: 0.01 } : e));
  const bad = await verifyChain(edited);
  assert.equal(bad.ok, false);
  assert.equal(bad.index, 2);

  const removed = [entries[0], entries[2]];
  const gap = await verifyChain(removed);
  assert.equal(gap.ok, false);
  assert.equal(gap.index, 2, "removing the middle entry shows up at the first entry that no longer chains");
});

test("the message carries the receipt's own numbers", async () => {
  const page = new QuoteDeskPage(DESK, () => "2026-11-20T09:00:00.000Z", null);
  const pass = page.settleCustom({ unitPrice: "1.50", freight: "0.35", coldChain: "0.15", certificate: true }).receipt;
  const text = supplierMessage(pass, { verifyUrl: "https://example.org/proof.html" });
  assert.match(text, /Y-001/);
  assert.match(text, /2 landed/);
  assert.match(text, /1\.06–1\.85/);
  assert.match(text, /2026-11-22T09:00:00\.000Z/);
  assert.match(text, /Receipt R-001/);
  assert.match(text, /https:\/\/example\.org\/proof\.html/);

  const incomplete = page.settle("Q-115").receipt;
  const ask = supplierMessage(incomplete, {});
  assert.match(ask, /cannot be compared/);
  assert.match(ask, /cold-chain surcharge/);
});

test("what the page ships is what the ledger version says", () => {
  assert.equal(LEDGER_VERSION, 1);
  const html = readFileSync(join(DESK_DIR, "index.html"), "utf8");
  assert.match(html, /id="ledger-box"/);
  assert.match(html, /id="ledger-export"/);
  assert.match(html, /href="ledger\.html"/);
  const ledgerPage = readFileSync(join(DESK_DIR, "ledger.html"), "utf8");
  assert.match(ledgerPage, /ledger-page\.js/);
});