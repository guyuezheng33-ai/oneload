"""Guard on the provider-transfer test.

The claim is narrow and has to stay narrow: the same estimator, run unchanged on a different
institution's daily data in a country the desk does not ship, keeps day-ahead coverage near the
level the WFP cells reach. These assertions pin that the parameters really were unchanged, that the
sample is not a handful of days, and that the unreachable source is recorded as unreachable rather
than quietly omitted.
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "artifacts" / "provider_generalization.json"


def _report() -> dict:
    return json.loads(REPORT.read_text(encoding="utf-8"))


def test_transfer_keeps_the_production_parameters():
    params = _report()["params_transferred"]
    assert params["half_life_days"] == 30.0
    assert params["kappa"] == 0.5
    assert params["quantiles"] == [0.10, 0.90]


def test_transfer_sample_is_not_a_handful_of_days():
    report = _report()
    assert report["days_evaluated"] >= 200, report["days_evaluated"]
    assert report["n_test_premise_days"] >= 100_000
    assert report["premises"] >= 500


def test_transfer_coverage_is_plausible_but_not_perfect():
    coverage = _report()["day_ahead_coverage"]
    assert 0.60 <= coverage <= 0.92, coverage


def test_latest_band_is_ordered_and_in_usd():
    band = _report()["latest_band_usd_per_kg"]
    assert band["lo"] < band["median"] < band["hi"]
    assert 0.2 <= band["median"] <= 6.0


def test_the_source_that_could_not_be_reached_is_declared():
    indonesia = _report()["indonesia"]
    assert indonesia["status"] == "unreachable"
    assert "not estimated" in indonesia["detail"]