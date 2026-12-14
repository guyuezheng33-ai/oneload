// quote.band — the desk's verdict, exposed as a protocol capability instead of a page function.
//
// Input is a quote with three cost lines; output is the verdict, the landed arithmetic, and the
// band it was compared against. The band itself is not re-derived here: it is imported from the
// product's published data, and its sha256 is pinned in method.json so a caller can prove that
// the method it ran is the method that was advertised.
import { judgeQuote } from "../../quote_desk/judge.js";
import { BANDS, BAND_SOURCE } from "../../quote_desk/data/bands.js";

export const name = "quote.band";
export const version = "2.0";
export const limits = { max_input_kb: 64, rate_per_min: 20, deterministic: true };

function toQuote(body) {
  const q = body && body.quote;
  if (!q || typeof q !== "object") throw new Error("quote.band: body.quote is required");
  const number = (value, field) => {
    if (value === null || value === undefined) return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`quote.band: ${field} must be a positive number or null`);
    return n;
  };
  return {
    id: String(q.id || "AD-HOC"),
    supplier: String(q.supplier || "unspecified"),
    origin: String(q.origin || "PHL"),
    unitPrice: number(q.unit_price, "unit_price"),
    freight: number(q.freight, "freight"),
    coldChain: number(q.cold_chain, "cold_chain"),
    certificate: Boolean(q.certificate),
    leadDays: q.lead_days === undefined ? null : Number(q.lead_days),
  };
}

export function run(body /* , ctx */) {
  const bandId = (body && body.band_id) || "band-phl-11";
  const band = BANDS[bandId];
  if (!band) throw new Error(`quote.band: unknown band ${bandId}`);
  const quote = toQuote(body);
  const verdict = judgeQuote(quote, band, body.month || 11);

  const output = {
    capability: `${name}@${version}`,
    band_id: bandId,
    verdict: verdict.verdict,
    unit_price: verdict.unitPrice,
    landed: verdict.landed,
    delta_pct: verdict.deltaPct,
    flip_pct: verdict.flipPct,
    missing_lines: verdict.missing,
    checks: verdict.checks.map((check) => ({ name: check.name, status: check.status, detail: check.detail })),
    band: {
      origin: band.origin,
      low: band.low,
      high: band.high,
      median: band.median,
      samples: band.samples,
      coverage: band.outOfSample.coverage,
      window: band.window,
    },
  };
  const inputs = {
    snapshot_hash: methodSnapshotHash(),
    n_obs: band.samples,
    as_of: "2026-11-20",
    origins: [BAND_SOURCE.url],
  };
  return { output, inputs };
}

/** The sha256 of the published band file, read from the method document at generation time. */
let snapshotHash = "sha256:unknown";
export function bindMethod(methodDoc) {
  snapshotHash = methodDoc.band_sha256;
}
function methodSnapshotHash() {
  return snapshotHash;
}

export const methodDocBase = {
  name,
  version,
  comparison: "unit price only; landed is arithmetic and is never compared to the band",
  month: 11,
  deterministic: true,
};
