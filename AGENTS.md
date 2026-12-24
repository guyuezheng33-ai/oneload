# AGENTS.md — build, test, deploy guide for agents and contributors

This file is the operating manual for anyone (human or agent) changing this repository.
The product is **One Load (一车货)**, an Open Agentic Web Challenge entry. Read the
[README](README.md) for the product story; this file is about **how to change it without breaking
the reproducibility the judges rely on**.

## 1. The three layers — do not conflate them

| Layer | Path | Port / form | What it is |
| --- | --- | --- | --- |
| Python estimation authority | `awp-workspace/quote_desk_v2/qd/` | HTTP `:9300` (`python -m qd serve`) | Weighted-quantile bands, staleness tiers, verdict, receipts, CLI. Source of truth for every number. |
| AWP protocol nodes | `awp-workspace/awp/server.mjs` + `awp-workspace/awp/sites/{a,b,c,d}` | `:9201–9204` | Zero-dependency Node service; four origins, each with its own `config.json`, `keys/`, `state/receipts/`. Forwards/re-signs the desk receipt; b/c also run a local JS recompute. |
| nsDeploy static four-site bundle | `awp-workspace/awp/deploy/public/{quote-desk,greenbank,southbay,eastport}` | static files → `deploy/dist` | Browser agent + `judge.js` + `site-actions.js` + manifests; BYOK LLM in the browser; no server-side signing. |

Two different "four sites" exist:

- **AWP protocol four origins** (`server.mjs`, 9201–9204): the B8 signed round trip. All four wrap the
  **same inner desk receipt** `rc_qd_99d28d94c4cb62`; each issues its **own outer AWP receipt** signed by
  its own key (outer ids/hashes differ).
- **nsDeploy static four sites** (`deploy/public`): the browser demo for the five Philippine tomato
  quotes (Q-114…Q-118). `judge.js` is the deterministic rule; the desk copy and the AWP-cap source copy
  must stay byte-identical.

## 2. Environment

- Windows PowerShell 7 is the primary shell here (the same commands run on macOS/Linux with `bash`).
- Node **22** (uses `node:http`, `node:test`; do not use `fetch` + `AbortSignal.timeout` — it triggers an
  undici `ERR_ASSERTION` on Node 22.23).
- Python 3.13 via the repo venv: `.\.venv\Scripts\python.exe` (Windows) / `.venv/bin/python` (POSIX).
- git is initialised on `main` with a local identity; **no remote is configured**. Do not add a remote
  or push unless the owner explicitly asks.

## 3. Commands — cwd matters

Run from the **repository root** unless a command says otherwise.

| What | cwd | Command | Green result |
| --- | --- | --- | --- |
| Root contract suite | root | `.\.venv\Scripts\python.exe -m pytest tests -q` | `23 passed` |
| Root suite (unittest form) | root | `python -m unittest discover -s tests -t .` | `Ran 23 tests … OK` |
| qd engine suite | **`awp-workspace/quote_desk_v2`** | `..\..\.venv\Scripts\python.exe -m pytest tests -q` | `19 passed` |
| Regenerate numbers | `awp-workspace/quote_desk_v2` | `python -m qd numbers` | `NUMBERS.md` changes only in the date line |
| Schema — receipts | root | `python awp-workspace/awp/spec/check_schema.py` | `30/30` |
| Schema — responses | root | `python awp-workspace/awp/spec/check_schema.py --responses` | `8/8` |
| Node suite (all) | `awp-workspace/awp` | `npm test` | `# tests 86 / # pass 86` (eleven suite files: peers, suppliers-vs-desk, evidence age, bridge shares, ledger, typed quotes, almanac, witnesses, anchors, seal lock, first load) |
| Almanac seal | `awp-workspace/awp` | `node tools/almanac.mjs --emit` | `sealed <today> seq N`; a second seal exits 2, a past day exits 3 |
| Almanac verify | `awp-workspace/awp` | `node tools/almanac.mjs --verify` | `N day(s), head sha256:…, 0 problem(s)` |
| Supplier witnesses | `awp-workspace/awp` | `node tools/witness.mjs --all` then `--verify` | 3 × `witnessed <date> seq N`; `every witness agrees with this chain` |
| Outside anchor — stamp | `awp-workspace/awp` | `node tools/stamp_day.mjs` | `stamped <date> … serial 0x…`; idempotent, `--force` re-requests from the TSA |
| Outside anchor — check | `awp-workspace/awp` | `node tools/verify_anchors.mjs` | `1 day(s) stamped: 1 verified by a third-party TSA`, exit 0 |
| Sixty-second path | root | `node awp-workspace/awp/tools/judge_path.mjs` | seven `PASS` lines, `READY in N s` |
| Price movement | `awp-workspace/quote_desk_v2` | `python ../tools/impact_30d.py` | `19 cells, 385 moves`, `median |move| 5.4%`, `13.2%` over half a band |
| Node peer contract | root | `node --test awp-workspace/awp/tests/peers_consistency.test.mjs` | `# tests 5 / # pass 5` |
| Deploy bundle checks | root | `node awp-workspace/awp/tools/verify_deploy.mjs` | `ALL CHECKS PASSED`, prints its own count (311 on 2026-12-25), exit 0 |
| Source peer consistency | `awp-workspace/awp` | `node tools/prepare_deploy.mjs --check` | `CHECK OK` |
| Build static bundles | `awp-workspace/awp` | `node tools/prepare_deploy.mjs` | `DIST SELF-CHECK OK` → `deploy/dist/` |
| One-click full demo | root | `node scripts/demo.mjs [--deep|--stop]` | `4/4 origins up`; `--deep` ends `B8 PASS` |
| Four static sites in browser | `awp-workspace/awp` | four terminals `npm run site:a` … `site:d` | http://127.0.0.1:9201 |
| Band parity (JS vs Python) | `awp-workspace/quote_desk_v2` | `node ../awp/tools/band_parity.mjs` | `19/19 cells identical` |
| Verdict parity (JS vs Python) | `awp-workspace/quote_desk_v2` | `node ../awp/tools/verdict_parity.mjs` | `494/494 cases identical`, 0 mismatches |

The qd suite **must** run with cwd inside `awp-workspace/quote_desk_v2`; from the root the same package name
resolves to the wrong tree. `npm test` / `npm run verify` / `npm run prepare` work from `awp-workspace/awp`.

## 4. Before you change anything

1. **Back up the file(s) you are about to edit** to a folder outside the repository, such as
   `../_backup/` (flat or mirroring the repo path), unless the change is already captured by a git
   commit. The owner's hard rule: backup first, then edit.
2. Read the target file and the artifact it must agree with. Numbers in docs are checked against
   `awp-workspace/quote_desk_v2/artifacts/` and `NUMBERS.md` — never edit a measured number to fit prose; if a
   doc and an artifact disagree, fix the **doc** (or, only with owner approval, regenerate the artifact
   and say so).
3. Do not edit dated historical records (captured receipts, `gates_b8_live.json`, past `artifacts/`
   runs). Add new evidence; do not rewrite old evidence.
4. Record conservative defaults as `ASSUMPTION:` in the change report when a decision is not pinned by
   the spec or an artifact.

## 5. Invariants and red lines

- **Two copies of the rule file must stay byte-identical**:
  `awp-workspace/quote_desk/judge.js` ↔ `awp-workspace/awp/deploy/public/quote-desk/judge.js`, and
  `awp-workspace/quote_desk/data/bands.js` ↔ `…/quote-desk/data/bands.js`.
  `awp-workspace/quote_desk/` is a **hard dependency** of `awp/caps/quote_band.mjs` (`import … from
  "../../quote_desk/judge.js"`); do **not** delete that directory. `verify_deploy.mjs` section 5 fails
  if the copies diverge. Change the rule in both places (or copy one over the other) and re-run verify.
- **The four site `index.html` files share one `oneload-band` block.** `tests/test_web_consistency.py`
  extracts the `oneload-band` segment (`band_of()`, ignoring only `data-stage`) and asserts the four are
  equal. Keep the brand/claim block identical across the four sites; only the supplier-specific body
  differs. The inline SVG favicon is a `data:` URI and is skipped by the HTML-ref checker.
- **Demo keys are committed on purpose.** `awp-workspace/awp/sites/*/keys/*.pem` (five files, incl.
  `c/keys/private-old.pem` for rotation testing) let every receipt verify offline. Do not rotate, delete
  or "clean up" them — doing so invalidates the committed receipts. Never commit a real production key,
  `.env`, token or credential.
- **`conformance/client-key.json` is generated locally and never committed.** It is a loopback test
identity, not a secret: an Ed25519 key whose only declared origin is `http://127.0.0.1:9299`.
`conformance/run.py`, `tools/b8_origins.mjs`, `tools/call.mjs` and `tools/capture_responses.mjs` create it
on first use if it is missing (`tools/client_key.mjs` for the node scripts). It grants nothing outside
that loopback port, it ships in no bundle, and the public tree contains no private key material at all —
a reader who greps for `PRIVATE KEY` finds nothing. Checked by the secret scan.
- **Data commit policy.** `awp-workspace/raw/` (156 MB public WFP CSVs) is not committed and is rebuildable
  from HDX. `awp-workspace/quote_desk_v2/data/` (~60 MB derived tables) **is** committed so a clean clone runs
  everything. `awp-workspace/quote_desk_v2/artifacts/runtime/` (regenerable receipt cache) is git-ignored;
  deleting it makes old `/v1/receipt/<id>` URLs 404, so ask the owner before cleaning. The 140 tracked
  `runtime/` files under `awp-workspace/awp/deploy/` are the static bundle's own framework code and **must**
  stay tracked.
- **Honest receipt wording (TI 4.5 sensitivity).** Never claim "four independent estimates", "same
  output sha on all four" or "byte-identical receipts". The correct, evidence-backed phrasing is:
  one shared server implementation forwards/re-signs one Python desk receipt (transport + signature
  determinism; outer receipts differ because each is signed by its own key); origins **b** and **c**
  additionally run the independent JavaScript re-implementation live (`band_parity.mjs` /
  `verdict_js.mjs`, no shared code with Python) with `matches_desk: true`; the cross-language parity is
  19/19 bands and 494/494 verdicts. See `deploy/public/quote-desk/proof.html` for the canonical wording.
- **What a judge opens first.** `deploy/public/quote-desk/tour.html` — six steps, each with
  "Do / See / Proves" and a real screenshot, plus the measured impact numbers and the RFQ
  price-validity citation. `verify_deploy.mjs` section 2e fails if the page is missing, if any of its
  images does not resolve inside the bundle, if it stops quoting `impact_30d.json`, or if the desk
  index stops linking it.
- **The one claim that is not self-signed.** `tools/stamp.mjs` speaks RFC 3161 to a public TSA
  (`http://timestamp.digicert.com`), `tools/stamp_day.mjs` stamps a sealed day and writes
  `<date>.tsa.json`, and `tools/verify_anchors.mjs` re-hashes the day and asks OpenSSL to check the
  token against the shipped root (`almanac/tsa/digicert-trusted-root-g4.pem`). Tokens and roots are
  binary: `prepare_deploy.mjs` copies them verbatim (only text extensions are rewritten), and
  `verify_deploy.mjs` section 2f fails if a sealed day has no token, if the token no longer covers the
  bytes on disk, or if `anchor.html` disappears from the bundle. `seal_daily.mjs` stamps before the
  build but keeps going if the TSA is down — chain continuity first, and the log says the day went out
  without an outside anchor.
- **A chain that survives a laptop being switched off.** The seal is idempotent (a second run the
  same day appends nothing), so the schedule is deliberately generous and every miss is recoverable:
  - `deploy/OneLoad-Almanac.task.xml` — daily at 22:00 local (the hour the owner is reliably at the
    keyboard), a 23:30 backup the same night, a boot trigger (+3 min) and a logon trigger (+2 min),
    with `WakeToRun`,
    `StartWhenAvailable`, two retries 10 minutes apart and a 30-minute limit. The file must stay
    UTF-16 with a BOM; the scheduler rejects a UTF-8 task file with "unable to switch the encoding".
    Import once from an elevated prompt:
    `schtasks /Create /TN "OneLoad-Almanac-DailySeal" /XML "<repo>\deploy\OneLoad-Almanac.task.xml" /F`
  - `scripts/seal_watch.ps1` — the no-admin watchdog, started at logon by a shortcut in the Startup
    folder. It asks `chain_status.mjs --json` whether today is sealed and, if it is not, runs the same
    `seal_daily.mjs`. A sealed day's bytes do not depend on the hour, so sealing as soon as the machine
    is awake is strictly safer than waiting for 22:00 — earlier, never later. A lock file
    (`%LOCALAPPDATA%\OneLoad\almanac-watch.lock`) stops two copies racing.
    Log: `%LOCALAPPDATA%\OneLoad\almanac-watch.log`.
  - `tools/chain_status.mjs` compares sealed days with UTC calendar days and names the gaps;
    `almanac.html` shows the same sentence ("sealed N of M … not backfilled");
    `verify_deploy.mjs` 2c/2g fail if either the page or the two scheduling files stop saying this.
- **Submission copy constraints.** The title, tagline, first 30 seconds of the video and the first
  Devpost sentence must not contain audit/verification/gate/acceptance/trust/reliability wording (and
  synonyms in Chinese: 审计/核验/校验/闸门/验收/判定/信任/可靠/可签). The English first sentence stays
  `"A food price expires."`. Do not put "audit tool / market size / commercial value" in submission
  materials.
- **No official-channel actions.** Do not log into Devpost/HF, do not push, deploy, upload or submit.
  Local git commits are allowed; publishing is the owner's action. Do not bypass robots.txt or scrape
  Devpost (it returns 403).

## 6. Pre-commit checklist (all green before `git commit`)

```powershell
# root
.\.venv\Scripts\python.exe -m pytest tests -q
node --test awp-workspace/awp/tests/peers_consistency.test.mjs
node awp-workspace/awp/tests/ledger.test.mjs
node awp-workspace/awp/tests/own_quote.test.mjs
node awp-workspace/awp/tools/verify_deploy.mjs
python awp-workspace/awp/spec/check_schema.py
python awp-workspace/awp/spec/check_schema.py --responses
# qd (separate cwd)
Push-Location awp-workspace/quote_desk_v2
..\..\.venv\Scripts\python.exe -m pytest tests -q
Pop-Location
```

If you touched the static bundles, also run `node awp-workspace/awp/tools/prepare_deploy.mjs --check` and, for a
public-origin change, a throwaway `--origins` build into a temp `--out` and confirm `DIST SELF-CHECK OK`
(delete the temp output afterwards). `git status --short` should show only intended files; never commit
`.venv/`, `raw/`, `__pycache__/`, `.pytest_cache/`, `.demo-logs/`, `artifacts/runtime/` or `deploy/dist/`.

## 7. Directory map (short)

```
scripts/demo.mjs                     one-command desk + four origins (+ --deep/--stop)
tests/                               root unittest suite (23)
awp-workspace/quote_desk_v2/qd/              Python estimator + HTTP + CLI
awp-workspace/quote_desk_v2/tests/           engine suite (19)
awp-workspace/quote_desk_v2/artifacts/      evidence: bands, gates, parity, receipts, awp_responses
awp-workspace/quote_desk_v2/data/           committed derived tables (~60 MB)
awp-workspace/awp/server.mjs                AWP node (--site a..d --port 920x [--static <dir>])
awp-workspace/awp/caps/                      quote.verdict capability (incl. b/c local recompute)
awp-workspace/awp/sites/{a,b,c,d}/          per-origin config.json, keys/, state/receipts/
awp-workspace/awp/tools/                    verify_deploy, prepare_deploy, parity, b8_origins, call,
                                             almanac (daily seal), witness (cross-origin statements),
                                             seal_daily (the daily loop), judge_path (seven checks)
awp-workspace/awp/deploy/public/            nsDeploy static four-site source (edit here, not dist)
awp-workspace/awp/deploy/origins.json       local default (9201-9204); origins.example.json = public template
awp-workspace/awp/deploy/RUNBOOK.md         AWP node deployment (VM / Workers / Pages)
awp-workspace/awp/spec/                     JSON Schema + check_schema.py + AWP spec
awp-workspace/quote_desk/judge.js            shared JS rule source (hard dependency of awp cap)
```

## 8. Git

Local history exists on `main` (first commit `6085cce`, then the proof/wording commit). The owner adds the
remote and pushes; the suggested command, after the owner creates the repo:

```powershell
git remote add origin <owner-repo-url>
git push -u origin main
```

Before pushing, the owner confirms the five committed `.pem` files are demo keys (they are) and that no
real secret is tracked.

