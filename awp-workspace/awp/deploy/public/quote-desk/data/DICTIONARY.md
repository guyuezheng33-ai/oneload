# Data dictionary

Only the fields that are **decided on or reported**. A dictionary entry is the four columns: name, type, source, allowed values — drop one and it is not a dictionary.

## 1. `data/quotes.js` — one supplier quote (`nature=synthetic`)

| field | type | source | allowed values / reading |
|---|---|---|---|
| `id` | string | hand-built | `Q-11x`, unique inside the desk; the settle action looks a quote up by it |
| `supplier` | string | hand-built | supplier display name; kept separate from the network name in `data/peers.js` |
| `origin` | string | hand-built | `PHL-CAR` (Cordillera highlands) or `PHL-R3` (Region III lowlands) |
| `unitPrice` | number | hand-built | USD/kg, two decimals; **the only quantity compared against the band** |
| `freight` | number \| null | hand-built | USD/kg; `null` means the cost line is missing → `INCOMPLETE` |
| `coldChain` | number \| null | hand-built | USD/kg; same as above, and it is never filled in with an estimate |
| `certificate` | boolean | hand-built | whether the origin certificate came with the quote; `false` → `INCOMPLETE` |
| `leadDays` | integer | hand-built | delivery days, displayed only, never used in a verdict |
| `band` | string | hand-built | must be a key in `data/bands.js`, otherwise `settle` refuses |

## 2. `data/bands.js` — one band (`nature=real`, generated)

| field | type | source | allowed values / reading |
|---|---|---|---|
| `origin` | string | WFP filter result | `PHL` (national pool; regional samples were too thin) |
| `scope` | string | generator | fixed `national, month 11`, written into the receipt; the scope cannot change silently |
| `low` / `high` | number | 10/90 quantiles (type-7) | USD/kg, two decimals; `low < high` |
| `median` | number | median | USD/kg; also the estimate the receipt carries with its interval |
| `ci_low` / `ci_high` | number | 2,000 bootstraps (seed 42) | 95% interval, must contain `median` |
| `samples` | integer | raw observation count | 120 (1,790 November retail rows kept out of 888 + 902, then the November slice) |
| `window` | string | generator | `2024-2025, month 11`; printed on the receipt |
| `method` | string | generator | must say “fitted on 61 of 76 markets” |
| `season.medianIndex` / `season.label` | number / string | monthly index | 1.19 / `peak`; `status: info`, never a gate |
| `outOfSample.n` / `inside` / `coverage` | integer / integer / number | market-level 80/20 (seed 42) | 30 / 23 / 76.7%; below 70% the word “range” is not allowed |
| `regionalAttempt.regions` / `smallest` / `largest` | three integers | generator | 17 / 2 / 14; why the band is national |
| `inputs[].sha256` | string(64) | source CSVs | two 64-hex digests; change one byte and they no longer match |

## 3. The receipt (`receipt` returned by `settle`)

| field | type | source | allowed values / reading |
|---|---|---|---|
| `receiptId` | string | page counter | `R-001` shape; never reused on the page |
| `verdict` | string | `judge.js` | only `PASS` / `INCOMPLETE` / `FAIL` |
| `landed` | number \| null | arithmetic | unit+freight+coldChain, two decimals; `null` when a line is missing, **with no interval** |
| `unitPrice` | number | the quote | the quantity compared with the band |
| `deltaPct` | number \| null | computed | percentage outside the band (negative = below the low edge, positive = above the high edge); `null` for `INCOMPLETE` |
| `flipPct` | number \| null | computed | `PASS` only: distance to the nearest edge |
| `checks[]` | object[] | `judge.js` | `{name: definition\|season\|band, status: pass\|fail\|info, detail}` |
| `band.*` | object | band snapshot | carries `low/high/median/samples/window/method/season/outOfSample/regionalAttempt/comparedAgainst: "unit price"` |
| `uncertainty.estimate` / `ci_low` / `ci_high` / `samples` / `coverage` | number / number / number / integer / number | band | the band's median and CI, not this quote's interval |
| `deskVersion` / `issuedAt` | integer / string | page | version increases monotonically; `issuedAt` comes from the injected clock, fixed in tests |

## 4. Desk state (what `get_desk_state` returns)

| field | type | source | allowed values / reading |
|---|---|---|---|
| `version` | integer | page | +1 on every settle / lock / ceiling change; a lock must carry it |
| `quotes[].verdict` | string | page | `UNSETTLED` before a decision (a fourth display value that appears in the list only, never as a conclusion) |
| `summary.samples` / `median` / `ci_low` / `ci_high` | integer / number×3 | `deskSummary()` | resamples `PASS` only, and reports the sample size and the seed |
| `baseline.naive_pick` / `baseline.desk_pick` | string | computed | advertised-unit-price order vs verdict order; they differ only when the desk adds something |
| `privateContext.ceilingSet` | boolean | page | **a boolean only**; the ceiling number is not in this object |
| `bands[]` | object[] | band | the range, sample size and coverage the page displays |

## 5. `data/meta.json` — the dataset passport

| field | type | source | allowed values / reading |
|---|---|---|---|
| `nature` | string | written by hand | `real` (this one is observed); the quote set is `synthetic` |
| `source` / `license` / `accessed` | string / string / string | written by hand | `data.humdata.org/dataset/global-wfp-food-prices` / `CC BY 4.0` / `2026-11-21` |
| `sha256` | string(64) | generator | matches `data/bands.js` byte for byte |
| `samples` / `markets.fitted` / `markets.total` | integer×3 | generator | 120 / 61 / 76 |
| `out_of_sample.coverage_pct` | number | generator | 76.7 |
| `coverage_gaps[]` | string[] | written by hand | four: not a regional band, retail not landed, tomato only, November only |
| `bias_and_validity.*` | object | written by hand | four kinds — look-ahead (really staleness), survivorship, selection, regional pooling — each stated |

## 6. `data/observations.csv` — the 1,790 rows under the band

| field | type | source | allowed values / reading |
|---|---|---|---|
| `date` | date `YYYY-MM-DD` | WFP `date` | months other than November 2024 and 2025 are in the file too (it is the full slice) |
| `month` | string(2) | taken from `date` | `01`–`12`; only `11` builds the band |
| `region` | string | raw `admin1` | Philippine province names; November observations per region range from 2 to 14 across 17 regions |
| `market` | string | raw `market_id` | 76 markets; the 80/20 split is by market, never by row |
| `usd` | number | raw `usdprice` | USD/kg, positive; the quantity the band is built from |
| `source_file` | string | written by the pipeline | one of the two raw CSV names; the key for incremental reuse |

## 7. `data/ingest-ledger.json` — the incremental watermark

| field | type | source | allowed values / reading |
|---|---|---|---|
| `version` | integer | pipeline | fixed at 1 |
| `files.<name>.sha256` | string(64) | pipeline hash of the raw file | matches the ledger → skip parsing; differs → re-parse that source |
| `files.<name>.rowsRead` / `rowsKept` | integer | pipeline | raw rows / rows kept after filtering (888 + 902 = 1,790) |

## 8. Private context (this page only)

| field | type | source | allowed values / reading |
|---|---|---|---|
| `page.ceiling` | number \| null | visitor input | positive, two decimals; `null` = not set; non-numbers are refused |
| `privateContext.ceilingSet` | boolean | derived | the only outward shape; the refusal text carries no number |