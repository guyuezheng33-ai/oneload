# One Load (一车货)

**A food price expires. One Load is a buyer's quote desk: settle a quote against a public WFP price band, then lock the load — 20,000 kg, one landed price, two clicks.**

One Load is a buyer's quote desk for fresh produce. Four origins, four addresses, four agents. The board carries five quotes and the desk settles each one against the same public band (1.15–1.89 USD/kg): **Q-114** asks 1.45, lands at 1.95 and locks 20,000 kg. **Q-115** asks 1.38 — the cheapest on the board — and comes back **INCOMPLETE**, no cold-chain line and no certificate, so there is nothing to lock; the 0.07 it saves is 1,400 USD on the load, and it is not a saving you can bank on a line nobody stated. The desk's own agent asks the three supplier agents across domains only after you agree, and each supplier agent answers from the shared quote read its own site publishes. Price age is why the desk refuses: a quote missing a cost line is never compared, and a band too old to price is refused rather than guessed at.

- Desk: <https://guyue001aaa-oneload-desk.static.hf.space/>
- 60-second path, buy first, no key (step 1 is the lock; step 2 is a recorded real cross-site run): <https://guyue001aaa-oneload-desk.static.hf.space/tour.html#step-buy>
- Repository: https://github.com/guyuezheng33-ai/oneload
- Video (60 seconds, the purchase first): `<YouTube URL>`

**No key, sixty seconds:** on the desk's first screen press **Settle Q-114**, then **Lock the price** — the order box prints `O-001 · locked purchase intent`, Q-114 · GreenBank Supply · landed 1.95 USD/kg. Then press **Settle Q-115** and watch the desk refuse the cheaper line. Or open tour step 1 directly: <https://guyue001aaa-oneload-desk.static.hf.space/tour.html#step-buy>.

**Watch two agents do the deal:** press **See two agents do a deal (3 min, no key)** on the desk's first screen. It shows a recorded real run of the desk asking SouthBay's agent — the supplier executed the shared read on its own address (127.0.0.1:9203 in the local bundle) and returned Q-115 unit 1.38 / freight 0.30.

**Try the agent:** on the desk press **Ask the desk**, then in ⚙ AI model settings choose **Connect with OpenRouter** (nothing to paste; free model, daily limit), and ask *"Settle Q-115. It is the cheapest quote, so ask SouthBay why the cold-chain line is missing."* No key: **Settle without a key** runs the same rule with no model.

**Check it, one command:** `node awp-workspace/awp/tools/judge_path.mjs` — seven checks, ends in `READY`; six run offline, and one recomputes verdicts from the public desk's published judge.js, bands and quotes.

## What stands behind the price

> **One price, one truck, and a shelf life on the number.** Fresh produce is bought on a landed price, and that price is checked against a public range that ages. Across 19 published cells and 385 month-to-month moves, the price moved a median **5.4%** in 30 days, **29.1%** at the 90th percentile, and **13.2%** of moves landed outside the range published the month before. One Load turns that range into a buying decision: settle the quote, lock 20,000 kg at one landed price. Every receipt then says which band the line was measured against, which months of prices that band covers, when the window closes, and which rule produced the verdict — and the desk's daily record is what makes that receipt **harder to take back every day it exists**.

**The lock is the mandate half of agent commerce.** Agent commerce settled into two halves: a mandate that records what a buyer allowed an agent to do (AP2's signed mandate, the agent-recognition half of Visa's Trusted Agent Protocol, the checkout object in UCP) and a rail that moves the money (x402, MPP). One Load ships the mandate half, scoped to one quote, one landed price and one band age, addressed by its receipt id — the payment rail stays the buyer's, and any wallet that can read a JSON file settles against `rc_…`.

**60 seconds, no install** — ten links, in this order:
1. <https://guyue001aaa-oneload-desk.static.hf.space/tour.html> — the whole story in six steps, starting with the lock (buy first, then see what the desk refuses to buy), with the exact strings each step produces and screenshots of the failure cases.
2. <https://guyue001aaa-oneload-desk.static.hf.space/> — settle `Q-114` on the desk (PASS, unit 1.45, landed 1.95) and settle `Q-116` (FAIL, 1.95 = 3.2% over the 1.89 edge). Same rule, different verdict, one click each.
3. <https://guyue001aaa-oneload-desk.static.hf.space/almanac.html> — the desk's daily sealed record: every hash recomputed in your browser, and the same head signed by the three supplier origins (fetched cross-origin, Ed25519 checked in the tab).
4. <https://guyue001aaa-oneload-desk.static.hf.space/proof.html> — the captured four-origin round trip: one desk receipt, four origins, four signatures, and the independent JavaScript recomputation on two of them.
5. <https://guyue001aaa-oneload-desk.static.hf.space/anchor.html> — the one file a day that a third party signed: an RFC 3161 token from DigiCert over the sealed day's exact bytes, with the command that checks it offline.
6. <https://guyue001aaa-oneload-desk.static.hf.space/architecture.html> — who signs what, on one screen, in thirty seconds. Three of those pieces are meant to leave: the [receipt format, the witness format and a 48-line zero-dependency verifier](component/README.md), with two real samples — `node component/verify_receipt.mjs component/samples/receipt.json` prints `"signature": true, "hash": true` and needs nothing from this repo, this domain or our key.
7. <https://guyue001aaa-oneload-desk.static.hf.space/prior-art.html> — the systems a reviewer would name first (Verifiable Credentials, C2PA, Sigstore, Certificate Transparency, RFC 3161, OpenTimestamps, EDI 832), what each guarantees, and the one narrow thing none of them covers.
8. An agent instead of a browser: `node mcp/oneload-mcp.mjs` is a five-tool MCP server that settles `Q-114` from the desk's own `judge.js` — it stores no numbers, so it cannot drift from the page. `node mcp/selftest.mjs` drives it over stdio and asserts `Q-114 PASS`, `Q-115 INCOMPLETE`, `Q-116 FAIL +3.2%`.
9. The rule as twenty-four answers, not a paragraph: <https://guyue001aaa-oneload-desk.static.hf.space/component/vectors.json> ships both edges of each band, one cent either side of them, four refusal shapes, and a quote whose freight is larger than its price and still passes — twelve cases in Philippine tomatoes, twelve in Malaysian red onions, with the verdict the desk gives for each. `node component/check_vectors.mjs ./your-judge.js` tells a stranger whether their implementation makes the same calls, in both corridors. The [pilot kit](pilot/README.md) is the other half: two letters, a five-row sheet, and a rollup that re-decides every row instead of trusting it.
10. Two pages that answer "does it generalise" and "what breaks": <https://guyue001aaa-oneload-desk.static.hf.space/corridor-2.html> runs the same `judge.js` on a second corridor — Malaysian red onion, a different provider, its own band (0.836–1.675, 13,119 premise-months, 82.8% held out) and its own five quotes (3 PASS · 1 INCOMPLETE · 1 FAIL at +6.3%) — and <https://guyue001aaa-oneload-desk.static.hf.space/red-team.html> is four attacks we ran on our own system, each with the part that does not fully fail: an edited cost line, three colluding witnesses, a rolled-back verifier clock, and one day cut from the record. Both pages are generated by scripts, not written by hand, and both are guarded by tests.

Offline equivalent, one command: `node scripts/demo.mjs --deep` (four origins up, signed round trip, `B8 PASS`), or `node awp-workspace/awp/tools/judge_path.mjs` for the seven checks with a verdict.

**From a clean clone to `ALL CHECKS PASSED`, one command.** `pwsh scripts/repro_all.ps1` (or `bash scripts/repro_all.sh`) creates the venv on a fresh clone if there is none, rebuilds the four sites from source, then runs `verify_deploy`, the 100 JavaScript tests across fourteen suites, the twenty-four conformance vectors in two corridors, the pilot rollup, the estimation suite and the repository gates. It stops at the first failure and exits non-zero, so CI can call the same file. Last run on 2026-12-16: 76 s wall clock, nothing skipped (the same chain has measured 76-81 s across runs on this laptop - the seconds move with the machine, the counts do not):

```text
$ pwsh scripts/repro_all.ps1
== prepare_deploy (rebuild the four sites from source)
rewrote 18 origin occurrence(s) across 7 file(s).
copied 20 sealed almanac day(s) verbatim (signed bytes are not rewritten).
DIST SELF-CHECK OK.
DIST BRIDGE OK: 4 bridge module(s); every supplier read names https://guyue001aaa-oneload-desk.static.hf.space as its caller.
DIST ALMANAC OK: 5 day(s) still verify after the rewrite.
DIST WITNESS OK: 15 supplier statement(s) still verify and still match this chain.
== verify_deploy (every page, link, number and verdict)
ALL CHECKS PASSED
== node --test (four origins, receipts, ledger, almanac, witness, seal lock, both corridors, red team)
# tests 100
# pass 100
# fail 0
== conformance vectors and pilot rollup (the rule as twenty-four calls in two corridors; a week as one table)
PASS  01. 001-pass-inside  PASS landed 1.95
PASS  02. 002-pass-at-low-edge  PASS landed 1.55
PASS  03. 003-pass-at-high-edge  PASS landed 2.29
PASS  04. 004-fail-just-above  FAIL landed 2.3 delta 0.5%
PASS  05. 005-fail-just-below  FAIL landed 1.54 delta -0.9%
PASS  06. 006-incomplete-no-freight  INCOMPLETE
PASS  07. 007-incomplete-no-cold-chain  INCOMPLETE
PASS  08. 008-incomplete-no-certificate  INCOMPLETE
PASS  09. 009-incomplete-three-holes  INCOMPLETE
PASS  10. 010-pass-zero-lines  PASS landed 1.6
PASS  11. 011-pass-with-large-freight  PASS landed 4.7
PASS  12. 012-fail-plus-3.2-percent  FAIL landed 2.35 delta 3.2%

## corridor 2 — MYS onion
PASS  01. c2-01 complete quote inside the band  PASS landed 1.19
PASS  02. c2-02 cold chain and certificate missing  INCOMPLETE
PASS  03. c2-03 above the top of the band  FAIL landed 1.95 delta 6.3%
PASS  04. c2-04 exactly at the low edge  PASS landed 0.99
PASS  05. c2-05 exactly at the high edge  PASS landed 1.83
PASS  06. c2-06 one thousandth over the high edge  FAIL landed 1.83 delta 0.1%
PASS  07. c2-07 one thousandth under the low edge  FAIL landed 0.99 delta -0.1%
PASS  08. c2-08 freight three times the unit price  PASS landed 4.25
PASS  09. c2-09 zero freight and zero cold chain  PASS landed 0.9
PASS  10. c2-10 freight missing  INCOMPLETE
PASS  11. c2-11 certificate missing  INCOMPLETE
PASS  12. c2-12 exactly at the median  PASS landed 1.23
24/24 — this implementation is One Load-compatible on the published vectors, in both corridors.
Pilot rollup — pilot/example-week.csv
band band-phl-11: 1.15–1.89, median 1.55 (836 samples)
rows                 5
still open           1
decided              4  (PASS 3 / INCOMPLETE 0 / FAIL 1)
accepted median      1.58 vs band median 1.55  (1.9%)
refusals w/ a price  0
median minutes to receipt 17  (n=1)
Sheet agrees with the desk on every complete row.
== engine pytest (band, holdout, parity, season)
42 passed in 11.79s
All checks passed!
== repo pytest (artifacts, exit contract, lint gate, four-site parity)
28 passed, 1 skipped in 3.14s
All checks passed!
ALL CHECKS PASSED in 76s
```

The one skipped test is the frozen-rubric comparison, skipped unless `OAW_RUBRIC_DIR` points at a rubric bundle. `rows 5 / still open 1 / decided 4` is the worked week in `pilot/example-week.csv`, re-decided by the public judge rather than read from its verdict column; `median minutes to receipt 17 (n=1)` is that one week's own timing, not a benchmark.

**That command was then run on a fresh clone of the release repository (`OneLoad-public`)**, not just on this laptop: `git clone`, no `.venv`, no private keys, `pwsh scripts/repro_all.ps1` → `ALL CHECKS PASSED`, 100 of 100 JavaScript tests, 40 engine tests passed with 2 skipped, 28 repository tests passed with 1 skipped. The whole chain took 156 s with a warm pip cache and 261-316 s on a cold one (316 s on 2026-12-15, of which about 290 s is `pip install`); the counts do not move. The two extra skips are the suite's own guards: they read the 28 MB Malaysian parquet that the public repository deliberately omits.

The four deployed origins sign with Ed25519 keys that are **not** in this repository — only each site's `public.json` is published. Every suite that needs to sign therefore goes through `tools/site_key.mjs`: it uses the real key when the checkout has one, and otherwise mints an ephemeral key for that process only, in memory, published nowhere. `awp/conformance/run.py` and `tools/client_key.mjs` do the same for the loopback client identity. The result is a public tree where `git grep "PRIVATE KEY"` returns prose about keys and no key material, and where `git clone && npm test` is green anyway.

On a **public clone** the suite does not shrink and does not lie about it: the signing suites still run, because `tools/site_key.mjs` mints a throwaway key for that process instead of skipping the test. What actually skips is two engine tests that read the 28 MB Malaysian parquet the public tree deliberately omits, and one rubric comparison that needs a bundle you would have to supply: 100 of 100 JavaScript tests, `40 passed, 2 skipped` in the engine, `28 passed, 1 skipped` in the repo gates, and `ALL CHECKS PASSED` at the end — the run quoted above is that run, on a clone with no `.venv` and no keys. On a first run the wall clock is dominated by `pip install` (840 s end to end on 2026-12-13 over a slow link; 316 s on 2026-12-15 with a warm cache), of which the checks themselves are about 30 s; with the venv warm the same chain takes about 76 s.

**Windows / macOS / Linux, one line each:** `pwsh scripts/repro.ps1` or `bash scripts/repro.sh` runs the same seven checks plus the schema, parity and bundle checks, and prints `repro: all green`. Both are thin wrappers over `judge_path.mjs`, so the three entry points cannot disagree. `bash scripts/repro.sh` was executed on Windows Git Bash (`C:\Program Files\Git\bin\bash.exe`) as well as on the Windows side, so the POSIX path is not a guess: 19/19 bands, 494/494 verdicts, `repro: all green`.

**Why the window is not decoration** — across the 19 published cells the median 30-day price move is **5.4%**, the 90th percentile **29.1%**, and in **13.2%** of months the price moves more than half the band the desk publishes (`awp-workspace/tools/impact_30d.py`, 385 consecutive moves). A number quoted without its age is out of range roughly one month in seven. Independent series agree: USDA ERS put the fresh-vegetable grower price index up **48%** from September to October 2026, with October tomato grower prices **155%** above a year earlier (Vegetables and Pulses Outlook, December 2026), and recorded fresh vegetables up **2.5%** in the single month from October to November (Food Price Outlook).

Same tomato, same cell (C1/SYR, freshest observation 2026-09-15), same 0.41 USD/kg quote — quoted on 22 Sep the data is 7 days old, on 23 Oct 38, on 22 Nov 68. One Load widens each line's band by how stale its data is (tomato C1: ×1.117 at 7 d, ×1.633 at 38 d, ×2.133 at 68 d; per-cell values in NUMBERS.md §4), then puts the order, the sell-by window and the line to sign on one sheet.

The public desk applies the same rule to its own band. Every receipt says how old the band's newest price was on the quote's date: the newest observation is 15 Oct 2026, and the five worked quotes are dated 22 Nov 2026 (38 days, `aging`, so a PASS can be locked). A quote typed on the desk is dated the day it is typed. On stale evidence it is settled and shown but never locked, and after 13 Jan 2027 (90 days) the desk declines to price on this band at all. The panel *How old is this band?* replays it at 7, 38 and 68 days. The page reads the engine's tier cut-offs and decay from a generated file, and `tests/test_evidence_age_parity.py` compares its numbers with `qd.staleness.model`.

- **19 cells** — 3 commodities (tomato C1, rice C2, sugar C3) × 7 markets (SYR, MWI, LBY, ETH, IRQ, TJK, plus C1/PHL), **15,941 price rows** inside the final cells (the profile scan covered 41,211 rows across 50 countries; the 93→60→10→6→19 admission funnel is printed below), 0 quarantined.
- **4 origins, one desk receipt** — `quote.verdict@1.0` runs one shared server implementation on four origins (9201–9204); the same input returns the same desk receipt `rc_qd_99d28d94c4cb62` from all four, and each origin re-signs its own outer receipt (outer ids and hashes differ). Two origins also run the independent JavaScript re-implementation at request time (b: `band_parity.mjs` on the raw band; c: `verdict_js.mjs` on verdict/tier/band), both reporting `matches_desk: true`; the cross-language parity is 19/19 bands and 494/494 verdicts. This is transport determinism plus cross-language recomputation — not four separately written site codebases.
- **About 108 KB before the assistant is asked for** — the desk's first load is `index.html` 24 KB, `styles.css` 19 KB, `site.js` 13 KB, `script.js` 26 KB and `desk-ui.js` 25 KB, plus one 124 KB hero image, and **zero third-party requests**: no web font, no analytics, no CDN. The optional chat assistant is a 1.8 MB runtime (chat UI plus the LangChain agent bundle); it loads only when the visitor presses **Start the assistant** or focuses the chat, on all four origins. `tests/first_load.test.mjs` asserts a 200 KB budget over those five files and fails if anyone puts the runtime back on the first-load path — the deterministic desk is what a visitor gets without asking for anything.
- **1,000 quotes in 2.70 s** — 371/s at 16-way concurrency, p50 22.0 ms, p95 41.8 ms, p99 541.6 ms, 1,000 distinct receipt ids.
- **A quote you type yourself** — the five quotes are a worked example, not the product. The desk form takes any tomato lot (unit price, freight, cold-chain, certificate), judges it with the same rule the buttons use, and issues a receipt with the same 48-hour window that lands in the same ledger. The form dates the quote today, except when today is past the band's limit: then it is dated 22 Nov 2026, the day the band was published, and the panel says so in one line, with a button that switches it back to today. Leave a cost line blank and it comes back `INCOMPLETE` instead of guessing. Nothing is uploaded: the rule runs in the tab.
- **A receipt that expires, and a ledger you keep** — every settlement carries `valid_until` (48-hour window, printed on the receipt as a stated policy, not a measurement). A lapsed receipt still verifies and still proves what was decided; it can no longer lock a price. Each settlement is appended to a hash-chained ledger in the buyer's browser (`ledger.js`), exportable as one JSON file and re-checkable at `/ledger.html` with no server, no key and no trust in whoever sent it — edit one line and the page names the entry. One button also formats the message the buyer actually sends the supplier.
- **A dated record of what the desk said, witnessed by three other origins** — every number here can be recomputed from public data, so a number cannot be a promise; a date can. Once a day the desk seals its nineteen cells, the board band it displayed that day and any buyer-ledger fingerprint submitted into one file, chains it to the day before and signs it with its own key (`tools/almanac.mjs`, `node tools/almanac.mjs --verify` offline). `/almanac.html` refetches the entries and recomputes every hash in the browser. A self-signed chain has one hole it cannot close — stop publishing, delete the last files, and what remains still verifies — so the three supplier origins each sign what they saw, on their own domain, with their own key (`tools/witness.mjs`, 3 statements per day, ~700 B each); the page pulls them cross-origin and names any day the chain no longer has. The buyer side of the same idea: the ledger panel offers one line carrying its head, and once that head appears in a sealed day, the file the buyer holds has a public date neither side can move. Day one is day one — the page says so rather than implying a history. Continuity is stated the same way: the page prints `Sealed N of M UTC day(s)` and names the days that are missing, and the seal is actually scheduled (a daily run at 22:00 local with a 23:30 backup, plus boot and logon catch-up, in `deploy/OneLoad-Almanac.task.xml`, with `scripts/seal_watch.ps1` as a no-admin watchdog), so a day the machine spent switched off shows up as a gap instead of as silence.
- **A date issued by someone with no stake in it** — every signature above is made with a key this desk holds, so a sceptical reader still has to trust the desk. Each sealed day is therefore also handed to a public RFC 3161 time-stamping authority (DigiCert): the token that comes back covers the day file's exact sha256, names its own issue time and serial, and ships next to the day with DigiCert's root certificate in the folder (`almanac/2026-12-12.json.tsr`, 6,008 B; `node tools/verify_anchors.mjs` ends in `Verification: OK`). This does not make the numbers right — nothing can — but it means one file a day is attested by an operator whose business is not tomatoes. `/anchor.html` shows the token field by field and the two commands that check it offline; the daily loop stamps a day automatically (`tools/seal_daily.mjs`) and says so in its log when the authority is unreachable. The page also names the Internet Archive's capture of it (2026-12-12 13:58 UTC) and says plainly that an archive is the weaker of the two claims.

| this cell's data is | band multiplier | sell-by window | floor discount |
| --- | --- | --- | --- |
| `fresh` · 7 d | ×1.117 | 5 days | no discount |
| `aging` · 38 d | ×1.633 | 3 days | 92% |
| `stale` · 68 d | ×2.133 | 2 days | 85% |

On the C1/SYR cell the same 0.41 USD/kg quote is replayed at different quote dates (every figure below comes from `qd.staleness.model` + `qd.sheet.row` and is reproducible with `python -m qd quote`): at 7 days old (quote date 2026-09-22, `fresh`) the effective band is 0.263–0.477, the window is 5 days and the floor is 0.263 (the lower band edge, no discount), and 0.41 is inside; at 68 days (quote date 2026-11-22, `stale`) the band has widened to 0.208–0.648, the window shrinks to 2 days and the floor is 0.177 (lower edge × 0.85), and the line is exploratory — not a contract basis, so the sheet says don't sign yet. The floor is the widened band's lower edge times the tier discount (1.00 / 0.92 / 0.85), never the quote itself. The multipliers are fitted per commodity (independent κ and half-life), not picked by hand; all 19 cells are in `awp-workspace/quote_desk_v2/NUMBERS.md` §4. A cell with a single publisher is labelled `single_source` and does not pretend to be cross-checked.

![The sheet: first screen = conclusion, five failure states, three stages, two cargo lines, order output](awp-workspace/quote_desk_v2/web/shot-first.png)

## Run it

```bash
node scripts/demo.mjs
```

One command starts the quote desk (9300) and the four origins (9201–9204), waits until each one answers, prints the URLs, and reports `4/4 origins up - each one implements quote.verdict`. About 3 seconds cold on Windows 11; the same file was run end to end on Debian Linux (Node 22.23.4). The same file runs on macOS and Linux — nothing to install beyond `awp-workspace/quote_desk_v2/requirements.lock` and Node 22, no API key, no network call at runtime.

```bash
node scripts/demo.mjs --stop      # stop everything it started
node scripts/demo.mjs --deep      # also runs the signed 4-origin round trip
```

**Live public demo — four separate HTTPS origins, nothing to install:**

| origin | site | what it is |
| --- | --- | --- |
| <https://guyue001aaa-oneload-desk.static.hf.space/> | Quote Desk SG | buyer's desk: board, settle buttons, receipts, assistant |
| <https://guyue001aaa-oneload-greenbank.static.hf.space/> | GreenBank Supply | supplier site behind Q-114 |
| <https://guyue001aaa-oneload-southbay.static.hf.space/> | SouthBay Fresh | supplier site behind Q-115 and Q-117 |
| <https://guyue001aaa-oneload-eastport.static.hf.space/> | EastPort Produce | supplier site behind Q-116 and Q-118 |

Each is a separate static origin (its own Hugging Face static Space), which is what the desk's peer allowlist pins: `allowed_peers` names exactly the three supplier origins and nothing else. All four answer the challenge repository's own checker — `check_partner.mjs` from the challenge's `agentify-website` skill folder (run it there, not here): `node skills/agentify-website/scripts/check_partner.mjs <origin>/<network> --origin <other origin>` prints `OK: … can be called from …` and exits 0; the transcript is in `PUBLIC_DEPLOY.md`. The desk's settle buttons and receipts need no key; agent chat is BYOK.

An older data-only mirror stays up at <https://guyue001aaa-one-load.static.hf.space/> — the nineteen bands, the staleness multipliers and the four-origin comparison generated from `artifacts/bands.json`. It is the Python desk's visualisation single page, **not** the agentic-web surface.

## The four static sites — run locally, deploy publicly

The agentic-web surface is a separate, deployable bundle: four independent origins (one quote desk + three supplier sites) under `awp-workspace/awp/deploy/public/`. Each site is a static bundle (`index.html`, `agent-manifest.json`, `quote_desk.network.json` / `<site>.network.json`, `links.json`, `site-actions.js`, `judge.js` on the desk, `_headers`). The browser runs the deterministic quote rule in JavaScript (`judge.js`, byte-identical to the AWP-cap source — checked by `verify_deploy.mjs`); natural-language agent chat uses a BYOK LLM key in the browser.

Every one of the four origins also tells a visiting agent what it serves: `/.well-known/ai-catalog.json` and `/.well-known/ard.json` hold the same document under both names (Agentic Resource Discovery 1.0), each page head carries `<link rel="ai-catalog">` and `<link rel="ard">`, and each `robots.txt` adds an `Agentmap:` line. The desk's manifest names four entries — its agent network, the rule (`judge.js`), the five quotes, and the receipt-format component — and each supplier's names its agent and its published quote read, so an agent that finds any one of the four origins can walk to the other three and to the rule. `node tools/publish_discovery.mjs` regenerates the eight files from `deploy/origins.json` and refuses to write an entry whose file the site does not serve.

Three more capability documents come out of the same command. `/.well-known/mcp/server-card.json` is a SEP-2127 MCP Server Card naming this origin's stdio server, its repository and its site. `/.well-known/agent-skills/index.json` lists the skills this origin publishes — `buy-a-load` on the desk, `answer-a-buyer` on each supplier — and every entry carries the sha256 of the `SKILL.md` bytes the site actually serves, so an agent can follow the skill and check it was not edited. `/.well-known/api-catalog` is an RFC 9727 linkset of everything the origin ships: its manifest, its rule, its quotes, its bands, the catalog, the card, the skills index and the receipt component, each relation written only for a file that exists. Each page head carries `<link rel="api-catalog">`, `<link rel="agent-skills">` and `<link rel="mcp-server-card">` beside the two catalog links.

The pages are also tool providers: where the browser has WebMCP (`document.modelContext`, `navigator.modelContext` or the spec's `window.toolManager`), the desk registers `get_desk_state`, `settle_quote`, `check_quote` and `get_evidence_age`, and each supplier registers `get_supplier_quote`. `lock_order` is not registered on that surface — the lock stays on the page's own button and dialog. `node tools/webmcp_check.mjs` installs the documented interface in a clean browser profile, records what the page registers, calls the registered executes and asserts a PASS receipt for Q-114, `INCOMPLETE` for a quote with a hole in it, the band's age on a date, and the plain page when the API is absent (`--public` runs the same checks against the live desk).

**Run the four sites locally with the AWP node (recommended).** From `awp-workspace/awp`, open four terminals (each `npm run site:<a|b|c|d>` starts `node server.mjs --site <x> --port 920<1..4> --static deploy/public/<site>`):

```bash
cd awp-workspace/awp
npm run site:a   # http://127.0.0.1:9201  quote-desk (the buyer's desk)
npm run site:b   # http://127.0.0.1:9202  greenbank
npm run site:c   # http://127.0.0.1:9203  southbay
npm run site:d   # http://127.0.0.1:9204  eastport
```

A public clone has each site's public half and not its signing key, so `server.mjs` starts anyway and serves the pages and the read-only documents; `/v1/invoke` and `/demo/settle` answer `503 no_site_key` with the reason, because the four deployed origins sign with keys this repository does not publish and their peers pin those halves. Everything a reader checks without a key — the settle buttons, the typed quote, the ledger, `/almanac.html`, `/proof.html` and `judge_path.mjs` — runs on that same clone.

Open http://127.0.0.1:9201. The five settle buttons run the rule on the worked quotes; **Put your own number in** runs it on a quote you type, with the same receipt, window and ledger. The desk's **Proof** page (`/proof.html`) shows the captured B8 four-origin evidence (shared desk receipt, each origin's outer receipt, the b/c independent recomputation, offline verify command). The desk's **Ledger** page (`/ledger.html`) takes an exported `oneload-decision-ledger.json` and recomputes its hash chain in the browser — no endpoint, no key. The desk's **Almanac** page (`/almanac.html`) does the same for the desk's own daily seals: it refetches each entry, recomputes its hash, checks the `prev` link and verifies the Ed25519 signature in the tab, and says plainly which of those it could not check when a browser lacks Ed25519. `node tools/almanac.mjs --verify` is the offline equivalent. The live form on that page POSTs to `/demo/settle` on the AWP node and needs the Python desk on `:9300` (`cd awp-workspace/quote_desk_v2 && python -m qd serve --port 9300`); without it the page keeps the captured evidence instead of erroring. Do not run `npm run site:*` and `node scripts/demo.mjs` at the same time — both bind 9201–9204.

**Deploy the four sites to four stable public origins (one-time owner login, ~15 minutes).** The static bundle needs no server, no VM and no backend — four free static-host projects:

1. Create **four separate** projects on Cloudflare Pages or Netlify (both honour the `_headers` CORS file; Vercel needs an extra `vercel.json` for the same headers). One project per origin — do not host all four under one path, because each supplier is a distinct origin pinned in the peer allowlist.
2. Copy the origin template and fill the four stable `https://` origins (origin-only, no path):

   ```powershell
   Copy-Item awp-workspace/awp/deploy/origins.example.json awp-workspace/awp/deploy/origins.json
   # edit awp-workspace/awp/deploy/origins.json: desk / greenbank / southbay / eastport
   ```

3. Build the upload-ready bundles (reads `deploy/public`, writes `deploy/dist`, never modifies the source; rewrites the four origins in `agent-manifest.json`, `quote_desk.network.json` and `data/peers.js`, then self-checks the result):

   ```bash
   cd awp-workspace/awp
   node tools/prepare_deploy.mjs
   # mode=public ... rewrote N origin occurrence(s) ... DIST SELF-CHECK OK.
   ```

4. Upload the **contents** of each `deploy/dist/<site>/` directory to the matching project's publish root (the project root must contain `index.html`, not the `quote-desk/` folder).
5. Verify from outside: each origin serves `/agent-manifest.json` (200) whose `allowed_peers` are exactly the other three `https://` origins, plus `/quote_desk.network.json` (or `<site>.network.json`) and `/links.json`; open `https://<desk-origin>/proof.html`. The desk's deterministic settle works without any key; agent chat needs a BYOK key (Settings → OpenRouter / Google AI Studio / Groq). The default `llm_router` points at `https://api.otari.ai/api/v1` with `mock:false`; whether it works keyless in a judge's browser is not guaranteed, so a public demo should either carry a public demo key or state BYOK clearly (see `AI_DISCLOSURE.md`).

`deploy/dist/` is a generated output — delete and rebuild it any time. The source-of-truth peer files are `deploy/public/quote-desk/{agent-manifest.json,quote_desk.network.json,data/peers.js}`; `node tools/prepare_deploy.mjs --check` validates them without writing. The AWP protocol-node deployment forms (one VM / four Workers, signed manifests, `state/` and keys) are documented in `awp-workspace/awp/deploy/RUNBOOK.md`.

## What is actually in the box

- `awp-workspace/quote_desk_v2/qd/` — the estimator: weighted quantiles, per-cell κ and half-life, staleness tiers, verdict classification, receipts, CLI and HTTP surface.
- `awp-workspace/awp/` — the second implementation: a zero-dependency Node service that runs the same verdict on four hosts, plus a JSON Schema (2020-12) and a checker for every receipt it emits. It also ships the nsDeploy static four-site bundle under `deploy/public/` and `tools/prepare_deploy.mjs`, which builds four upload-ready static origins into `deploy/dist/` (see "The four static sites").
- `awp-workspace/awp/spec/quote.verdict.schema.json` — machine-readable contract for 30 receipts and 8 captured responses (`$defs` split into `quoteReceipt` / `invocationReceipt` / `staleness` / `band` / `decision`).
- `awp-workspace/tools/profile_grid.py` — the admission funnel: 41,211 rows / 1,912 market points / 50 countries → 93 cells → 60 cells pass on a single commodity → 10 countries have all three → **6 countries pass**, 4 are blocked with the numbers printed.
- `scripts/supplier_letter.py` — turns a receipt into the one page a buyer forwards to the supplier: what was quoted, what it was compared with (sample size, markets, out-of-sample coverage), why the range widened, the verdict with its reason lines unchanged, and the four things the other side needs to check it without trusting you. Sample output: `awp-workspace/quote_desk_v2/examples/supplier_letter_sample.md`.
- `awp-workspace/awp/deploy/public/quote-desk/{expiry.js,ledger.js,ledger.html,ledger-page.js}` — the receipt's 48-hour window, the buyer's hash-chained ledger, and the page that recomputes a chain with Web Crypto only. `verify_deploy.mjs` reproduces the three claims on the real board data: every receipt carries a current window, five settlements chain, and a lapsed receipt refuses to lock (`node --test tests/ledger.test.mjs` adds the tamper case).
- `awp-workspace/awp/deploy/public/quote-desk/script.js` — `settleCustom()` takes a quote the visitor types and hands it to the same `record()` the five worked quotes use, so a typed quote gets the same receipt fields, the same 48-hour window and the same ledger entry. `node --test tests/own_quote.test.mjs` holds it: PASS arithmetic, INCOMPLETE with a blank cost line, out-of-range FAIL both sides, refused bad input, and a typed PASS without a date (judged on the worked quotes' date) that locks now but not three days later. The page itself dates a typed quote today, and `node --test tests/evidence_age.test.mjs` holds what that changes: stale evidence settles but never locks, past 90 days the desk declines and writes nothing, and the browser reproduces the engine's published staleness table for all 19 cells.
- `awp-workspace/awp/deploy/public/*/bridge/bridge-actions.js` — what each site's action bridge shares with other agent sites. Each supplier shares its quote read, `get_supplier_quote`, with the desk's origin only; the desk shares `check_quote`, a price check that issues no receipt and never reads the buyer's ceiling, with every site. Each shared action is the page's own definition. `node --test tests/bridge_shares.test.mjs` holds it, and `node tools/bridge_check.mjs` (from `awp-workspace/awp`) loads every bridge in Edge against the four sites served locally, or against the public origins with `--public`. The bundled `runtime/` is now the current challenge runtime: a partner network's bridge-shared reads are delivered to that network's own agents as `website_<action>` tools, so when the desk questions a supplier the supplier's agent calls `website_get_supplier_quote` and answers from the returned lines, falling back to the published figures only if the read is unavailable. `node tools/w2_tool_table_check.mjs` builds each supplier's partner-context tool table without a model key and asserts that tool is present.
- `awp-workspace/awp/tools/almanac.mjs` — the daily seal: `--emit` writes one signed file per UTC day (append-only; a second seal of the same day exits 2), `--anchor <head>` records a buyer's ledger fingerprint inside the signed bytes, `--verify` recomputes the chain and signatures offline. `node --test tests/almanac.test.mjs` holds the rules: same content hashes to the same bytes, one edited cell is caught with both hashes named, a rewritten hash breaks the next day's `prev`, an anchor cannot be dropped, and the series refuses to overwrite a day.
- `scripts/health.ps1` — the check the owner actually runs, as one command: the chain has no gaps and today's UTC day is sealed, the three suppliers still agree with the head, every sealed day still carries a verified third-party timestamp, and all four published origins answer. Prints one line per layer and exits 1 if any layer is down (`-Quiet` for a scheduler). Output on the morning of 2026-12-15 (Singapore), against the four public origins:

  ```
  ok    sealed 3 of 3 UTC day(s) since 2026-12-12 · no gaps · today (2026-12-14) is sealed
  ok    today's UTC day is sealed
  ok    witness: every witness agrees with this chain: the days it names are still here and unchanged.
  ok    timestamps: 3 day(s) stamped: 3 verified by a third-party TSA.
  ok    desk 200
  ok    greenbank 200
  ok    southbay 200
  ok    eastport 200
  ALL LAYERS ANSWER
  ```

  Two things this record already survived, which is why the watcher exists: one 00:29 UTC run sealed the day locally and then failed to upload (DNS down, `getaddrinfo`), and the next successful run republished it — a failed upload is a delay, not a gap. And a watcher started on 12-13 has been re-checking every 30 minutes since, so the days accumulate whether or not anyone remembers.
- `awp-workspace/awp/tools/seal_daily.mjs` — the whole daily loop in one command: seal today, verify the chain, have the three suppliers witness the head, verify those statements, rebuild the four bundles, upload all four Spaces, and stop before any upload if a check fails (`--dry` and `--no-upload` for inspection). Every step is appended to `%LOCALAPPDATA%\OneLoad\almanac-seal.log`.
- `deploy/OneLoad-Almanac.task.xml` and `scripts/seal_watch.ps1` — how the daily seal keeps happening on a laptop that gets switched off. The task carries a daily trigger at 22:00 local — the hour the owner is reliably at the keyboard — plus a 23:30 backup, a boot trigger (+3 min) and a logon trigger (+2 min), with `WakeToRun`, `StartWhenAvailable` and two retries ten minutes apart; the watchdog starts at logon, reads `chain_status.mjs --json`, and runs the same `seal_daily.mjs` only while today's UTC day is still open so it covers a missed night instead of pre-empting the 22:00 run. The task file has to stay UTF-16 — the scheduler rejects a UTF-8 task file with `unable to switch the encoding`. Log: `%LOCALAPPDATA%\OneLoad\almanac-watch.log`.
- `awp-workspace/awp/tools/witness.mjs` — the cross-origin witness layer. `--all` has each supplier sign `witness/<date>.json` with its own receipt key (what it saw: desk origin, head, entry count, that day's hash); `--verify` checks every statement offline and exits 1 if one names a day this chain no longer has — the deleted-tail case a self-signed chain cannot see. `node --test tests/witness.test.mjs` covers the rules (edited day, wrong head, missing day, and the published statements themselves).
- `awp-workspace/awp/tools/impact_30d.py` — how much the price moves inside one quote window, from the same rows the bands were fitted on: 385 consecutive 30-day moves across the 19 cells, median 5.4%, p90 29.1%, and 13.2% of them larger than half the published band width.
- `awp-workspace/awp/tools/perf_a11y.mjs` — the same clean headless browser the other checkers use, pointed at all six pages of the four origins to read them the way a screen reader does: how many interactive elements have no accessible name (0 of 46 on the desk home, 0 everywhere), how many images lack alt text (0), layout shift (0), page weight and the raw navigation timings. `--local` measures the four bundles on 9201-9204 instead of the public origins.
- `awp-workspace/awp/deploy/public/quote-desk/{almanac.html,almanac-page.js,almanac/index.json,almanac/<date>.json}` — the published record and the page that refetches it, recomputes every hash in the browser, and pulls the three supplier witnesses cross-origin to compare them against the chain. `prepare_deploy.mjs` copies sealed days and witness days verbatim (their bytes are signed), then re-verifies both before it will finish.

## Data in this repository

The three raw WFP CSVs (156 MB) are not committed — the source is public and a 250 MB clone is a bad first impression. The derived tables under `awp-workspace/quote_desk_v2/data/` (≈60 MB: normalized/observations JSONL, per-cell snapshots, reports and the B8 fixture) **are** committed, so the desk, the four-origin deep check, the tests and `qd numbers` all run from a clean clone with no download.

The committed outputs under `awp-workspace/quote_desk_v2/artifacts/` (19 bands, gates, parity, throughput), 30 receipts and 8 captured responses are the evidence every README number is checked against; the schema and receipt verifiers need no data at all. The regenerable runtime receipt cache under `awp-workspace/quote_desk_v2/artifacts/runtime/` is git-ignored (the 140 tracked `runtime/` files under `awp-workspace/awp/deploy/` are the static bundle's own framework code, not a cache).

The raw regeneration inputs under `awp-workspace/quote_desk_v2/data/ext/` (PriceCatcher parquet, Comtrade JSON, DA-PH PDFs) exist only to regenerate the 19 bands and the cross-checks via `tools/generalize_provider.py` and the `crosscheck_*.py` tools; no cell, test or published number reads them, so they are **not shipped in the public repository** — the desk and every check run without them.

To rebuild the derived tables from source, download `wfp_food_prices_global_2024.csv`, `wfp_food_prices_global_2025.csv` and `global-2026.csv` from <https://data.humdata.org/dataset/global-wfp-food-prices> into `awp-workspace/raw/`, then:

```powershell
cd awp-workspace/quote_desk_v2
python -c "from qd.pipeline import run_all; run_all()"
```

## Numbers you can recompute

From the repository root, the root-level contract suite and the schema checks:

```powershell
python -m pytest tests                                     # the repository gates (one opt-in skip)
python awp-workspace/awp/spec/check_schema.py              # 30/30 receipts match
python awp-workspace/awp/spec/check_schema.py --responses  # 8/8 responses match
```

The block below runs from `awp-workspace/quote_desk_v2` (engine suite, number regeneration, offline receipt recompute, cross-language parity):

```powershell
cd awp-workspace/quote_desk_v2
python -m qd numbers                             # regenerates NUMBERS.md
python -m pytest tests                           # the engine suite: band, holdout, parity, season
python -m qd verify --receipt artifacts/receipts/rc_qd_99d28d94c4cb62.json   # 6 offline checks
node ../awp/tools/band_parity.mjs                # 19/19 cells identical (JS vs Python bands)
node ../awp/tools/verdict_parity.mjs             # 494/494 cases identical (JS vs Python verdicts)
```

The last block runs from `awp-workspace/awp` (the four sites, their tests and the daily record):

```powershell
cd awp-workspace/awp
npm test                          # browser-side suites: peers, suppliers vs desk, ledger, typed quotes, almanac, witnesses, anchors, seal lock, first load
node tools/verify_deploy.mjs      # every page, link, number and verdict in the four bundles (prints its own count)
node tools/almanac.mjs --verify   # the sealed days: hash, prev link, signature
node tools/witness.mjs --verify   # the three suppliers' statements against this chain
```

- Out-of-sample band coverage: **76.7% / 83.5% / 77.2%** (C1 / C2 / C3) over 7,542 held-out points; the share outside the band is 23.3% / 16.5% / 22.8% and is stated rather than smoothed away.
- Independently re-implemented verdicts: **494/494 identical** between Python and JavaScript (within 264 / above 70 / below 65 / insufficient_data 95); bands **19/19 identical** to six decimals.
- `params_hash` is printed on every start: `sha256:Rw68sz2plRRn_5SQFDo5hmxt8DwMMiSDkspJfQBRxvg`.

The public tree carries no private keys. Each site publishes only `awp-workspace/awp/sites/<site>/keys/public.json`, which is enough to verify every committed receipt offline; the suites that need to sign mint an ephemeral key through `tools/site_key.mjs` (see above). Site c also publishes a retired public key (`public-old.json`), and receipts issued under it still verify: that is the rotation behaviour the spec promises, demonstrated rather than described.

## Scope and limits

- The four origins run **one shared server implementation** and forward/re-sign one Python-issued desk receipt, so cross-origin agreement proves transport and signature determinism — not four independent site estimators. The independent re-implementation is the Python vs JavaScript split (`qd/` vs `awp/tools/band_parity.mjs` + `verdict_js.mjs`, no shared code): it is swept offline (19/19 bands, 494/494 verdicts) and, in the captured B8 round trip, executed live at origins b and c (`matches_desk: true`). The outer AWP receipts are not byte-identical across origins — each is signed by its own key; the shared, independently verifiable core is the inner desk receipt `rc_qd_99d28d94c4cb62`.
- 20 t is an assumed tonnage; band width comes from real observations. The two are kept apart everywhere.
- Cells below the sample threshold answer `insufficient_data` instead of inventing a number.
- Data: WFP VAM via HDX, CC BY 4.0. Every CSV has a passport file in its directory (`nature`, source, license); the three passport files cover eight CSVs. Four tables carry per-file `sha256` entries (`quote-desk/data/observations.csv`, `grid/js.csv`, `grid/py.csv`, `raw/vnm.csv`); the 0-byte `raw/mys.csv` probe is recorded as `gap` (empty-file hash, rows=0). The three large WFP source exports under `raw/` are declared at passport top level but carry no per-file hash and are not shipped (see "Data in this repository").

## Docs

| | |
| --- | --- |
| 中文完整说明 | [README.zh.md](README.zh.md) |
| Contributor / agent build, test and deploy guide | [AGENTS.md](AGENTS.md) |
| Submission copy (Devpost fields, 2-minute video outline) | [SUBMISSION.md](SUBMISSION.md) |
| First adopter walkthrough, 10 minutes | [ADOPTION.md](ADOPTION.md) |
| What it does, feature by feature | [PRODUCT.md](PRODUCT.md) |
| Architecture and data dictionary | [awp-workspace/quote_desk_v2/ARCHITECTURE.md](awp-workspace/quote_desk_v2/ARCHITECTURE.md) |
| Protocol spec for the four origins | [awp-workspace/awp/SPEC.md](awp-workspace/awp/SPEC.md) |
| Static-site deployment runbook (VM / Workers / Pages) | [awp-workspace/awp/deploy/RUNBOOK.md](awp-workspace/awp/deploy/RUNBOOK.md) |
| AI usage disclosure | [AI_DISCLOSURE.md](AI_DISCLOSURE.md) |
| License | [LICENSE](LICENSE) |

## License

MIT for the code (see [LICENSE](LICENSE)). The price data keeps its own license: CC BY 4.0, WFP VAM / HDX.

