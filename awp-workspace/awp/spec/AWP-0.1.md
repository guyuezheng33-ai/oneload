# AWP 0.1 — Agentic Web Protocol

**Status:** draft, implemented. **Version:** 0.1. **Canonical form:** JCS (RFC 8785). **Signature:** Ed25519.
**Reference implementation:** `awp/` in this repository. **Conformance suite:** `awp/conformance/run.py` (C1–C15).

AWP is a minimal protocol for independent agent-run websites to *discover* each other, *connect*
across origins, and *prove* what they answered, without a registry, a token, or a payment rail.
It adds two documents to the ordinary web: a signed capability manifest, and a signed receipt per
answer. Everything else is HTTP.

---

## 1. Scope and non-goals

In scope:

1. Discovery of a site's capabilities and the method behind each one.
2. Invocation by any origin, with a decision that is explainable to the caller.
3. A receipt per answer that a third party can verify offline.
4. Composition: one site calling another and carrying the child receipts back.

Not in scope, by decision rather than by omission:

1. **Settlement.** No funds, custody, refunds or invoicing. The field `settlement_hint` exists in
   the manifest and the receipt and is always `{implemented: false}` in v0.1.
2. **Ledgers of reputation.** No scores, stars or token balances. Trust is a tier derived from a
   site's own session ledger, not a global ranking.
3. **A mandatory registry.** An index may exist; no site may require one to function.
4. **An agent marketplace.** No listing, review queue or revenue share.
5. **Performance guarantees.** The protocol promises verifiability, not latency.

## 2. Discovery

Two well-known documents, plain GET, no negotiation:

| Path | Content |
|---|---|
| `/.well-known/agent.json` | signed capability manifest (§3) |
| `/.well-known/peers.json` | this site's allowlist, deny list and pinned peer keys (§4) |

Both are served with `Access-Control-Allow-Origin: *` so a browser-side agent can read them
cross-origin. Capability method documents live at `/caps/<name>.method.json`; their schemas at
`/caps/<name>.schema.json`.

## 3. The manifest

```json
{
  "awp_version": "0.1",
  "agent_id": "did:awp:quote-desk-sg",
  "display_name": "Quote Desk SG",
  "origin": "http://127.0.0.1:9201",
  "operator": { "org": "independent", "contact_hash": "sha256:…" },
  "capabilities": [{
    "name": "quote.band", "version": "2.0",
    "input_schema_hash": "sha256:…", "output_schema_hash": "sha256:…",
    "method_hash": "sha256:…", "method_url": "/caps/quote-band.method.json",
    "limits": { "max_input_kb": 64, "rate_per_min": 20, "deterministic": true }
  }],
  "keys": [{ "key_id": "k-2026-e3f14b8e567d", "alg": "ed25519", "pub": "…",
             "valid_from": "2026-01-01", "valid_to": "2028-01-01",
             "revocation": "http://…/revoke.json" }],
  "settlement_hint": { "implemented": false },
  "manifest_sig": { "key_id": "k-2026-e3f14b8e567d", "alg": "ed25519",
                    "sig": "…", "canonical": "jcs-rfc8785" }
}
```

Rules, in the order a verifier must apply them:

1. **No method, no verification.** A capability without `method_hash` makes the manifest
   `unverified` — never `ok`. The method document is hashed as a whole, and its `params_hash`
   covers the parameters separately, so a site cannot change a parameter without changing the hash
   it advertised.
2. **Signature, no fallback.** `manifest_sig` is Ed25519 over the JCS canonical form of the
   manifest *without* `manifest_sig`. If it fails, the verdict is `untrusted`; there is no
   "probably fine" path.
3. **Key windows.** A key outside `valid_from`/`valid_to` cannot vouch for anything. Keys are
   rotated by adding a new entry; the old entry stays so historical receipts keep verifying (§6.3).

`agent_id` is a DID-shaped string. In v0.1 it is a name, not a resolution mechanism: the
**origin** is the identity that matters, because that is what a caller pins.

## 4. Trust tiers and the peer file

Four tiers, decided *before* any capability code runs:

| Tier | Meaning | Answer | Rate | Mode |
|---|---|---|---|---|
| `untrusted` | not allowlisted, or denied | `401 untrusted_peer` | 0 | refused |
| `unverified` | allowlisted, no evidence seen yet | 200 | 5/min | read-only |
| `attested` | a third party verified at least one receipt | 200 | 20/min | full |
| `trusted_peer` | in `peers.json` with a pinned key | 200 | 60/min | full |

`peers.json`:

```json
{
  "awp_version": "0.1",
  "origin": "http://127.0.0.1:9201",
  "allow": [{ "origin": "http://127.0.0.1:9202", "tier": "trusted_peer",
             "agent_id": "did:awp:greenbank-supply", "pub": "…" }],
  "deny": []
}
```

A refusal is a product output: it carries a code and a reason a caller can act on, not an empty
403. `deriveTierFromLedger` promotes a peer from its own session ledger (clean sessions plus at
least one attestation), so the tier is a record, not an opinion.

## 5. Invocation

`POST /v1/invoke`, `content-type: application/json`.

```json
{
  "awp_version": "0.1",
  "agent_id": "did:awp:greenbank-supply",
  "origin": "http://127.0.0.1:9202",
  "capability": "quote.band",
  "method": "POST",
  "path": "/v1/invoke",
  "ts": "2026-11-22T10:26:44.089Z",
  "nonce": "mwrp4fwl-001",
  "body": { "quote": { "unit_price": 1.9, "freight": 0.35, "cold_chain": 0.15 } },
  "sig": "…"
}
```

`sig` is Ed25519 over the JCS canonical form of
`{agent_id, capability, method, path, body_hash, nonce, ts}`, where `body_hash` is
`sha256:base64url` of the canonical `body`. The caller's key must be the one pinned for its
origin in the responder's `peers.json`; a valid signature from an unpinned key is still a refusal.

Pipeline order is normative, cheapest first:

1. envelope is a JSON object → else `400 envelope_malformed`
2. origin is allowlisted at a permitting tier → else `401 untrusted_peer`
3. capability is declared → else `404 capability_not_declared`
4. body within `limits.max_input_kb` → else `413 payload_too_large`
5. `ts` within 120 s of the responder's clock → else `400 stale_request` / `400 ts_malformed`
6. rate window → else `429 rate_limited` with `Retry-After`
7. request signature verifies against the pinned key → else `401 sig_invalid`
8. nonce unused inside 600 s → else `409 replay_detected`
9. run the capability
10. issue a receipt (§6), sign the response, append one line to the session ledger

If a capability fails after step 9 (including because an upstream site failed), the answer is
`502 upstream_error`. A broken link may not take the site down for every other caller; the
failure is an answer, logged with its code.

Response:

```json
{ "awp_version": "0.1", "status": 200, "code": "ok", "tier": "attested",
  "capability": "quote.band", "output": { … }, "receipt": { … },
  "response_sig": { "key_id": "k-2026-…", "alg": "ed25519",
                    "signed": { "status": 200, "body_hash": "sha256:…",
                                "receipt_id": "rc_…", "request_hash": "sha256:…", "ts": "…" },
                    "sig": "…" } }
```

`response_sig` covers `{status, tier, output, receipt}` by hash and binds it to the request hash,
so a caller can detect a swapped body, a swapped receipt, or an answer to a different question.

## 6. Receipts

```json
{
  "receipt_version": "1.0", "receipt_id": "rc_mwrp4fwl001", "awp_version": "0.1",
  "issuer": { "agent_id": "did:awp:greenbank-supply", "key_id": "k-2026-…", "origin": "http://…" },
  "request": { "method": "POST", "body_hash": "sha256:…", "body": { … }, "ts": "…", "nonce": "…" },
  "method": { "name": "quote.band", "version": "2.0", "method_hash": "sha256:…", "params_hash": "sha256:…" },
  "inputs": { "snapshot_hash": "sha256:…", "n_obs": 120, "as_of": "…" },
  "output": { … }, "output_hash": "sha256:…",
  "recompute": { "entrypoint": "…", "command": "…", "note": "…" },
  "issued_at": "…", "expires_at": "…",
  "settlement_hint": { "implemented": false },
  "sig": { "key_id": "k-2026-…", "alg": "ed25519", "sig": "…" }
}
```

Three checks a stranger can run with nothing but the receipt, a public key and this document:

1. **Signature** over the canonical body without `sig`.
2. **`output_hash`** equals the hash of `output`.
3. **Recompute** (optional): re-run the named entrypoint on `request.body` and compare.

`request.body` is embedded on purpose. The design note listed only `body_hash`; embedding the
input makes an offline recompute possible without a second call to the issuer, which is the
difference between "verifiable in principle" and "verifiable on a plane".

### 6.1 Determinism

`limits.deterministic` states whether the same input must reproduce the same `output_hash`. A
capability that composes other sites (`quote.chain`) declares `false` and instead binds its
children by id and hash; its children declare `true`.

### 6.2 Expiry

Receipts carry a 7-day `expires_at`. Expiry bounds how long a stale answer may be replayed as
current; it does not affect signature validity, which is decided by the key window.

### 6.3 Rotation

Rotating a key means appending a new entry to `keys`, signing the manifest with it, and keeping
the retired entry. Receipts issued under the retired key keep verifying (C14). A key that is
compromised is handled by `revocation`, not by deletion, so the difference between "old" and
"bad" stays visible.

## 7. Composition

A capability may call other sites. A conforming caller-side implementation must:

1. fetch the target's manifest and verify it (§3),
2. use only the key pinned for that origin in its own `peers.json` (a manifest is not a licence to
   change someone's identity),
3. verify the response signature and the receipt of every hop,
4. refuse the whole composition if any hop fails.

`quote.chain@1.0` is the reference: A calls B's `quote.band`, verifies the answer, hands B's
receipt to C's `trust.attest`, verifies C's attestation, and returns both hop receipts. The buyer
sees a verdict; an auditor sees the chain.

## 8. Conformance

C1–C15, black box over HTTP, no import of server code, signatures produced by the suite itself and
verified by a second implementation (`awp/verify/awp_verify.py`, Python + `cryptography`):

| # | Assertion |
|---|---|
| C1 | `agent.json` is fetchable and its `manifest_sig` verifies |
| C2 | a manifest missing `method_hash` reads `unverified`, never accepted |
| C3 | a wrong public key is rejected as `sig_invalid` |
| C4 | a one-byte change in a receipt output fails verification |
| C5 | a replayed nonce gets `409 replay_detected` |
| C6 | a timestamp 130 s away gets `400 stale_request` |
| C7 | an undeclared capability gets `404 capability_not_declared` |
| C8 | an origin outside `peers.json` gets `401 untrusted_peer` |
| C9 | CORS preflight echoes the caller origin |
| C10 | the same body twice yields the same `output_hash` |
| C11 | the recompute entrypoint reproduces `output_hash` |
| C12 | a body over the declared limit gets `413 payload_too_large` |
| C13 | the rate limit gets `429 rate_limited` with `Retry-After` |
| C14 | a pre-rotation receipt still verifies with its historical key |
| C15 | the A→B→C chain returns two independently verifiable child receipts |

## 9. Versioning

`awp_version` is present in the manifest, the envelope, the response and the receipt.
v0.1 is additive-only: new optional fields may appear; existing fields may not change meaning.
A responder that sees an unknown `awp_version` must answer `400 envelope_malformed` rather than
guess.

## 10. Security considerations

- **Identity is the origin, pinned by key.** No DNS-based trust, no certificate authority, no
  global registry. The cost is manual exchange of public keys; the benefit is that no third party
  can mint a peer.
- **Replay** is bounded by `nonce` (600 s) and `ts` (120 s). Neither alone is sufficient: a nonce
  store that forgets cannot protect a stale request, and a timestamp cannot stop a replay inside
  its window.
- **Confused deputy.** A composition must not forward its caller's key or let an upstream
  capability choose the downstream origin. Origins are fixed in the method document, hashed.
- **What this does not prove.** A valid receipt proves *which site said what, over which inputs,
  by which method*. It does not prove the inputs were true, nor that the method is good. Those are
  the caller's problem, and the receipt is what makes them checkable instead of assumable.
- **Python/JS parity.** The two implementations must agree on canonicalization and on the tier
  order. v0.1 is exact for ordinary prices and integers; numbers ≥ 1e21 or < 1e-6 are a known
  divergence and are rejected by the JSON canonicalizer rather than formatted differently.
