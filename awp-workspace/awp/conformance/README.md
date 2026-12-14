# Conformance fixtures

There is no client key in this folder, and that is on purpose.

The suite signs its own requests, so it needs an Ed25519 identity. That identity can only ever claim
`http://127.0.0.1:9299` — a loopback probe origin the suite starts on the reader's own machine — but
a private key in a public tree is still a private key, and a reader who greps for `PRIVATE KEY`
should find nothing here. Both runners therefore create one on first use:

- `python awp/conformance/run.py` writes `client-key.json` if it is missing, and says so.
- `node awp/tools/call.mjs`, `b8_origins.mjs` and `capture_responses.mjs` do the same through
  `tools/client_key.mjs`.

The generated file is ignored by git. It signs nothing that ships, it is not in any deployed bundle,
and a receipt signed with it can only claim a loopback identity.

The keys that sign the four deployed origins are *not* here: `awp-workspace/awp/sites/<site>/keys/private.pem`
is excluded from the public repository, and only the matching `public.json` is published. If you
find a private key anywhere in this repository, treat it as a bug and say so.

`b8_quote.json` is the input quote for the recorded four-origin round trip shown on `/proof.html`.