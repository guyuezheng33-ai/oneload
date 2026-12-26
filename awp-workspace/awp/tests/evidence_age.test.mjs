// The desk's price-evidence rule is the engine's, and the desk applies it to its own band.
//
// Three things are pinned here. The generated rule file matches the engine's config. The browser
// arithmetic reproduces the engine's published staleness table (NUMBERS.md §4) for all 19 cells,
// meaning age, tier, width multiplier and contract-grade flag, and for C1/PHL the effective band
// too. And the desk behaves as the page says: worked quotes are dated the day the band was
// published, a typed quote carries its own date, stale evidence is settled but never locked,
// expired evidence is declined, and a band without a fitted decay is left alone.
//
// Run from the awp package:  npm test   (Node 22, zero dependencies)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { checkEvidenceAge } from "../tools/build_evidence_age.mjs";
import { loadDeskConfig } from "../tools/verdict_js.mjs";
import { EVIDENCE } from "../deploy/public/quote-desk/data/evidence-age.js";
import {
  addDays, classify, daysBetween, evidenceAge, inflateBand, widthInflation,
} from "../deploy/public/quote-desk/evidence-age.js";
import { BANDS } from "../deploy/public/quote-desk/data/bands.js";
import { CORRIDOR2 } from "../deploy/public/quote-desk/data/corridor2.js";
import { QuoteDeskPage } from "../deploy/public/quote-desk/script.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const QD = join(HERE, "..", "..", "quote_desk_v2");
const BAND = BANDS["band-phl-11"];
const at = (iso) => () => iso;
const LOT = { unitPrice: "1.50", freight: "0.35", coldChain: "0.15", certificate: true };

test("the generated rule file matches the engine's config", () => {
  assert.equal(checkEvidenceAge().ok, true, "data/evidence-age.js is stale: run node tools/build_evidence_age.mjs");
  const config = loadDeskConfig(QD);
  assert.deepEqual(EVIDENCE.tiers, config.tiers);
  for (const code of ["C1", "C2", "C3"]) {
    assert.equal(EVIDENCE.commodities[code].halfLifeDays, config.commodities[code].half_life_days);
    assert.equal(EVIDENCE.commodities[code].kappa, config.commodities[code].kappa);
  }
});

test("tier cut-offs fall where the engine puts them", () => {
  const { fresh_max: fresh, aging_max: aging, stale_max: stale } = EVIDENCE.tiers;
  assert.equal(classify(fresh), "fresh");
  assert.equal(classify(fresh + 1), "aging");
  assert.equal(classify(aging), "aging");
  assert.equal(classify(aging + 1), "stale");
  assert.equal(classify(stale), "stale");
  assert.equal(classify(stale + 1), "expired");
});

test("the browser reproduces the engine's published staleness table, all 19 cells", () => {
  const numbers = readFileSync(join(QD, "NUMBERS.md"), "utf8");
  const section = numbers.split("## 4.")[1].split("## 5.")[0];
  const rows = [...section.matchAll(
    /^\| (C\d)\/([A-Z]{3}) \| (\d{4}-\d{2}-\d{2}) \| (\d+) \| (\w+) \| ([\d.]+) \| ([\d.]+)–([\d.]+) \| (是|否) \|$/gm,
  )];
  assert.equal(rows.length, 19, "NUMBERS.md §4 should list 19 cells");
  for (const [, code, market, , age, tier, multiplier, , , grade] of rows) {
    const decay = EVIDENCE.commodities[code];
    assert.equal(classify(Number(age)), tier, `${code}/${market} tier`);
    assert.equal(widthInflation(Number(age), decay.halfLifeDays, decay.kappa).toFixed(3), multiplier, `${code}/${market} multiplier`);
    assert.equal(tier === "fresh" || tier === "aging", grade === "是", `${code}/${market} contract-grade`);
  }
  const measuredOn = new Set(rows.map(([, , , freshest, age]) => addDays(freshest, Number(age))));
  assert.equal(measuredOn.size, 1, "every row should be aged to the same day");
  const phl = rows.find(([, code, market]) => code === "C1" && market === "PHL");
  assert.equal(phl[3], BAND.asOfFreshest, "the board band's freshest date is the engine cell's");
});

test("38 days after the newest price gives the published 0.934-2.316", () => {
  const measured = addDays(BAND.asOfFreshest, 38);
  const e = evidenceAge({ ...BAND, low: BAND.base.low, high: BAND.base.high, median: BAND.base.median }, measured);
  assert.equal(e.ageDays, 38);
  assert.equal(e.tier, "aging");
  assert.equal(e.bandAged.low.toFixed(3), "0.934");
  assert.equal(e.bandAged.high.toFixed(3), "2.316");
  const [low, high] = inflateBand(BAND.low, BAND.high, BAND.median, 1);
  assert.deepEqual([low, high], [BAND.low, BAND.high], "a multiplier of 1 leaves the band as published");
});

test("the worked quotes are dated the day the band was published, and a PASS can be locked", () => {
  const page = new QuoteDeskPage(undefined, at("2026-12-16T09:00:00.000Z"), null);
  const r = page.settle("Q-114").receipt;
  assert.equal(r.quoteDate, BAND.asOf);
  assert.equal(r.evidence.ageDays, daysBetween(BAND.asOfFreshest, BAND.asOf));
  assert.equal(r.evidence.tier, "fresh");
  assert.equal(r.evidence.contractual, true);
  assert.match(r.evidenceNote, /Contract-grade until/);
  const lock = page.lockOrder({ quoteId: "Q-114", receiptId: r.receiptId, expectedVersion: page.version });
  assert.equal(lock.ok, true);
});

test("a typed quote on stale evidence keeps its verdict, and is never locked", () => {
  const page = new QuoteDeskPage(undefined, at("2027-01-11T09:00:00.000Z"), null);
  const res = page.settleCustom({ ...LOT, quoteDate: "2027-01-11" });
  assert.equal(res.ok, true);
  assert.equal(res.receipt.verdict, "PASS", "the age never moves the verdict");
  assert.equal(res.receipt.evidence.tier, "stale");
  assert.equal(res.receipt.evidence.exploratory, true);
  const check = page.checkOrder({ quoteId: res.receipt.quoteId });
  assert.equal(check.ok, false);
  assert.equal(check.field, "evidence");
  assert.match(check.reason, /exploratory/);
  const lock = page.lockOrder({ quoteId: res.receipt.quoteId, receiptId: res.receipt.receiptId, expectedVersion: page.version });
  assert.equal(lock.ok, false);
  assert.equal(page.order, null);
});

test("past the stale limit the desk declines to price, and writes nothing", () => {
  const page = new QuoteDeskPage(undefined, at("2027-01-20T09:00:00.000Z"), null);
  const res = page.settleCustom({ ...LOT, quoteDate: addDays(BAND.asOfFreshest, EVIDENCE.tiers.stale_max + 1) });
  assert.equal(res.ok, false);
  assert.equal(res.field, "quoteDate");
  assert.match(res.reason, /declines to price/);
  assert.deepEqual(page.results, {});
  assert.equal(page.seq, 0);
});

test("a quote dated before the band's newest price, or on no real day, is refused", () => {
  const page = new QuoteDeskPage(undefined, at("2026-12-16T09:00:00.000Z"), null);
  const early = page.settleCustom({ ...LOT, quoteDate: addDays(BAND.asOfFreshest, -1) });
  assert.equal(early.ok, false);
  assert.equal(early.field, "quoteDate");
  assert.match(early.reason, /prices that existed on its date/);
  for (const bad of ["2026-02-30", "16/12/2026", "tomorrow"]) {
    const res = page.settleCustom({ ...LOT, quoteDate: bad });
    assert.equal(res.ok, false, bad);
    assert.equal(res.field, "quoteDate", bad);
  }
  assert.deepEqual(page.results, {});
});

test("a typed quote with no date is judged on the worked quotes' date, as before", () => {
  const page = new QuoteDeskPage(undefined, at("2026-12-12T09:00:00.000Z"), null);
  const res = page.settleCustom({ unitPrice: "1.85", freight: "0.35", coldChain: "0.15", certificate: true });
  assert.equal(res.receipt.quoteDate, BAND.asOf);
  assert.equal(res.receipt.evidence.contractual, true);
  assert.equal(page.checkOrder({ quoteId: res.receipt.quoteId }).ok, true);
});

test("the read action answers for any date, defaults to today, and the state carries both", () => {
  const page = new QuoteDeskPage(undefined, at("2026-12-16T09:00:00.000Z"), null);
  const today = page.evidenceFor();
  assert.equal(today.ok, true);
  assert.equal(today.evidence.quoteDate, "2026-12-16");
  assert.equal(today.evidence.ageDays, daysBetween(BAND.asOfFreshest, "2026-12-16"));
  assert.match(today.sentence, /Newest price in this band/);
  assert.equal(page.evidenceFor(BAND.asOf).evidence.tier, "fresh");
  assert.equal(page.evidenceFor("2026-02-30").ok, false);
  const state = page.getState();
  assert.equal(state.evidence.boardQuoteDate, BAND.asOf);
  assert.equal(state.evidence.board.tier, "fresh");
  assert.equal(state.evidence.today.quoteDate, "2026-12-16");
});

test("a band without a fitted decay (the second corridor) is left alone", () => {
  const page = new QuoteDeskPage(CORRIDOR2, at("2026-12-16T09:00:00.000Z"), null);
  const r = page.settle(page.quoteIds()[0]).receipt;
  assert.equal(r.evidence, null);
  assert.equal(r.quoteDate, null);
  assert.equal(r.evidenceNote, "");
  assert.equal(page.evidenceFor().ok, false);
});
