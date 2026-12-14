"""How old may a cell's evidence be before the desk should refuse to contract on it?

The desk already widens a band as its evidence ages and marks stale cells `contractual_use: false`.
That tier boundary was a fixed prior. This script derives a per-cell limit from the walk-forward
record already on disk instead: for each cell, group the historical test months by how old the
freshest observation was at the time, and find the oldest bucket whose coverage still clears 75%.

Two things are deliberately not done: the limit is not tuned on the 90-day holdout (that would
re-introduce the fitting the holdout exists to rule out), and nothing is written back into the band
or the verdicts. The limit is published policy for a human, and the holdout is then used only to
check whether it discriminates.
"""
from __future__ import annotations

import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from qd.staleness import inflate_band, width_inflation  # noqa: E402

AS_OF = date(2026, 11, 22)
BUCKETS = ((0, 30), (31, 60), (61, 90), (91, 120), (121, 9999))
MIN_N = 20
TARGET = 0.75


def _inflate(lo: float, hi: float, median: float, factor: float) -> tuple[float, float]:
    """The engine's own inflation, not a copy of it."""
    return inflate_band(lo, hi, median, factor)


def run() -> dict:
    backtest = json.loads((ROOT / "data" / "backtest.json").read_text(encoding="utf-8"))
    observations = [
        json.loads(line) for line in (ROOT / "data" / "observations.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    holdout = json.loads((ROOT / "artifacts" / "holdout_3m.json").read_text(encoding="utf-8"))

    freshest: dict[str, str] = {}
    for obs in observations:
        key = f"{obs['commodity']}/{obs['market']['country']}"
        if key not in freshest or obs["as_of"] > freshest[key]:
            freshest[key] = obs["as_of"]

    cells = {}
    for commodity, body in backtest["commodities"].items():
        half_life = float(body["selected"]["half_life_days"])
        kappa = float(body["selected"]["kappa"])
        for country, months in body["countries"].items():
            key = f"{commodity}/{country}"
            buckets: dict[str, list[int]] = {f"{lo}-{hi}": [0, 0] for lo, hi in BUCKETS}
            for cell in months:
                band = cell["bands"].get(str(int(half_life))) or cell["bands"].get(str(half_life))
                if not band:
                    continue
                factor = width_inflation(int(cell["age"]), half_life, kappa)
                lo, hi = _inflate(band["lo"], band["hi"], band["median"], factor)
                name = next(f"{a}-{b}" for a, b in BUCKETS if a <= int(cell["age"]) <= b)
                for value in cell["test"]:
                    buckets[name][1] += 1
                    buckets[name][0] += int(lo <= value <= hi)

            limit = None
            reason = "insufficient_test_months"
            for name, (covered, total) in buckets.items():
                if total < MIN_N:
                    continue
                if covered / total < TARGET:
                    limit = 0 if limit is None else limit
                    reason = "coverage_below_target"
                    break  # buckets are ascending: the first failure ends the usable window
                limit = int(name.split("-")[1])
                reason = "coverage_clears_target"
            limit_value = limit
            current_age = None
            if key in freshest:
                current_age = (AS_OF - date.fromisoformat(freshest[key])).days
            within = None
            if limit_value is not None and current_age is not None:
                within = current_age <= limit_value
            cells[key] = {
                "half_life_days": half_life,
                "kappa": kappa,
                "age_buckets": {
                    name: {"covered": c, "n": t, "rate": round(c / t, 4) if t else None}
                    for name, (c, t) in buckets.items()
                },
                "limit_days": limit_value,
                "limit_reason": reason,
                "current_age_days": current_age,
                "within_limit": within,
                "holdout_coverage_raw": holdout["cells"].get(key, {}).get("coverage_raw"),
            }

    inside = [c["holdout_coverage_raw"] for c in cells.values() if c["within_limit"] and c["holdout_coverage_raw"] is not None]
    outside = [c["holdout_coverage_raw"] for c in cells.values() if c["within_limit"] is False and c["holdout_coverage_raw"] is not None]
    mean = lambda xs: round(sum(xs) / len(xs), 4) if xs else None  # noqa: E731
    return {
        "method": (
            "per cell: walk-forward test months grouped by age of the freshest observation at test time; "
            f"limit = oldest bucket whose coverage clears {TARGET} with n >= {MIN_N}; "
            "the 90-day holdout is used only afterwards, to test whether the limit discriminates"
        ),
        "as_of": AS_OF.isoformat(),
        "cells": cells,
        "summary": {
            "cells_total": len(cells),
            "cells_within_limit": sum(1 for c in cells.values() if c["within_limit"] is True),
            "cells_without_a_limit": sum(1 for c in cells.values() if c["limit_days"] is None),
            "limit_min_days": min((c["limit_days"] for c in cells.values() if c["limit_days"] is not None), default=None),
            "limit_median_days": sorted(c["limit_days"] for c in cells.values() if c["limit_days"] is not None)[
                len([c for c in cells.values() if c["limit_days"] is not None]) // 2
            ] if any(c["limit_days"] is not None for c in cells.values()) else None,
            "holdout_coverage_inside_limit": mean(inside),
            "holdout_coverage_outside_limit": mean(outside),
        },
    }


def main() -> int:
    report = run()
    out = ROOT / "artifacts" / "contractual_age.json"
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    for key, cell in report["cells"].items():
        print(f"{key:9} limit {cell['limit_days']:>4}d  age {cell['current_age_days']:>4}  ok={cell['within_limit']}"
              f"  holdout={cell['holdout_coverage_raw']}")
    print(json.dumps(report["summary"], ensure_ascii=False))
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())