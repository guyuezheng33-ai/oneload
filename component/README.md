# The verifiable-quote component

Three things, no service, no account, no key of your own:

| | what it is | where it lives |
|---|---|---|
| **Receipt format** | one JSON object: what was decided, over which inputs, by which method, signed | `spec/quote.verdict.schema.json` + `verify_receipt.mjs` |
| **Witness format** | one small signed statement: "on this day, that other origin's chain head was X" | `verify_receipt.mjs`, `kind: "oneload.almanac.witness"` |
| **Verifier** | 48 lines, zero dependencies, no network, no private key | `verify_receipt.mjs` |

```bash
node component/verify_receipt.mjs component/samples/receipt.json
node component/verify_receipt.mjs component/samples/witness.json
```

Both exit `0` and print `"signature": true, "hash": true`. Nothing is fetched while that runs: the
public key is inside the document. That is the whole claim — **a third party can check the statement
without asking the issuer, and without trusting this repo.**

## Receipt format (`awp 0.1`)

Signed: Ed25519 over RFC 8785 JCS canonical bytes of the body **with the `sig` field removed**.
Public key: raw 32-byte base64url, inside the receipt itself at `output.receipt.sig.public_raw`.

```
receipt_version, receipt_id, awp_version
issuer   { agent_id, key_id, origin }        who said it
request  { method, body_hash, ts, nonce }    the call that produced it
method   { name, version, method_hash,       the rule that decided it
           params_hash }                     ← change a threshold, this changes
inputs   { snapshot_hash, n_obs, as_of,      the data it was decided on
           origins, body_hash }              ← addressed by hash, not by URL
output   { verdict, band, landed, receipt }  the answer, plus the numbers behind it
output_hash    "sha256:" + base64url(sha256(JCS(output)))
recompute      command that reproduces output_hash
issued_at, expires_at                        48 h: the price window, not the signature
sig      { key_id, alg: "ed25519", sig }
```

Two independent checks, and they fail differently:

- **signature** — tamper with any field above and it goes false. It proves *this key said this*.
- **hash** — recompute `JCS(output)` and compare. It proves *the answer you are reading is the
  answer that was signed*, not a re-rendered copy.
- **expired** — `true` on an old receipt is not a failure. The signature still holds; what lapsed
  is the right to lock that price. A receipt is a statement about a moment, not a live quote.

## Witness format

```
kind       "oneload.almanac.witness"
version    1
witness    the origin that signed this copy        e.g. greenbank
desk       the origin it observed                  e.g. the desk
network, observed_on
day        { date, seq, hash, count }              the head it saw, at that entry
hash       "sha256:" + base64url(sha256(JCS(body without hash and signature)))
signature  { alg, key_id, public_key, sig }        the witness's own quote-signing key
```

The desk's daily seal chain has one honest hole: a desk that stops publishing and deletes its last
files leaves a chain that still verifies. A witness closes it, because a second origin signed "on
this day the head was X" and serves that file from a domain and key the desk cannot rewrite.
`component/samples/witness.json` is real: GreenBank, 2026-12-12.

## Twenty-four vectors that define "compatible", in two corridors

`vectors.json` is the rule reduced to twenty-four calls — not a description of the rule, the rule's
actual answers. Twelve are Philippine tomatoes against `band-phl-11`; twelve are Malaysian red onion
against `band-mys-onion`, a band built from a different provider (PriceCatcher, daily, premise level)
by the same estimator. Run yours against both:

```
node component/check_vectors.mjs ./your-judge.mjs     # export judgeQuote(quote, band, month)
```

They are chosen to catch the four ways an implementation usually drifts: the two edges of the band
(a quote at 1.15 and at 1.89 must both pass), one cent on either side of them (1.90 and 1.14 must
fail, and print +0.5% and −0.9%), four refusal shapes that must return `INCOMPLETE` with no landed
cost — because a refusal that still prints a price judgement is how a desk ends up bluffing — and
`011-pass-with-large-freight`, where the freight bill is 3.00 against a 1.20 unit price and the
verdict is still PASS. An implementation that fails #11 is comparing landed cost instead of the
unit price, which is a different, and worse, product.

Twenty-four of twenty-four means you make the same calls as the desk on every case we published, in
both corridors, with one implementation. It does not mean you have our data, our band, or our
signature. The second corridor exists to make one thing checkable instead of assertable: nothing in
the rule is specific to the first market. `awp-workspace/awp/tests/corridor2.test.mjs` goes further
and fails if `judge.js` ever contains the string `MYS`, `corridor` or `onion`.

## What you can take into your own project

1. Copy `verify_receipt.mjs`. It has no imports outside `node:fs` / `node:crypto`.
2. Sign your own statements with the same shape: JCS the body, Ed25519 it, put the raw public key
   inside the document, address the inputs by hash.
3. Issue receipts with a `recompute` command, so a stranger can re-run the method instead of
   believing the hash. Ours: `python -m qd quote --file <quote>.json`.
4. Add a witness on a second origin you do not control, over the head of your own log.
5. Keep the expiry short. A price that lives forever is a price nobody has to stand behind.

## What this does not prove — read before citing it

- Not that the **method is right**. `params_hash` proves the rule did not change; it says nothing
  about whether the rule is any good. Ours is judged on 7,542 held-out rows, in public.
- Not that the **inputs are true**. `snapshot_hash` pins the bytes; the upstream (WFP VAM retail
  prices, CC BY 4.0) is cited, not audited by us.
- Not **who** the key belongs to. There is no CA, no registry, no revocation list. Trust in the key
  comes from the key being served from a domain you already decided to trust, and from three other
  domains signing over the same chain.
- Not **freshness of the chain**. Without a witness, a deleted tail is invisible. With one, it is
  visible only up to the last day a witness signed.
- Not **legal identity**. A receipt binds a key, not a company. Two keys can claim one name.