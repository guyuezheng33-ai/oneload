#!/usr/bin/env node
// Conformance: does your implementation of the One Load rule make the same calls?
//
//   node component/check_vectors.mjs                       # against the desk's own judge.js
//   node component/check_vectors.mjs ./my-judge.mjs        # against yours
//
// Your module must export `judgeQuote(quote, band, month)` and return
// `{ verdict, landed, deltaPct, missing }` with the desk's rounding: landed to 2 decimals,
// deltaPct to 1, `null` where the desk prints nothing. That is the whole contract, and the
// cases include both edges, four refusal shapes, and the case where a large freight bill must
// not change a PASS.
//
// The file carries two corridors: Philippine tomatoes (the original twelve vectors) and
// Malaysian red onion (twelve more, against a band built from a different provider by the same
// estimator). One implementation has to satisfy both — an implementation that only fits the
// first band is fitted to a dataset, not to the rule.
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..");
const candidates = [
  join(HERE, "..", "judge.js"), // published layout: component/ sits beside the desk
  join(REPO, "awp-workspace", "awp", "deploy", "public", "quote-desk", "judge.js"), // repo layout
];
const target = process.argv[2]
  ? resolve(process.argv[2])
  : candidates.find((path) => existsSync(path)) || candidates[0];

const doc = JSON.parse(readFileSync(join(HERE, "vectors.json"), "utf8"));
const { judgeQuote } = await import(pathToFileURL(target).href);
if (typeof judgeQuote !== "function") {
  console.error(`${target} does not export judgeQuote(quote, band, month)`);
  process.exit(2);
}

const groups = [{
  name: `corridor 1 — ${doc.band.origin} tomatoes`,
  band: doc.band,
  month: doc.month ?? 11,
  cases: doc.cases,
}];
if (doc.secondCorridor) {
  groups.push({
    name: `corridor 2 — ${doc.secondCorridor.band.origin} onion`,
    band: doc.secondCorridor.band,
    month: doc.secondCorridor.month ?? doc.month ?? 11,
    cases: doc.secondCorridor.cases,
  });
}

let failed = 0;
let total = 0;
const count = groups.reduce((n, group) => n + group.cases.length, 0);
console.log(`One Load — ${count} conformance vectors over ${groups.length} corridor(s) against ${target}\n`);

for (const group of groups) {
  console.log(`## ${group.name}`);
  for (const [index, testCase] of group.cases.entries()) {
    total += 1;
    const got = judgeQuote(testCase.quote, group.band, group.month);
    const want = testCase.expect;
    const diffs = [];
    for (const key of ["verdict", "landed", "deltaPct"]) {
      if ((got[key] ?? null) !== (want[key] ?? null)) diffs.push(`${key}: want ${want[key]} got ${got[key]}`);
    }
    const gotMissing = [...(got.missing || [])].sort().join("|");
    const wantMissing = [...(want.missing || [])].sort().join("|");
    if (gotMissing !== wantMissing) diffs.push(`missing: want [${wantMissing}] got [${gotMissing}]`);

    const ok = diffs.length === 0;
    if (!ok) failed += 1;
    console.log(`${ok ? "PASS" : "FAIL"}  ${String(index + 1).padStart(2, "0")}. ${testCase.id}`
      + (ok ? `  ${want.verdict}${want.landed !== null ? ` landed ${want.landed}` : ""}${want.deltaPct !== null ? ` delta ${want.deltaPct}%` : ""}`
          : `\n      ${diffs.join("\n      ")}`));
  }
  console.log("");
}

console.log(failed === 0
  ? `${total}/${total} — this implementation is One Load-compatible on the published vectors, `
    + "in both corridors."
  : `${total - failed}/${total} — not compatible yet.`);
process.exit(failed === 0 ? 0 : 1);