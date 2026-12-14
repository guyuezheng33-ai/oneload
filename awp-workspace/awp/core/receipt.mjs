// Receipts: what a site said, over which inputs, by which method, signed.
//
// The point is that a stranger can check it without asking the issuer. Everything needed is
// inside the receipt except the snapshot itself, which is addressed by hash and by a
// recompute entrypoint. Tampering with any field breaks the signature (C4), and re-running
// the named command must reproduce `output_hash` (C11).
import { canonicalBytes } from "./jcs.mjs";
import { signBytes, verifyBytes, sha256Base64Url } from "./crypto.mjs";
import { documentHash } from "./manifest.mjs";

export const RECEIPT_VERSION = "1.0";

export function outputHash(output) {
  return `sha256:${sha256Base64Url(canonicalBytes(output))}`;
}

/**
 * Build and sign a receipt.
 *
 * :param spec: {issuer:{agent_id, key_id, origin}, request:{method, body_hash, ts, nonce},
 *               method:{name, version, method_hash, params_hash}, inputs:{snapshot_hash,
 *               n_obs, as_of, origins, body_hash}, output, recompute, issued_at, expires_at}
 */
export function buildReceipt(spec, { privatePem }) {
  const body = {
    receipt_version: RECEIPT_VERSION,
    receipt_id: spec.receipt_id,
    awp_version: "0.1",
    issuer: spec.issuer,
    request: spec.request,
    method: spec.method,
    inputs: spec.inputs,
    output: spec.output,
    output_hash: outputHash(spec.output),
    recompute: spec.recompute,
    issued_at: spec.issued_at,
    expires_at: spec.expires_at,
    settlement_hint: { implemented: false },
  };
  const sig = signBytes(canonicalBytes(body), privatePem);
  return { ...body, sig: { key_id: spec.issuer.key_id, alg: "ed25519", sig } };
}

/** Verify only the signature, over the canonical body without `sig`. */
export function verifyReceiptSignature(receipt, publicRaw) {
  const body = { ...receipt };
  delete body.sig;
  if (!receipt || !receipt.sig || !receipt.sig.sig) return false;
  return verifyBytes(canonicalBytes(body), receipt.sig.sig, publicRaw);
}

/**
 * Full verification a third party can run offline: signature, output hash, and optionally a
 * recompute callback (so the caller decides whether to re-run the method or trust the hash).
 *
 * :return: {ok, checks:{signature, output_hash, recompute?}, reasons[]}
 */
export function verifyReceipt(receipt, { publicRaw, recompute } = {}) {
  const reasons = [];
  const checks = {};
  checks.signature = verifyReceiptSignature(receipt, publicRaw);
  if (!checks.signature) reasons.push("sig_invalid");

  const declared = receipt && receipt.output_hash;
  const actual = receipt && receipt.output ? outputHash(receipt.output) : null;
  checks.output_hash = Boolean(declared) && declared === actual;
  if (!checks.output_hash) reasons.push("output_hash_mismatch");

  if (typeof recompute === "function") {
    try {
      checks.recompute = recompute(receipt) === actual;
    } catch (error) {
      checks.recompute = false;
      reasons.push(`recompute_failed:${error.message}`);
    }
    if (!checks.recompute) reasons.push("recompute_mismatch");
  }

  return { ok: reasons.length === 0, checks, reasons };
}

/** The hash of the full signed receipt, used in the session ledger. */
export function receiptHash(receipt) {
  return documentHash(receipt);
}
