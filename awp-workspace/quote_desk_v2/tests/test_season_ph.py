"""The seasonal index must be a normalised, reproducible quantity."""
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from tools.season_ph import fit, load_weeks


def test_index_is_normalised_and_covers_every_month():
    report = fit(load_weeks())
    indices = report["indices"]
    assert len(indices) == 12
    geo = math.exp(sum(math.log(v) for v in indices.values()) / 12)
    assert abs(geo - 1.0) < 0.01


def test_december_sits_below_november():
    report = fit(load_weeks())
    assert report["december"] < report["november"]
    assert report["phase_factor_december_over_november"] < 1.0


def test_model_explains_most_of_the_variation():
    report = fit(load_weeks())
    assert report["r2"] > 0.5
    assert report["weeks_used"] >= 60
