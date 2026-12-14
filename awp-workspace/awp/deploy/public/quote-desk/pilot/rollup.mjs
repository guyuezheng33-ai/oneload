#!/usr/bin/env node
// The pilot instrument. Point it at a week of recorded quotes and it answers two questions:
// does every recorded verdict match what the desk would have decided, and what did the week cost
// the buyer in spread?
//
//   node pilot/rollup.mjs                          # pilot/quotes.csv
//   node pilot/rollup.mjs pilot/example-week.csv   # the worked example
//
// It never trusts the `verdict` column. It recomputes from the four numbers a supplier actually
// sent, using the same judge.js the desk serves, so a sheet that disagrees with the desk is an
// error here rather than a nice number in a submission.
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..");
// Two layouts have to work: this folder inside the repo, and this folder as published on the desk
// (where judge.js sits one level up). A judge who downloads the pilot kit gets the second one.
const siteCandidates = [
  join(HERE, ".."), // published: pilot/ sits beside the desk
  join(REPO, "awp-workspace", "awp", "deploy", "public", "quote-desk"), // repo layout
];
const SITE = siteCandidates.find((path) => existsSync(join(path, "judge.js"))) || siteCandidates[0];
const csvPath = resolve(process.argv[2] || join(HERE, "quotes.csv"));

const { judgeQuote } = await import(pathToFileURL(join(SITE, "judge.js")).href);
const { BANDS } = await import(pathToFileURL(join(SITE, "data", "bands.js")).href);
const band = BANDS["band-phl-11"];
const month = Number(process.env.PILOT_MONTH || 11);

function parseCsvLine(line) {
  const cells = [];
  let cell = "";
  let quoted = false;
  for (const char of line) {
    if (quoted) {
      if (char === '"') quoted = false;
      else cell += char;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ",") {
      cells.push(cell);
      cell = "";
    } else cell += char;
  }
  cells.push(cell);
  return cells;
}

const rows = readFileSync(csvPath, "utf8")
  .split(/\r?\n/)
  .filter((line) => line.trim() !== "")
  .map((line) => parseCsvLine(line));
const header = rows.shift();
const field = (row, name) => {
  const index = header.indexOf(name);
  return index === -1 ? "" : (row[index] ?? "").trim();
};
const num = (value) => (value === "" ? null : Number(value));

const seen = [];
const problems = [];
for (const row of rows) {
  const id = field(row, "id");
  if (!id) continue;
  const unitPrice = num(field(row, "unit_price"));
  const freight = num(field(row, "freight"));
  const coldChain = num(field(row, "cold_chain"));
  const certificateRaw = field(row, "certificate").toLowerCase();
  const certificate = certificateRaw === "true" ? true : certificateRaw === "false" ? false : null;
  const incomplete = unitPrice === null || freight === null || coldChain === null || certificate === null;

  if (incomplete) {
    const recorded = field(row, "verdict");
    if (recorded && recorded !== "INCOMPLETE") {
      problems.push(`${id}: incomplete row recorded as ${recorded}`);
    }
    seen.push({ id, state: "pending", complete: false, recorded });
    continue;
  }

  const verdict = judgeQuote(
    {
      id,
      supplier: field(row, "supplier"),
      origin: "PHL",
      band: "band-phl-11",
      unitPrice,
      freight,
      coldChain,
      certificate,
      leadDays: num(field(row, "lead_days")),
    },
    band,
    month,
  );
  const recorded = field(row, "verdict");
  if (recorded && recorded !== verdict.verdict) {
    problems.push(`${id}: recorded ${recorded}, desk would decide ${verdict.verdict}`);
  }
  if (!recorded) problems.push(`${id}: complete quote with no verdict recorded`);
  // The desk's own invariant: a refusal may not carry a landed cost or a percentage.
  if (verdict.verdict === "INCOMPLETE" && (verdict.landed !== null || verdict.deltaPct !== null)) {
    problems.push(`${id}: refusal printed a price judgement`);
  }
  seen.push({ id, state: verdict.verdict, complete: true, verdict, unitPrice, recorded, receivedAt: field(row, "received_at"), lockedAt: field(row, "locked_at") });
}

const decided = seen.filter((entry) => entry.complete);
const count = (state) => decided.filter((entry) => entry.state === state).length;
const passes = decided.filter((entry) => entry.state === "PASS");
const median = (values) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const passMedian = median(passes.map((entry) => entry.unitPrice));
const minutesToReceipt = decided
  .filter((entry) => entry.lockedAt && entry.receivedAt)
  .map((entry) => (new Date(entry.lockedAt) - new Date(entry.receivedAt)) / 60000);

console.log(`Pilot rollup — ${csvPath}`);
console.log(`band band-phl-11: ${band.low}–${band.high}, median ${band.median} (${band.samples} samples)\n`);
console.log(`rows                 ${seen.length}`);
console.log(`still open           ${seen.filter((entry) => !entry.complete).length}`);
console.log(`decided              ${decided.length}  (PASS ${count("PASS")} / INCOMPLETE ${count("INCOMPLETE")} / FAIL ${count("FAIL")})`);
console.log(`accepted median      ${passMedian === null ? "—" : passMedian.toFixed(2)} vs band median ${band.median}` +
  (passMedian === null ? "" : `  (${(((passMedian - band.median) / band.median) * 100).toFixed(1)}%)`));
console.log(`refusals w/ a price  ${decided.filter((entry) => entry.state === "INCOMPLETE" && entry.verdict.deltaPct !== null).length}`);
console.log(`median minutes to receipt ${minutesToReceipt.length ? median(minutesToReceipt).toFixed(0) : "—"}` +
  (minutesToReceipt.length ? `  (n=${minutesToReceipt.length})` : ""));

if (problems.length > 0) {
  console.log(`\n${problems.length} problem(s):`);
  for (const problem of problems) console.log(`  - ${problem}`);
  process.exit(1);
}
console.log("\nSheet agrees with the desk on every complete row.");
