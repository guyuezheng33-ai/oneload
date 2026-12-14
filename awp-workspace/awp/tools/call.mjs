// A signed client call, for demos and for the conformance fixtures.
// Usage: node awp/tools/call.mjs --url http://127.0.0.1:9201 --cap quote.band --quote "1.90,0.35,0.15,true"
import { readFileSync } from "node:fs";
import { ensureClientKey } from "./client_key.mjs";
import { dirname, join } from "node:path";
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

const url = argOf("url", "http://127.0.0.1:9201");
const capability = argOf("cap", "quote.band");
const parts = argOf("quote", "1.90,0.35,0.15,true").split(",");
const body = (capability === "quote.band" || capability === "quote.chain")
  ? {
    quote: {
      id: argOf("id", "AD-HOC"),
      supplier: argOf("supplier", "unspecified"),
      origin: "PHL",
      unit_price: Number(parts[0]),
      freight: parts[1] === "null" ? null : Number(parts[1]),
      cold_chain: parts[2] === "null" ? null : Number(parts[2]),
      certificate: parts[3] === "true",
    },
    band_id: "band-phl-11",
  }
  : JSON.parse(readFileSync(argOf("body", ""), "utf8"));

const ts = new Date().toISOString();
const nonce = argOf("nonce", `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
const bodyHash = `sha256:${sha256Base64Url(canonicalBytes(body))}`;
const signed = { agent_id: "did:awp:conformance-client", capability, method: "POST", path: "/v1/invoke", body_hash: bodyHash, nonce, ts };
const sig = signBytes(canonicalBytes(signed), CLIENT.private_pem);

const envelope = {
  awp_version: "0.1",
  agent_id: signed.agent_id,
  origin: CLIENT.origin,
  capability,
  method: "POST",
  path: "/v1/invoke",
  ts,
  nonce,
  body,
  sig,
};

const response = await fetch(url.endsWith("/v1/invoke") ? url : `${url}/v1/invoke`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(envelope),
});
const json = await response.json();
console.log(`HTTP ${response.status} ${json.code || ""} tier=${json.tier || "-"}`);
if (json.output) console.log(JSON.stringify(json.output, null, 2));
if (json.receipt) console.log(`receipt ${json.receipt.receipt_id} output_hash ${json.receipt.output_hash}`);
