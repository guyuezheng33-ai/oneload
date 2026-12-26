// The board's band. Single source: the engine's published C1/PHL cell
// (quote_desk_v2/artifacts/bands.json), not a hand-filtered month slice.
// Regenerate with tools/engine_band.py; never edit the numbers here by hand.
// Source: WFP Food Prices (VAM) via HDX, https://data.humdata.org/dataset/global-wfp-food-prices
// Filters: country PHL, commodity Tomatoes (114), unit KG, priceflag actual, pricetype Retail,
// usdprice > 0, 12 months to 2026-11-22.

export const BAND_SOURCE = {
  id: "wfp-vam-phl",
  label: "WFP Food Prices (VAM): Philippine retail tomato prices",
  nature: "real",
  publisher: "World Food Programme, Vulnerability Analysis and Mapping, via HDX",
  url: "https://data.humdata.org/dataset/global-wfp-food-prices",
  license: "CC BY 4.0, as published on HDX for the Global WFP Food Prices dataset",
  accessed: "2026-12-26",
  caveat:
    "Retail market prices inside the origin country, converted to USD per kg by WFP. They are not "
    + "export quotes and not landed costs, so the band is a reference range for what the crop sold for, "
    + "not a target price for any supplier.",
};

export const BANDS = {
  "band-phl-11": {
    "idNote": "opaque key kept stable so receipts issued before the switch still resolve; it is no longer a month-11 band",
    "origin": "PHL",
    "scope": "national, C1 tomatoes, 12 months to 2026-11-22",
    "low": 1.06,
    "high": 1.85,
    "median": 1.51,
    "ci_low": 1.56,
    "ci_high": 1.74,
    "samples": 912,
    "markets": 76,
    "window": "2025-11-22 to 2026-11-22",
    "asOf": "2026-11-22",
    "asOfFreshest": "2026-11-15",
    "method": "weighted 10th-90th quantile of 912 market-month retail prices over 76 markets, "
      + "30-day recency half-life, market-level medians; engine cell C1/PHL, params "
      + "sha256:WNcB3iEp7b51VG-CCSU2RYovYKf1fDXtmH72glVeiuI",
    "engine": {
      "cell": "C1/PHL",
      "paramsHash": "sha256:WNcB3iEp7b51VG-CCSU2RYovYKf1fDXtmH72glVeiuI",
      "snapshotHash": "sha256:q9dCtyuv9hGkDhI-l31ehpdXG5b4-kflFPVpYieCmP0",
      "oosCovered": 0.758017,
      "oosMethod": "walk-forward, monthly, band from t-1 only"
    },
    "season": {
      "month": 12,
      "medianIndex": 1.16,
      "label": "December, re-estimated from an independent weekly series",
      "method": "month and year fixed effects on 69 weeks of DA Bantay Presyo NCR weekly averages (2024-01 to 2026-12): December 1.16 against November 1.28, dec/nov 0.906, R2 0.688. The month-11 index is kept in baseSeason.",
      "baseSeason": { "month": 11, "medianIndex": 1.19, "label": "peak, 2024-2025 rows" }
    },
    "outOfSample": {
      "n": 912,
      "inside": 691,
      "coverage": 75.8,
      "split": "walk-forward by month: the band for month t is built from months before t",
      "method": "the band is rebuilt from earlier months only, then asked how many market medians of the next month it covers"
    },
    "regionalAttempt": {
      "regions": 17,
      "note": "not attempted for the 12-month band: the cell pools 76 markets nationally, and no region carries enough of the window for its own band"
    },
    "base": {
      "low": 1.17,
      "median": 1.67,
      "high": 2.04,
      "note": "the month-11 phase band. The band now served is this range multiplied by the re-estimated December factor 0.906, so a December lot is judged against December, not against the November peak."
    },
    "fx": {
      "phpPerUsd": 63.88,
      "source": "WFP VAM's own conversion, newest observation month 2026-11",
      "spot2026_12_11": 64.04,
      "note": "USD figures are WFP conversions. At spot they would be ~0.3% lower, so the exchange rate is not what separates this band from DA's daily NCR readings."
    },
    "native": {
      "unit": "PHP per kg",
      "low": 67.7,
      "median": 96.5,
      "high": 118.2,
      "plainMedian": 97.0,
      "baseBandNativeMedian": 106.7,
      "note": "band at the WFP rate of 63.88. The same rows have a plain median of PHP 97.0/kg; the band's median sits below it because each market contributes its own median and recent months weigh more (30-day half-life), and recent months are the cheaper ones."
    },
    "seasonalPhase": {
      "bandMonth": 12,
      "quoteMonth": 12,
      "monthIndexApplied": 1.16,
      "applied": true,
      "independent": {
        "source": "DA Bantay Presyo weekly NCR average, 69 weeks with a text layer, 2024-01 to 2026-12",
        "artifact": "quote_desk_v2/artifacts/season_ph.json",
        "model": "log(PHP per kg) ~ year fixed effects + month fixed effects",
        "november": 1.28,
        "december": 1.16,
        "decOverNov": 0.906,
        "r2": 0.688
      },
      "external": "DA weekly NCR average: PHP 128.56 in the week to 2026-11-09, PHP 92.23 in the week to 2026-12-06",
      "externalNovToDecPct": -28.3,
      "phaseAdjusted": {
        "low": 1.06,
        "median": 1.51,
        "high": 1.85,
        "note": "this is the band now serving: base band x 0.906. Verdicts run on it, and the receipt prints the base range beside it so the phase shift is visible."
      },
      "note": "the band serves the December phase: engine month index 1.16 against 1.28 for November on the independent series. The month-11 range stays published as base for audit."
    },
    "inputs": [
      {
        "file": "wfp_food_prices_global_2024.csv",
        "sha256": "53893948f1c0b9348b8cf24aa1ad1808fd6268c30d3f6b40a44ccb2ac7a12c4e",
        "rowsRead": 459544,
        "rowsKept": 0,
        "note": "read and filtered, but no row of it falls inside this window"
      },
      {
        "file": "wfp_food_prices_global_2025.csv",
        "sha256": "dec9c494a4557eeb14c78193ec6f1a01175995a45070fc4e6edca5d6c679bdae",
        "rowsRead": 449932,
        "rowsKept": 76,
        "note": "the 2025-12 month, at the window's near edge"
      },
      {
        "file": "global-2026.csv",
        "sha256": "58eebb5a6866173730993dbf54357e90a552a0b1b168f530e498e54e3066a14f",
        "rowsRead": 349221,
        "rowsKept": 836,
        "note": "2026-01 to 2026-11, the eleven months the window holds whole"
      }
    ]
  },
};
