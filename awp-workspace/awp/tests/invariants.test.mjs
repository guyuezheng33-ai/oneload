// Invariants of the verdict, checked against the rule the page ships (deploy/public/quote-desk/judge.js).
//
// These are not example tests. Each one states a property that must hold for *every* quote, then
// throws a few thousand seeded random ones at it — including quotes with holes, prices at the exact
// edges, absurd freight and zero prices. If a future edit makes a refusal comparable, or lets a hole
// print a delta, this file fails before a page does.
//
//   node --test awp-workspace/awp/tests/invariants.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { judgeQuote } from "../deploy/public/quote-desk/judge.js";
import { BANDS } from "../deploy/public/quote-desk/data/bands.js";

// The published band, not a hand-written fixture: if the band moves, these properties move with it.
const BAND = BANDS["band-phl-11"];

// Deterministic PRNG: a failing case can be reproduced exactly from the printed seed.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CASES = 20_000;

function randomQuote(next, i) {
  const pick = () => (next() < 0.18 ? null : Math.round(next() * 400) / 100);
  const certificates = next() < 0.8;
  // A fifth of the quotes are complete and priced near the edges, where the interesting cases are.
  const near = next() < 0.2;
  const unitPrice = near
    ? [BAND.low, BAND.high, BAND.low - 0.01, BAND.high + 0.01][Math.floor(next() * 4)]
    : Math.round(next() * 400) / 100;
  return {
    id: `Q-${i}`,
    supplier: "fuzz",
    origin: "PHL",
    band: BAND.id,
    unitPrice,
    freight: pick(),
    coldChain: pick(),
    certificate: certificates,
    leadDays: Math.floor(next() * 30),
  };
}

const quotes = (() => {
  const next = rng(20270111);
  return Array.from({ length: CASES }, (_, i) => randomQuote(next, i));
})();

test("a quote with a hole is never compared", () => {
  let holes = 0;
  for (const quote of quotes) {
    const missing = quote.freight === null || quote.coldChain === null || !quote.certificate;
    if (!missing) continue;
    holes += 1;
    const v = judgeQuote(quote, BAND, 11);
    assert.equal(v.verdict, "INCOMPLETE", `${quote.id} had ${JSON.stringify(quote)}`);
    assert.equal(v.deltaPct, null, `${quote.id}: a refused quote printed a delta`);
    assert.equal(v.landed, null, `${quote.id}: a refused quote printed a landed total`);
    assert.ok(v.missing.length > 0, `${quote.id}: refused without naming what is missing`);
  }
  assert.ok(holes > 1000, `only ${holes} incomplete quotes were generated — the fuzzer is not exploring`);
});

test("a complete quote is PASS exactly when its unit price is inside the band", () => {
  let complete = 0;
  for (const quote of quotes) {
    if (quote.freight === null || quote.coldChain === null || !quote.certificate) continue;
    complete += 1;
    const v = judgeQuote(quote, BAND, 11);
    const inside = quote.unitPrice >= BAND.low && quote.unitPrice <= BAND.high;
    assert.equal(v.verdict, inside ? "PASS" : "FAIL", `${quote.id} at ${quote.unitPrice}`);
    assert.equal(v.landed, Math.round((quote.unitPrice + quote.freight + quote.coldChain) * 100) / 100,
      `${quote.id}: landed is not unit + freight + cold chain`);
    assert.equal(v.missing.length, 0);
  }
  assert.ok(complete > 1000, `only ${complete} complete quotes were generated`);
});

test("raising a price never turns FAIL back into PASS", () => {
  const next = rng(7);
  for (let i = 0; i < 4000; i += 1) {
    const low = Math.round(next() * 100) / 100;
    const high = low + 0.5 + Math.round(next() * 200) / 100;
    const band = { ...BAND, low, high };
    const base = Math.max(low, Math.round((low + next() * (high - low)) * 100) / 100);
    const quote = { id: `M-${i}`, unitPrice: base, freight: 0.3, coldChain: 0.2, certificate: true };
    const raised = { ...quote, unitPrice: base + 0.01 };
    if (judgeQuote(raised, band, 11).verdict === "PASS") {
      assert.equal(judgeQuote(quote, band, 11).verdict, "PASS",
        `band ${low}-${high}: ${base + 0.01} passed but ${base} did not`);
    }
  }
});

test("the same quote twice gives the same receipt body", () => {
  const quote = { id: "Q-114", unitPrice: 1.45, freight: 0.35, coldChain: 0.15, certificate: true };
  assert.deepEqual(judgeQuote(quote, BAND, 11), judgeQuote(quote, BAND, 11));
  // And the edge is inclusive on both sides: a price exactly on the boundary is inside.
  assert.equal(judgeQuote({ ...quote, unitPrice: BAND.low }, BAND, 11).verdict, "PASS");
  assert.equal(judgeQuote({ ...quote, unitPrice: BAND.high }, BAND, 11).verdict, "PASS");
});

test("the sign of the distance matches the side of the band it is on", () => {
  for (const quote of quotes) {
    if (quote.freight === null || quote.coldChain === null || !quote.certificate) continue;
    const v = judgeQuote(quote, BAND, 11);
    if (v.deltaPct === null) continue;
    if (quote.unitPrice > BAND.high) assert.ok(v.deltaPct > 0, `${quote.id} above the band with delta ${v.deltaPct}`);
    if (quote.unitPrice < BAND.low) assert.ok(v.deltaPct < 0, `${quote.id} below the band with delta ${v.deltaPct}`);
    if (v.verdict === "PASS") assert.ok(Math.abs(v.deltaPct) <= 100, "flip percentage out of range");
  }
});