# Architecture and data dictionary

Two runtimes, one calculation. `quote_desk_v2/` (Python) owns the data pipeline, the price bands and the signed receipt. `awp/` (Node) owns the four independent origins that serve that receipt over HTTP. Neither calls a model at runtime.

## 1. Pipeline

```mermaid
flowchart LR
  A["WFP VAM CSVs<br/>raw/*.csv"] -->|qd/ingest.py| B["data/normalized.jsonl"]
  B -->|qd/normalize.py| C["market-months<br/>USD/kg, DAF"]
  C -->|qd/band.py| D["artifacts/bands.json<br/>19 cells"]
  C -->|qd/staleness.py| E["width inflation<br/>7d x1.02-1.12 ... 68d x1.79-2.13 (per cell)"]
  D --> F["qd/verdict.py<br/>within / above / below / insufficient_data"]
  E --> F
  F --> G["qd/receipt.py<br/>ed25519 sign"]
  G --> H["artifacts/receipts/*.json<br/>30 receipts"]
  D --> I["qd/serve.py :9300"]
  D --> J["awp/server.mjs<br/>4 origins :9201-9204"]
  H --> J
  I --> K["web/index.html"]
  J --> L["awp/conformance/run.py<br/>16/16 assertions"]
```

## 2. Module responsibilities

| Layer | Path | Responsibility |
|---|---|---|
| Ingest | `qd/ingest.py` | read the three WFP exports, emit `data/normalized.jsonl`, record an ingest ledger |
| Normalize | `qd/normalize.py` | unit to USD/kg, de-duplicate market-months, align incoterm |
| Compute | `qd/band.py` | weighted 10/90 quantiles, bootstrap CI, dispersion, market-to-country merge |
| Compute | `qd/staleness.py` | age tiers and half-life decay, produce the width multiplier |
| Compute | `qd/backtest.py` | out-of-sample coverage per cell |
| Decide | `qd/verdict.py` | four-state verdict against the band plus staleness-inflated bounds |
| Prove | `qd/receipt.py`, `qd/canon.py` | canonical JSON, output hash, ed25519 signature |
| Serve | `qd/serve.py` | HTTP on 9300: `/v1/quote`, `/v1/receipt/<id>` |
| Serve | `awp/server.mjs` | four origins, capability routing, peer trust, rate limit, replay guard |
| Prove | `awp/conformance/run.py` | 16 cross-origin assertions, run against live ports |
| Prove | `awp/tools/*_parity.mjs` | independent JS implementations compared to the Python ones |
| Report | `qd/report.py`, `qd/sheet.py` | the order sheet and the console summary |

## 3. Data dictionary — `artifacts/bands.json`, one cell

Keyed by `commodity/country`, e.g. `C1/ETH`.

| 字段名 | Type | Meaning |
|---|---|---|
| `band.lo` / `band.hi` | number | 10th and 90th weighted quantile, USD/kg |
| `band.method` | string | `weighted_quantile_10_90` |
| `median` | number | weighted median of admitted rows |
| `ci95` | [number, number] | bootstrap interval over markets, not rows |
| `stats.n_obs` | int | admitted price rows behind this cell |
| `stats.n_markets` | int | distinct markets contributing |
| `stats.n_countries` | int | countries after market-to-country merge |
| `stats.dispersion_cv` | number | coefficient of variation across markets |
| `stats.bootstrap` | object | `B` resamples, `z0`, acceleration |
| `oos_covered` | number | out-of-sample share falling inside the band |
| `oos_method` | string | how the holdout was split |
| `staleness_inputs` | object | freshest date, tier, half-life, `width_inflation` |
| `weights` | object | market weights and how they were derived |
| `window` | [date, date] | observation window actually used |
| `params_hash` | string | hash of every tunable; changes when any parameter does |
| `snapshot_hash` | string | hash of the input rows behind this cell |
| `status` | string | `ok` or `insufficient_data` |

## 4. Data dictionary — verdict receipt

| 字段名 | Type | Meaning |
|---|---|---|
| `receipt_id` | string | `rc_qd_` + 14 hex, identical on all four origins for the same input |
| `quote_id` / `quote_hash` | string | caller's reference and the hash of its canonical form |
| `verdict` | string | `within` / `above` / `below` / `insufficient_data` |
| `verdict_reason` | string[] | the comparisons that produced the verdict, in order |
| `band` | object | `lo`, `hi`, `median`, `unit` as used for this quote |
| `band_method` | object | estimator, bootstrap, channel, incoterm |
| `band_source` | object | dataset, license, window |
| `staleness` | object | `age_days`, `tier`, `half_life_days`, `kappa`, `band_raw`, `band_effective`, `width_inflation`, `contractual_use`, `exploratory` |
| `comparability` | object | incoterm adjustment applied and the note explaining it |
| `detail` | object | premium over median, gap to median, counter-anchor median |
| `stats` | object | the cell statistics copied in, so the receipt stands alone |
| `supplier` | object | `origin` and `id_hash` — never the raw identity |
| `normalize_trace_ref` | string | `trace:sha256:...` pointing at the normalization trace |
| `params_hash` / `snapshot_hash` | string | same values as the cell, so a receipt can be traced to a band |
| `sig` | object | `alg`, `key_id`, `public_raw`, `sig` |

## 5. Failure states

Every failure is a named state, not an empty 200: `insufficient_data` (fewer than 3 markets), `stale_request` (>120 s skew), `replay_detected` (nonce seen), `untrusted_peer` (origin outside `peers.json`), `capability_not_declared` (404), `payload_too_large` (413), rate limited (429 with `Retry-After`). `awp/conformance/run.py` asserts each one against live ports.

## 6. Retirement of the v1 desk

`awp-workspace/quote_desk/` used to hold an older desk of its own: site server, CLI, network manifest, oracle bridge, tests and generated bundle. `quote_desk_v2/` superseded it in November 2026. This round removed every part of it except the three files the four origins still import:

| Kept | Why |
|---|---|
| `quote_desk/judge.js` | `awp/caps/quote_band.mjs` calls `judgeQuote()` for the `quote.band` capability |
| `quote_desk/data/bands.js` | supplies `BANDS` / `BAND_SOURCE` to the same capability |
| `quote_desk/package.json` | marks the folder ESM for Node |

Gone with it: 88 files, 9 CLI subcommands, the v1 site bundle, the `quote_desk.network.json` peer manifest and the oracle bridge. Nothing in `quote_desk_v2/` or `awp/` imported any of them.

Test count therefore drops 42 → 35 and public symbols 118 → 99, and every one of those belongs to the retired module. No test covering current behaviour was removed. After the removal: `pytest` 21 passed / 2 skipped (root) and 12 passed (`quote_desk_v2`), `ruff check .` clean, `conformance` 16/16, schema check 30/30, `node scripts/demo.mjs` exit 0.
