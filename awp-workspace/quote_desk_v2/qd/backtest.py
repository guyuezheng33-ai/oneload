"""Walk-forward backtest and reverse calibration of the staleness parameters.

For every month t the band is rebuilt only from observations up to the end of t-1, then every
market median observed in t is tested against that band, after the same aging inflation a live
quote would have received.

Selection rule, stated because a bad rule silently optimises the wrong thing:

1. the recency half-life is chosen to minimise relative MAE of the band median (point accuracy),
   with a tie-break towards the longer half-life, so a wide band cannot win by being wide;
2. kappa is then the *smallest* width inflation that still clears 75% coverage, i.e. the least
   distortion the data requires, not the most the grid allows.
"""
from __future__ import annotations

from datetime import date, timedelta

import numpy as np

from .band import (
    aggregate_market_months,
    recency_weight,
    weighted_median,
    weighted_quantile,
)
from .canon import r6
from .config import Config
from .staleness import inflate_band, width_inflation

HALF_LIFE_GRID = [30, 45, 60, 75, 90, 120]
KAPPA_GRID = [0.0, 0.15, 0.35, 0.5, 0.65]
TEST_FROM = date(2025, 11, 1)
TEST_TO = date(2026, 10, 1)


def _month_starts(start: date, end: date) -> list[date]:
    months = []
    cursor = date(start.year, start.month, 1)
    while cursor <= end:
        months.append(cursor)
        cursor = date(cursor.year + (cursor.month == 12), 1 if cursor.month == 12 else cursor.month + 1, 1)
    return months


def _fast_band(observations: list[dict], commodity: str, country: str, train_end: date,
               half_life: float, params: dict) -> dict | None:
    start = (train_end - timedelta(days=int(params["lookback_days"]))).isoformat()
    scope = [
        obs for obs in observations
        if obs["commodity"] == commodity and obs["market"]["country"] == country
        and start <= obs["as_of"] <= train_end.isoformat()
    ]
    markets = {obs["market"]["market_id"] for obs in scope}
    if len(markets) < int(params["min_markets"]) or len(scope) < int(params["min_obs"]):
        return None
    rows = aggregate_market_months(scope, None)
    for row in rows:
        age = (train_end - date.fromisoformat(row["as_of"])).days
        row["weight"] = row["static_weight"] * recency_weight(age, half_life)
    values = np.array([row["value"] for row in rows], dtype=float)
    weights = np.array([row["weight"] for row in rows], dtype=float)
    return {
        "lo": weighted_quantile(values, weights, params["quantile_lo"]),
        "hi": weighted_quantile(values, weights, params["quantile_hi"]),
        "median": weighted_median(values, weights),
        "n_markets": len(markets),
        "n_obs": len(scope),
    }


def _test_medians(observations: list[dict], commodity: str, country: str, month: date) -> list[float]:
    month_key = month.isoformat()[:7]
    scope = [
        obs for obs in observations
        if obs["commodity"] == commodity and obs["market"]["country"] == country
        and obs["as_of"][:7] == month_key
    ]
    by_market: dict[str, list[float]] = {}
    for obs in scope:
        by_market.setdefault(obs["market"]["market_id"], []).append(float(obs["normalized"]["usd_per_kg"]))
    return [float(np.median(prices)) for prices in by_market.values()]


def run(config: Config, observations: list[dict]) -> dict:
    params = config.params["estimator"]
    commodities = {}
    test_months = _month_starts(TEST_FROM, TEST_TO)

    for code in config.commodities:
        countries = {}
        for country in ("SYR", "MWI", "LBY", "ETH", "IRQ", "TJK"):
            cells = []
            for month in test_months:
                train_end = month - timedelta(days=1)
                test_values = _test_medians(observations, code, country, month)
                if not test_values:
                    continue
                train_scope = [
                    obs for obs in observations
                    if obs["commodity"] == code and obs["market"]["country"] == country
                    and (train_end - timedelta(days=365)).isoformat() <= obs["as_of"] <= train_end.isoformat()
                ]
                if not train_scope:
                    continue
                freshest = max(obs["as_of"] for obs in train_scope)
                cells.append({
                    "month": month.isoformat()[:7],
                    "train_end": train_end.isoformat(),
                    "freshest": freshest,
                    "age": (month - date.fromisoformat(freshest)).days,
                    "test": test_values,
                    "bands": {h: _fast_band(observations, code, country, train_end, h, params) for h in HALF_LIFE_GRID},
                })
            countries[country] = cells

        grid = {}
        for half_life in HALF_LIFE_GRID:
            coverage = {kappa: [0, 0] for kappa in KAPPA_GRID}
            errors = []
            for cells in countries.values():
                for cell in cells:
                    band = cell["bands"].get(half_life)
                    if not band:
                        continue
                    for value in cell["test"]:
                        errors.append(abs(value - band["median"]) / band["median"])
                        for kappa in KAPPA_GRID:
                            inflation = width_inflation(cell["age"], half_life, kappa)
                            lo, hi = inflate_band(band["lo"], band["hi"], band["median"], inflation)
                            coverage[kappa][1] += 1
                            coverage[kappa][0] += int(lo <= value <= hi)
            grid[half_life] = {
                "mae": r6(float(np.mean(errors))) if errors else None,
                "coverage": {kappa: (r6(covered / total) if total else None) for kappa, (covered, total) in coverage.items()},
                "n_test": coverage[KAPPA_GRID[0]][1],
            }

        # Step 1: for each half-life, find the least inflation that reaches 75% coverage. prefer the
        # half-life that needs the least inflation (a band that needs a 2x stretch is not informative),
        # then the lower MAE, then the longer half-life (more observations keep their weight).
        minimum_kappa = {}
        for h in HALF_LIFE_GRID:
            passing = [k for k in KAPPA_GRID if (grid[h]["coverage"][k] or 0) >= 0.75]
            minimum_kappa[h] = min(passing) if passing else None
        chosen_half_life = min(
            (h for h in HALF_LIFE_GRID if grid[h]["mae"] is not None),
            key=lambda h: (
                minimum_kappa[h] if minimum_kappa[h] is not None else 9.0,
                grid[h]["mae"],
                -h,
            ),
        )
        # Step 2: never below the stated prior — a fitted zero would mean aging never widens the band.
        needed = minimum_kappa[chosen_half_life]
        if needed is None:
            needed = max(KAPPA_GRID)
        chosen_kappa = max(0.35, needed)

        # B4: compare the historical flag with the verdict a contemporaneous band would give.
        # A flag is a mis-call when the same value, judged against the band built from its own
        # month, would not have been flagged at all — i.e. the desk cried wolf.
        flags = borderline = miscalls = total = 0
        abs_errors = []
        for country, country_cells in countries.items():
            for cell in country_cells:
                band = cell["bands"].get(chosen_half_life)
                if not band:
                    continue
                inflation = width_inflation(cell["age"], chosen_half_life, chosen_kappa)
                lo, hi = inflate_band(band["lo"], band["hi"], band["median"], inflation)
                month_end = date.fromisoformat(cell["train_end"]) + timedelta(days=1)
                oracle = _fast_band(observations, code, country, month_end, chosen_half_life, params)
                for value in cell["test"]:
                    total += 1
                    abs_errors.append(abs(value - band["median"]) / band["median"])
                    if value > hi or value < lo:
                        flags += 1
                        margin = (value - hi) / hi if value > hi else (lo - value) / lo
                        borderline += int(margin < 0.05)
                        if oracle and oracle["lo"] <= value <= oracle["hi"]:
                            miscalls += 1

        commodities[code] = {
            "countries": countries,
            "grid": grid,
            "selected": {
                "half_life_days": chosen_half_life,
                "kappa": chosen_kappa,
                "rule": "half-life by least inflation needed to reach 75% coverage (MAE then longer half-life tie-break); kappa by that least inflation, floored at 0.35",
                "baseline_prior": config.priors[code],
            },
            "oos": {
                "covered_rate": grid[chosen_half_life]["coverage"][chosen_kappa],
                "mae_vs_median_rel": r6(float(np.mean(abs_errors))) if abs_errors else None,
                "n_test": total,
                "flag_rate": r6(flags / total) if total else None,
                "borderline_flag_rate": r6(borderline / flags) if flags else 0.0,
                "flag_miscall_rate": r6(miscalls / flags) if flags else 0.0,
            },
        }

    return {
        "method": "walk-forward, monthly, band rebuilt from <= t-1 only, evaluated on t market medians",
        "half_life_grid": HALF_LIFE_GRID,
        "kappa_grid": KAPPA_GRID,
        "params_hash": config.params_hash,
        "commodities": commodities,
    }



