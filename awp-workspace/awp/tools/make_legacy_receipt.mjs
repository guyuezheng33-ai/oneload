// A receipt issued with site c's pre-rotation key, kept as a fixture for C14.
// This is not a fake: it is signed with the real old private key and verifies against the
// old public key that the site still publishes in its manifest's key history.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReceipt } from "../core/receipt.mjs";
import { keyId } from "../core/crypto.mjs";
import { canonicalBytes } from "../core/jcs.mjs";
import { sha256Base64Url } from "../core/crypto.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const AWP = join(HERE, "..");

const oldPem = readFileSync(join(AWP, "sites", "c", "keys", "private-old.pem"), "utf8");
const oldPub = JSON.parse(readFileSync(join(AWP, "sites", "c", "keys", "public-old.json"), "utf8")).public_raw;
const config = JSON.parse(readFileSync(join(AWP, "sites", "c", "config.json"), "utf8"));

const output = {
  capability: "trust.attest@0.1",
  valid: true,
  checks: { signature: true, output_hash: true },
  reasons: [],
  receipt_id: "rc_legacy0001",
  issuer: "did:awp:quote-desk-sg",
  output_hash: "sha256:legacy",
  verified_at: null,
};
const body = { receipt: { receipt_id: "rc_legacy0001" }, public_raw: "sha256:legacy" };
const receipt = buildReceipt(
  {
    receipt_id: "rc_legacy0001",
    issuer: { agent_id: config.agent_id, key_id: keyId(oldPub, 2025), origin: config.origin },
    request: { method: "POST", body_hash: `sha256:${sha256Base64Url(canonicalBytes(body))}`, body, ts: "2026-06-01T00:00:00.000Z", nonce: "legacy" },
    method: { name: "trust.attest", version: "0.1", method_hash: "sha256:legacy-method", params_hash: "sha256:legacy-params" },
    inputs: { snapshot_hash: "sha256:legacy", n_obs: 1, as_of: "2026-06-01", origins: [config.origin] },
    output,
    recompute: { entrypoint: `${config.origin}/v1/receipt/rc_legacy0001`, command: "node awp/recompute.mjs <receipt.json>" },
    issued_at: "2026-06-01T00:00:00.000Z",
    expires_at: "2026-07-01T00:00:00.000Z",
  },
  { privatePem: oldPem },
);

mkdirSync(join(AWP, "conformance", "fixtures"), { recursive: true });
writeFileSync(join(AWP, "conformance", "fixtures", "legacy-receipt.json"), JSON.stringify(receipt, null, 2), "utf8");
// The manifest path is recorded repo-relative: `join(AWP, ...)` would bake the author's
// machine into a fixture that ships with the repository.
writeFileSync(join(AWP, "conformance", "fixtures", "legacy-pub.json"), JSON.stringify({ public_raw: oldPub, manifest: "awp-workspace/awp/sites/c/public/.well-known/agent.json" }, null, 2), "utf8");
console.log(`legacy receipt signed with ${keyId(oldPub, 2025)} pub=${oldPub.slice(0, 10)}…`);
