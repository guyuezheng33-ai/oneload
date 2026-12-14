// Second implementation of the desk's judgement, in JavaScript, with no shared code.
//
// `qd/verdict.py` decides above / within / below / insufficient_data from a band document, a quote
// date and the staleness model. This file decides the same four states from the same inputs with its
// own arithmetic: the tier cut-offs, the log-space width inflation, the branch order, the reason
// code. Nothing is imported from the Python package and nothing is precomputed on its behalf.
//
// Two consumers:
//   - awp/tools/verdict_parity.mjs runs it against the Python CLI on a grid and reports the diff
//   - awp/caps/quote_verdict.mjs uses it for an origin that opts into `local_verdict`
import { readFileSync } from "node:fs";
import { join } from "node:path";

const readYamlNumber = (text, key) => {
  const hit = new RegExp(`^\\s*${key}:\\s*(-?[0-9.]+)`, "m").exec(text);
  return hit ? Number(hit[1]) : null;
};

// Python rounds to six decimals with banker's rounding on the binary value; toFixed(6) rounds
// half-up on the same binary value. They differ only on exact decimal ties, which do not occur in
// widths produced by exp/log, and the parity grid below would catch it if they did.
export const r6 = (value) => (Number.isFinite(value) ? Number(value.toFixed(6)) : null);

// params.yaml writes the tiers as a flow mapping (`tiers: {fresh_max: 15, aging_max: 45,
// stale_max: 90}`), so they are read out of that one line rather than by indentation.
const parseTiers = (text) => {
  const hit = /tiers:\s*\{([^}]*)\}/.exec(text);
  const body = hit ? hit[1] : "";
  const value = (key) => {
    const found = new RegExp(`${key}:\\s*(-?[0-9.]+)`).exec(body);
    return found ? Number(found[1]) : null;
  };
  return { fresh_max: value("fresh_max"), aging_max: value("aging_max"), stale_max: value("stale_max") };
};

const readCommodityLine = (lines, code, key) => {
  const head = lines.findIndex((line) => new RegExp(`^\\s{2}${code}:\\s*$`).test(line));
  if (head < 0) return null;
  for (const line of lines.slice(head + 1)) {
    if (/^\S/.test(line) && line.trim()) break;
    const hit = new RegExp(`^\\s+${key}:\\s*(-?[0-9.]+)`).exec(line);
    if (hit) return Number(hit[1]);
  }
  return null;
};

export const loadDeskConfig = (deskDir) => {
  const params = readFileSync(join(deskDir, "config", "params.yaml"), "utf8");
  const priors = readFileSync(join(deskDir, "config", "commodities.yaml"), "utf8");
  const incoterms = readFileSync(join(deskDir, "config", "incoterm_adjust.yaml"), "utf8");
  let calibrated = "";
  try {
    calibrated = readFileSync(join(deskDir, "config", "half_life.calibrated.yaml"), "utf8");
  } catch {
    calibrated = "";
  }

  const commodityLines = priors.split(/\r?\n/);
  const calibratedLines = calibrated.split(/\r?\n/);
  const commodities = {};
  for (const code of ["C1", "C2", "C3"]) {
    const halfLife = readCommodityLine(calibratedLines, code, "half_life_days")
      ?? readCommodityLine(commodityLines, code, "half_life_days");
    const kappa = readCommodityLine(calibratedLines, code, "kappa")
      ?? readCommodityLine(commodityLines, code, "kappa");
    commodities[code] = { half_life_days: halfLife, kappa };
  }

  return {
    tiers: parseTiers(params),
    min_markets: readYamlNumber(params, "min_markets"),
    normalize_fail_max: readYamlNumber(params, "normalize_fail_max"),
    commodities,
    // Only what the comparability note needs: whether a coefficient exists at all.
    incoterms: {
      RETAIL_DOMESTIC: { available: true, delta_pct: 0 },
      CIF: { available: /CIF:\s*\n(?:[\s\S]*?)available:\s*false/.test(incoterms), delta_pct: null },
      FOB: { available: /FOB:\s*\n(?:[\s\S]*?)available:\s*false/.test(incoterms), delta_pct: null },
    },
  };
};

const classify = (ageDays, tiers) => {
  if (ageDays <= tiers.fresh_max) return "fresh";
  if (ageDays <= tiers.aging_max) return "aging";
  if (ageDays <= tiers.stale_max) return "stale";
  return "expired";
};

const daysBetween = (from, to) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

const widthInflation = (ageDays, halfLife, kappa) =>
  1 + kappa * (Math.max(ageDays, 0) / Math.max(halfLife, 1e-9));

// Widen around the median in log space, the same way the desk does: a linear widening would cross
// zero once the factor is large enough, and log space treats an x% move down and up symmetrically.
const inflate = (lo, hi, median, inflation) => {
  if (!(median > 0) || !(lo > 0) || !(hi > 0)) return [lo, hi];
  return [
    median * Math.exp(-Math.log(median / lo) * inflation),
    median * Math.exp(Math.log(hi / median) * inflation),
  ];
};

const comparability = (quote, band) => {
  const quoteIncoterm = (quote.price && quote.price.incoterm) || "RETAIL_DOMESTIC";
  const bandIncoterm = band.incoterm || "RETAIL_DOMESTIC";
  if (quoteIncoterm === bandIncoterm) {
    return { quote_incoterm: quoteIncoterm, band_incoterm: bandIncoterm, adjusted: false, note: null };
  }
  return {
    quote_incoterm: quoteIncoterm,
    band_incoterm: bandIncoterm,
    adjusted: false,
    note: `incoterm not adjusted: quote ${quoteIncoterm} vs band ${bandIncoterm}; no coefficient exists in the ingested data`,
  };
};

export const judge = (quote, band, config) => {
  const country = quote.destination.country;
  const price = Number(quote.price.value);
  const quoteDate = quote.quote_date;
  const cmp = comparability(quote, band);
  const notes = cmp.note ? [cmp.note] : [];

  if (!band || band.status !== "ok") {
    return {
      verdict: "insufficient_data",
      reason_code: `band_unavailable:${(band && band.reason) || "unknown"}`,
      band: null,
      tier: null,
      contractual_use: false,
      exploratory: false,
      comparability: cmp,
      notes,
    };
  }

  const commodity = config.commodities[band.commodity];
  const freshest = band.staleness_inputs.as_of_freshest;
  const age = daysBetween(freshest, quoteDate);
  const tier = classify(age, config.tiers);
  const inflation = widthInflation(age, commodity.half_life_days, commodity.kappa);
  const [rawLo, rawHi] = [band.band.lo, band.band.hi];
  const [effLo, effHi] = inflate(rawLo, rawHi, band.median, inflation);

  const insufficient = (reason) => ({
    verdict: "insufficient_data",
    reason_code: reason,
    band: null,
    tier,
    contractual_use: false,
    exploratory: false,
    comparability: cmp,
    notes,
    age_days: age,
    width_inflation: r6(inflation),
  });

  if (age < 0) return insufficient("quote_date_precedes_data");
  if (Number(band.stats.n_markets || 0) < Number(config.min_markets)) return insufficient("n_markets_below_min");
  if (tier === "expired") return insufficient("staleness_expired");

  let verdict = "within";
  if (price > r6(effHi)) verdict = "above";
  else if (price < r6(effLo)) verdict = "below";

  return {
    verdict,
    reason_code: null,
    band: { lo: r6(effLo), hi: r6(effHi), median: band.median, unit: "USD/kg" },
    tier,
    contractual_use: tier === "fresh" || tier === "aging",
    exploratory: tier === "stale",
    comparability: cmp,
    notes,
    age_days: age,
    width_inflation: r6(inflation),
    country,
  };
};