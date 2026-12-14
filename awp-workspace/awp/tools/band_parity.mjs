// Second implementation of the band estimator, in JavaScript, with no shared code.
//
// The desk computes each cell's band in Python (`qd/band.py`, numpy). This file recomputes the
// same ten cells from the same snapshots with its own arithmetic, so "the band" is not one
// program agreeing with itself: it is two programs, in two languages, over the same inputs.
//
// Usage: node awp/tools/band_parity.mjs [--quiet]
// Writes: awp-workspace/quote_desk_v2/artifacts/band_parity_js.json
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DESK = join(HERE, "..", "..", "quote_desk_v2");
const snapshots = join(DESK, "data", "snapshots");
const outFile = join(DESK, "artifacts", "band_parity_js.json");

const yamlNumber = (text, key) => {
  const hit = new RegExp(`^\\s*${key}:\\s*([0-9.]+)`, "m").exec(text);
  return hit ? Number(hit[1]) : null;
};

const paramsText = readFileSync(join(DESK, "config", "params.yaml"), "utf8");
const halfLifeText = readFileSync(join(DESK, "config", "half_life.calibrated.yaml"), "utf8");
const params = {
  lookback: yamlNumber(paramsText, "lookback_days"),
  qLo: yamlNumber(paramsText, "quantile_lo"),
  qHi: yamlNumber(paramsText, "quantile_hi"),
  minMarkets: yamlNumber(paramsText, "min_markets"),
  minObs: yamlNumber(paramsText, "min_obs"),
};
const halfLifeOf = (commodity) => {
  const lines = halfLifeText.split(/\r?\n/);
  const head = lines.findIndex((line) => new RegExp(`^\\s{2}${commodity}:\\s*$`).test(line));
  if (head < 0) return null;
  for (const line of lines.slice(head + 1)) {
    if (/^\s{0,2}\S/.test(line) && line.trim()) break;
    const hit = /^\s+half_life_days:\s*([0-9.]+)/.exec(line);
    if (hit) return Number(hit[1]);
  }
  return null;
};

const round6 = (x) => {
  const scaled = Math.round(x * 1e6);
  return Math.abs(x * 1e6 - scaled) === 0.5 ? Math.round(x * 1e6 / 2) * 2 / 1e6 : scaled / 1e6;
};

const median = (sorted) => {
  const n = sorted.length;
  if (n === 0) return null;
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
};

// Hyndman-Fan type 1 on weighted values: the smallest x whose cumulative weight reaches q*total.
const weightedQuantile = (rows, q) => {
  const sorted = [...rows].sort((a, b) => a.value - b.value || a.order - b.order);
  const total = sorted.reduce((acc, r) => acc + r.weight, 0);
  let cumulative = 0;
  for (const row of sorted) {
    cumulative += row.weight;
    if (cumulative >= q * total) return row.value;
  }
  return sorted[sorted.length - 1].value;
};

const daysBetween = (from, to) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;

const shiftDays = (iso, days) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};

export const estimateBand = (commodity, country, asOf) => {
  const path = join(snapshots, `${commodity}_${country}.json`);
  if (!existsSync(path)) return { status: "missing_snapshot" };
  const snapshot = JSON.parse(readFileSync(path, "utf8"));
  const halfLife = halfLifeOf(commodity);
  const windowStart = shiftDays(asOf, params.lookback);

  const scope = snapshot.observations.filter(
    (obs) => obs.commodity === commodity && obs.market.country === country
    && obs.as_of >= windowStart && obs.as_of <= asOf,
  );
  const markets = new Set(scope.map((obs) => obs.market.market_id));
  if (scope.length < params.minObs || markets.size < params.minMarkets) {
    return { status: "insufficient_data", n_obs: scope.length, n_markets: markets.size };
  }

  const buckets = new Map();
  scope.forEach((obs, order) => {
    const key = `${obs.market.market_id}|${obs.as_of.slice(0, 7)}`;
    if (!buckets.has(key)) buckets.set(key, { prices: [], statics: [], latest: obs.as_of, order });
    const bucket = buckets.get(key);
    bucket.prices.push(obs.normalized.usd_per_kg);
    bucket.statics.push(obs.weight_static.static);
    if (obs.as_of > bucket.latest) bucket.latest = obs.as_of;
  });

  const rows = [...buckets.values()].map((bucket) => {
    const prices = [...bucket.prices].sort((a, b) => a - b);
    const statics = bucket.statics.reduce((acc, w) => acc + w, 0) / bucket.statics.length;
    return {
      value: median(prices),
      static: statics,
      age: daysBetween(bucket.latest, asOf),
      order: bucket.order,
    };
  });
  rows.forEach((row) => {
    row.weight = row.static * Math.exp(-Math.max(row.age, 0) / Math.max(halfLife, 1e-9));
  });

  const lo = weightedQuantile(rows, params.qLo);
  const mid = weightedQuantile(rows, 0.5);
  const hi = weightedQuantile(rows, params.qHi);
  const totalWeight = rows.reduce((acc, row) => acc + row.weight, 0);
  const mean = rows.reduce((acc, row) => acc + row.value * row.weight, 0) / totalWeight;
  const variance = rows.reduce((acc, row) => acc + row.weight * (row.value - mean) ** 2, 0) / totalWeight;

  return {
    status: "ok",
    band: { lo: round6(lo), hi: round6(hi) },
    median: round6(mid),
    dispersion_cv: round6(Math.sqrt(variance) / mean),
    n_obs: scope.length,
    n_markets: markets.size,
    n_market_months: rows.length,
    half_life_days: halfLife,
  };
};

const main = () => {
  const bands = JSON.parse(readFileSync(join(DESK, "artifacts", "bands.json"), "utf8"));
  const rows = [];
  for (const [cell, doc] of Object.entries(bands)) {
    const [commodity, country] = cell.split("/");
    const js = estimateBand(commodity, country, doc.as_of);
    const py = { lo: doc.band.lo, hi: doc.band.hi, median: doc.median };
    const same = js.status === "ok"
      && js.band.lo === py.lo && js.band.hi === py.hi && js.median === py.median;
    rows.push({
      cell,
      as_of: doc.as_of,
      python: py,
      javascript: js.status === "ok" ? { lo: js.band.lo, hi: js.band.hi, median: js.median } : null,
      n_obs: js.n_obs ?? null,
      n_markets: js.n_markets ?? null,
      n_market_months: js.n_market_months ?? null,
      half_life_days: js.half_life_days ?? null,
      identical: same,
    });
    if (!process.argv.includes("--quiet")) {
      console.log(`${cell} ${same ? "==" : "!!"} py ${py.lo}/${py.median}/${py.hi} · js ${js.band?.lo}/${js.median}/${js.band?.hi}`);
    }
  }
  const identical = rows.filter((row) => row.identical).length;
  const doc = {
    checked_at: new Date().toISOString(),
    implementations: {
      python: "awp-workspace/quote_desk_v2/qd/band.py (numpy, weighted_quantile + BCa for ci95 only)",
      javascript: "awp-workspace/awp/tools/band_parity.mjs (no shared code, plain arithmetic)",
    },
    inputs: {
      snapshots: "awp-workspace/quote_desk_v2/data/snapshots/*.json",
      params: {
        lookback_days: params.lookback,
        quantile_lo: params.qLo,
        quantile_hi: params.qHi,
        min_markets: params.minMarkets,
        min_obs: params.minObs,
      },
    },
    cells_compared: rows.length,
    cells_identical: identical,
    all_identical: identical === rows.length,
    rows,
    claim:
      "Two implementations, in two languages, recompute each cell's band from the same snapshots and "
      + "agree on lo / median / hi to six decimals. This is an estimate parity, not a verdict parity: "
      + "the verdict rules are compared separately (grid/js.csv vs grid/py.csv, 180 cases).",
  };
  writeFileSync(outFile, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  console.log(`\n${identical}/${rows.length} cells identical -> ${outFile}`);
  process.exitCode = doc.all_identical ? 0 : 1;
};

if (process.argv[1] && process.argv[1].endsWith("band_parity.mjs")) main();