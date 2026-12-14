// The one door every capability sits behind. Order matters: cheap checks first, expensive
// signatures after, and nothing runs before trust has been decided.
import { canonicalBytes, canonicalize } from "./jcs.mjs";
import { sha256Base64Url, signBytes, verifyBytes } from "./crypto.mjs";
import { buildReceipt, receiptHash } from "./receipt.mjs";
import { decide } from "./trust.mjs";
import { checkBodySize, checkRequestAge } from "./limits.mjs";
import { appendLedger } from "./ledger.mjs";

const bodyHash = (value) => `sha256:${sha256Base64Url(canonicalBytes(value))}`;

export class Invoker {
  constructor({ site, manifest, peers, capabilities, nonces, rate, ledgerFile, receipts, now = () => Date.now() }) {
    this.site = site;
    this.manifest = manifest;
    this.peers = peers;
    this.capabilities = capabilities;
    this.nonces = nonces;
    this.rate = rate;
    this.ledgerFile = ledgerFile;
    this.receipts = receipts || new Map();
    this.now = now;
    this.counter = 0;
  }

  capability(name) {
    return this.capabilities.find((cap) => cap.name === name) || null;
  }

  reject(status, code, detail, extra = {}) {
    return { status, body: { awp_version: "0.1", status, code, detail, ...extra } };
  }

  /**
   * Handle one /v1/invoke call.
   *
   * :param envelope: parsed JSON body of the request.
   * :param raw: the raw bytes, for size accounting before parsing.
   */
  async handle(envelope, raw, { capabilityPath = "/v1/invoke" } = {}) {
    if (typeof envelope !== "object" || envelope === null) return this.reject(400, "envelope_malformed", "body is not a JSON object");

    const declared = this.capability(envelope.capability);
    const origin = envelope.origin || envelope.agent_id;
    const peer = this.peers.resolve(origin);
    const gate = decide(peer.tier, { capabilityDeclared: Boolean(declared) });

    if (!gate.allow) {
      this.log({ peer, envelope, verdict: gate.code, reason: peer.reason });
      return this.reject(gate.status, gate.code, peer.reason === "not_in_allowlist" ? "This origin is not in peers.json." : peer.reason);
    }
    if (!declared) {
      this.log({ peer, envelope, verdict: gate.code, reason: "capability_not_declared" });
      return this.reject(404, "capability_not_declared", `This site declares no capability named ${envelope.capability}.`);
    }

    const size = checkBodySize(raw.length, declared.limits?.max_input_kb ?? 64);
    if (!size.ok) return this.reject(413, "payload_too_large", `Body is ${size.got} bytes; the declared limit is ${size.limit}.`);

    const age = checkRequestAge(envelope.ts, { now: this.now(), windowMs: 120_000 });
    if (!age.ok) return this.reject(400, age.code, `Request timestamp is ${Math.round((age.skewMs || 0) / 1000)}s away from this site's clock.`);

    const limit = this.rate.hit(`${origin}|${declared.name}`, gate.ratePerMin);
    if (!limit.allowed) {
      const response = this.reject(429, "rate_limited", `Tier ${peer.tier} allows ${gate.ratePerMin} requests per minute.`);
      response.headers = { "Retry-After": String(limit.retryAfterSec) };
      return response;
    }

    const hash = bodyHash(envelope.body ?? null);
    const signed = {
      agent_id: envelope.agent_id,
      capability: envelope.capability,
      method: envelope.method || "POST",
      path: capabilityPath,
      body_hash: hash,
      nonce: envelope.nonce,
      ts: envelope.ts,
    };
    if (!peer.entry || !peer.entry.pub) return this.reject(401, "untrusted_peer", "This origin has no pinned key in peers.json.");
    if (!verifyBytes(canonicalBytes(signed), envelope.sig || "", peer.entry.pub)) {
      this.log({ peer, envelope, verdict: "sig_invalid", reason: "requester_signature" });
      return this.reject(401, "sig_invalid", "The request signature does not verify against the key pinned for this origin.");
    }
    if (!this.nonces.take(envelope.nonce, origin)) {
      return this.reject(409, "replay_detected", "This nonce was already used inside the 600s window.");
    }

    const started = this.now();
    let result;
    try {
      result = await declared.run(envelope.body, { site: this.site, now: this.now() });
    } catch (error) {
      // A capability that cannot finish must fail as an answer, not as a dead site: one bad
      // upstream link may not take the issuer offline for every other caller.
      this.log({ peer, envelope, verdict: "capability_error", reason: error.code || "capability_threw" });
      return this.reject(502, "upstream_error", `${declared.name} failed: ${error.code ? `${error.code}: ` : ""}${error.message}`);
    }
    const receipt = this.makeReceipt({ declared, envelope, hash, result });
    this.receipts.set(receipt.receipt_id, receipt);

    const payload = { status: 200, tier: peer.tier, output: result.output, receipt };
    const response = {
      awp_version: "0.1",
      status: 200,
      code: "ok",
      tier: peer.tier,
      capability: declared.name,
      output: result.output,
      receipt,
      response_sig: {
        key_id: this.manifest.manifest_sig.key_id,
        alg: "ed25519",
        signed: {
          status: 200,
          body_hash: bodyHash(payload),
          receipt_id: receipt.receipt_id,
          request_hash: hash,
          ts: new Date(this.now()).toISOString(),
        },
      },
    };
    response.response_sig.sig = signBytes(canonicalBytes(response.response_sig.signed), this.manifest.__privatePem);

    this.log({ peer, envelope, verdict: "answered", receipt, ms: this.now() - started });
    return { status: 200, body: response };
  }

  makeReceipt({ declared, envelope, hash, result }) {
    this.counter += 1;
    const issued = new Date(this.now());
    // The id has to be unique per (issuer, receipt), but four origins issuing in the same
    // millisecond used to mint the same string, so the id alone did not tell you which site
    // signed it. A three-character tag derived from the issuer's agent id keeps ids apart
    // across origins while staying short and stable for one site.
    const tag = sha256Base64Url(canonicalBytes({ issuer: this.site.agentId })).slice(0, 3).toLowerCase();
    const receiptId = `rc_${tag}${issued.getTime().toString(36)}${String(this.counter).padStart(3, "0")}`;
    const methodDoc = declared.methodDoc;
    const spec = {
      receipt_id: receiptId,
      issuer: { agent_id: this.site.agentId, key_id: this.manifest.manifest_sig.key_id, origin: this.site.origin },
      request: { method: envelope.method || "POST", body_hash: hash, body: envelope.body ?? null, ts: envelope.ts, nonce: envelope.nonce },
      method: { name: declared.name, version: declared.version, method_hash: declared.methodHash, params_hash: methodDoc.params_hash },
      inputs: result.inputs,
      output: result.output,
      recompute: declared.recompute,
      issued_at: issued.toISOString(),
      expires_at: new Date(issued.getTime() + 7 * 24 * 3600 * 1000).toISOString(),
    };
    return buildReceipt(spec, { privatePem: this.manifest.__privatePem });
  }

  log({ peer, envelope, verdict, reason, receipt, ms }) {
    if (!this.ledgerFile) return;
    appendLedger(this.ledgerFile, {
      requester: envelope && (envelope.origin || envelope.agent_id),
      responder: this.site.origin,
      agent: envelope && envelope.agent_id,
      capability: envelope && envelope.capability,
      request_hash: envelope && envelope.body ? bodyHash(envelope.body) : null,
      receipt_id: receipt ? receipt.receipt_id : null,
      receipt_hash: receipt ? receiptHash(receipt) : null,
      verdict,
      verdict_reason: reason || null,
      tier: peer.tier,
      dispute: 0,
      ms: ms ?? null,
      ts: new Date(this.now()).toISOString(),
    });
  }
}

export const __internals = { bodyHash, canonicalize };
