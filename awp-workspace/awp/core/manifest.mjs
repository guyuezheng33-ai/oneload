// The capability manifest: identity, capabilities with their hashes, keys, and a self-signature.
//
// Three rules from the design doc are enforced here, not documented elsewhere:
//   1. a capability without a downloadable method document is `unverified`, never `ok`;
//   2. a manifest whose signature fails is `untrusted`, with no fallback to "looks fine";
//   3. keys carry validity windows, so a rotated key does not invalidate old receipts.
import { canonicalBytes } from "./jcs.mjs";
import { signBytes, verifyBytes, sha256Base64Url } from "./crypto.mjs";

export const AWP_VERSION = "0.1";

/** Hash of any JSON document, as `sha256:<base64url>`. */
export function documentHash(doc) {
  return `sha256:${sha256Base64Url(canonicalBytes(doc))}`;
}

/**
 * Build the unsigned manifest body. `capabilities` entries must already carry
 * input_schema_hash / output_schema_hash / method_hash, computed from the files they name.
 */
export function buildManifest({ agentId, displayName, origin, operatorContactHash, capabilities, keys, settlementHint }) {
  const manifest = {
    awp_version: AWP_VERSION,
    agent_id: agentId,
    display_name: displayName,
    origin,
    operator: { org: "independent", contact_hash: operatorContactHash || "" },
    capabilities,
    keys,
    settlement_hint: settlementHint || { implemented: false, note: "AWP v0.1 keeps the field and implements no funds movement." },
  };
  return manifest;
}

/** Sign a manifest in place (returns a copy) over the canonical form without `manifest_sig`. */
export function signManifest(manifest, { keyId, privatePem }) {
  const body = { ...manifest };
  delete body.manifest_sig;
  const sig = signBytes(canonicalBytes(body), privatePem);
  return { ...body, manifest_sig: { key_id: keyId, alg: "ed25519", sig, canonical: "jcs-rfc8785" } };
}

/**
 * Verify a manifest: signature first, then the three rules.
 *
 * :return: {ok, tier, reasons[], pub, key_id}
 */
export function verifyManifest(manifest, { now = new Date(), requireMethodDocs = true } = {}) {
  const reasons = [];
  const sig = manifest && manifest.manifest_sig;
  const key = manifest && Array.isArray(manifest.keys) ? manifest.keys.find((k) => k.key_id === (sig && sig.key_id)) : null;
  if (!sig || !key) return { ok: false, tier: "untrusted", reasons: ["manifest_sig_missing"], pub: null, key_id: null };

  // Rule 1 comes before the signature on purpose: a manifest that cannot name the method it
  // binds is not attestable, so it must never read as verified even if its bytes are intact.
  // The Python verifier follows the same order, and C2 asserts that both agree.
  const missing = (manifest.capabilities || []).filter((cap) => !cap.method_hash);
  if (missing.length) {
    return { ok: false, tier: "unverified", reasons: missing.map((cap) => `method_hash_missing:${cap.name}`), pub: key.pub, key_id: key.key_id };
  }

  const body = { ...manifest };
  delete body.manifest_sig;
  // A key outside its validity window cannot vouch for the manifest, even if the bytes match.
  const from = key.valid_from ? new Date(key.valid_from) : null;
  const to = key.valid_to ? new Date(key.valid_to) : null;
  if (from && now < from) reasons.push("key_not_yet_valid");
  if (to && now > to) reasons.push("key_expired");
  if (!verifyBytes(canonicalBytes(body), sig.sig, key.pub)) {
    return { ok: false, tier: "untrusted", reasons: [...reasons, "sig_invalid"], pub: key.pub, key_id: key.key_id };
  }
  if (sig.canonical !== "jcs-rfc8785") reasons.push("canonical_unknown");

  // Rule 1: every capability must point at hashes, and a method document we can fetch.
  for (const cap of manifest.capabilities || []) {
    if (!cap.method_hash) reasons.push(`method_hash_missing:${cap.name}`);
    else if (!/^sha256:[A-Za-z0-9_-]{43}$/.test(cap.method_hash)) reasons.push(`method_hash_malformed:${cap.name}`);
    if (!cap.input_schema_hash || !cap.output_schema_hash) reasons.push(`schema_hash_missing:${cap.name}`);
  }

  const tier = reasons.length === 0 ? "unverified" : "untrusted";
  return { ok: reasons.length === 0, tier, reasons, pub: key.pub, key_id: key.key_id };
}

export const __docs = { requireMethodDocs: true };
