import { readFileSync } from "node:fs";
import { loadPeers } from "../core/trust.mjs";
import { Outbound } from "../core/outbound.mjs";
import { canonicalBytes } from "../core/jcs.mjs";
import { sha256Base64Url } from "../core/crypto.mjs";

const siteDir = "sites/a";
const config = JSON.parse(readFileSync(`${siteDir}/config.json`, "utf8"));
const manifest = JSON.parse(readFileSync(`${siteDir}/public/.well-known/agent.json`, "utf8"));
const privatePem = readFileSync(`${siteDir}/keys/private.pem`, "utf8");
const peers = loadPeers(`${siteDir}/public/.well-known/peers.json`);
const out = new Outbound({ agentId: config.agent_id, origin: config.origin, privatePem, keyId: manifest.manifest_sig.key_id, peers });

const body = { quote: { id: "DBG", supplier: "x", origin: "PHL", unit_price: 1.9, freight: 0.35, cold_chain: 0.15, certificate: true }, band_id: "band-phl-11", month: 11 };
const env = out.envelope({ capability: "quote.band", body });
console.log("mine", env.body_hash);
const res = await fetch("http://127.0.0.1:9202/v1/invoke", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(env) });
const parsed = await res.json();
console.log("status", res.status, parsed.code);
console.log("claimed", JSON.stringify(parsed.response_sig?.signed));
console.log("recomputed bodyHash", `sha256:${sha256Base64Url(canonicalBytes({ status: parsed.status, tier: parsed.tier, output: parsed.output, receipt: parsed.receipt }))}`);
