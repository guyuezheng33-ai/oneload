# Where this tomato price sits — Syria

**Your quote:** 0.410 USD/kg (RETAIL_DOMESTIC), 20 t to LATTAKIA, dated 2026-11-22.

## What it was compared with

A reference range for the retail price of tomatoes in Syria, built from public observations (https://data.humdata.org/dataset/global-wfp-food-prices, CC BY 4.0), over a 365-day window ending 2026-11-22: **0.208 – 0.648 USD/kg**, median 0.340, from 683 monthly market observations across 77 markets.

The range is **widened because the data is old**: the freshest underlying observation is 68 days old (2026-09-15), which puts it in the `stale` tier and multiplies the raw width by 2.133 (raw range was 0.270 – 0.460). The printed range is the raw one widened by that factor: it only widens as the data ages, never narrows.

## What came out

- **Verdict:** `WITHIN`
- **How to read it:** the quote sits inside the range; this says where the price is, not that it is right.
- **Not a contract basis:** with data this old the settlement is recorded as exploratory context. A newer observation, or a fresh quote, is what moves it to a contractual reading.

The desk's own reason lines, unchanged:

- `n_markets=77 >= 3`
- `0.41 inside [0.207922, 0.647949]`
- `age=68d -> stale`
- `stale band: exploratory only, not to be used as a contract basis`

## How you can check this without trusting us

- Receipt: `rc_qd_99d28d94c4cb62` (version 1.0)
- Estimator parameters: `sha256:Rw68sz2plRRn_5SQFDo5hmxt8DwMMiSDkspJfQBRxvg`
- Your quote, hashed: `sha256:uDTQ9WhKFpGSCuaiYR4iN17yvBvHIqaZICEeC2W1sRU`
- Signing key: `k-2026-e3f14b8e567d` (ed25519)
- Recompute it offline from the receipt file: `python -m qd verify --receipt rc_qd_99d28d94c4cb62.json`
- The band is public data: https://data.humdata.org/dataset/global-wfp-food-prices
- Out-of-sample coverage for this commodity: 76.7% of held-out markets fall inside the same range.

This letter states where a quoted price sits against a public range. It is not an accusation and not a price opinion: if the range is wrong for your market, the useful answer is a newer observation for that market, which is exactly what would narrow it.
