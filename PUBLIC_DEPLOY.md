# Public deploy — four origins, live

This file records what is actually online, how it was produced, and the external checks that
were run against it. Every URL below was fetched on 2026-12-12 (UTC+8).

## The four origins

| origin | site | bundle | quote on the board |
| --- | --- | --- | --- |
| https://guyue001aaa-oneload-desk.static.hf.space | Quote Desk SG | `deploy/dist/quote-desk` | all five |
| https://guyue001aaa-oneload-greenbank.static.hf.space | GreenBank Supply | `deploy/dist/greenbank` | Q-114 |
| https://guyue001aaa-oneload-southbay.static.hf.space | SouthBay Fresh | `deploy/dist/southbay` | Q-115, Q-117 |
| https://guyue001aaa-oneload-eastport.static.hf.space | EastPort Produce | `deploy/dist/eastport` | Q-116, Q-118 |

Each one is its own static host project (a Hugging Face static Space), because the desk's peer
allowlist is an origin list: `allowed_peers` names exactly those three supplier origins and
nothing else. Hosting all four under one domain and different paths would not be the same
product — the cross-origin consent step exists only because the suppliers are separate origins.

The desk page also links the three supplier sites directly (section "The three supplier sites
this desk can question"), so a visitor can walk the network by hand.

The desk origin also serves `/ledger.html`, the decision-ledger check page. It is a static file:
it recomputes a hash chain in the visitor's browser with Web Crypto and needs no endpoint, no key
and no trust in the origin that served it. The desk bundle therefore ships four more files —
`ledger.html`, `ledger-page.js`, `ledger.js`, `expiry.js` — and the last push was on 2026-12-12
with the commit message `desk: settle a quote the visitor types, same rule and same ledger`. After
that push: `/` 200 13,356 B, `/ledger.html` 200 3,475 B, `/ledger.js` 200 7,279 B,
`/expiry.js` 200 2,508 B, `/ledger-page.js` 200 4,203 B, and all four `check_partner.mjs` runs
below still exit 0.

### The judge tour, as pushed on 2026-12-12

The same push carries `/tour.html` (10,976 B as served, six steps) and five screenshots under `/tour/`:
`receipt-window.png` (31,882 B), `ledger-broken.png` (90,171 B), `almanac-witness.png` (22,746 B),
`almanac-witness-tail-deleted.png` (33,163 B), `anchor.png` (303,768 B, the anchor page as it renders on
the public origin). All return 200 from the deployed origin, all five
images report a non-zero `naturalWidth` in a real browser, and the page contains the measured strings
`5.4%`, `29.1%`, `13.2%`, `Chain broken at entry 1`, `this chain no longer has that day`, `Q-114` and
`Q-117`, with zero console errors. The desk's own first screen links it twice (nav item `0` and the
"If you are judging" line).

Because that push also added the nav item, three earlier byte counts above are history, not the current
files. The files we ship are `/` 14,553 B, `/almanac.html` 6,492 B and `/proof.html` 19,001 B; as served
they read 15,016 / 6,955 / 19,464 B because Hugging Face injects 463 B of its own `<head>` (a
`window.huggingface` script and two `og:`/`twitter:` meta tags) into every HTML response. That injection
is the host's, not ours — `verify_deploy.mjs` checks the shipped bytes, and the `dist` files are the
ones to compare against. The witness files themselves did not change (509/699, 508/696, 508/698 B).

### The daily almanac, as pushed on 2026-12-12

A later push (`desk: almanac day 1 (no backfill, board sealed)`) added the dated record:
`/almanac.html` 200 5,627 B, `/almanac-page.js` 200 7,172 B, `/almanac/index.json` 200 1,214 B,
`/almanac/2026-12-12.json` 200 8,456 B, and the desk page itself grew to 14,780 B with the
`/styles.css` (15,080 B) and `/desk-ui.js` (16,744 B) that carry the ledger panel and its anchor
line. Day one is `seq 1`, `prev "genesis"`, head `sha256:ICagQUA6sXYfx6Aqti5moYfFk9qrM3NnqTqaWjDkv14`.
In a real browser against this origin the page reports `Chain intact · 1 day · head sha256:ICagQUA6s…`,
`19 cells`, and `hash ok · signature valid` on the row; intercepting the entry and changing one cell
turns it into `Chain broken — 2026-12-12: hash mismatch, signature does not verify`. Sealing the same
day twice exits 2, sealing any day but today exits 3, so the series can only be appended to and a
missed day cannot be backfilled.

## How the bundles were produced

### The outside anchor, as pushed on 2026-12-12

The push `desk: outside anchor (RFC 3161 token + anchor page) and six-step tour` added one
third-party attestation and the page that explains it. Sizes are what the origin serves, measured
after the push:

| file | status / bytes |
| --- | --- |
| `/anchor.html` | 200 / 7,876 B (HF injects 463 B of its own `<head>`; the file is 7,413 B) |
| `/almanac/2026-12-12.json` | 200 / 8,456 B (byte-identical to the stamped file) |
| `/almanac/2026-12-12.json.tsr` | 200 / 6,008 B (DigiCert RFC 3161 token, `Granted`) |
| `/almanac/2026-12-12.tsa.json` | 200 / 972 B (sha256 the token covers, gen time, serial, policy, root path, verify command) |
| `/almanac/tsa/digicert-trusted-root-g4.pem` | 200 / 1,988 B (`DigiCert Trusted Root G4`, valid to 2038-01-15) |
| `/tour.html` | 200 / 10,976 B (six steps; the sixth is this anchor) |
| `/almanac.html` | 200 / 7,014 B (nav now links the anchor page) |

Checked against the public origin, not the local copy: the downloaded day file hashes to
`0734bec7dc14a44a5c5fd6d8f960d0a4bc0198ee42eec8ebe5ad3faf394242ac`, the published metadata records
that same hex, and

```
openssl ts -verify -in 2026-12-12.json.tsr -data 2026-12-12.json \
  -CAfile tsa/digicert-trusted-root-g4.pem
```

run on the four downloaded files prints `Verification: OK` (token text: `Status: Granted.`,
`Policy OID: 2.16.840.1.114412.7.1`, serial `0xB68BCA6E…A91B`, `Time stamp: Dec 12 13:24:14 2026 GMT`).
In Edge on the public page: seven rows in the token table, the sha256 and the issue time both
rendered, no console error, no Chinese anywhere on the page, and the desk's first-screen nav now
reads `tour · settle · assistant · proof · almanac · anchor`.

One more outside copy: `https://web.archive.org/web/20261212135830/https://guyue001aaa-oneload-desk.static.hf.space/anchor.html`
returned 200 / 17,637 B from `web.archive.org`, captured 2026-12-12 13:58 UTC. The page links it and
labels it the weaker claim — an archive records what it fetched, while the token is a signature over
specific bytes. That capture predates the sentence that links it, which is expected: an archive of a
page that names its own archive would otherwise have to be captured twice.

### The supplier witnesses, as pushed on 2026-12-12

The push `greenbank/southbay/eastport: almanac witness` published one signed statement per
supplier, all three attesting the same desk head on the same day:

| origin | file | size |
| --- | --- | --- |
| greenbank | `/witness/index.json`, `/witness/2026-12-12.json` | 200 / 509 B, 200 / 699 B |
| southbay | `/witness/index.json`, `/witness/2026-12-12.json` | 200 / 508 B, 200 / 696 B |
| eastport | `/witness/index.json`, `/witness/2026-12-12.json` | 200 / 508 B, 200 / 698 B |

Each statement is Ed25519-signed with that supplier's own receipt key and names `desk` origin,
`desk_head` (`sha256:ICagQUA6…kv14`), `desk_days` (1) and the day it saw (`2026-12-12`, `seq 1`).
`node tools/witness.mjs --verify` prints `OK` for all three and `every witness agrees with this
chain`; the desk's `/almanac.html` fetches them cross-origin, verifies the signatures in the
browser and prints `same head, same entries` for each. In a copy of the desk with one sealed day
deleted, the same page prints `Chain broken — 2026-12-12: file missing` and all three rows switch
to `this chain no longer has that day`, i.e. `3 witness problem(s)` — the deleted-tail case that a
self-signed chain cannot see.

## How the bundles were produced

```powershell
cd awp-workspace/awp
# deploy/origins.json holds the four public origins (origin only, no path)
node tools/prepare_deploy.mjs      # mode=public, rewrites 12 origin occurrences in 3 files
# -> DIST SELF-CHECK OK, four upload-ready directories under deploy/dist/
```

`prepare_deploy.mjs` rewrites `agent-manifest.json` (`allowed_peers`), `quote_desk.network.json`
(`link_labels`, `challenge_agent.tools`) and `data/peers.js` from the single `origins.json`, then
self-checks the result. Nothing is hand-edited, so the four origins cannot drift apart.
`node tools/prepare_deploy.mjs --local` regenerates the `127.0.0.1:9201-9204` reference form.

To redeploy: push the contents of `deploy/dist/<site>/` to the matching project's publish root
(the root must hold `index.html`, not a `quote-desk/` folder).

## CORS on the host

A static host used as one of these origins has to answer cross-origin reads, because a calling
page fetches `agent-manifest.json`, the network file, `links.json` and the action bridge from
another origin. Measured on the desk origin:

```
GET  https://guyue001aaa-oneload-desk.static.hf.space/  (with Origin: https://<another origin>)
  200
  access-control-allow-origin: *
```

Hugging Face static Spaces send `access-control-allow-origin: *`, which satisfies the requirement
without any `_headers` file. Hosts that do need a headers file (Cloudflare Pages, Netlify) are
covered by the `_headers` file already shipped in each bundle.

## External check: the challenge's own script

The challenge repository ships `skills/agentify-website/scripts/check_partner.mjs` (that path is inside
the challenge repository, not this one), which reads a
partner site the way a calling browser does — manifest, network, `links.json`, action bridge — and
exits 1 on any error. It was run against every origin, from the origin that calls it:

```
node skills/agentify-website/scripts/check_partner.mjs \
  https://guyue001aaa-oneload-desk.static.hf.space/quote_desk \
  --origin https://guyue001aaa-oneload-greenbank.static.hf.space

Read: https://guyue001aaa-oneload-desk.static.hf.space/agent-manifest.json (200)
Read: https://guyue001aaa-oneload-desk.static.hf.space/quote_desk.network.json (200)
Read: https://guyue001aaa-oneload-desk.static.hf.space/links.json (200)
Read: https://guyue001aaa-oneload-desk.static.hf.space/bridge/action-bridge.html (200)
Read: https://guyue001aaa-oneload-desk.static.hf.space/runtime/action-bridge.js (200)
Read: https://guyue001aaa-oneload-desk.static.hf.space/bridge/agent-manifest.json (200)
...
OK: https://guyue001aaa-oneload-desk.static.hf.space/quote_desk can be called from https://guyue001aaa-oneload-greenbank.static.hf.space.
exit 0
```

```
node skills/agentify-website/scripts/check_partner.mjs \
  https://guyue001aaa-oneload-greenbank.static.hf.space/greenbank_supply \
  --origin https://guyue001aaa-oneload-desk.static.hf.space
OK: https://guyue001aaa-oneload-greenbank.static.hf.space/greenbank_supply can be called from https://guyue001aaa-oneload-desk.static.hf.space.
exit 0
```

`check_partner.mjs` was also run for `southbay_fresh` and `eastport_produce` from the desk origin:
both print `OK: … can be called from https://guyue001aaa-oneload-desk.static.hf.space.` and exit 0.

What the script reports for the desk is worth reading twice, because it is the architecture in the
challenge's own words: the desk's front agent owns no partner tools itself, and the
`challenge_agent` names the three supplier networks as tools — two of them flagged
`(asks the visitor first)`, which is the consent card.

## What is *not* claimed here

- The four origins are not four separately written implementations. They share one desk
  pricing kernel and one desk receipt; what each origin does on its own is sign its own outer
  receipt with its own key, and two of them recompute the band and the verdict in an
  independent JavaScript implementation (`band_parity.mjs`, `verdict_js.mjs`). That is
  transport determinism plus cross-language recomputation — not four independent estimates.
- The static bundles have no application server. The Python engine, the four-origin signed
  protocol and the 19-cell kernel are the separately reproducible part of the product, and they
  run from the repository.
- Agent chat is BYOK. The page states this where the assistant sits, and gives a keyless path
  (the settle buttons, the typed-quote form and the proof page) to the same rule.

## Files kept in step by this deploy

`README.md`, `README.zh.md`, `SUBMISSION.md` and `ADOPTION.md` point at these four origins. If the
hosts ever change, change `deploy/origins.json`, rebuild, and update those four documents. The
shipped board band is the December phase of the 836-observation, 76-market C1/PHL sample; `NUMBERS.md`
§2 records the engine cell before the fitted December/November 0.906 factor, and `NUMBERS.md` is
generated from the engine and is not edited for this submission.