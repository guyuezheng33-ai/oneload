// Cross-origin witnessing, tested as the rules it claims:
//   1. a witness is a signed statement by one supplier about the desk's head on one day;
//   2. editing the day it names, or the head, breaks the signature;
//   3. a witness that names a day the chain no longer has is reported as a deleted tail,
//      not smoothed over — this is the whole point of the layer;
//   4. every witness actually published in deploy/public verifies and agrees with the chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const PUBLIC = join(ROOT, "deploy", "public");
const ALMANAC_DIR = join(PUBLIC, "quote-desk", "almanac");

const { buildWitness, verifyWitness, checkAgainstChain, observedDay } =
  await import(new URL(`file://${join(ROOT, "tools", "witness.mjs").replace(/\\/g, "/")}`));
const { loadChain } = await import(new URL(`file://${join(ROOT, "tools", "almanac.mjs").replace(/\\/g, "/")}`));

const SITES = ["greenbank", "southbay", "eastport"];
const { siteSigningKey } = await import(new URL(`file://${join(ROOT, "tools", "site_key.mjs").replace(/\\/g, "/")}`));
// Deployed private keys are not in this repository; a clean clone signs with ephemeral ones.
const keys = (site) =>
  siteSigningKey(ROOT, site === "greenbank" ? "b" : site === "southbay" ? "c" : "d");

const DAY = {
  date: "2026-02-02",
  seq: 7,
  hash: "sha256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  count: 7,
};

function witness(overrides = {}) {
  return buildWitness({
    name: "greenbank",
    day: DAY,
    deskOrigin: "https://desk.example",
    witnessOrigin: "https://supplier.example",
    observedOn: "2026-02-02",
    network: "greenbank_supply",
    ...keys("greenbank"),
    ...overrides,
  });
}

test("a witness is signed by the supplier's own key and names what it saw", () => {
  const file = witness();
  assert.equal(file.kind, "oneload.almanac.witness");
  assert.equal(file.day.hash, DAY.hash);
  assert.equal(file.desk, "https://desk.example");
  assert.equal(file.witness, "https://supplier.example");
  assert.match(file.hash, /^sha256:[A-Za-z0-9_-]{43}$/);
  assert.equal(verifyWitness(file).ok, true, verifyWitness(file).problems.join("; "));
});

test("three suppliers produce three different signatures over the same day", () => {
  const sigs = SITES.map((site) => buildWitness({
    name: site, day: DAY, deskOrigin: "https://desk.example", witnessOrigin: `https://${site}.example`,
    observedOn: "2026-02-02", network: site, ...keys(site),
  }).signature.sig);
  assert.equal(new Set(sigs).size, 3);
});

test("changing the head it attests breaks the witness hash", () => {
  const file = witness();
  const edited = { ...file, day: { ...file.day, hash: "sha256:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB" } };
  const check = verifyWitness(edited);
  assert.equal(check.ok, false);
  assert.match(check.problems.join(" "), /hash is/);
});

test("changing the date it attests breaks the signature", () => {
  const file = witness();
  const edited = { ...file, day: { ...file.day, date: "2026-02-03" } };
  const check = verifyWitness(edited);
  assert.equal(check.ok, false);
  assert.match(check.problems.join(" "), /signature does not verify/);
});

test("a witness that names a day the chain still has, with the same head, agrees", () => {
  const { entries } = loadChain(ALMANAC_DIR);
  const last = entries[entries.length - 1];
  const file = witness({
    day: { date: last.date, seq: last.seq, hash: last.hash, count: entries.length },
    ...keys("southbay"),
  });
  const check = checkAgainstChain(file, entries);
  assert.equal(check.ok, true, check.problems.join("; "));
  assert.equal(check.status, "matches");
});

test("a witness naming a day the chain no longer has is reported as missing, not as agreement", () => {
  const { entries } = loadChain(ALMANAC_DIR);
  const file = witness({ day: { date: "2099-01-01", seq: 999, hash: DAY.hash, count: 999 } });
  const check = checkAgainstChain(file, entries);
  assert.equal(check.ok, false);
  assert.equal(check.status, "missing");
  assert.match(check.problems.join(" "), /no longer has that day/);
});

test("the same day with a different head is a mismatch, with both hashes named", () => {
  const { entries } = loadChain(ALMANAC_DIR);
  const last = entries[entries.length - 1];
  const file = witness({ day: { date: last.date, seq: last.seq, hash: "sha256:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC", count: 1 } });
  const check = checkAgainstChain(file, entries);
  assert.equal(check.ok, false);
  assert.equal(check.status, "mismatch");
  assert.match(check.problems.join(" "), /CCCCCCCCCCCCCCCCCCCCCCCCCCCCCC/);
});

test("every witness published in deploy/public verifies and agrees with the chain", () => {
  const { entries } = loadChain(ALMANAC_DIR);
  let seen = 0;
  for (const site of SITES) {
    const dir = join(PUBLIC, site, "witness");
    if (!existsSync(dir)) continue;
    const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
    assert.equal(index.count, index.days.length, `${site}: index count`);
    for (const row of index.days) {
      const file = JSON.parse(readFileSync(join(dir, `${row.date}.json`), "utf8"));
      assert.equal(file.day.hash, row.desk_head, `${site} ${row.date}: index head`);
      assert.equal(verifyWitness(file).ok, true, `${site} ${row.date}: ${verifyWitness(file).problems.join("; ")}`);
      assert.equal(checkAgainstChain(file, entries).ok, true, `${site} ${row.date}: ${checkAgainstChain(file, entries).problems.join("; ")}`);
      seen += 1;
    }
    assert.ok(readdirSync(dir).includes("index.json"));
  }
  assert.ok(seen >= 1, "at least one witness file is published");
});

test("the witness observes the same day the desk's index ends on", () => {
  const { index } = loadChain(ALMANAC_DIR);
  const day = observedDay(ALMANAC_DIR);
  assert.equal(day.date, index.days[index.days.length - 1].date);
  assert.equal(day.hash, index.head);
  assert.equal(day.count, index.count);
});