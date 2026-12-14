"""L4 verdict: four states, each with the reasons and the numbers that produced it.

The rule that makes this more than a comparator: a price below the band is never reported as a
bargain on its own. It carries the lowest observations that could explain it, because a price that
low is usually a different specification, a different incoterm or a stale listing.
"""
from __future__ import annotations

from .canon import r6
from .staleness import model as staleness_model


def judge(quote: dict, band: dict, config, observations: list[dict], normalize_fail_rate: float = 0.0,
          quote_date: str | None = None) -> dict:
    quote_date = quote_date or quote["quote_date"]
    commodity = quote["commodity"]
    price = float(quote["price"]["value"])
    reasons: list[str] = []
    comparability = _comparability(quote, band, config)
    if comparability["note"]:
        reasons.append(comparability["note"])

    if band.get("status") != "ok":
        return _insufficient(band, config, quote_date, f"band_unavailable:{band.get('reason')}", reasons, comparability)

    stale = staleness_model(band, quote_date, config)
    if stale["age_days"] < 0:
        return _insufficient(band, config, quote_date, "quote_date_precedes_data", reasons, comparability,
                             stale=stale)
    if int(band["stats"].get("n_markets", 0)) < int(config.params["estimator"]["min_markets"]):
        return _insufficient(band, config, quote_date, "n_markets_below_min", reasons, comparability,
                             stale=stale)
    if normalize_fail_rate > float(config.params["admission"]["normalize_fail_max"]):
        return _insufficient(band, config, quote_date, "normalize_fail_rate_over_30pct", reasons, comparability,
                             stale=stale, fail_rate=normalize_fail_rate)

    if stale["tier"] == "expired":
        result = _insufficient(band, config, quote_date, "staleness_expired", reasons, comparability, stale=stale)
        result["band"] = None
        result["verdict_reason"].append(f"age={stale['age_days']}d > 90d, band withdrawn")
        return result

    lo, hi = stale["band_effective"]["lo"], stale["band_effective"]["hi"]
    median = band["median"]
    detail: dict = {}
    if price > hi:
        verdict = "above"
        detail = {
            "premium_pct": r6((price / hi - 1) * 100),
            "counter_anchor_median": median,
            "gap_to_median_pct": r6((price / median - 1) * 100),
        }
        reasons.append(f"{r6(price)} > {hi} (band hi)")
    elif price < lo:
        verdict = "below"
        detail = {
            "discount_pct": r6((1 - price / lo) * 100),
            "lowest_observations": _lowest_observations(band, observations, commodity, quote["destination"]["country"]),
        }
        reasons.append(f"{r6(price)} < {lo} (band lo)")
        reasons.append("abnormally low: check grade, incoterm and listing date against the clues below")
    else:
        verdict = "within"
        reasons.append(f"{r6(price)} inside [{lo}, {hi}]")

    reasons.insert(0, f"n_markets={band['stats']['n_markets']} >= 3")
    reasons.append(f"age={stale['age_days']}d -> {stale['tier']}")
    if stale["tier"] == "stale":
        reasons.append("stale band: exploratory only, not to be used as a contract basis")

    return {
        "verdict": verdict,
        "verdict_reason": reasons,
        "detail": detail,
        "band": {"lo": lo, "hi": hi, "unit": "USD/kg", "median": median},
        "stats": dict(band["stats"], oos_covered=band.get("oos_covered")),
        "staleness": stale,
        "exploratory": stale["exploratory"],
        "contractual_use": stale["contractual_use"],
        "comparability": comparability,
        "normalize_fail_rate": r6(normalize_fail_rate),
    }


def _comparability(quote: dict, band: dict, config) -> dict:
    quote_incoterm = (quote.get("price") or {}).get("incoterm") or "RETAIL_DOMESTIC"
    band_incoterm = band.get("incoterm") or "RETAIL_DOMESTIC"
    table = config.incoterms.get(quote_incoterm, {})
    if quote_incoterm == band_incoterm:
        return {"quote_incoterm": quote_incoterm, "band_incoterm": band_incoterm, "adjusted": False, "note": None}
    adjusted = bool(table.get("available")) and table.get("delta_pct") is not None
    note = None
    if not adjusted:
        note = f"incoterm not adjusted: quote {quote_incoterm} vs band {band_incoterm}; no coefficient exists in the ingested data"
    return {
        "quote_incoterm": quote_incoterm,
        "band_incoterm": band_incoterm,
        "adjusted": adjusted,
        "delta_pct": table.get("delta_pct"),
        "note": note,
    }


def _lowest_observations(band: dict, observations: list[dict], commodity: str, country: str) -> list[dict]:
    scope = [
        obs for obs in observations
        if obs["commodity"] == commodity and obs["market"]["country"] == country
        and band["window"]["from"] <= obs["as_of"] <= band["window"]["to"]
    ]
    scope.sort(key=lambda o: float(o["normalized"]["usd_per_kg"]))
    clues = [{
            "obs_id": obs["obs_id"],
            "market_id": obs["market"]["market_id"],
            "as_of": obs["as_of"],
            "usd_per_kg": r6(float(obs["normalized"]["usd_per_kg"])),
            "source": obs["source"]["type"],
        } for obs in scope[:3]]
    return clues


def _insufficient(band: dict, config, quote_date: str, reason: str, reasons: list[str],
                  comparability: dict, stale: dict | None = None, fail_rate: float | None = None) -> dict:
    tiers = config.params["staleness"]["tiers"]
    if stale is None:
        stale = {
            "as_of_freshest": band.get("staleness_inputs", {}).get("as_of_freshest"),
            "age_days": None,
            "tier": None,
            "width_inflation": None,
            "half_life_days": None,
            "kappa": None,
            "band_raw": None,
            "band_effective": None,
            "exploratory": False,
            "contractual_use": False,
        }
    return {
        "verdict": "insufficient_data",
        "verdict_reason": [*reasons, reason],
        "detail": {"missing": _missing(band, reason, tiers)},
        "band": None,
        "stats": {k: v for k, v in band.get("stats", {}).items()},
        "staleness": stale,
        "exploratory": False,
        "contractual_use": False,
        "comparability": comparability,
        "normalize_fail_rate": r6(fail_rate),
        "reason_code": reason,
    }


def _missing(band: dict, reason: str, tiers: dict) -> list[str]:
    if reason.startswith("band_unavailable"):
        return [">=3 markets with >=1 observation in the 365-day window", ">=30 observations"]
    if reason == "staleness_expired":
        return [f"observations newer than {tiers['stale_max']} days before the quote date"]
    if reason == "normalize_fail_rate_over_30pct":
        return ["a normalisation pass rate above 70% for this cell"]
    if reason == "quote_date_precedes_data":
        return ["a quote date on or after the freshest observation in the band"]
    if reason == "n_markets_below_min":
        return [">=3 independent markets, not just >=3 observations"]
    return [reason]
