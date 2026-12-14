// Capture one live quote.verdict response from each origin and write it to disk, so the
// published JSON Schema can be checked against real envelopes rather than hand-made ones.
// Usage: node awp/tools/capture_responses.mjs [--out artifacts/awp_responses]
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { ensureClientKey } from "./client_key.mjs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalBytes } from "../core/jcs.mjs";
import { sha256Base64Url, signBytes } from "../core/crypto.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLIENT = ensureClientKey();
const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const outDir = resolve(argOf("out", join(HERE, "..", "..", "quote_desk_v2", "artifacts", "awp_responses")));
mkdirSync(outDir, { recursive: true });

const sites = [
  ["a", "quote-desk", 9201],
  ["b", "greenbank", 9202],
  ["c", "southbay", 9203],
  ["d", "eastport", 9204],
];

const body = {
  quote: {
    id: "SCHEMA-CAPTURE",
    commodity: "C1",
    grade: "Tomatoes",
    quote_date: "2026-12-05",
    price: { value: 0.40, unit: "USD/kg", incoterm: "RETAIL_DOMESTIC" },
    qty: { value: 20, unit: "t" },
    destination: { country: "SYR" },
    supplier: { id_hash: "sha256:capture" },
  },
};

for (const [site, slug, port] of sites) {
  const ts = new Date().toISOString();
  const nonce = `${site}-${Date.now().toString(36)}`;
  const bodyHash = `sha256:${sha256Base64Url(canonicalBytes(body))}`;
  const signed = { agent_id: "did:awp:conformance-client", capability: "quote.verdict", method: "POST", path: "/v1/invoke", body_hash: bodyHash, nonce, ts };
  const sig = signBytes(canonicalBytes(signed), CLIENT.private_pem);
  const envelope = { awp_version: "0.1", agent_id: signed.agent_id, origin: CLIENT.origin, capability: "quote.verdict", method: "POST", path: "/v1/invoke", ts, nonce, body, sig };
  const res = await fetch(`http://127.0.0.1:${port}/v1/invoke`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(envelope),
  });
  const json = await res.json();
  const file = join(outDir, `site-${site}.json`);
  writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
  const digest = createHash("sha256").update(JSON.stringify(json)).digest("hex").slice(0, 12);
  console.log(`site ${site} (${slug}) http ${res.status} · ${Object.keys(json).length} keys · ${digest}`);
}
console.log(`wrote ${sites.length} responses to ${outDir}`);