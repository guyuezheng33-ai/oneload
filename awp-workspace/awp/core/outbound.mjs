// Outbound calls: the other half of the protocol. A site that only answers is a form; a site
// that also *calls* has to prove who it is, check who it is talking to, and check the answer.
//
// The rules enforced here are the ones a caller cannot skip:
//   1. the target's manifest must verify on its own terms (verifyManifest),
//   2. the key we use must be the key we pinned for that origin in our own peers.json —
//      a manifest is not a licence to rotate someone else's identity,
//   3. every response must carry a signature over {status, body_hash, receipt_id,
//      request_hash, ts} and the body hash must recompute to the body we received,
//   4. every receipt must verify against that same key and its output_hash must match.
// If any of those fail the call throws; a caller never gets a half-verified answer.
import { canonicalBytes } from "./jcs.mjs";
import { sha256Base64Url, signBytes, verifyBytes } from "./crypto.mjs";
import { verifyManifest } from "./manifest.mjs";
import { verifyReceipt } from "./receipt.mjs";

const bodyHash = (value) => `sha256:${sha256Base64Url(canonicalBytes(value))}`;

export class OutboundError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.code = code;
    this.detail = detail;
  }
}

export class Outbound {
  constructor({ agentId, origin, privatePem, keyId, peers, fetchImpl = fetch, timeoutMs = 15_000 }) {
    this.agentId = agentId;
    this.origin = origin;
    this.privatePem = privatePem;
    this.keyId = keyId;
    this.peers = peers;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  envelope({ capability, body }) {
    const ts = new Date().toISOString();
    const nonce = `ob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const signed = {
      agent_id: this.agentId,
      capability,
      method: "POST",
      path: "/v1/invoke",
      body_hash: bodyHash(body),
      nonce,
      ts,
    };
    return {
      awp_version: "0.1",
      agent_id: this.agentId,
      origin: this.origin,
      capability,
      method: "POST",
      path: "/v1/invoke",
      ts,
      nonce,
      body,
      body_hash: signed.body_hash,
      sig: signBytes(canonicalBytes(signed), this.privatePem),
    };
  }

  async manifestOf(origin) {
    const response = await this.fetchImpl(`${origin}/.well-known/agent.json`, { signal: AbortSignal.timeout(this.timeoutMs) });
    if (!response.ok) throw new OutboundError("manifest_unreachable", `${origin} answered ${response.status} for agent.json`);
    const manifest = await response.json();
    const check = verifyManifest(manifest);
    if (!check.ok) throw new OutboundError("manifest_unverified", `${origin}: ${check.reasons.join(",")}`);
    const pinned = this.peers.resolve(origin);
    if (!pinned.entry || !pinned.entry.pub) throw new OutboundError("peer_unpinned", `${origin} has no pinned key in our peers.json`);
    const key = manifest.keys.find((candidate) => candidate.key_id === check.key_id) || null;
    if (!key) throw new OutboundError("key_missing", `${origin} does not publish ${check.key_id}`);
    if (key.pub !== pinned.entry.pub) throw new OutboundError("key_mismatch", `${origin} serves a key we did not pin`);
    return { manifest, publicRaw: key.pub, keyId: key.key_id, agentId: manifest.agent_id, tier: pinned.tier };
  }

  verifyAnswer({ target, response, requestHash }) {
    const { publicRaw } = target;
    const envelope = response.response_sig;
    if (!envelope || !envelope.signed || !envelope.sig) throw new OutboundError("response_unsigned", `${target.agentId} returned no response_sig`);
    const claimed = envelope.signed;
    const payload = { status: response.status, tier: response.tier, output: response.output, receipt: response.receipt };
    if (claimed.body_hash !== bodyHash(payload)) throw new OutboundError("response_body_mismatch", `${target.agentId} signed a different body`);
    if (claimed.request_hash !== requestHash) throw new OutboundError("response_request_mismatch", `${target.agentId} answered a different request`);
    if (envelope.key_id !== target.keyId) throw new OutboundError("response_key_mismatch", `${target.agentId} signed with ${envelope.key_id}`);
    if (!verifyBytes(canonicalBytes(claimed), envelope.sig, publicRaw)) throw new OutboundError("response_sig_invalid", `${target.agentId}`);

    const receipt = response.receipt;
    if (!receipt || receipt.receipt_id !== claimed.receipt_id) throw new OutboundError("receipt_missing", `${target.agentId}`);
    if (receipt.issuer.agent_id !== target.agentId) throw new OutboundError("receipt_issuer_mismatch", `receipt claims ${receipt.issuer.agent_id}`);
    const checked = verifyReceipt(receipt, { publicRaw });
    if (!checked.ok) throw new OutboundError("receipt_invalid", `${target.agentId}: ${checked.reasons.join(",")}`);
    if (receipt.output_hash !== bodyHash(response.output)) throw new OutboundError("receipt_output_mismatch", `${target.agentId}`);
    return { response, receipt, checks: { signature: true, output_hash: checked.checks.output_hash, request: true } };
  }

  async call({ origin, capability, body }) {
    const target = await this.manifestOf(origin);
    const envelope = this.envelope({ capability, body });
    const requestHash = bodyHash(body);
    const response = await this.fetchImpl(`${origin}/v1/invoke`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(envelope),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new OutboundError("answer_malformed", `${origin} answered non-JSON: ${text.slice(0, 80)}`);
    }
    if (!response.ok) throw new OutboundError(parsed.code || "remote_error", `${origin} refused: ${parsed.detail || response.status}`);
    const verified = this.verifyAnswer({ target, response: parsed, requestHash });
    return { ...verified, origin, agentId: target.agentId, keyId: target.keyId, tier: target.tier, publicRaw: target.publicRaw, receiptId: verified.receipt.receipt_id };
  }
}
