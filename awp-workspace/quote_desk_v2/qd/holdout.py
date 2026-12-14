"""Forward holdout: does the published band still hold on the newest months it never saw?

The walk-forward backtest in backtest.py rebuilds a band for every historical month and scores the
next month. That answers "would this estimator have worked", but every one of those months is still
inside the same file and the same calibration loop, so a sceptical reader can always say the desk
fitted its own data.

This check is deliberately dumber and harder to game:

* split each cell at `last_observation - horizon_days`;
* rebuild the band from the training side only, using the *production* half-life and kappa
  (no re-fitting, no grid, no selection);
* score it against the market medians of the months that start after the split, which were never
  in the fit and never in the grid.

Reported per cell: coverage of the raw band and of the aged band a live quote would have shown,
the point error against the band median, and the drift of the holdout median versus the published
one. Nothing here is allowed to change a published number; it only adds the forward record.
"""
from __future__ import annotations

from datetime import date, timedelta

import numpy as np

from .band import aggregate_market_months, recency_weight, weighted_median, weighted_quantile
from .canon import r6
from .config import Config
from .staleness import inflate_band, width_inflation

HORIZON_DAYS = 90


def _month_start(day: date) -> date:
    return date(day.year, day.month, 1)


def _next_month(day: date) -> date:
    return date(day.year + (day.month == 12), 1 if day.month == 12 else day.month + 1, 1)


def _train_band(observations: list[dict], commodity: str, country: str, cutoff: date,
                lookback_days: int, half_life: float, params: dict) -> dict | None:
    start = (cutoff - timedelta(days=lookback_days)).isoformat()
    scope = [
        obs for obs in observations
        if obs["commodity"] == commodity and obs["market"]["country"] == country
        and start <= obs["as_of"] <= cutoff.isoformat()
    ]
    markets = {obs["market"]["market_id"] for obs in scope}
    if not scope:
        return None
    rows = aggregate_market_months(scope, None)
    for row in rows:
        age = (cutoff - date.fromisoformat(row["as_of"])).days
        row["weight"] = row["static_weight"] * recency_weight(age, half_life)
    values = np.array([row["value"] for row in rows], dtype=float)
    weights = np.array([row["weight"] for row in rows], dtype=float)
    return {
        "lo": weighted_quantile(values, weights, params["quantile_lo"]),
        "hi": weighted_quantile(values, weights, params["quantile_hi"]),
        "median": weighted_median(values, weights),
        "n_train_obs": len(scope),
        "n_train_markets": len(markets),
        "n_train_market_months": len(rows),
    }


def _test_medians(observations: list[dict], commodity: str, country: str,
                  first_month: date, last_obs: date) -> list[dict]:
    """Market medians for every month that begins after the split and is fully observed."""
    out = []
    cursor = first_month
    while _month_start(cursor) <= last_obs:
        key = cursor.isoformat()[:7]
        scope = [
            obs for obs in observations
            if obs["commodity"] == commodity and obs["market"]["country"] == country
            and obs["as_of"][:7] == key
        ]
        by_market: dict[str, list[float]] = {}
        for obs in scope:
            by_market.setdefault(obs["market"]["market_id"], []).append(float(obs["normalized"]["usd_per_kg"]))
        if by_market:
            out.append({
                "month": key,
                "values": [float(np.median(prices)) for prices in by_market.values()],
            })
        cursor = _next_month(cursor)
    return out


def run(config: Config, observations: list[dict], published: dict, horizon_days: int = HORIZON_DAYS) -> dict:
    params = config.params["estimator"]
    lookback = int(params["lookback_days"])
    cells = {}

    for commodity, country in config.cells:
        key = f"{commodity}/{country}"
        cell_obs = [
            obs for obs in observations
            if obs["commodity"] == commodity and obs["market"]["country"] == country
        ]
        if not cell_obs:
            cells[key] = {"status": "no_observations"}
            continue
        last_obs = max(date.fromisoformat(obs["as_of"]) for obs in cell_obs)
        cutoff = last_obs - timedelta(days=horizon_days)
        first_test_month = _next_month(_month_start(cutoff))
        band = _train_band(cell_obs, commodity, country, cutoff, lookback,
                           config.commodities[commodity].half_life_days, params)
        tests = _test_medians(cell_obs, commodity, country, first_test_month, last_obs)
        if not band or not tests:
            cells[key] = {
                "status": "insufficient",
                "last_observation": last_obs.isoformat(),
                "cutoff": cutoff.isoformat(),
                "n_train_obs": band["n_train_obs"] if band else 0,
                "test_months": [t["month"] for t in tests],
            }
            continue

        kappa = config.commodities[commodity].kappa
        covered_raw = covered_aged = total = 0
        errors = []
        for test in tests:
            age = (date.fromisoformat(f"{test['month']}-15") - cutoff).days
            inflation = width_inflation(age, config.commodities[commodity].half_life_days, kappa)
            lo_a, hi_a = inflate_band(band["lo"], band["hi"], band["median"], inflation)
            for value in test["values"]:
                total += 1
                errors.append(abs(value - band["median"]) / band["median"])
                covered_raw += int(band["lo"] <= value <= band["hi"])
                covered_aged += int(lo_a <= value <= hi_a)

        pub = published.get(key, {})
        pub_median = pub.get("median")
        if pub_median is None and isinstance(pub.get("band"), dict):
            pub_median = pub["band"].get("median")
        cells[key] = {
            "status": "ok",
            "last_observation": last_obs.isoformat(),
            "cutoff": cutoff.isoformat(),
            "horizon_days": horizon_days,
            "test_months": [t["month"] for t in tests],
            "n_train_obs": band["n_train_obs"],
            "n_train_markets": band["n_train_markets"],
            "n_test_markets": sum(len(t["values"]) for t in tests),
            "band": {"lo": r6(band["lo"]), "median": r6(band["median"]), "hi": r6(band["hi"])},
            "published_band_median": pub_median,
            "median_drift": r6(band["median"] / pub_median - 1.0) if pub_median else None,
            "coverage_raw": r6(covered_raw / total) if total else None,
            "coverage_aged": r6(covered_aged / total) if total else None,
            "covered_raw": covered_raw,
            "covered_aged": covered_aged,
            "mape_vs_median": r6(float(np.mean(errors))) if errors else None,
            "n_test": total,
        }

    ok = [c for c in cells.values() if c.get("status") == "ok"]
    total = sum(c["n_test"] for c in ok)
    cells_covered = sum(c["covered_raw"] for c in ok)
    cells_covered_aged = sum(c["covered_aged"] for c in ok)
    errors = [c["mape_vs_median"] * c["n_test"] for c in ok if c["mape_vs_median"] is not None]

    return {
        "method": (
            "forward holdout: band rebuilt from observations <= last_observation - horizon, with the "
            "production half-life and kappa (no re-fit); scored on market medians of the months that "
            "start after the split"
        ),
        "horizon_days": horizon_days,
        "cells": cells,
        "overall": {
            "cells_ok": len(ok),
            "cells_total": len(cells),
            "n_test_market_months": total,
            "coverage_raw": r6(cells_covered / total) if total else None,
            "coverage_aged": r6(cells_covered_aged / total) if total else None,
            "mape_vs_median": r6(sum(errors) / total) if total and errors else None,
        },
    }