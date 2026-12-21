// evidence-age.js: how old the price evidence behind a band is on a quote date, and what that
// age allows.
//
// This is the engine's staleness model (quote_desk_v2/qd/staleness.py) applied to the desk's own
// band. The tier cut-offs and the per-commodity decay come from data/evidence-age.js, which
// tools/build_evidence_age.mjs generates from the engine's config, so the page cannot state a
// rule the engine does not use. A parity test compares this file with qd.staleness.model.
//
// The verdict does not move: judge.js still compares the unit price with the published band, and
// an old band never makes a high price look acceptable. Age decides how far the answer can be
// relied on:
//
//   fresh and aging   contract-grade: a PASS can be locked
//   stale             exploratory: settled and shown, never locked
//   expired           the desk declines to price
import { EVIDENCE } from "./data/evidence-age.js";

const DAY_MS = 86400000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const r6 = (value) => (Number.isFinite(value) ? Number(value.toFixed(6)) : null);

/** True for a real calendar date written YYYY-MM-DD. */
export function isIsoDate(text) {
  if (!ISO_DATE.test(String(text ?? ""))) return false;
  const t = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === text;
}

export function daysBetween(fromIso, toIso) {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS);
}

export function addDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function classify(ageDays, tiers = EVIDENCE.tiers) {
  if (ageDays <= tiers.fresh_max) return "fresh";
  if (ageDays <= tiers.aging_max) return "aging";
  if (ageDays <= tiers.stale_max) return "stale";
  return "expired";
}

export function widthInflation(ageDays, halfLifeDays, kappa) {
  return 1 + kappa * (Math.max(ageDays, 0) / Math.max(halfLifeDays, 1e-9));
}

/** Widen around the median in log space, as the engine does, so a bound never crosses zero. */
export function inflateBand(low, high, median, inflation) {
  if (!(median > 0) || !(low > 0) || !(high > 0)) return [low, high];
  return [
    median * Math.exp(-Math.log(median / low) * inflation),
    median * Math.exp(Math.log(high / median) * inflation),
  ];
}

/** The engine commodity a band was built for ("C1/PHL" gives "C1"), or null. */
export function commodityOf(band) {
  const cell = band && band.engine && band.engine.cell;
  return typeof cell === "string" ? cell.split("/")[0] : null;
}

export function evidenceRule(tiers = EVIDENCE.tiers) {
  return `Up to ${tiers.aging_max} days after the band's newest price a PASS is contract-grade; `
    + `up to ${tiers.stale_max} days the answer is exploratory and is never locked; `
    + "after that the desk declines to price.";
}

/**
 * How old a band's newest price is on `quoteDate`, and what that age allows.
 *
 * :param band: A band from data/bands.js (low, high, median, asOfFreshest, engine.cell).
 * :param quoteDate: YYYY-MM-DD.
 * :return: The evidence record, or null when the band has no freshest date or no fitted decay.
 */
export function evidenceAge(band, quoteDate, evidence = EVIDENCE) {
  const decay = evidence.commodities[commodityOf(band)];
  if (!band || !band.asOfFreshest || !decay || !isIsoDate(quoteDate)) return null;
  const tiers = evidence.tiers;
  const ageDays = daysBetween(band.asOfFreshest, quoteDate);
  const tier = classify(ageDays, tiers);
  const inflation = widthInflation(ageDays, decay.halfLifeDays, decay.kappa);
  const [low, high] = inflateBand(band.low, band.high, band.median, inflation);
  return {
    asOfFreshest: band.asOfFreshest,
    quoteDate,
    ageDays,
    tier,
    widthInflation: r6(inflation),
    halfLifeDays: decay.halfLifeDays,
    kappa: decay.kappa,
    bandPublished: { low: band.low, high: band.high },
    bandAged: { low: r6(low), high: r6(high) },
    contractual: tier === "fresh" || tier === "aging",
    exploratory: tier === "stale",
    contractUntil: addDays(band.asOfFreshest, tiers.aging_max),
    pricedUntil: addDays(band.asOfFreshest, tiers.stale_max),
    rule: evidenceRule(tiers),
  };
}

/** One plain sentence, the same one a tool result carries. */
export function evidenceSentence(e) {
  if (!e) return "";
  const head = `Newest price in this band: ${e.asOfFreshest}, ${e.ageDays} days before ${e.quoteDate} (${e.tier}).`;
  if (e.tier === "expired") {
    return `${head} The desk stopped pricing on this band after ${e.pricedUntil}.`;
  }
  if (e.exploratory) {
    return `${head} Exploratory: the desk shows where a quote sits, but does not lock a price on evidence this old.`;
  }
  return `${head} Contract-grade until ${e.contractUntil}; exploratory after that; `
    + `the desk stops pricing on it after ${e.pricedUntil}.`;
}
