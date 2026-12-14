"""What a band, and a stale band, is willing to let through.

The forward holdout answers "did the band contain the market". A buyer's question is sharper:
*how much over the market can a quote be and still pass?* That is not a coverage number, it is the
headroom between the band's top edge and the median the market actually traded at, in the months the
band never saw.

For every holdout market-month with true median `m` and band top `hi`, a quote priced at `m * (1 + x)`
passes whenever `hi >= m * (1 + x)`. Counting that over the holdout months gives the false-accept
rate at `x`: the share of market-months in which the desk would have signed off on a quote `x` above
the market. The same count is taken on the aged band a live quote would have shown, so the width
that staleness adds is priced in the same unit as the overcharge it can hide.

No new data, no re-fit: this reads the same split, the same production parameters, the same months.
It cannot change a published band.
"""
from __future__ import annotations

from datetime import date, timedelta

import numpy as np

from .canon import r6
from .config import Config
from .holdout import HORIZON_DAYS, _month_start, _next_month, _test_medians, _train_band
from .staleness import inflate_band, width_inflation

# overcharges a buyer would call a mistake, not a rounding difference
OVERCHARGES = (0.10, 0.20, 0.30, 0.50)


def _rates(counts: list[int], total: int) -> dict:
    return {f"{int(x * 100)}%": (r6(c / total) if total else None) for x, c in zip(OVERCHARGES, counts, strict=False)}


def _pct(values: list[float], q: float) -> float | None:
    return r6(float(np.percentile(values, q))) if values else None


def run(config: Config, observations: list[dict], horizon_days: int = HORIZON_DAYS) -> dict:
    params = config.params["estimator"]
    lookback = int(params["lookback_days"])
    cells: dict[str, dict] = {}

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
            cells[key] = {"status": "insufficient", "cutoff": cutoff.isoformat()}
            continue

        kappa = config.commodities[commodity].kappa
        half_life = config.commodities[commodity].half_life_days
        raw_hits = [0] * len(OVERCHARGES)
        aged_hits = [0] * len(OVERCHARGES)
        headroom_raw: list[float] = []
        headroom_aged: list[float] = []
        total = 0

        for test in tests:
            age = (date.fromisoformat(f"{test['month']}-15") - cutoff).days
            inflation = width_inflation(age, half_life, kappa)
            _lo_a, hi_a = inflate_band(band["lo"], band["hi"], band["median"], inflation)
            for m in test["values"]:
                if m <= 0:
                    continue
                total += 1
                headroom_raw.append(band["hi"] / m)
                headroom_aged.append(hi_a / m)
                for i, x in enumerate(OVERCHARGES):
                    need = m * (1.0 + x)
                    raw_hits[i] += int(band["hi"] >= need)
                    aged_hits[i] += int(hi_a >= need)

        cells[key] = {
            "status": "ok",
            "cutoff": cutoff.isoformat(),
            "last_observation": last_obs.isoformat(),
            "test_months": [t["month"] for t in tests],
            "n_test": total,
            "band": {"lo": r6(band["lo"]), "median": r6(band["median"]), "hi": r6(band["hi"])},
            "false_accept_raw": _rates(raw_hits, total),
            "false_accept_aged": _rates(aged_hits, total),
            "headroom_raw_p50": _pct(headroom_raw, 50),
            "headroom_raw_p90": _pct(headroom_raw, 90),
            "headroom_aged_p50": _pct(headroom_aged, 50),
            "headroom_aged_p90": _pct(headroom_aged, 90),
        }

    ok = [c for c in cells.values() if c.get("status") == "ok"]
    n = sum(c["n_test"] for c in ok)

    def pooled(field: str) -> dict:
        out = {}
        for x in OVERCHARGES:
            label = f"{int(x * 100)}%"
            hits = 0
            for c in ok:
                rate = c[field][label]
                if rate is None:
                    continue
                hits += round(rate * c["n_test"])
            out[label] = r6(hits / n) if n else None
        return out

    return {
        "method": (
            "same split as the forward holdout (band rebuilt at last_observation - horizon with the "
            "production half-life and kappa, no re-fit); for every holdout market-month the count is "
            "'would a quote priced (1+x) x the observed market median still land inside the band'. "
            "raw = the band as published, aged = the band a live quote at that month's age would show"
        ),
        "horizon_days": horizon_days,
        "overcharges": [f"{int(x * 100)}%" for x in OVERCHARGES],
        "cells": cells,
        "overall": {
            "cells_ok": len(ok),
            "cells_total": len(cells),
            "n_test_market_months": n,
            "false_accept_raw": pooled("false_accept_raw"),
            "false_accept_aged": pooled("false_accept_aged"),
            "headroom_raw_p50": _pct([c["headroom_raw_p50"] for c in ok if c["headroom_raw_p50"]], 50),
            "headroom_aged_p50": _pct([c["headroom_aged_p50"] for c in ok if c["headroom_aged_p50"]], 50),
        },
    }