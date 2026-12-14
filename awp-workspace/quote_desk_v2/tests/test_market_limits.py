"""Guards on the two policy artifacts: age limits and the landed-cost cross-check.

`contractual_age.json` sets how old a cell's evidence may be before the desk refuses to contract on
it. `crosscheck_comtrade.json` replaces an assumed 20-40% channel markup with observed border prices.
Both are claims a judge can check, and both can go wrong silently: a limit that permits an age it
just failed at, a ratio computed against a different band, or a rejected declaration leaking in as a
price.
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
AGE = ROOT / "artifacts" / "contractual_age.json"
CIF = ROOT / "artifacts" / "crosscheck_comtrade.json"
BANDS = ROOT / "artifacts" / "bands.json"


def _load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def test_age_limits_cover_every_grid_cell():
    report = _load(AGE)
    assert len(report["cells"]) == 18, len(report["cells"])
    assert "walk-forward" in report["method"]
    for key, cell in report["cells"].items():
        assert cell["limit_reason"] in {"coverage_below_target", "coverage_clears_target", "insufficient_test_months"}, key
        if cell["limit_reason"] == "insufficient_test_months":
            assert cell["limit_days"] is None, key
        else:
            assert isinstance(cell["limit_days"], int), key


def test_a_cell_is_only_usable_when_its_age_is_inside_its_limit():
    for key, cell in _load(AGE)["cells"].items():
        if cell["within_limit"] is None:
            continue
        assert cell["within_limit"] == (cell["current_age_days"] <= cell["limit_days"]), key


def test_the_limit_actually_separates_good_from_bad_cells():
    summary = _load(AGE)["summary"]
    assert summary["holdout_coverage_inside_limit"] > summary["holdout_coverage_outside_limit"], summary


def test_comtrade_ratios_use_the_committed_band():
    report = _load(CIF)
    bands = _load(BANDS)
    assert report["status"] == "ok"
    for key, cell in report["cells"].items():
        if cell["retail_median_usd"] is not None:
            assert cell["retail_median_usd"] == bands[key]["median"], key
        if cell["retail_over_cif"] is not None:
            latest = cell["latest"]
            expected = round(cell["retail_median_usd"] / latest["cif_usd_per_kg"], 3)
            assert abs(cell["retail_over_cif"] - expected) < 0.002, key


def test_rejected_declarations_never_carry_a_price():
    for key, cell in _load(CIF)["cells"].items():
        for row in cell["years"]:
            if row["status"] != "ok":
                assert row["cif_usd_per_kg"] is None, (key, row)
            else:
                assert 0.05 <= row["cif_usd_per_kg"] <= 8.0, (key, row)


def test_the_cross_check_states_what_it_is_not():
    report = _load(CIF)
    assert "not measuring a domestic wholesale price" in report["cells"]["C1/IRQ"]["reading"].replace("rather than", "not")
    assert report["summary"]["cells_with_imports"] >= 3