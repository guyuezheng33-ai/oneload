"""L3 band estimator: weighted median, weighted quantile band, cluster BCa interval.

Three deliberate choices:

* observations are first collapsed to one median per market-month, so a market that reports five
  times in a month does not out-vote a market that reports once;
* the interval that decides a verdict is the 10th-90th weighted quantile, while the precision of
  the median is reported separately as a BCa cluster bootstrap interval. Mixing the two is the
  common mistake this design refuses;
* resampling happens by market (cluster), because observations inside one market are not
  independent draws.
"""
from __future__ import annotations

import math

import numpy as np

from .canon import r6, sha256_tag


def weighted_quantile(values: np.ndarray, weights: np.ndarray, q: float) -> float:
    """Hyndman-Fan type 1: smallest x whose cumulative weight reaches q of the total."""
    if len(values) == 0:
        raise ValueError("weighted_quantile: empty sample")
    order = np.argsort(values, kind="stable")
    v = np.asarray(values, dtype=float)[order]
    w = np.asarray(weights, dtype=float)[order]
    if np.any(w < 0):
        raise ValueError("weighted_quantile: negative weight")
    total = w.sum()
    if total <= 0:
        raise ValueError("weighted_quantile: zero total weight")
    cumulative = np.cumsum(w)
    index = int(np.searchsorted(cumulative, q * total, side="left"))
    index = min(index, len(v) - 1)
    return float(v[index])


def weighted_median(values, weights) -> float:
    return weighted_quantile(values, weights, 0.5)


def _norm_cdf(z: float) -> float:
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def _norm_ppf(p: float) -> float:
    """Acklam's rational approximation; |error| < 1.15e-9, enough for interval bounds."""
    if not 0 < p < 1:
        raise ValueError("norm_ppf: p outside (0,1)")
    a = [-3.969683028665376e01, 2.209460984245205e02, -2.759285104469687e02,
         1.383577518672690e02, -3.066479806614716e01, 2.506628277459239e00]
    b = [-5.447609879822406e01, 1.615858368580409e02, -1.556989798598866e02,
         6.680131188771972e01, -1.328068155288572e01]
    c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e00,
         -2.549732539343734e00, 4.374664141464968e00, 2.938163982698783e00]
    d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e00,
         3.754408661907416e00]
    plow, phigh = 0.02425, 1 - 0.02425
    if p < plow:
        q = math.sqrt(-2 * math.log(p))
        return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1)
    if p > phigh:
        q = math.sqrt(-2 * math.log(1 - p))
        return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1)
    q = p - 0.5
    r = q * q
    return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1)


def bca_cluster_interval(rows: list[dict], clusters: np.ndarray, statistic, B: int, seed: int,
                         alpha: float = 0.05) -> dict:
    """BCa interval with cluster (market) resampling.

    ``rows`` is the market-month aggregation; ``clusters`` gives each row's market id. The
    statistic is recomputed on resampled cluster multiplicities, so within-market dependence
    survives the resampling.
    """
    values = np.array([row["value"] for row in rows], dtype=float)
    weights = np.array([row["weight"] for row in rows], dtype=float)

    theta_hat = statistic(values, weights)

    unique = list(dict.fromkeys(clusters.tolist()))
    rng = np.random.default_rng(seed)
    boot = np.empty(B)
    for b in range(B):
        picked = rng.integers(0, len(unique), size=len(unique))
        counts = np.bincount(picked, minlength=len(unique))
        multiplicity = np.array([counts[unique.index(c)] for c in clusters], dtype=float)
        if multiplicity.sum() == 0:
            boot[b] = theta_hat
            continue
        boot[b] = statistic(values, weights * multiplicity)

    # Bias correction: fraction of bootstrap replicates below the point estimate.
    below = float(np.sum(boot < theta_hat))
    equal = float(np.sum(boot == theta_hat))
    p0 = (below + 0.5 * equal) / B
    p0 = min(max(p0, 1.0 / (2 * B)), 1.0 - 1.0 / (2 * B))
    z0 = _norm_ppf(p0)

    # Jackknife over clusters for acceleration.
    jack = []
    for cluster in unique:
        mask = clusters != cluster
        if mask.sum() == 0:
            continue
        jack.append(statistic(values[mask], weights[mask]))
    jack = np.array(jack)
    if len(jack) > 1:
        mean_jack = jack.mean()
        diffs = mean_jack - jack
        denom = 6.0 * (np.sum(diffs ** 2) ** 1.5)
        a = float(np.sum(diffs ** 3) / denom) if denom else 0.0
    else:
        a = 0.0

    z_alpha = _norm_ppf(alpha / 2)
    z_one_minus = _norm_ppf(1 - alpha / 2)

    def adjust(z: float) -> float:
        denominator = 1 - a * (z0 + z)
        if denominator == 0:
            return 0.5
        return _norm_cdf(z0 + (z0 + z) / denominator)

    lo_p = min(max(adjust(z_alpha), 1e-4), 1 - 1e-4)
    hi_p = min(max(adjust(z_one_minus), 1e-4), 1 - 1e-4)
    lo = float(np.quantile(boot, lo_p, method="linear"))
    hi = float(np.quantile(boot, hi_p, method="linear"))
    lo = min(lo, theta_hat)
    hi = max(hi, theta_hat)
    return {"lo": lo, "hi": hi, "theta": theta_hat, "z0": z0, "acceleration": a, "B": B}


def aggregate_market_months(observations: list[dict], config) -> list[dict]:
    """Collapse to one median per market-month, with the mean static weight and month age."""
    buckets: dict[tuple, list[dict]] = {}
    for obs in observations:
        month = obs["as_of"][:7]
        buckets.setdefault((obs["market"]["market_id"], month), []).append(obs)

    rows = []
    for (market_id, month), members in buckets.items():
        prices = sorted(float(m["normalized"]["usd_per_kg"]) for m in members)
        mid = prices[len(prices) // 2] if len(prices) % 2 else (prices[len(prices) // 2 - 1] + prices[len(prices) // 2]) / 2
        static = float(np.mean([m["weight_static"]["static"] for m in members]))
        rows.append({
            "market_id": market_id,
            "month": month,
            "value": mid,
            "static_weight": static,
            "n": len(members),
            "as_of": max(m["as_of"] for m in members),
        })
    rows.sort(key=lambda r: (r["market_id"], r["month"]))
    return rows


def recency_weight(age_days: float, half_life_days: float) -> float:
    return math.exp(-max(age_days, 0.0) / max(half_life_days, 1e-9))


def estimate(observations: list[dict], config, commodity: str, country: str, as_of: str,
             half_life_days: float | None = None, trace_ref: str | None = None) -> dict:
    commodity_cfg = config.commodities[commodity]
    half_life = float(half_life_days or commodity_cfg.half_life_days)
    lookback = int(config.params["estimator"]["lookback_days"])
    from datetime import date, timedelta

    as_of_date = date.fromisoformat(as_of)
    window_start = (as_of_date - timedelta(days=lookback)).isoformat()

    scope = [
        obs for obs in observations
        if obs["commodity"] == commodity and obs["market"]["country"] == country
        and window_start <= obs["as_of"] <= as_of
    ]
    market_ids = sorted({obs["market"]["market_id"] for obs in scope})
    n_markets = len(market_ids)
    n_obs = len(scope)

    if n_obs == 0 or n_markets < int(config.params["estimator"]["min_markets"]) or n_obs < int(config.params["estimator"]["min_obs"]):
        return {
            "cell": f"{commodity}/{country}",
            "commodity": commodity,
            "country": country,
            "as_of": as_of,
            "status": "insufficient_data",
            "reason": "n_markets_below_min" if n_markets < int(config.params["estimator"]["min_markets"]) else "n_obs_below_min",
            "n_obs": n_obs,
            "n_markets": n_markets,
            "half_life_days": r6(half_life),
            "params_hash": config.params_hash,
        }

    rows = aggregate_market_months(scope, config)
    freshest = max(obs["as_of"] for obs in scope)
    for row in rows:
        age = (as_of_date - date.fromisoformat(row["as_of"])).days
        row["age_days"] = age
        row["weight"] = row["static_weight"] * recency_weight(age, half_life)

    values = np.array([row["value"] for row in rows], dtype=float)
    weights = np.array([row["weight"] for row in rows], dtype=float)
    clusters = np.array([row["market_id"] for row in rows], dtype=object)

    median = weighted_median(values, weights)
    lo = weighted_quantile(values, weights, float(config.params["estimator"]["quantile_lo"]))
    hi = weighted_quantile(values, weights, float(config.params["estimator"]["quantile_hi"]))
    ci = bca_cluster_interval(
        rows, clusters, weighted_median,
        B=int(config.params["estimator"]["bootstrap_B"]),
        seed=int(config.params["estimator"]["seed"]),
    )

    weighted_mean = float(np.sum(values * weights) / np.sum(weights))
    weighted_var = float(np.sum(weights * (values - weighted_mean) ** 2) / np.sum(weights))
    cv = math.sqrt(weighted_var) / weighted_mean if weighted_mean else None

    merged = n_markets < int(config.params["estimator"]["merge_below_markets"])
    snapshot = sha256_tag([[obs["obs_id"], r6(obs["normalized"]["usd_per_kg"])] for obs in sorted(scope, key=lambda o: o["obs_id"])])

    return {
        "cell": f"{commodity}/{country}",
        "commodity": commodity,
        "country": country,
        "channel": "retail",
        "incoterm": "RETAIL_DOMESTIC",
        "as_of": as_of,
        "window": {"from": window_start, "to": as_of, "days": lookback},
        "status": "ok",
        "band": {"lo": r6(lo), "hi": r6(hi), "unit": "USD/kg", "method": "weighted_quantile_10_90"},
        "median": r6(median),
        "ci95": [r6(ci["lo"]), r6(ci["hi"])],
        "stats": {
            "n_obs": n_obs,
            "n_markets": n_markets,
            "n_countries": 1,
            "n_market_months": len(rows),
            "dispersion_cv": r6(cv),
            "merged_market_to_country": merged,
            "bootstrap": {"B": ci["B"], "z0": r6(ci["z0"]), "acceleration": r6(ci["acceleration"])},
        },
        "weights": {
            "half_life_days": r6(half_life),
            "kappa": r6(commodity_cfg.kappa),
            "source_quality": "public_retail_survey=1.0",
            "qty_weight": "identity (source publishes no quantity)",
            "n_obs_weighted": r6(float(weights.sum())),
        },
        "staleness_inputs": {"as_of_freshest": freshest},
        "snapshot_hash": snapshot,
        "params_hash": config.params_hash,
        "normalize_trace_ref": trace_ref,
    }
