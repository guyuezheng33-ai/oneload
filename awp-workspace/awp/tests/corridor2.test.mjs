// The second corridor, as a test rather than a claim.
//
// The point of corridor 2 is that no rule was rewritten for it. These assertions hold the two
// files that make that true: the page hands the *same* QuoteDeskPage class a different data
// object, and judge.js — one file, no branch for MYS — returns the five verdicts the page prints.
// If someone later special-cases the onion corridor inside the rule, the verdicts here still pass
// and the vectors in component/ still pass, but the band file and these numbers will disagree.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { QuoteDeskPage } from "../deploy/public/quote-desk/script.js";
import { CORRIDOR2 } from "../deploy/public/quote-desk/data/corridor2.js";
import { BAND_MYS } from "../deploy/public/quote-desk/data/band-mys-onion.js";
import { DESK } from "../deploy/public/quote-desk/data/quotes.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const FIXED = () => "2026-12-15T02:00:00.000Z";

test("corridor 2 ships a band with its provenance, not a hand-typed range", () => {
  assert.equal(BAND_MYS.origin, "MYS");
  assert.equal(BAND_MYS.low, 0.836);
  assert.equal(BAND_MYS.median, 1.078);
  assert.equal(BAND_MYS.high, 1.675);
  assert.equal(BAND_MYS.samples, 13119);
  assert.equal(BAND_MYS.markets, 1610);
  assert.equal(BAND_MYS.outOfSample.coverage, 82.8);
  assert.equal(BAND_MYS.provider.frequency, "daily, premise level");
  assert.match(BAND_MYS.engine.paramsHash, /^sha256:/);
  assert.match(BAND_MYS.engine.snapshotHash, /^sha256:/);
  // No seasonal index was invented for a corridor with one series.
  assert.equal(BAND_MYS.season, null);
});

test("the generated band file matches the artifact it was built from", () => {
  const artifact = JSON.parse(readFileSync(
    join(ROOT, "quote_desk_v2", "artifacts", "band_mys_onion.json"), "utf8"));
  assert.equal(artifact.band.high, BAND_MYS.high);
  assert.equal(artifact.band.samples, BAND_MYS.samples);
  assert.equal(artifact.band.engine.snapshotHash, BAND_MYS.engine.snapshotHash);
  assert.equal(artifact.oos.coverage, BAND_MYS.outOfSample.coverage);
});

test("the same class judges corridor 2 without a branch: 3 PASS, 1 INCOMPLETE, 1 FAIL", () => {
  const page = new QuoteDeskPage(CORRIDOR2, FIXED, null);
  const verdicts = CORRIDOR2.quotes.map((quote) => page.settle(quote.id).receipt);
  assert.deepEqual(verdicts.map((r) => r.verdict), ["PASS", "INCOMPLETE", "FAIL", "PASS", "PASS"]);
  assert.deepEqual(verdicts.map((r) => r.receiptId), ["R-001", "R-002", "R-003", "R-004", "R-005"]);
  assert.deepEqual(verdicts.map((r) => r.landed), [1.19, null, 1.95, 1.4, 1.1]);
  assert.equal(verdicts[2].deltaPct, 6.3);
  assert.deepEqual(verdicts[1].missing, ["cold-chain surcharge", "origin certificate"]);
  // A flip percentage is printed for every PASS, because a verdict without one reads as final.
  assert.deepEqual(verdicts.map((r) => r.flipPct), [22, null, null, 27.8, 5.3]);
});

test("receipts carry the band that was used, not the band of the other corridor", () => {
  const page = new QuoteDeskPage(CORRIDOR2, FIXED, null);
  const receipt = page.settle("Q-201").receipt;
  assert.equal(receipt.band.origin, "MYS");
  assert.equal(receipt.band.low, 0.836);
  assert.equal(receipt.band.samples, 13119);
  assert.equal(receipt.currency, "USD");
  assert.equal(receipt.unit, "per kg");
  assert.equal(receipt.validity.hours, 48);
});

test("the two corridors cannot share a storage slot", () => {
  const onion = new QuoteDeskPage(CORRIDOR2, FIXED, null);
  const tomato = new QuoteDeskPage(DESK, FIXED, null);
  assert.notEqual(onion.storageKey(), tomato.storageKey());
  assert.match(onion.storageKey(), /Red onion/);
});

test("judge.js has no branch for the second corridor", () => {
  const judge = readFileSync(join(HERE, "..", "deploy", "public", "quote-desk", "judge.js"), "utf8");
  assert.ok(!/MYS|corridor|onion/i.test(judge),
    "the rule file must not know which corridor it is judging");
});