"""Engine tests: the invariants that would silently break a receipt if they regressed."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from qd import band as band_mod
from qd.canon import canonicalize, r6
from qd.config import ROOT, Config
from qd.receipt import build, verify
from qd.staleness import classify, inflate_band, width_inflation
from qd.verdict import judge

# The public clone ships the public halves of the four origin keys, never the private ones.
# Two tests really do sign a receipt, so they can only run where the keys live.
HAS_KEYS = (Path(__file__).resolve().parents[2] / "awp" / "sites" / "a" / "keys" / "private.pem").exists()


@pytest.fixture(scope="module")
def config() -> Config:
    return Config.load()


def test_canonical_numbers_have_no_exponent():
    assert canonicalize({"b": 0.1 + 0.2, "a": 1.0}) == '{"a":1,"b":0.3}'
    assert canonicalize([1.25, 0.5]) == "[1.25,0.5]"
    assert r6(1.23456789) == 1.234568


def test_weighted_quantile_matches_hand_computation():
    values = np.array([1.0, 2.0, 3.0, 4.0])
    weights = np.array([1.0, 1.0, 1.0, 1.0])
    assert band_mod.weighted_quantile(values, weights, 0.5) == 2.0
    assert band_mod.weighted_quantile(values, weights, 0.1) == 1.0
    assert band_mod.weighted_quantile(values, weights, 0.9) == 4.0
    # One dominant observation must move the median to itself, not to the arithmetic middle.
    skewed = np.array([1.0, 2.0, 100.0])
    assert band_mod.weighted_quantile(skewed, np.array([1.0, 1.0, 5.0]), 0.5) == 100.0


def test_cluster_bootstrap_is_deterministic_and_contains_median():
    rng = np.random.default_rng(7)
    rows = [{"value": float(v), "weight": 1.0} for v in rng.normal(10, 1, 40)]
    clusters = np.array([f"m{i % 8}" for i in range(40)], dtype=object)
    first = band_mod.bca_cluster_interval(rows, clusters, band_mod.weighted_median, B=300, seed=20270111)
    second = band_mod.bca_cluster_interval(rows, clusters, band_mod.weighted_median, B=300, seed=20270111)
    assert first == second
    assert first["lo"] <= first["theta"] <= first["hi"]


def test_tier_boundaries_are_exact(config):
    tiers = config.params["staleness"]["tiers"]
    assert classify(15, tiers) == "fresh"
    assert classify(16, tiers) == "aging"
    assert classify(45, tiers) == "aging"
    assert classify(46, tiers) == "stale"
    assert classify(90, tiers) == "stale"
    assert classify(91, tiers) == "expired"


def test_inflation_never_produces_a_negative_bound():
    lo, hi = inflate_band(0.27, 0.46, 0.34, 3.0)
    assert lo > 0
    assert lo < 0.34 < hi
    assert width_inflation(68, 30, 0.5) == pytest.approx(1 + 0.5 * 68 / 30)


def _band_doc(config: Config, freshest: str = "2026-11-01", markets: int = 40) -> dict:
    return {
        "cell": "C1/SYR",
        "commodity": "C1",
        "country": "SYR",
        "channel": "retail",
        "incoterm": "RETAIL_DOMESTIC",
        "as_of": freshest,
        "window": {"from": "2025-11-22", "to": freshest, "days": 365},
        "status": "ok",
        "band": {"lo": 0.30, "hi": 0.46, "unit": "USD/kg", "method": "weighted_quantile_10_90"},
        "median": 0.38,
        "ci95": [0.34, 0.42],
        "stats": {"n_obs": 600, "n_markets": markets, "n_countries": 1, "dispersion_cv": 0.2},
        "weights": {"half_life_days": 30, "kappa": 0.5},
        "staleness_inputs": {"as_of_freshest": freshest},
        "snapshot_hash": "sha256:test",
        "params_hash": config.params_hash,
    }


def _quote(price: float, quote_date: str, commodity: str = "C1") -> dict:
    return {
        "quote_id": "q_test",
        "commodity": commodity,
        "grade": "RTL-A",
        "price": {"value": price, "unit": "USD/kg", "incoterm": "RETAIL_DOMESTIC"},
        "qty": {"value": 20, "unit": "t"},
        "destination": {"country": "SYR", "port": "LATTAKIA"},
        "quote_date": quote_date,
        "supplier": {"id_hash": "sha256:x", "origin": "https://example.test"},
    }


def test_verdict_four_states(config):
    band_doc = _band_doc(config)
    within = judge(_quote(0.38, "2026-11-05"), band_doc, config, [], 0.0)
    above = judge(_quote(0.60, "2026-11-05"), band_doc, config, [], 0.0)
    below = judge(_quote(0.20, "2026-11-05"), band_doc, config, [], 0.0)
    expired = judge(_quote(0.38, "2027-03-15"), band_doc, config, [], 0.0)

    assert within["verdict"] == "within"
    assert above["verdict"] == "above"
    assert above["detail"]["premium_pct"] > 0
    assert below["verdict"] == "below"
    assert expired["verdict"] == "insufficient_data"
    assert expired["reason_code"] == "staleness_expired"
    assert expired["band"] is None


def test_insufficient_markets_refuses_to_produce_a_band(config):
    thin = _band_doc(config, markets=2)
    result = judge(_quote(0.38, "2026-11-05"), thin, config, [], 0.0)
    assert result["verdict"] == "insufficient_data"
    assert "n_markets" in " ".join(result["verdict_reason"])


def test_normalize_fail_rate_blocks_a_verdict(config):
    band_doc = _band_doc(config)
    result = judge(_quote(0.38, "2026-11-05"), band_doc, config, [], 0.45)
    assert result["verdict"] == "insufficient_data"
    assert result["reason_code"] == "normalize_fail_rate_over_30pct"


def test_below_carries_observation_clues(config):
    band_doc = _band_doc(config)
    observations = [
        {"obs_id": f"obs_{i}", "commodity": "C1", "grade": "RTL-A",
         "market": {"country": "SYR", "market_id": f"wfp:SYR:{i}", "channel": "retail"},
         "normalized": {"usd_per_kg": price}, "as_of": "2026-10-15",
         "source": {"type": "public_retail_survey"}}
        for i, price in enumerate([0.21, 0.29, 0.35, 0.44])
    ]
    result = judge(_quote(0.20, "2026-11-05"), band_doc, config, observations, 0.0)
    assert result["verdict"] == "below"
    clues = result["detail"]["lowest_observations"]
    assert len(clues) == 3
    assert clues[0]["usd_per_kg"] == 0.21


@pytest.mark.skipif(not HAS_KEYS, reason="signing keys are not in a public clone")
def test_receipt_is_byte_identical_and_verifiable(config):
    band_doc = _band_doc(config)
    quote = _quote(0.38, "2026-11-05")
    judged = judge(quote, band_doc, config, [], 0.0)
    first = build(quote, judged, band_doc, config)
    second = build(quote, judged, band_doc, config)
    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)
    assert verify(first)
    tampered = json.loads(json.dumps(first))
    tampered["verdict"] = "above"
    assert not verify(tampered)


@pytest.mark.skipif(not (ROOT / "data" / "snapshots" / "C1_SYR.json").exists(), reason="run the pipeline first")
def test_offline_recompute_from_snapshot(config):
    snapshot = json.loads((ROOT / "data" / "snapshots" / "C1_SYR.json").read_text(encoding="utf-8"))
    published = json.loads((ROOT / "artifacts" / "bands.json").read_text(encoding="utf-8"))["C1/SYR"]
    rebuilt = band_mod.estimate(snapshot["observations"], config, "C1", "SYR", snapshot["as_of"])
    assert rebuilt["band"] == published["band"]
    assert rebuilt["median"] == published["median"]
    assert rebuilt["snapshot_hash"] == published["snapshot_hash"]



# --- HTTP surface -------------------------------------------------------------------------
def _serve_in_thread():
    import threading
    from http.server import ThreadingHTTPServer

    from qd.serve import Desk, make_handler

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(Desk()))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


@pytest.mark.skipif(not HAS_KEYS, reason="signing keys are not in a public clone")
@pytest.mark.skipif(not (ROOT / "data" / "snapshots" / "C1_SYR.json").exists(), reason="run the pipeline first")
def test_http_band_and_quote_match_the_cli():
    import urllib.request

    httpd = _serve_in_thread()
    base = f"http://127.0.0.1:{httpd.server_address[1]}"
    try:
        with urllib.request.urlopen(f"{base}/v1/band?commodity=C1&country=SYR&as_of=2026-11-22") as resp:
            served = json.loads(resp.read())
        published = json.loads((ROOT / "artifacts" / "bands.json").read_text(encoding="utf-8"))["C1/SYR"]
        assert served["band"] == published["band"]
        assert served["snapshot_hash"] == published["snapshot_hash"]

        quote = _quote(0.38, "2026-11-05")
        body = json.dumps(quote).encode("utf-8")
        request = urllib.request.Request(f"{base}/v1/quote", data=body,
                                         headers={"content-type": "application/json"}, method="POST")
        with urllib.request.urlopen(request) as resp:
            doc = json.loads(resp.read())
        assert verify(doc)
        with urllib.request.urlopen(f"{base}/v1/receipt/{doc['receipt_id']}") as resp:
            assert json.loads(resp.read())["receipt_id"] == doc["receipt_id"]
    finally:
        httpd.shutdown()
