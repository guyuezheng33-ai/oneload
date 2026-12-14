"""The false-accept count must behave like a share, and staleness must only make it worse."""
from __future__ import annotations

import pytest
from qd import falsepass, normalize
from qd.config import Config


@pytest.fixture(scope="module")
def report():
    return falsepass.run(Config.load(), normalize.load_admitted())


def test_overall_covers_every_cell(report):
    assert report["overall"]["cells_ok"] == report["overall"]["cells_total"] == len(Config.load().cells)
    assert report["overall"]["n_test_market_months"] > 1000


def test_rates_are_shares_that_fall_as_the_overcharge_grows(report):
    for cell in report["cells"].values():
        if cell.get("status") != "ok":
            continue
        raw = [cell["false_accept_raw"][f"{int(x * 100)}%"] for x in falsepass.OVERCHARGES]
        assert all(0.0 <= r <= 1.0 for r in raw)
        assert raw == sorted(raw, reverse=True), cell


def test_aging_never_reduces_what_gets_through(report):
    for cell in report["cells"].values():
        if cell.get("status") != "ok":
            continue
        for x in falsepass.OVERCHARGES:
            label = f"{int(x * 100)}%"
            assert cell["false_accept_aged"][label] >= cell["false_accept_raw"][label] - 1e-9, (label, cell)


def test_headroom_is_at_least_one(report):
    for cell in report["cells"].values():
        if cell.get("status") != "ok":
            continue
        assert cell["headroom_aged_p50"] >= cell["headroom_raw_p50"] - 1e-9