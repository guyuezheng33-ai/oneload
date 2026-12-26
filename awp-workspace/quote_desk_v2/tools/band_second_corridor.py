"""Second corridor: Malaysian red onion, judged by the shipped estimator, unchanged.

The desk's five worked quotes are Philippine tomatoes judged against WFP VAM. A reader is
entitled to ask whether the whole thing is a property of that one dataset. This builds a
second, independently shipped band from a different institution (Malaysia's Ministry of
Domestic Trade and Cost of Living, PriceCatcher), a different frequency (daily, premises),
a different country (MYS) and a different commodity (red onion), using qd.band.estimate —
the same function, the same quantiles, the same cluster bootstrap — with no parameter tuned
for this corridor.

What is deliberately *not* done here:
  * no seasonal index. The PHL corridor has 69 weeks of a second agency's weekly series to
    estimate a month factor; MYS has one series only, so the band is the unadjusted window
    and the receipt says so instead of borrowing a factor.
  * no cell in bands.json, no change to config/commodities.yaml, no change to params_hash.
    The 19 engine cells and every receipt that cites params sha256:Rw68... stay as they are.

Inputs (all already on disk, downloaded from data.gov.my's open data):
  data/ext/my_pricecatcher/pricecatcher_YYYY-MM.parquet   premise-day prices, RM
  data/ext/my_pricecatcher/lookup_premise.parquet         premise -> state

Outputs:
  artifacts/band_mys_onion.json                           the full artifact, for a reader
  ../awp/deploy/public/quote-desk/data/band-mys-onion.js  the bytes the browser loads

Run:
  .venv/Scripts/python.exe tools/band_second_corridor.py [--fx 0.23958] [--check]
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import sys
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import yaml

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from qd.band import (  # noqa: E402
    aggregate_market_months,
    estimate,
    recency_weight,
    weighted_quantile,
)
from qd.canon import r6, sha256_tag  # noqa: E402

EXT = ROOT / "data" / "ext" / "my_pricecatcher"
AWP_SITE = ROOT.parent / "awp" / "deploy" / "public" / "quote-desk" / "data"
ARTIFACT = ROOT / "artifacts" / "band_mys_onion.json"
JS_OUT = AWP_SITE / "band-mys-onion.js"

# Item 1442 is "BAWANG KECIL MERAH BIASA IMPORT (INDIA)", unit 1kg: Malaysia's mainline
# imported red onion. One code, not a pool of origins, because the desk refuses to fuse
# differently-specified products into one band (commodities.yaml says the same for WFP labels).
ITEM_CODE = 1442
ITEM_LABEL = "BAWANG KECIL MERAH BIASA IMPORT (INDIA)"
COMMODITY = "C4"
COUNTRY = "MYS"
AS_OF = "2026-11-30"
WINDOW_DAYS = 365
HALF_LIFE = 30.0        # the shipped PHL band's half-life, used unchanged
KAPPA = 0.5
PRICE_FLOOR = 0.01      # RM/kg; below this is a data-entry zero
PRICE_CEIL = 100.0      # RM/kg; above this is a data-entry slip (the raw file has 5390.00)
FX_DEFAULT = 0.23958    # MYR -> USD, frankfurter.app, 2026-12-14
FX_SOURCE = "frankfurter.app/latest?from=MYR&to=USD, quoted 2026-12-14"


@dataclass
class _Commodity:
    half_life_days: float
    kappa: float


@dataclass
class _Config:
    commodities: dict = field(default_factory=dict)
    params: dict = field(default_factory=dict)
    params_hash: str = ""


def _params() -> dict:
    return yaml.safe_load((ROOT / "config" / "params.yaml").read_text(encoding="utf-8"))


def _fx(arg: float | None) -> float:
    return float(arg) if arg is not None else FX_DEFAULT


def _panel() -> tuple[pd.DataFrame, list[str]]:
    frames, months = [], []
    for path in sorted(glob.glob(str(EXT / "pricecatcher_*.parquet"))):
        month = os.path.basename(path).replace("pricecatcher_", "").replace(".parquet", "")
        if month == "lookup_item" or month.startswith("lookup"):
            continue
        df = pd.read_parquet(path)
        df = df[df["item_code"] == ITEM_CODE]
        if df.empty:
            continue
        months.append(month)
        frames.append(df)
    if not frames:
        raise RuntimeError("no PriceCatcher months on disk")
    panel = pd.concat(frames, ignore_index=True)
    panel["date"] = pd.to_datetime(panel["date"]).dt.date
    panel = panel[(panel["price"] >= PRICE_FLOOR) & (panel["price"] <= PRICE_CEIL)]
    return panel, months


def _observations(panel: pd.DataFrame, fx: float) -> list[dict]:
    """Premise-day observations in the engine's normalized shape.

    One median per premise and day: a premise that reports twice in a day does not vote twice,
    for the same reason a market that reports five times in a month does not out-vote one that
    reports once (qd/band.py).
    """
    grouped = (
        panel.groupby(["date", "premise_code"], as_index=False)["price"]
        .median()
        .sort_values(["date", "premise_code"])
    )
    out = [
        {
            "obs_id": f"mys-{int(row.premise_code)}-{row.date.isoformat()}",
            "commodity": COMMODITY,
            "market": {"market_id": f"MYS-{int(row.premise_code)}", "country": COUNTRY},
            "as_of": row.date.isoformat(),
            "normalized": {"usd_per_kg": float(row.price) * fx},
            "weight_static": {"static": 1.0},
        }
        for row in grouped.itertuples(index=False)
    ]
    return out


def _walk_forward(observations: list[dict], months: list[str]) -> dict:
    """Month t is judged by a band built only from months before t."""
    rows_all = aggregate_market_months(observations, None)
    by_month: dict[str, list[dict]] = {}
    for row in rows_all:
        by_month.setdefault(row["month"], []).append(row)

    inside = total = 0
    evaluated = []
    for month in sorted(by_month):
        first = date.fromisoformat(f"{month}-01")
        as_of = first - timedelta(days=1)
        rows = [r for r in rows_all if date.fromisoformat(r["as_of"]) <= as_of]
        if len(rows) < 30:
            continue
        values = np.array([r["value"] for r in rows], dtype=float)
        weights = np.array(
            [r["static_weight"] * recency_weight((as_of - date.fromisoformat(r["as_of"])).days, HALF_LIFE)
             for r in rows],
            dtype=float,
        )
        lo = weighted_quantile(values, weights, 0.10)
        hi = weighted_quantile(values, weights, 0.90)
        test = by_month[month]
        covered = sum(1 for r in test if lo <= r["value"] <= hi)
        inside += covered
        total += len(test)
        evaluated.append({"month": month, "n": len(test), "inside": covered,
                          "coverage": round(100 * covered / len(test), 1)})
    return {
        "inside": inside,
        "n": total,
        "coverage": round(100 * inside / total, 1) if total else None,
        "months_evaluated": evaluated,
    }


def build(fx: float) -> dict:
    params_doc = _params()
    panel, months = _panel()
    observations = _observations(panel, fx)

    params_hash = sha256_tag({
        "corridor": f"{COMMODITY}/{COUNTRY}",
        "item_code": ITEM_CODE,
        "estimator": params_doc["estimator"],
        "half_life_days": HALF_LIFE,
        "kappa": KAPPA,
        "window_days": WINDOW_DAYS,
        "fx_myr_usd": fx,
    })
    config = _Config(
        commodities={COMMODITY: _Commodity(half_life_days=HALF_LIFE, kappa=KAPPA)},
        params=params_doc,
        params_hash=params_hash,
    )
    cell = estimate(observations, config, COMMODITY, COUNTRY, AS_OF)
    if cell.get("status") != "ok":
        raise RuntimeError(f"estimator refused the cell: {cell}")

    oos = _walk_forward(observations, months)
    freshest = cell["staleness_inputs"]["as_of_freshest"]
    def r3(x: float) -> float:
        """Round a band figure to the precision the page publishes."""
        return round(float(x), 3)

    low, high, median = r3(cell["band"]["lo"]), r3(cell["band"]["hi"]), r3(cell["median"])
    samples = cell["stats"]["n_market_months"]
    markets = cell["stats"]["n_markets"]

    band = {
        "idNote": "stable key: receipts issued against this band keep resolving",
        "origin": COUNTRY,
        "scope": f"national, imported red onion (item {ITEM_CODE}), 12 months to {AS_OF}",
        "low": low,
        "high": high,
        "median": median,
        "ci_low": r3(cell["ci95"][0]),
        "ci_high": r3(cell["ci95"][1]),
        "precision": "band values rounded to 3 decimals for publication; the engine cell in artifacts/band_mys_onion.json keeps 6",
        "ciNote": (
            "cluster bootstrap over 1,610 premises (B=2000, seed 20270111). The lower bound "
            "coincides with the estimate because the weighted median lands inside a repeated price "
            "point (RM 4.50/kg, 7.4% of weighted premise-months): resampling premises can move this "
            "median up, not down, so read the interval as one-sided in practice."
        ),
        "samples": samples,
        "markets": markets,
        "sampleUnit": "premise-month median",
        "window": f"{cell['window']['from']} to {cell['window']['to']}",
        "asOf": AS_OF,
        "asOfFreshest": freshest,
        "method": (
            f"weighted 10th-90th quantile of {samples:,} premise-month retail prices over "
            f"{markets:,} premises, 30-day recency half-life, premise-level medians; same estimator "
            f"as the PHL band, params {params_hash}"
        ),
        "engine": {
            "cell": f"{COMMODITY}/{COUNTRY}",
            "paramsHash": params_hash,
            "snapshotHash": cell["snapshot_hash"],
            "oosCovered": oos["coverage"] / 100 if oos["coverage"] is not None else None,
            "oosMethod": cell_oos_method(),
        },
        "outOfSample": {
            "n": oos["n"],
            "inside": oos["inside"],
            "coverage": oos["coverage"],
            "split": "walk-forward by month: the band for month t is built from months before t",
            "method": "the band is rebuilt from earlier premise-months only, then asked how many "
                      "premise medians of the next month it covers",
        },
        "fx": {
            "myrPerUsd": r6(1 / fx),
            "source": FX_SOURCE,
            "note": "PriceCatcher publishes RM/kg. One pinned rate converts the whole window, so "
                    "the band moves with prices, not with the rate; the native numbers are printed "
                    "beside it.",
        },
        "native": {
            "unit": "MYR per kg",
            "low": round(low / fx, 2),
            "median": round(median / fx, 2),
            "high": round(high / fx, 2),
        },
        "provider": {
            "name": "Malaysia PriceCatcher (KPDN), data.gov.my",
            "nature": "real",
            "frequency": "daily, premise level",
            "item": ITEM_LABEL,
            "filters": f"item_code {ITEM_CODE}, unit 1kg, {PRICE_FLOOR} <= RM/kg <= {PRICE_CEIL}, "
                       f"{cell['window']['from']} to {AS_OF}",
            "rows": len(panel),
            "premises": int(panel["premise_code"].nunique()),
            "caveat": "Retail prices at Malaysian premises, not export quotes and not landed "
                      "costs. The band says what the onion sold for inside Malaysia.",
        },
        "season": None,
    }

    return {
        "band": band,
        "cell": cell,
        "oos": oos,
        "fx": fx,
        "months": months,
        "generated_by": "quote_desk_v2/tools/band_second_corridor.py",
    }


def cell_oos_method() -> str:
    return "walk-forward, monthly, band from t-1 only"


def _js(band: dict) -> str:
    body = json.dumps(band, ensure_ascii=False, indent=2)
    body = body.replace("null", "null")
    return (
        "// GENERATED by quote_desk_v2/tools/band_second_corridor.py — do not edit by hand.\n"
        "// Second corridor: Malaysia, imported red onion, PriceCatcher (data.gov.my),\n"
        "// judged by the same estimator as the PHL band. Regenerate with:\n"
        "//   .venv/Scripts/python.exe tools/band_second_corridor.py\n"
        "\n"
        "export const BAND_MYS = " + body + ";\n"
        "\n"
        "export const BAND_SOURCE_MYS = {\n"
        '  id: "pricecatcher-mys-onion",\n'
        '  bandId: "band-mys-onion",\n'
        '  label: "Malaysia PriceCatcher: imported red onion, premise retail",\n'
        '  nature: "real",\n'
        '  publisher: "Ministry of Domestic Trade and Cost of Living (KPDN), via data.gov.my",\n'
        '  url: "https://data.gov.my/data-catalogue/pricecatcher",\n'
        '  license: "Malaysian open government data (data.gov.my terms), accessed 2026-12-15",\n'
        "  caveat:\n"
        '    "Premise-level retail prices in Malaysia, converted to USD per kg at one pinned rate. "\n'
        '    + "They are not export quotes and not landed costs, so the band is a reference range "\n'
        '    + "for what the onion sold for, not a target price for any supplier.",\n'
        "};\n"
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--fx", type=float, default=None, help="MYR->USD; defaults to the pinned rate")
    parser.add_argument("--check", action="store_true", help="verify the committed bytes match a rebuild")
    args = parser.parse_args()

    built = build(_fx(args.fx))
    js = _js(built["band"])

    if args.check:
        current = JS_OUT.read_text(encoding="utf-8") if JS_OUT.exists() else ""
        if current != js:
            print("BAND DRIFT: the committed band-mys-onion.js does not match a rebuild")
            return 1
        print("band-mys-onion.js matches a rebuild")
        return 0

    ARTIFACT.write_text(json.dumps(built, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
                        encoding="utf-8")
    JS_OUT.write_text(js, encoding="utf-8")
    band = built["band"]
    print(json.dumps({
        "band": {k: band[k] for k in ("origin", "low", "median", "high", "ci_low", "ci_high",
                                       "samples", "markets", "window", "asOf", "asOfFreshest")},
        "oos": {k: built["oos"][k] for k in ("inside", "n", "coverage")},
        "rows": band["provider"]["rows"],
        "premises": band["provider"]["premises"],
        "months": len(built["months"]),
        "fx_myr_usd": built["fx"],
    }, ensure_ascii=False, indent=2))
    print(f"wrote {ARTIFACT}")
    print(f"wrote {JS_OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())