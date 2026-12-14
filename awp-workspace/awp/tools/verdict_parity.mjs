// Verdict parity: the JavaScript judgement (awp/tools/verdict_js.mjs) against the Python desk.
//
// For every cell in artifacts/bands.json this sweeps price × quote date × incoterm, asks the desk
// (`python -m qd quote --file … --out …`, receipts written to a temp dir so the repository stays
// clean) and asks the JavaScript implementation the same question. It reports, case by case, whether
// verdict, reason code, effective band, tier and width inflation agree.
//
// Usage: node awp/tools/verdict_parity.mjs [--python <interpreter>] [--quiet]
// Writes: awp-workspace/quote_desk_v2/artifacts/verdict_parity_js.json
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { loadDeskConfig, judge, r6 } from "./verdict_js.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DESK = join(HERE, "..", "..", "quote_desk_v2");
const BANDS = join(DESK, "artifacts", "bands.json");
const OUT = join(DESK, "artifacts", "verdict_parity_js.json");

const argOf = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
};

// Prefer the repository's own virtualenv, the same way scripts/demo.mjs does: a bare `python`
// on PATH may be a system interpreter without `cryptography`, which turns a parity run into an
// import error that looks like a parity failure.
function defaultPython() {
  const root = join(HERE, "..", "..", "..");
  const candidates = [
    join(root, ".venv", "Scripts", "python.exe"),
    join(root, ".venv", "bin", "python"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return "python";
}

const PYTHON = argOf("python", process.env.QD_PYTHON || defaultPython());
const QUIET = process.argv.includes("--quiet");
const CONCURRENCY = Number(argOf("concurrency", "8"));

const bands = JSON.parse(readFileSync(BANDS, "utf8"));
const config = loadDeskConfig(DESK);

const shift = (iso, days) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const GRADES = { C1: "RTL-A", C2: "RTL-B", C3: "RTL-C" };

const quoteFor = (cell, price, date, incoterm) => ({
  quote_id: `parity-${cell.commodity}-${cell.country}-${price}-${date}-${incoterm}`,
  commodity: cell.commodity,
  grade: GRADES[cell.commodity],
  quote_date: date,
  price: { value: Number(price.toFixed(6)), unit: "USD/kg", incoterm },
  qty: { value: 20, unit: "t" },
  destination: { country: cell.country, port: "unspecified" },
  supplier: { id_hash: "sha256:parity-harness", origin: "http://127.0.0.1:9299" },
});

const cases = [];
for (const [key, cell] of Object.entries(bands)) {
  const lo = cell.band.lo;
  const hi = cell.band.hi;
  const mid = (lo + hi) / 2;
  const prices = [Number((lo * 0.8).toFixed(6)), lo, Number(mid.toFixed(6)), hi, Number((hi * 1.3).toFixed(6))];
  const dates = [
    cell.staleness_inputs.as_of_freshest,
    shift(cell.staleness_inputs.as_of_freshest, 16),
    shift(cell.staleness_inputs.as_of_freshest, 38),
    shift(cell.staleness_inputs.as_of_freshest, 68),
    shift(cell.staleness_inputs.as_of_freshest, 120),
  ];
  for (const date of dates) {
    for (const price of prices) cases.push({ key, cell, quote: quoteFor(cell, price, date, "RETAIL_DOMESTIC") });
  }
  // One comparability case per cell: a CIF quote against a retail band, no coefficient exists.
  cases.push({ key, cell, quote: quoteFor(cell, mid, dates[0], "CIF") });
}

const runPython = (dir, quoteFile, outFile) => new Promise((resolve, reject) => {
  execFile(
    PYTHON,
    ["-m", "qd", "quote", "--file", quoteFile, "--out", outFile],
    { cwd: DESK, timeout: 120000 },
    (error, stdout) => (error ? reject(new Error(`${error.message} ${stdout}`)) : resolve(outFile)),
  );
});

const tmp = mkdtempSync(join(tmpdir(), "qd-parity-"));
let cursor = 0;
const results = [];

const worker = async () => {
  while (cursor < cases.length) {
    const index = cursor++;
    const item = cases[index];
    const quoteFile = join(tmp, `q${index}.json`);
    const outFile = join(tmp, `r${index}.json`);
    writeFileSync(quoteFile, JSON.stringify(item.quote), "utf8");
    await runPython(DESK, quoteFile, outFile);
    const receipt = JSON.parse(readFileSync(outFile, "utf8"));
    const js = judge(item.quote, item.cell, config);
    // A receipt does not carry reason_code as its own field; the code is one entry in
    // verdict_reason. Read it from there rather than assuming a key that the receipt omits.
    const CODE = /^(band_unavailable|staleness_expired|quote_date_precedes_data|n_markets_below_min|normalize_fail_rate_over_30pct)/;
    const pyReason = (receipt.verdict_reason || []).find((line) => CODE.test(line)) || null;
    const py = {
      verdict: receipt.verdict,
      reason_code: pyReason,
      lo: receipt.band ? receipt.band.lo : null,
      hi: receipt.band ? receipt.band.hi : null,
      tier: receipt.staleness ? receipt.staleness.tier : null,
      width_inflation: receipt.staleness ? receipt.staleness.width_inflation : null,
      contractual_use: Boolean(receipt.contractual_use ?? receipt.staleness?.contractual_use),
      exploratory: Boolean(receipt.exploratory ?? receipt.staleness?.exploratory),
    };
    const same = js.verdict === py.verdict
      && (js.reason_code ?? null) === py.reason_code
      && (js.band ? js.band.lo : null) === py.lo
      && (js.band ? js.band.hi : null) === py.hi
      && js.tier === py.tier
      && js.width_inflation === py.width_inflation
      && js.contractual_use === py.contractual_use
      && js.exploratory === py.exploratory;
    results.push({
      cell: item.key,
      quote: { price: item.quote.price.value, date: item.quote.quote_date, incoterm: item.quote.price.incoterm },
      python: py,
      javascript: {
        verdict: js.verdict,
        reason_code: js.reason_code ?? null,
        lo: js.band ? js.band.lo : null,
        hi: js.band ? js.band.hi : null,
        tier: js.tier,
        width_inflation: js.width_inflation,
        contractual_use: js.contractual_use,
        exploratory: js.exploratory,
      },
      identical: same,
    });
  }
};

await Promise.all(Array.from({ length: Math.min(CONCURRENCY, cases.length) }, worker));
rmSync(tmp, { recursive: true, force: true });

results.sort((a, b) => (a.cell + a.quote.date + a.quote.price).localeCompare(b.cell + b.quote.date + b.quote.price));
const identical = results.filter((row) => row.identical).length;
const mismatches = results.filter((row) => !row.identical);

if (!QUIET) {
  for (const row of mismatches.slice(0, 12)) {
    console.log(`${row.cell} ${row.quote.date} ${row.quote.price} ${row.quote.incoterm} !! py ${row.python.verdict} js ${row.javascript.verdict}`);
  }
}

const byVerdict = {};
for (const row of results) {
  byVerdict[row.python.verdict] = (byVerdict[row.python.verdict] || 0) + 1;
}

const doc = {
  checked_at: new Date().toISOString(),
  implementations: {
    python: "awp-workspace/quote_desk_v2/qd/verdict.py + qd/staleness.py, driven through `python -m qd quote`",
    javascript: "awp-workspace/awp/tools/verdict_js.mjs (no shared code, plain arithmetic)",
  },
  harness: "awp-workspace/awp/tools/verdict_parity.mjs",
  cells: Object.keys(bands).length,
  cases: results.length,
  cases_identical: identical,
  all_identical: identical === results.length,
  by_python_verdict: byVerdict,
  claim: "The four-state judgement — above / within / below / insufficient_data, with the staleness "
    + "tier, the log-space width inflation and the reason code — is computed twice: once in Python by "
    + "the desk, once in JavaScript with no shared code. The grid sweeps price × quote date × incoterm "
    + "over every cell; identical means verdict, reason code, effective band, tier, inflation and the "
    + "contractual_use / exploratory flags all agree.",
  mismatches: mismatches.slice(0, 20),
  rows: results,
};

writeFileSync(OUT, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
console.log(`\n${identical}/${results.length} cases identical -> ${OUT}`);
process.exitCode = doc.all_identical ? 0 : 1;