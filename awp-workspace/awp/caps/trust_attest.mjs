// trust.attest — the second module: check someone else's receipt without asking its issuer.
//
// This is what makes the tier ladder more than a label. A site that can verify another site's
// receipt offline can promote it to `attested` on evidence rather than on a URL looking familiar.
import { verifyReceipt } from "../core/receipt.mjs";
import { publicKeyFromRaw } from "../core/crypto.mjs";

export const name = "trust.attest";
export const version = "0.1";
export const limits = { max_input_kb: 64, rate_per_min: 20, deterministic: true };

export function run(body) {
  const receipt = body && body.receipt;
  const publicRaw = body && (body.public_raw || body.public);
  if (!receipt || typeof receipt !== "object") throw new Error("trust.attest: body.receipt is required");
  if (!publicRaw) throw new Error("trust.attest: body.public_raw is required");
  // Fail loudly on a malformed key instead of returning "invalid": a bad key is the caller's
  // problem, a bad signature is the receipt's.
  publicKeyFromRaw(publicRaw);

  const result = verifyReceipt(receipt, { publicRaw });
  const output = {
    capability: `${name}@${version}`,
    valid: result.ok,
    checks: result.checks,
    reasons: result.reasons,
    receipt_id: receipt.receipt_id || null,
    issuer: (receipt.issuer && receipt.issuer.agent_id) || null,
    output_hash: receipt.output_hash || null,
    verified_at: null,
  };
  return {
    output,
    inputs: { receipt_hash: receipt.sig ? receipt.sig.sig.slice(0, 16) : null, public_raw: publicRaw },
  };
}

export const methodDocBase = {
  name,
  version,
  scheme: "jcs-rfc8785 + ed25519",
  checks: ["signature", "output_hash"],
  note: "Recompute is the caller's choice: a verifier with the snapshot may re-run it; without it, the hash still binds the output.",
};
