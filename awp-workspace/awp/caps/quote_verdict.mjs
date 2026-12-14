// quote.verdict — the v2 desk's four-state judgement, exposed as a protocol capability.
//
// This capability does not estimate anything itself. It forwards the quote to the quote desk over
// HTTP and returns the desk's signed receipt unchanged. That is deliberate and it is disclosed in
// the method document: the estimator lives in one place (the Python desk, with its snapshot and
// parameters pinned by hash), and every origin that declares this capability reaches the same
// authority. Agreement between origins therefore proves transport and signature determinism —
// it does not prove four independent estimations, and the method document says so in those words.
import { canonicalBytes } from "../core/jcs.mjs";
import { sha256Base64Url } from "../core/crypto.mjs";
import { estimateBand } from "../tools/band_parity.mjs";
import { judge as judgeLocally, loadDeskConfig } from "../tools/verdict_js.mjs";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DESK_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "quote_desk_v2");
let deskCache = null;
const desk = () => {
  if (!deskCache) {
    deskCache = {
      config: loadDeskConfig(DESK_DIR),
      bands: JSON.parse(readFileSync(join(DESK_DIR, "artifacts", "bands.json"), "utf8")),
    };
  }
  return deskCache;
};

export const name = "quote.verdict";
export const version = "1.0";
export const limits = { max_input_kb: 64, rate_per_min: 20, deterministic: true };

const DESK = process.env.QD_DESK_URL || "http://127.0.0.1:9300";
const TIMEOUT_MS = Number(process.env.QD_DESK_TIMEOUT_MS || 8000);

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function toDeskQuote(body, site) {
  const q = body && body.quote;
  if (!q || typeof q !== "object") throw fail("bad_input", "body.quote is required");
  for (const field of ["commodity", "grade", "quote_date", "price", "destination"]) {
    if (q[field] === undefined) throw fail("bad_input", `quote.${field} is required`);
  }
  const price = q.price;
  if (typeof price !== "object" || !(Number(price.value) > 0)) {
    throw fail("bad_input", "quote.price must be {value>0, unit, incoterm}");
  }
  if (!q.destination.country) throw fail("bad_input", "quote.destination.country is required");
  return {
    quote_id: String(q.id || q.quote_id || "AD-HOC"),
    commodity: String(q.commodity),
    grade: String(q.grade),
    quote_date: String(q.quote_date),
    price: {
      value: Number(price.value),
      unit: String(price.unit || "USD/kg"),
      incoterm: String(price.incoterm || "RETAIL_DOMESTIC"),
    },
    qty: q.qty ? { value: Number(q.qty.value), unit: String(q.qty.unit || "t") } : { value: null, unit: "t" },
    destination: { country: String(q.destination.country), port: String(q.destination.port || "unspecified") },
    supplier: q.supplier && q.supplier.id_hash
      ? { id_hash: String(q.supplier.id_hash), origin: String(q.supplier.origin || site.origin) }
      : {
        // Only when the caller names no supplier does the origin stand in as one. A caller-supplied
        // supplier is forwarded untouched (but the id space belongs to the caller, not to this site).
        id_hash: `sha256:${sha256Base64Url(canonicalBytes({ agent_id: site.agentId }))}`,
        origin: site.origin,
      },
  };
}

async function askDesk(quote) {
  let response;
  try {
    response = await fetch(`${DESK}/v1/quote`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(quote),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw fail("desk_unreachable", `quote desk at ${DESK} did not answer (${error.name})`);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = (payload && (payload.detail || payload.error)) || `HTTP ${response.status}`;
    throw fail("desk_refused", detail);
  }
  if (!payload || !payload.receipt_id || !payload.verdict) {
    throw fail("desk_bad_answer", "desk answered without a verdict or receipt id");
  }
  return payload;
}

// A site that sets local_estimate in its config answers with its own band as well: it runs the
// JavaScript estimator in awp/tools/band_parity.mjs (no code shared with qd/band.py) and reports
// whether its own number equals the desk's. Forwarding stays the default; this is one origin
// refusing to take the desk's word for the band.
function localEstimate(quote, band, staleness) {
  const asOf = (staleness && staleness.as_of) || quote.quote_date;
  const est = estimateBand(quote.commodity, quote.destination.country, asOf);
  if (est.status !== "ok") return { status: est.status, as_of: asOf };
  const close = (a, b) => Number(a) === Number(b);
  // The desk inflates the width by the staleness tier before it answers, so the estimator is
  // compared at band_raw: same inputs, same quantity, two implementations.
  const raw = (staleness && staleness.band_raw) || null;
  return {
    status: "ok",
    as_of: asOf,
    implementation: "awp/tools/band_parity.mjs (JavaScript; shares no code with qd/band.py)",
    band: est.band,
    median: est.median,
    n_obs: est.n_obs,
    n_market_months: est.n_market_months,
    desk_band_raw: raw,
    desk_band_effective: (band && { lo: band.lo, hi: band.hi, median: band.median }) || null,
    matches_desk: Boolean(raw)
      && close(est.band.lo, raw.lo) && close(est.band.hi, raw.hi) && close(est.median, band.median),
  };
}

// A site that sets local_verdict in its config judges the quote itself, with the JavaScript rules in
// awp/tools/verdict_js.mjs (no code shared with qd/verdict.py), and reports whether its own four-state
// answer equals the desk's. Forwarding stays the default.
function localVerdict(quote, doc) {
  const { config, bands } = desk();
  const cell = bands[`${quote.commodity}/${quote.destination.country}`];
  if (!cell) return { status: "no_cell", cell: `${quote.commodity}/${quote.destination.country}` };
  const own = judgeLocally(quote, cell, config);
  const deskBand = doc.band || null;
  const sameBand = deskBand
    ? own.band && own.band.lo === deskBand.lo && own.band.hi === deskBand.hi
    : own.band === null;
  return {
    status: "ok",
    implementation: "awp/tools/verdict_js.mjs (JavaScript; shares no code with qd/verdict.py)",
    verdict: own.verdict,
    tier: own.tier,
    band: own.band,
    width_inflation: own.width_inflation,
    matches_desk: own.verdict === doc.verdict && sameBand
      && own.tier === (doc.staleness && doc.staleness.tier),
  };
}

export async function run(body, ctx) {
  const quote = toDeskQuote(body, ctx.site);
  const doc = await askDesk(quote);

  const output = {
    capability: `${name}@${version}`,
    verdict_state: doc.verdict,
    verdict_reason: doc.verdict_reason,
    band: doc.band,
    staleness: {
      tier: doc.staleness && doc.staleness.tier,
      age_days: doc.staleness && doc.staleness.age_days,
      width_inflation: doc.staleness && doc.staleness.width_inflation,
      contractual_use: Boolean(doc.contractual_use ?? (doc.staleness && doc.staleness.contractual_use)),
      exploratory: Boolean(doc.exploratory ?? (doc.staleness && doc.staleness.exploratory)),
    },
    comparability: doc.comparability,
    detail: doc.detail || null,
    receipt_id: doc.receipt_id,
    receipt: doc,
  };

  if (ctx.site && ctx.site.localEstimate) output.local_estimate = localEstimate(quote, doc.band, doc.staleness);
  if (ctx.site && ctx.site.localVerdict) output.local_verdict = localVerdict(quote, doc);

  return {
    output,
    inputs: {
      desk_origin: DESK,
      params_hash: doc.params_hash,
      snapshot_hash: doc.snapshot_hash,
      quote_hash: doc.quote_hash,
      desk_receipt_id: doc.receipt_id,
      quote,
      note: ctx.site && ctx.site.localEstimate
        ? "estimation authority is the desk; this origin also runs its own estimator (awp/tools/band_parity.mjs) and reports matches_desk"
        : "estimation authority is the desk; this site forwards and re-signs, it does not re-estimate",
    },
  };
}

export const methodDocBase = {
  name,
  version,
  comparison: "four-state verdict on a quote; band is the desk's, not this site's",
  deterministic: true,
};
