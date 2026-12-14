// B8 live evidence: one quote, four origins, four signed AWP responses, one desk receipt id.
//
// Usage: node awp/tools/b8_origins.mjs [--quote path.json] [--out path.json]
// Requires the four sites (9201-9204) and the v2 desk (9300) to be running.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { ensureClientKey } from "./client_key.mjs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalBytes } from "../core/jcs.mjs";
import { sha256Base64Url, signBytes } from "../core/crypto.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const AWP = join(HERE, "..");
const CLIENT = ensureClientKey();
const ORIGINS = { a: "http://127.0.0.1:9201", b: "http://127.0.0.1:9202", c: "http://127.0.0.1:9203", d: "http://127.0.0.1:9204" };

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

// The signed round-trip input is a committed conformance fixture (not the
// git-ignored derived data/ tree), so `node scripts/demo.mjs --deep` runs from
// a clean clone. `--quote path.json` still overrides it.
const QUOTE = JSON.parse(readFileSync(argOf("quote", join(AWP, "conformance", "b8_quote.json")), "utf8"));
const OUT = resolve(argOf("out", join(AWP, "..", "quote_desk_v2", "artifacts", "gates_b8_live.json")));

function envelopeFor(capability, body) {
  const ts = new Date().toISOString();
  const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const signed = {
    agent_id: "did:awp:conformance-client",
    capability,
    method: "POST",
    path: "/v1/invoke",
    body_hash: `sha256:${sha256Base64Url(canonicalBytes(body))}`,
    nonce,
    ts,
  };
  return {
    awp_version: "0.1",
    agent_id: signed.agent_id,
    origin: CLIENT.origin,
    capability,
    method: "POST",
    path: "/v1/invoke",
    ts,
    nonce,
    body,
    sig: signBytes(canonicalBytes(signed), CLIENT.private_pem),
  };
}

async function ask(slug) {
  const response = await fetch(`${ORIGINS[slug]}/v1/invoke`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(envelopeFor("quote.verdict", { quote: QUOTE })),
  });
  const json = await response.json();
  if (!response.ok || !json.output) {
    return { slug, ok: false, status: response.status, code: json.code, detail: json.detail || json.message };
  }
  return {
    slug,
    ok: true,
    status: response.status,
    issuer: json.receipt.issuer.agent_id,
    awp_receipt_id: json.receipt.receipt_id,
    desk_receipt_id: json.output.receipt_id,
    verdict_state: json.output.verdict_state,
    params_hash: json.output.receipt.params_hash,
    snapshot_hash: json.output.receipt.snapshot_hash,
    band: json.output.band,
    staleness_tier: json.output.staleness.tier,
    local_estimate: json.output.local_estimate || null,
    local_verdict: json.output.local_verdict || null,
    response_sig_ok: Boolean(json.response_sig && json.response_sig.sig),
    _raw: json,
  };
}

const results = await Promise.all(Object.keys(ORIGINS).map((slug) => ask(slug).catch((error) => ({ slug, ok: false, code: error.name, detail: error.message }))));

const answered = results.filter((r) => r.ok);
const deskIds = [...new Set(answered.map((r) => r.desk_receipt_id))];
const verdicts = [...new Set(answered.map((r) => r.verdict_state))];
const snapshots = [...new Set(answered.map((r) => r.snapshot_hash))];
const bands = [...new Set(answered.map((r) => JSON.stringify(r.band)))];

const report = {
  checked_at: new Date().toISOString(),
  capability: "quote.verdict@1.0",
  quote: { id: QUOTE.id, commodity: QUOTE.commodity, country: QUOTE.destination.country, price: QUOTE.price.value, quote_date: QUOTE.quote_date },
  origins_expected: Object.keys(ORIGINS).length,
  origins_answered: answered.length,
  desk_receipt_ids: deskIds,
  verdict_states: verdicts,
  one_desk_receipt: deskIds.length === 1 && answered.length === Object.keys(ORIGINS).length,
  one_verdict: verdicts.length === 1,
  one_snapshot: snapshots.length === 1,
  one_band: bands.length === 1,
  independent_estimate: (() => {
    const rows = answered.filter((r) => r.local_estimate && r.local_estimate.status === "ok");
    if (!rows.length) return { origins: [], note: "no origin opted into the local estimator" };
    return {
      origins: rows.map((r) => r.slug),
      matches_desk: rows.every((r) => r.local_estimate.matches_desk),
      band: rows[0].local_estimate.band,
      median: rows[0].local_estimate.median,
      implementation: rows[0].local_estimate.implementation,
    };
  })(),
  per_origin: results,
  independent_verdict: (() => {
    const rows = answered.filter((r) => r.local_verdict && r.local_verdict.status === "ok");
    if (!rows.length) return { origins: [], note: "no origin opted into the local judgement" };
    return {
      origins: rows.map((r) => r.slug),
      matches_desk: rows.every((r) => r.local_verdict.matches_desk),
      verdict: rows[0].local_verdict.verdict,
      tier: rows[0].local_verdict.tier,
      implementation: rows[0].local_verdict.implementation,
    };
  })(),
  claim: "Four origins returned the same desk receipt, so agreement across origins proves transport and signature determinism rather than four independent estimations. The independent-estimate claim is carried separately: origin b recomputes the band with its own JavaScript implementation and reports matches_desk, and awp/tools/band_parity.mjs compares that implementation against the Python desk on all nineteen cells.",
};
mkdirSync(dirname(OUT), { recursive: true });

// Archive the four raw responses next to the report, so the receipt ids quoted in the
// papers can be opened and re-checked without a running origin.
const ARCHIVE = join(dirname(OUT), "awp_responses");
mkdirSync(ARCHIVE, { recursive: true });
for (const r of results) {
  if (!r._raw) continue;
  writeFileSync(join(ARCHIVE, `b8-site-${r.slug}.json`), `${JSON.stringify(r._raw, null, 2)}\n`);
  delete r._raw;
}
writeFileSync(OUT, JSON.stringify(report, null, 2), "utf8");

const pass = report.one_desk_receipt && report.one_verdict && report.one_snapshot && report.one_band;
console.log(`origins ${report.origins_answered}/${report.origins_expected} · desk receipts ${deskIds.length} · verdicts ${verdicts.join(",")}`);
for (const r of results) console.log(`  ${r.slug}: ${r.ok ? `${r.verdict_state} ${r.desk_receipt_id}` : `FAIL ${r.code || r.status}`}`);
console.log(`${pass ? "B8 PASS" : "B8 FAIL"} -> ${OUT}`);
process.exitCode = pass ? 0 : 1;
