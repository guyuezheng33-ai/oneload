"""Re-estimate the Philippine tomato seasonal index from DA weekly NCR averages.

The band's month-11 index (1.19) came from two years of month-11 medians in the WFP survey. This
tool estimates the same quantity from a second publisher - DA Bantay Presyo's weekly NCR retail
average - with a model that tolerates uneven weekly coverage:

    log(PHP per kg) ~ year fixed effects + month fixed effects

Year effects absorb the level shift between years, so a month that is covered in only one year
still contributes its relative position rather than its absolute level. The month effects are
reported as indices normalised to a geometric mean of 1.0, which makes them directly comparable
with the engine's `season` block.

Coverage limit: 95 of the 165 published weekly PDFs are image-only scans (no text layer), so this
reads the 70 that carry a text layer, 2024-01 to 2026-12. The output records that coverage so a
reader can see what the index rests on.
"""
from __future__ import annotations

import argparse
import json
import math
from collections import Counter
from pathlib import Path

import numpy as np

ARTIFACTS = Path(__file__).resolve().parent.parent / "artifacts"
SOURCE = ARTIFACTS / "da_ph_weekly.json"
OUTPUT = ARTIFACTS / "season_ph.json"

MONTH_NAMES = [
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
]


def load_weeks(path: Path = SOURCE) -> list[dict]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    rows = [r for r in raw["rows"] if r.get("php_per_kg")]
    rows.sort(key=lambda r: r["week_end"])
    return rows


def fit(rows: list[dict], base_year: int | None = None) -> dict:
    """Least squares on log price with year and month dummies."""
    years = sorted({int(r["week_end"][:4]) for r in rows})
    # A year with a single week would take its own effect and distort the month effects; fold the
    # sparsest year into the reference group instead of inventing a level for it.
    counts = Counter(int(r["week_end"][:4]) for r in rows)
    keep_years = [y for y in years if counts[y] >= 3]
    if base_year is None or base_year not in keep_years:
        base_year = keep_years[0]
    kept = [r for r in rows if int(r["week_end"][:4]) in keep_years]

    columns = [np.ones(len(kept))]
    names = ["intercept"]
    for y in keep_years:
        if y == base_year:
            continue
        columns.append(np.array([1.0 if int(r["week_end"][:4]) == y else 0.0 for r in kept]))
        names.append(f"year_{y}")
    for m in range(2, 13):
        columns.append(np.array([1.0 if int(r["week_end"][5:7]) == m else 0.0 for r in kept]))
        names.append(f"month_{m}")

    design = np.column_stack(columns)
    y = np.array([math.log(r["php_per_kg"]) for r in kept])
    beta, *_ = np.linalg.lstsq(design, y, rcond=None)
    fitted = design @ beta
    resid = y - fitted
    ss_tot = float(((y - y.mean()) ** 2).sum())
    r2 = 1.0 - float((resid ** 2).sum()) / ss_tot if ss_tot else 0.0

    coef = dict(zip(names, (float(b) for b in beta), strict=False))
    coef["month_1"] = 0.0  # reference month
    logs = [coef[f"month_{m}"] for m in range(1, 13)]
    geo = math.exp(sum(logs) / 12.0)
    indices = {MONTH_NAMES[m - 1]: round(math.exp(logs[m - 1]) / geo, 3) for m in range(1, 13)}

    nov, dec = indices["november"], indices["december"]
    return {
        "model": "log(PHP per kg) ~ year fixed effects + month fixed effects, monthly OLS",
        "source": "DA Bantay Presyo, Weekly Average Prices, NCR retail tomato",
        "source_artifact": "artifacts/da_ph_weekly.json",
        "weeks_used": len(kept),
        "years": keep_years,
        "reference_year": base_year,
        "weeks_by_month": dict(sorted(Counter(r["week_end"][5:7] for r in kept).items())),
        "indices": indices,
        "november": nov,
        "december": dec,
        "phase_factor_december_over_november": round(dec / nov, 3),
        "r2": round(r2, 3),
        "coverage_caveat": (
            "95 of the 165 published weekly PDFs are image-only scans with no text layer and are "
            "excluded. The index therefore rests on 70 weeks that cluster in 2024 and 2026; 2025 is "
            "thin. Read it as an independent second estimate, not as a three-year census."
        ),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--print", action="store_true", help="print the index table")
    args = parser.parse_args()
    report = fit(load_weeks())
    OUTPUT.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    if args.print:
        for name, value in report["indices"].items():
            print(f"{name:10s} {value:5.2f}")
        print("weeks", report["weeks_used"], "r2", report["r2"],
              "dec/nov", report["phase_factor_december_over_november"])
    else:
        print(f"wrote {OUTPUT.name}: {report['weeks_used']} weeks, r2 {report['r2']}, "
              f"dec/nov {report['phase_factor_december_over_november']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())