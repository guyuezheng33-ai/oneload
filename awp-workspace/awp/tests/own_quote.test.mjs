// A visitor's own quote goes through the same rule as the five worked ones: same receipt
// shape, same window, same refusal to compare a quote with holes. These tests use a fixed
// clock and no storage, so they leave nothing behind.
import test from "node:test";
import assert from "node:assert/strict";

import { QuoteDeskPage } from "../deploy/public/quote-desk/script.js";

const clock = () => "2026-12-12T09:00:00.000Z";
const fresh = () => new QuoteDeskPage(undefined, clock, null);

test("a complete typed quote is PASS with the same arithmetic as the worked quotes", () => {
  const page = fresh();
  const res = page.settleCustom({ unitPrice: "1.60", freight: "0.35", coldChain: "0.15", certificate: true });
  assert.equal(res.ok, true);
  const r = res.receipt;
  assert.equal(r.quoteId, "Y-001");
  assert.equal(r.supplier, "Your quote");
  assert.equal(r.verdict, "PASS");
  assert.equal(r.landed, 2.1);
  assert.equal(r.unitPrice, 1.6);
  assert.equal(r.flipPct, 13.5);
  assert.deepEqual(r.missing, []);
  assert.equal(r.validUntil, "2026-12-14T09:00:00.000Z");
  assert.equal(r.validity.hours, 48);
  // the typed quote gets the same band block as Q-114, so the range travels with the answer
  assert.equal(r.band.low, 1.06);
  assert.equal(r.band.high, 1.85);
  assert.equal(r.band.samples, 912);
  assert.equal(r.band.comparedAgainst, "unit price");
});

test("a typed quote with a blank cost line is INCOMPLETE and is not compared", () => {
  const page = fresh();
  const res = page.settleCustom({ unitPrice: "2.10", freight: "", coldChain: "0.15", certificate: true });
  assert.equal(res.ok, true);
  const r = res.receipt;
  assert.equal(r.verdict, "INCOMPLETE");
  assert.equal(r.landed, null);
  assert.equal(r.deltaPct, null);
  assert.equal(r.flipPct, null);
  assert.ok(r.missing.includes("freight"));
  assert.ok(!r.checks.some((c) => c.name === "band"), "no band comparison may run on a quote with holes");
});

test("a typed quote without the certificate is INCOMPLETE for that reason alone", () => {
  const page = fresh();
  const r = page.settleCustom({ unitPrice: "1.85", freight: "0.35", coldChain: "0.15", certificate: false }).receipt;
  assert.equal(r.verdict, "INCOMPLETE");
  assert.deepEqual(r.missing, ["origin certificate"]);
});

test("an out-of-range typed quote fails, above and below", () => {
  const page = fresh();
  const above = page.settleCustom({ unitPrice: "3.05", freight: "0", coldChain: "0", certificate: true }).receipt;
  assert.equal(above.verdict, "FAIL");
  assert.equal(above.deltaPct, 64.9);
  const below = page.settleCustom({ unitPrice: "1.00", freight: "0", coldChain: "0", certificate: true }).receipt;
  assert.equal(below.verdict, "FAIL");
  assert.ok(below.deltaPct < 0);
});

test("bad input is refused in a sentence, and nothing is written", () => {
  const page = fresh();
  const empty = page.settleCustom({ unitPrice: "", freight: "0.35", coldChain: "0.15", certificate: true });
  assert.equal(empty.ok, false);
  assert.equal(empty.field, "unitPrice");
  const negative = page.settleCustom({ unitPrice: "1.85", freight: "-1", coldChain: "0.15", certificate: true });
  assert.equal(negative.ok, false);
  assert.equal(negative.field, "freight");
  assert.equal(Object.keys(page.results).length, 0);
  assert.equal(page.version, 0);
});

test("worked quotes and typed quotes share one receipt sequence", () => {
  const page = fresh();
  const worked = page.settle("Q-114");
  assert.equal(worked.ok, true);
  assert.equal(worked.receipt.receiptId, "R-001");
  const typed = page.settleCustom({ unitPrice: "1.85", freight: "0.35", coldChain: "0.15", certificate: true });
  assert.equal(typed.receipt.receiptId, "R-002");
  assert.equal(typed.receipt.quoteId, "Y-001");
  assert.equal(typed.receipt.deskVersion, 2);
});

test("a typed PASS can be locked, and a lapsed one cannot", () => {
  let now = "2026-12-12T09:00:00.000Z";
  const page = new QuoteDeskPage(undefined, () => now, null);
  page.settleCustom({ unitPrice: "1.85", freight: "0.35", coldChain: "0.15", certificate: true });
  const lock = page.lockOrder({ quoteId: "Y-001", receiptId: "R-001", expectedVersion: page.version });
  assert.equal(lock.ok, true);
  assert.equal(lock.order.quoteId, "Y-001");

  now = "2026-12-20T09:00:00.000Z";
  const second = fresh();
  second.settleCustom({ unitPrice: "1.85", freight: "0.35", coldChain: "0.15", certificate: true });
  const late = new QuoteDeskPage(undefined, () => now, null);
  late.results = { ...second.results };
  late.version = second.version;
  const refused = late.checkOrder({ quoteId: "Y-001", receiptId: "R-001" });
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /lapsed/);
});