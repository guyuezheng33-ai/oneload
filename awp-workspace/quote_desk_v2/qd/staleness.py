"""L3b staleness: how much a band has decayed by the time a quote is judged.

The tiers are the product claim: a number is not usable just because it exists. Fresh and aging
bands can carry a verdict, stale bands can only be exploratory, expired bands are not published
at all. Width inflation is a stated model (kappa per half-life), not a hidden fudge factor.
"""
from __future__ import annotations

from datetime import date

from .canon import r6


def classify(age_days: int, tiers: dict) -> str:
    if age_days <= int(tiers["fresh_max"]):
        return "fresh"
    if age_days <= int(tiers["aging_max"]):
        return "aging"
    if age_days <= int(tiers["stale_max"]):
        return "stale"
    return "expired"


def width_inflation(age_days: int, half_life_days: float, kappa: float) -> float:
    return 1.0 + float(kappa) * (max(age_days, 0) / max(float(half_life_days), 1e-9))


def inflate_band(lo: float, hi: float, median: float, inflation: float) -> tuple[float, float]:
    """Widen around the median in log space, so a bound can never cross zero.

    A linear widening breaks once the inflation factor exceeds 1/(1-lo/median); log space has no
    such wall, and it treats an x% move down and up symmetrically, which is how prices behave.
    """
    if median <= 0 or lo <= 0 or hi <= 0:
        return lo, hi
    import math

    return (
        median * math.exp(-math.log(median / lo) * inflation),
        median * math.exp(math.log(hi / median) * inflation),
    )


def model(band: dict, quote_date: str, config) -> dict:
    commodity_cfg = config.commodities[band["commodity"]]
    tiers = config.params["staleness"]["tiers"]
    freshest = band["staleness_inputs"]["as_of_freshest"]
    age = (date.fromisoformat(quote_date) - date.fromisoformat(freshest)).days
    tier = classify(age, tiers)
    inflation = width_inflation(age, commodity_cfg.half_life_days, commodity_cfg.kappa)
    lo, hi = inflate_band(band["band"]["lo"], band["band"]["hi"], band["median"], inflation)
    return {
        "as_of_freshest": freshest,
        "age_days": age,
        "tier": tier,
        "width_inflation": r6(inflation),
        "half_life_days": r6(commodity_cfg.half_life_days),
        "kappa": r6(commodity_cfg.kappa),
        "band_raw": {"lo": band["band"]["lo"], "hi": band["band"]["hi"]},
        "band_effective": {"lo": r6(lo), "hi": r6(hi)},
        "exploratory": tier == "stale",
        "contractual_use": tier in ("fresh", "aging"),
    }
