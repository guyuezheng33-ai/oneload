# One Load — Devpost submission, final copy

How to use: everything under “Paste this” is the exact text for the form, in English. The sections
after it are evidence, not to be pasted — use them when a judge asks, or when you need a number.
Numbers here match `awp-workspace/quote_desk_v2/NUMBERS.md` and `PUBLIC_DEPLOY.md`; if one moves,
NUMBERS.md wins.

---

## Paste this

### Project name

```
One Load
```

### Elevator pitch — 200 characters

```
A buyer's quote desk for fresh produce. Every settlement returns a signed receipt that expires in 48
hours, names the cost lines the quote left out, and shows how old the price band is.
```

### Elevator pitch — 60 words, if the field is longer

```
Food prices expire; quotes do not. One Load settles a supplier's quote against one public retail band,
refuses to compare a quote with holes in it, and returns a signed receipt good for 48 hours — then
seals each day and has three supplier origins sign what they saw. No install, no key, all checkable
in the browser.
```

### Inspiration

```
A wholesaler gets three quotes for the same box of tomatoes before lunch. The cheapest one is the one
you must not take: no cold-chain surcharge, no origin certificate, so there is nothing to compare it
against. The expensive one is expensive for a reason that has nothing to do with the produce. And
every quote in the market is priced off survey data that is weeks old, while the desk treats all of
them as if they were measured this morning. Six weeks later someone asks why you agreed to that
price, and nobody can produce the version of the number you actually saw.
```

### What it does

```
One Load is a quote desk for a buyer, plus three supplier origins it can question — four separate
addresses, four agents, one settlement rule.

On the desk: five real quotes for one crop and one month; a form where a visitor types their own lot
and gets the same receipt; and one rule. A quote missing freight, a cold-chain surcharge or an origin
certificate comes back INCOMPLETE and is never compared with the band. A complete quote is compared
on its unit price: below the range FAIL, inside PASS, with the distance to the nearest edge shown as
a flip percentage.

Every settlement returns a receipt, not a screen: it names the checks it ran, the sources it used,
the desk version it was decided on, and the 48 hours it stays current. After that it still verifies
and still proves what was decided, but it can no longer lock a price. Each settlement is appended to
a hash-chained ledger in the buyer's own browser; export it as JSON and the page recomputes the chain
offline, naming the first entry that no longer chains.

Then the part that is not a library: once a day the desk seals its 19 cells into one file, chains it
to the day before, and signs it. Three supplier origins fetch that head daily and sign what they saw
on their own domains. /almanac.html pulls the three statements cross-origin, verifies the Ed25519
signatures in the tab, and prints "same head, same entries" — or names the day the chain no longer
has. One file a day also goes to DigiCert as an RFC 3161 token that anyone can check offline.

Three of those pieces are meant to leave. The receipt format, the witness format and a 48-line
zero-dependency verifier ship at /component/ with two real samples, so another team can verify a
One Load receipt inside their own site — no repo, no domain, no key of ours. /architecture.html
draws who signs what on one screen, and states what it does not prove.

And an agent can use the desk without a browser. A Model Context Protocol server ships in
`mcp/` — five tools, `node mcp/oneload-mcp.mjs`, no key: it lists the quotes, settles one, reads the
band, verifies a receipt offline and reports the sealed head. It holds no numbers of its own: it
fetches `data/bands.js`, `data/quotes.js` and `judge.js` from the desk and runs them, so an agent and
a page reach the same verdict because they run the same published bytes. A self-test drives it over
stdio and asserts the same three outcomes the page prints; it is also check seven of the sixty-second
judge path.

The same rule runs a second corridor, to show the mechanism is not welded to one market.
/corridor-2.html is Malaysian red onion: a different provider (PriceCatcher, daily, premise level,
1,610 premises), its own band (0.836–1.675, 82.8% of held-out months inside), and its own five quotes
— 3 PASS, 1 INCOMPLETE, 1 FAIL at +6.3% over the top edge. Not one line of `judge.js` changed, and a
test fails if the file ever learns which market it is judging. That page is not a fifth origin and
does not pretend to be: it is not Ed25519-signed and the three suppliers do not witness it.

/corridor-2.html also leads to /red-team.html, which is four attacks we ran on our own system rather
than a claim that there are none: a supplier edits the price inside a signed receipt, the three
witnesses collude, the verifier's clock is rolled back, one day is cut from the record. Each one
states where the system holds and where it does not.
```

### How we built it

```
Pricing kernel in Python: bands are weighted quantiles over real observations, staleness fitted per
commodity rather than picked — 19 cells, 15,941 price rows, 76.7 / 83.5 / 77.2 percent coverage on
7,542 held-out rows.

The same rule re-implemented in JavaScript with no shared code, because a browser with no key has to
reach the same answer: 19/19 bands and 494/494 verdict cases identical to the engine.

Four static sites, no application server: each serves its own page, agent-manifest.json, network
description and site actions. One origins.json is rewritten into all four bundles by a build step
that self-checks the result, so manifest, network and page cannot drift apart.

A signed four-origin round trip: the same input returns the same desk receipt from all four origins,
each signing its own outer receipt; two of them recompute band and verdict in JavaScript at request
time and report matches_desk. The captured run is published on the proof page.

Reproducibility as a feature: one command runs the Python suite, 65 Node tests, 30 JSON-Schema
receipt checks, the four-bundle static checks and offline receipt recomputation, with no key and no
network. That command is what the daily seal re-runs before it publishes anything.

It was then run on a fresh clone of the public repo, with no .venv and no private keys: ALL CHECKS
PASSED, 65 of 65 Node tests, in 156 s with a warm pip cache and 261-314 s cold. The keys that sign the four deployed origins are not published; the suites that need
to sign use tools/site_key.mjs, which mints an ephemeral key for that process when the real one is
absent. So the public tree contains no key material, and a clean clone is still green.
```

### Challenges we ran into

```
A price with a hole in it is not cheap, it is unjudgeable. Our first version compared the cheapest
quote with the band and called it a bargain. Making INCOMPLETE a verdict that runs before the
comparison is what made the product honest.

Staleness without inventing a number. Widening a band as data ages is easy to fake, so we fitted the
per-commodity decay, and a cell with a single publisher is labelled single_source instead of
pretending to be cross-checked.

Keeping four origins from drifting. The origins appear in the manifest allowlist, the network labels
and the page's peer list; the fix was one source of truth plus a build step that rewrites all three
and fails if they disagree.

Saying what the demo is. The four origins share one kernel and one desk receipt; what each does alone
is sign its own outer receipt, and two recompute independently. That is transport determinism plus
cross-language recomputation, not four separately written estimators, and the repo says so in those
words.
```

### Accomplishments we're proud of

```
The rule is identical in two languages and we can prove it: 19/19 bands, 494/494 verdicts.

Receipts that survive being handed to someone else: sources named, desk version carried, verifies
offline, expires on a stated clock.

A record that cannot be quietly taken back. Delete one sealed day in a copy and the witness table
says "this chain no longer has that day" three times — on three domains the desk does not control.

A number a judge can check in twelve seconds: node awp-workspace/awp/tools/judge_path.mjs runs seven
checks and exits READY only if all of them pass.

The rule is not a claim, it is twenty-four answers in two corridors. component/vectors.json ships
both edges of each band, one cent on either side of each edge, four refusal shapes, and a quote whose
freight is larger than its price and still passes — twelve calls in Philippine tomatoes against
band-phl-11, twelve in Malaysian red onions against band-mys-onion, each with the verdict the desk
gives. A stranger's implementation that reproduces all twenty-four makes the same calls we do, in
both markets (`node component/check_vectors.mjs ./their-judge.js`).

The same rule, a second market, no second rule. corridor-2 is a different commodity, a different
country, a different data provider at a different frequency, and a band built by the same estimator —
and judge.js is byte-for-byte the same file, with a test that fails if the strings MYS, corridor or
onion ever appear in it. That is the difference between "this generalises" and "this generalises, here
is the second instance".

We attacked our own system and published the results. A receipt with one number edited fails its
signature (and its output hash does not move, because the hash covers the answer and not the
question); three colluding witnesses are a visible contradiction but no longer a majority; a
rolled-back clock changes the verdict on identical bytes and is answered only because issued_at sits
inside the signed body; a tail deletion still verifies and is caught only by a timestamp someone
kept. The page is generated by the script that runs the attacks, so it cannot drift into flattery.

87 KB is the whole first load of the desk — HTML, CSS and JavaScript, no web font, no analytics, no
CDN, not one third-party request. The optional assistant is a 1.8 MB runtime and it loads only when
the visitor presses "Start the assistant"; a test fails the build if anyone puts it back on the
first-load path.
```

### What we learned

```
A pricing desk is mostly a set of refusals: refuse to compare a quote with holes, refuse to lock a
stale decision, refuse to answer for the supplier. The agent is useful because it can call those
refusals as tools. The hard work was deciding what the site will not do, then making the browser and
the engine agree on it to six decimals.
```

### What's next

```
A third corridor behind the same rule — sugar or eggs, a third provider — so the mechanism has
three instances rather than two, each with its admission funnel published.

A second real buyer running their own quotes through the public desk — the typed-quote form makes
that a five-minute ask instead of an install.

A reusable checker for anyone shipping a static agentic site: the four checks our deploy runs,
pointed at any origin.
```

### Built with

```
Python, FastAPI, JavaScript, Node.js, JSON Schema, nsDeploy agent runtime, Hugging Face static Spaces,
WFP VAM / HDX open data
```

### Try it out

```
https://guyue001aaa-oneload-desk.static.hf.space/
```

### Links

| field | value |
| --- | --- |
| Live site | `https://guyue001aaa-oneload-desk.static.hf.space/` |
| How it fits together (one diagram, 30 s) | `https://guyue001aaa-oneload-desk.static.hf.space/architecture.html` |
| What already exists, and the one thing that does not | `https://guyue001aaa-oneload-desk.static.hf.space/prior-art.html` |
| The agent interface (MCP, five tools) | `https://guyue001aaa-oneload-desk.static.hf.space/agent-mcp.json` |
| The reusable component (formats + 48-line verifier) | `https://guyue001aaa-oneload-desk.static.hf.space/component/README.md` |
| Twenty-four calls that define "compatible", in two corridors | `https://guyue001aaa-oneload-desk.static.hf.space/component/vectors.json` |
| A second corridor: Malaysian red onion, same judge.js | `https://guyue001aaa-oneload-desk.static.hf.space/corridor-2.html` |
| Red team: four attacks we ran on ourselves | `https://guyue001aaa-oneload-desk.static.hf.space/red-team.html` |
| The pilot kit (two letters, a sheet, a rollup) | `https://guyue001aaa-oneload-desk.static.hf.space/pilot/README.md` |
| 60-second tour | `https://guyue001aaa-oneload-desk.static.hf.space/tour.html` |
| The dated record | `https://guyue001aaa-oneload-desk.static.hf.space/almanac.html` |
| Outside timestamp | `https://guyue001aaa-oneload-desk.static.hf.space/anchor.html` |
| Supplier 1 | `https://guyue001aaa-oneload-greenbank.static.hf.space/` |
| Supplier 2 | `https://guyue001aaa-oneload-southbay.static.hf.space/` |
| Supplier 3 | `https://guyue001aaa-oneload-eastport.static.hf.space/` |
| Data-only mirror | `https://guyue001aaa-one-load.static.hf.space/` |
| Repository | `<public GitHub URL>` |
| Video | `<YouTube URL>` |

### AI disclosure

```
The running product makes no model call of its own: settlement, receipts and the four-origin signed
round trip are deterministic code, and the in-page assistant uses the visitor's own provider key.
Coding assistants were used during development, disclosed in AI_DISCLOSURE.md. No data in the
product is generated by a model; the bands are computed from public WFP/HDX observations. The demo
video is narrated by the entrant, not generated.
```

---

## Evidence: what the product actually does, in full

Four origins, four addresses, each with its own agent and its own key. On the desk:

- **Five real quotes**, one crop, one month, with the cost lines each one states.
- **Settle a quote.** Missing freight, cold-chain surcharge or origin certificate → `INCOMPLETE`,
  never compared with the band. Complete → compared on the unit price: below the range `FAIL`,
  inside `PASS`, distance to the nearest edge printed as a flip percentage.
- **A receipt, not a screen.** Names the checks, the sources, the desk version. Only `PASS` can be
  locked, locking is irreversible, and a desk that changed since the read is refused rather than
  locked silently.
- **A receipt that expires.** 48 hours, stated as policy. Afterwards it still verifies, it cannot
  lock. Re-settling issues a new receipt; the old one is never rewritten.
- **A ledger the buyer keeps.** Hash-chained in the browser, exportable as JSON, recomputed by
  `/ledger.html` with Web Crypto, offline, no key. Edit a price or drop an entry and the page names
  the first entry that no longer chains. A signature proves who wrote the file; the chain proves
  nobody quietly rewrote it.
- **The message the buyer sends.** One button formats the reply: price, range and sample, receipt id,
  expiry, where to check it.
- **A quote the visitor types.** Same rule, same window, same ledger. A blank cost line comes back
  `INCOMPLETE` rather than being filled in. Nothing leaves the tab.
- **A dated record.** Once a day the desk seals 19 cells, the displayed band and any buyer-ledger
  fingerprint into one file, chains it, signs it. Three supplier origins sign the head they saw
  (~700 bytes each). `/almanac.html` verifies all three signatures in the tab and prints
  `same head, same entries`, or names the missing day. Day one is honestly day one: the page states
  what a chain of length one does not prove, and which days nobody witnessed.
- **One file a day a third party signed.** The day file goes to DigiCert as an RFC 3161 token over
  its exact sha256, shipped beside DigiCert's root. `openssl ts -verify` prints `Verification: OK`
  offline. It does not make the numbers right; it means one file a day is attested by an operator
  whose business is not the price of tomatoes.
- **A private ceiling** enforced at lock time, never returned by a tool, never sent to a model or a
  partner site.
- **An assistant** that calls the same page actions the buttons call — `get_desk_state`,
  `settle_quote`, `lock_order` — and may question the three supplier sites one at a time, each
  behind its own consent card.

Two things make it agentic rather than a chat widget: each origin serves its own
`agent-manifest.json` and network description, so another agent site can find and call it; and the
desk's allowlist names exactly those three origins, so the cross-site step is a real cross-origin
request with consent in front of it.

## Impact — measured, not sized

Take the 15,941 observations the bands were fitted on, every consecutive 30-day move for each of the
19 cells' monthly median, compare with half the published band (`awp-workspace/tools/impact_30d.py`,
385 moves):

| measure | value |
| --- | --- |
| median 30-day move | **5.4%** |
| 75th percentile | 14.1% |
| 90th percentile | **29.1%** |
| moves larger than half the published band | **13.2%** |

On a 20-tonne lot at a 1.55 USD/kg median (~31,000 USD), one ordinary month of movement is about
**1,674 USD**, and the top decile about **9,021 USD**. C1/ETH, C1/IRQ and C1/SYR move 19.5%, 15.4%
and 26.2% in a median month. So the 48-hour window is not a UI detail: **a price quoted without it is
out of range within about one month in seven.**

Institutional buyers already write that exposure into contracts — Philippine PhilGEPS requests for
quotation set price validity at 30 days in some notices and 90 in others, against a band that moves
5.4% a month.

What a PASS can still hide, measured on the 2,274 holdout market-months
(`quote_desk_v2/artifacts/impact_cost.json`): a quote priced above the market median by the
percentage on the left would still sit inside the band in the share of months shown.

| over the market median | band as published | band aged to that month |
| --- | --- | --- |
| +10% | 75.2% | 87.4% |
| +20% | 54.7% | 75.4% |
| +30% | 39.1% | 58.8% |
| +50% | 27.0% | 42.3% |

That is the width a 10th–90th percentile retail survey can support, and any product quoting off
public food prices inherits it. So One Load does the two things it can: it **states the slack** — the
band's top sits 20.8% over the market median, 42.6% once widened for evidence age, and the
Philippine board prints its own +22% — which on a 20-tonne load is 20,000 kg × 0.34 USD =
**6,800 USD**; and when the evidence is older than the cell's limit it **declines to price at all**
(3 of 18 grid cells open at 2026-11-22, the rest refused rather than answered with a wider band).

Still missing, stated plainly: no real buyer has run a live purchase through it yet. The evidence is
the public data above plus one worked week — and the kit that would turn a real week into the same
table in ten minutes a day (`pilot/`: the buyer letter, the supplier letter, a five-row sheet, and a
rollup that re-decides every row with the public judge and refuses to trust the verdict column).

## One week, five quotes

One ordinary week for a buyer sourcing one cell (C1/PHL) from three suppliers:

| Quote | Unit | Landed | Verdict | What the buyer learns |
| --- | --- | --- | --- | --- |
| Q-115 | 1.38 | unknown | INCOMPLETE | the cheapest line cannot be compared: no cold chain, no certificate |
| Q-114 | 1.45 | 1.95 | PASS | cheapest comparable load, 23.3% of headroom |
| Q-118 | 1.58 | 2.18 | PASS | inside the band, 16.4% of headroom |
| Q-117 | 1.62 | 2.07 | PASS | inside the band, 14.3% of headroom |
| Q-116 | 1.95 | 2.35 | FAIL | 3.2% over the 1.89 edge |

The cheapest passing load and the rejected one differ by 0.40 USD/kg — **8,000 USD on one 20-tonne
truck**. The rejected quote's distance to the edge is 0.06 USD/kg — **1,200 USD per load**. The mix
is the point: a band wide enough to pass a +10% quote in 75.2% of months has to clear most honest
quotes, and the value sits in the two that do not clear.

## What we deliberately do not do

- **No model in the verdict.** PASS / FAIL / INCOMPLETE come from deterministic code with a published
  parameters hash; the same input returns the same receipt on all four origins. A model may explain a
  verdict, never produce one.
- **We do not fill in a supplier's missing cost lines.** A quote without a cold chain or an origin
  certificate comes back `INCOMPLETE` with the missing field named.
- **When the evidence is too old, we refuse to price.** 15 of 18 grid cells at 2026-11-22. A refusal
  is a signed answer, not a wider band dressed up as confidence.
- **We withdrew our own first cross-source comparison.** The 33% gap against the Philippine daily
  board was a method artefact; the artefact file marks v1 `withdrawn`, and the page keeps the
  correction instead of the better-sounding number.

## How to check it in 60 seconds

```
node awp-workspace/awp/tools/judge_path.mjs      # seven checks, ~12 s, ends in READY
```

One issued receipt verified offline; 30 receipts and 8 responses against the published JSON Schema;
the browser-side suites; 147 static checks over the four shipped bundles; then the daily chain, the
three witness statements and one outside timestamp token. Exit 0 only if every one passes. No
network, no key, nothing started.

## Judge map — the four criteria, and where the evidence is

| criterion | what the entry shows | where |
| --- | --- | --- |
| Technological implementation | one rule in two languages, 19/19 bands and 494/494 verdicts identical; four origins serving manifests and signing their own receipts; an RFC 3161 anchor anyone can verify offline | `judge_path.mjs`, `proof.html`, `anchor.html` |
| Design completeness | the answer expires, the receipt states its own window and sources, the ledger is the buyer's and is tamper-locating, the visitor can type their own lot, mobile is the same rule at 390×844 | `receipt-window.png`, `/ledger.html`, typed-quote form, phone capture |
| Potential impact | 5.4% median monthly move against a 48-hour window; 6,800 USD of band width on a 20-tonne load; 8,000 USD between the cheapest passing and the refused load in one week; the false-pass table by month; and a receipt + witness format another team can adopt, with a verifier that needs nothing from us | the two impact tables above, `/architecture.html`, `/component/README.md` |
| Idea quality | four refusals, each enforced in code and stated on the page; a withdrawn first number kept visible; the demo's limits stated in its own words | "What we deliberately do not do", `AI_DISCLOSURE.md`, `ADOPTION.md` |

## Screenshots to upload, in this order

Eleven files under `awp-workspace/awp/deploy/shots/`, captured from the live origins on 2026-12-13
after the band was re-fitted, so no shot contradicts the site:

`receipt-window.png` (Q-114 PASS, 1.45 inside 1.15–1.89, 836 observations, 47 h left) →
`receipt-fail.png` (Q-116, 3.2% over the edge) → `site-a.png` (the desk: hook, two CTAs, a real
receipt beside the hero) → `site-b/c/d.png` (GreenBank, SouthBay, EastPort at their own addresses) →
`almanac-intact.png` → `almanac-witness.png` → `almanac-witness-tail-deleted.png` → `almanac-broken.png`
→ `anchor-page.png`.

The ledger states are not shipped as stills: `/ledger.html` recomputes an exported file in the tab in
about a second, so a judge who wants the intact and the tampered case can produce both without
trusting our screenshots.

## One sentence to keep out of the description

Do not write "four independent estimates" or "the four sites return identical hashes". The accurate
sentence: one shared desk receipt across four origins, each signing its own outer receipt, with two
origins recomputing band and verdict in an independent JavaScript implementation.

## What the first comparison got wrong

Our first pass compared the desk's C1/PHL median as served at the time (1.71 USD/kg; today's December
phase is 1.55) with the midpoint of DA Bantay Presyo's daily National Capital Region range
(1.29 USD/kg) and reported a 33% gap. That mixed three things. In native PHP — no exchange rate
involved — DA's daily midpoints (median PHP 82.5/kg) sit 12% below this cell's median of PHP 93.3/kg
over 1,810 monthly readings from 17 regions. The rest is the estimator (a 30-day recency half-life
lifts the median) and coverage (one region, one week, against a national 12-month pool). FX is not
the explanation: WFP's rate for the newest month is 63.06 and spot on 2026-12-11 was 64.04, about
1.5% apart. We publish both numbers and the decomposition, because a desk that hides a 12%
disagreement behind a 33% headline is not a source anyone can audit.