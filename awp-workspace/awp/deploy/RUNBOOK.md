# AWP deployment runbook

Three forms, in increasing order of stability. The protocol does not care which one is used;
what it cares about is that each site keeps **its own origin and its own key**, because both are
signed into the manifest.

## 0. Rules that survive every form

- Origin is signed, not configured at request time. Changing a URL means re-signing
  (re-signing every manifest for the new origins), never rewriting a header on a request.
- Keys are created once and kept. A rebuild does not rotate them. Rotation is an explicit act
  that leaves the old key listed (C14 depends on it).
- A site that fails its own manifest check refuses to start. Do not "fix" that by skipping the
  check; fix the manifest.
- `settlement_hint` stays `{implemented: false}` in every environment. There is nothing to
  configure, because nothing moves money.

## 0b. The daily seal (one command, once a day, after the UTC date changes)

```bash
cd awp-workspace/awp
node tools/seal_daily.mjs          # seal → verify → witness → rebuild → upload all four, stopping on any failure
node tools/seal_daily.mjs --dry    # what today's entry would contain; writes nothing
node tools/seal_daily.mjs --no-upload
```

`seal_daily.mjs` logs every step to `%LOCALAPPDATA%\OneLoad\almanac-seal.log` and refuses to upload
unless `--verify`, the witness check and the post-build checks all pass: a half-sealed chain, or a
witness that contradicts the chain, published under a signature is worse than a day with no entry.
It exits 0 when today is already sealed, so it is safe to run more often than once a day. It
uploads four sites, because the three supplier responses (`greenbank`, `southbay`, `eastport`) carry
that day's witness file and each is its own Space.

The equivalent by hand, when something needs inspecting:

```bash
node tools/almanac.mjs --emit                 # seals today; a second seal exits 2, a past day exits 3
node tools/almanac.mjs --verify               # offline: hash, prev link, signature, index head
node tools/witness.mjs --all                  # each supplier signs the head it just saw
node tools/witness.mjs --verify               # offline: signatures, and does each statement still match?
node tools/prepare_deploy.mjs                 # copies sealed days and witness days verbatim, re-verifies both
# upload deploy/dist/{quote-desk,greenbank,southbay,eastport} to the four Spaces as usual
```

- The seal must be produced by the live desk origin in `deploy/origins.json`; the entry signs that
  origin, and `prepare_deploy.mjs` never rewrites a sealed day.
- A missed day stays missed. Do not use `--allow-past` outside tests: a backfilled entry would let
  the desk choose the date it is judged by, which is the one thing this file exists to prevent.
- A buyer's anchor arrives as `ANCHOR head=<64 hex> entries=<n>`; seal it same-day with
  `--anchor <head> --anchor-entries <n>`, so the head is in the file before the day closes.
- This machine has that command registered as the scheduled task `OneLoad-Almanac-DailySeal`
  (daily 08:07 local, i.e. after UTC midnight in UTC+8). It needs the machine awake and the repo at
  this path; `Unregister-ScheduledTask -TaskName OneLoad-Almanac-DailySeal` removes it.

## 1. Local (the reference form)

```powershell
cd awp
node server.mjs --site a --port 9201
node server.mjs --site b --port 9202
node server.mjs --site c --port 9203
node server.mjs --site d --port 9204
python conformance/run.py         # 16/16
```

Origins: `http://127.0.0.1:9201` … `9204`. The conformance client is `http://127.0.0.1:9299`.
Rate windows are 60 s, so re-running the suite immediately after a run can hit `429` in the
fixture calls; wait a minute rather than raising the limit.

## 2. Ephemeral public (quick tunnels)

Use this to get real HTTPS origins with three different hostnames, e.g. for a screen recording,
when no hosting account is available.

```powershell
$exe = "$env:TEMP\awp-deploy\cloudflared.exe"
cloudflared tunnel --url http://127.0.0.1:9201   # one process per site
```

Read each process's log for `https://<name>.trycloudflare.com`, then:

```powershell
# origins.json: {"a": "https://…", "b": "https://…", "c": "https://…", "d": "https://…"}
# re-sign each sites/*/manifest.json for the tunnel origins (a release step; this repository ships
# the 127.0.0.1 origins and does not carry a re-signing script)
# restart the four servers: their config now carries the public origin
node server.mjs --site a --port 9201
```

Verify from outside: `GET https://<a>/.well-known/agent.json` must return `origin` equal to that
URL, then call A's `quote.chain` and check `invariants.every_hop_verified`.

**Limits, stated:** the hostnames are random and die with the process. Receipts issued under them
stay valid (signature and key are unchanged), but their `issuer.origin` will point at a dead host,
so do not use this form for the submitted links.

## 3. Stable public (needs one login from the user)

The four sites are plain Node services with a filesystem state directory (`state/receipts`,
`state/ledger.jsonl`) and `node:crypto`. Two hosting shapes fit, and both need an account that is
not on this machine:

### 3a. One small VM, four processes, one reverse proxy

Cheapest and closest to the reference form: the same `server.mjs` runs unchanged.

1. Four subdomains (or four ports) pointing at the VM; TLS at the proxy.
2. Re-sign each `sites/*/manifest.json` with those public origins. This is a release step: the
   committed manifests carry the 127.0.0.1 origins, and no script in this repository rotates them.
3. Four `systemd` units, one per site, `node server.mjs --site X --port 92XX`.
4. Proxy passes `OPTIONS` through untouched — CORS headers are produced by the server, and a
   proxy that strips them silently breaks A2.
5. Persist `sites/*/state` and `sites/*/keys`; losing keys invalidates every receipt ever issued.

### 3b. Four Workers on Cloudflare

Closest to the "agentic web" story (four independent origins, no shared process), but it is a
port, not a copy-paste:

1. `npx wrangler login` (interactive; the one step a human must do).
2. Each Worker bundles its own `sites/<x>/public` documents and its private key as a secret;
   `node:crypto` needs `nodejs_compat`, or `core/crypto.mjs` is swapped for WebCrypto (Ed25519 is
   available there).
3. Receipts and the ledger move from `state/` to KV or D1 — `invoke.mjs` already takes the ledger
   path as a parameter, so this is an adapter, not a rewrite, but the in-memory `receipts` Map must
   become a store or `GET /v1/receipt/{id}` will miss after a cold start.
4. `agent.json`, `peers.json`, `caps/*`, `spec/AWP-0.1.md` are static: serve them from the Worker's
   assets, not from KV.
5. Four Workers means four manifests; regenerate with the four `*.workers.dev` origins before the
   first deploy, and re-deploy all four together — a peers file that pins an origin the neighbour
   has not deployed yet is a 401, not a bug.

### 3c. Four static origins on Cloudflare Pages / Netlify (the submission form)

The nsDeploy bundle under `deploy/public/` is pure static files — no `server.mjs`, no `state/`, no
server-side signing; the browser runs `judge.js` and the agent uses BYOK. `tools/prepare_deploy.mjs`
builds four upload-ready directories into `deploy/dist/` and rewrites the peer origins in
`agent-manifest.json`, `quote_desk.network.json` and `data/peers.js`, then self-checks the result:

1. Create four separate Pages/Netlify projects (one origin each; the `_headers` CORS file is honoured
   by both; Vercel needs an extra `vercel.json`).
2. `Copy-Item deploy/origins.example.json deploy/origins.json` and fill the four stable `https://` origins.
3. `node tools/prepare_deploy.mjs` from `awp/` → `mode=public … DIST SELF-CHECK OK`.
4. Upload the **contents** of each `deploy/dist/<site>/` to the matching project's publish root.
5. Verify `/agent-manifest.json` `allowed_peers` are the other three origins and open `/proof.html`.

The full step-by-step, including the BYOK note and the Vercel caveat, is in the root README.md
section "The four static sites". The captured B8 evidence on `quote-desk/proof.html` is baked into the
static page, so the proof stays visible with no backend.

**Status:** 3a/3b need a VM/Worker account and are not deployed. 3c needs only the owner's static-host
login plus the prepared `deploy/dist`; the tooling is built and self-tested (T1–T4), and the four public
origins are the owner's remaining action. The tunnel form (§2) is a local demo only — never a submission
link.

## 4. What to check after any deploy

```powershell
# each origin, independently
curl https://<origin>/.well-known/agent.json
curl https://<origin>/.well-known/peers.json
curl -X OPTIONS https://<origin>/v1/invoke -H "Origin: https://<another-origin>" -i

cd awp
python conformance/run.py            # against the four public BASEs, not localhost
node tools/call.mjs --url https://<a> --cap quote.chain --quote "1.90,0.35,0.15,true"
```

A deploy is done when `16/16` passes against the public origins and the chain's two hop receipts
verify from their own origins.

## v2 判价能力（quote.verdict）

四站都声明 `quote.verdict@1.0`，但它不估带：它把报价转发给本机的 v2 desk，并把 desk 的签名回执原样返回。

```powershell
# 1) 先起 desk（9300）
cd ..\quote_desk_v2; python -m qd serve --port 9300

# 2) 再起四站（9201-9204），同以前一样
cd ..\awp
node server.mjs --site a --port 9201 --static "<abs>\deploy\public\quote-desk"
# b/c/d 同理

# 3) B8 真证据（四站同一报价 → 同一 desk 回执）
node tools\b8_origins.mjs
```

- 证据写 `quote_desk_v2\artifacts\gates_b8_live.json`；`qd gates` 的 B8 只认它，超过 7 天视为过期
- desk 没起时，站点调用 `quote.verdict` 返回 `502 upstream_error / desk_unreachable`，不会悄悄退回 v1 单带
- 部署到公网时给四站设 `QD_DESK_URL`（例如 `QD_DESK_URL=https://desk.example.com`），否则默认 `http://127.0.0.1:9300`
