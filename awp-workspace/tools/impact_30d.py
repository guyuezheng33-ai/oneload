"""How often a 30-day price move is larger than the band we publish.

The desk quotes a range and says it is a reference for what the crop sold for. The obvious
objection is: "then why not just quote a number?" This script answers it with the repository's own
data: build each cell's monthly median series from `data/normalized.jsonl`, take every consecutive
30-day move, and compare it with half the width of the band that cell publishes. A range that is
wrong one month in four is not a decoration; it is the thing that keeps a buyer from signing a
number that has already expired.

Run from awp-workspace/quote_desk_v2:
    python ../tools/impact_30d.py            # human-readable
    python ../tools/impact_30d.py --json     # same numbers, for the artifacts folder

Only cells the engine publishes are counted (artifacts/bands.json), so the denominator is the
product, not the whole survey.
"""
from __future__ import annotations

import argparse
import itertools
import json
import statistics
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
QD = HERE.parent / "quote_desk_v2"
NORMALIZED = QD / "data" / "normalized.jsonl"
BANDS = QD / "artifacts" / "bands.json"


def monthly_medians() -> dict[str, dict[str, float]]:
    """cell -> {"YYYY-MM": median USD/kg}, straight from the rows the bands were fitted on."""
    buckets: dict[str, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))
    with NORMALIZED.open("r", encoding="utf-8") as handle:
        for line in handle:
            row = json.loads(line)
            value = (row.get("normalized") or {}).get("usd_per_kg")
            if not value or value <= 0:
                continue
            cell = f"{row['commodity']}/{row['market']['country']}"
            month = str(row["as_of"])[:7]
            buckets[cell][month].append(float(value))
    return {cell: {month: statistics.median(values) for month, values in months.items()}
            for cell, months in buckets.items()}


def months_between(left: str, right: str) -> int:
    ly, lm = (int(part) for part in left.split("-"))
    ry, rm = (int(part) for part in right.split("-"))
    return (ry - ly) * 12 + (rm - lm)


def analyse() -> dict:
    bands = json.loads(BANDS.read_text(encoding="utf-8"))
    series = monthly_medians()
    cells = []
    moves: list[float] = []
    over_half_band = 0
    counted = 0
    for cell, band in sorted(bands.items()):
        monthly = series.get(cell) or {}
        months = sorted(monthly)
        if len(months) < 6:
            continue
        half_width = (band["band"]["hi"] - band["band"]["lo"]) / 2
        half_width_pct = half_width / band["median"]
        cell_moves = []
        for earlier, later in itertools.pairwise(months):
            if months_between(earlier, later) != 1:
                continue
            change = monthly[later] / monthly[earlier] - 1
            cell_moves.append(change)
            moves.append(change)
            counted += 1
            if abs(change) > half_width_pct:
                over_half_band += 1
        if cell_moves:
            cells.append({
                "cell": cell,
                "months": len(months),
                "moves": len(cell_moves),
                "median_abs_move_pct": round(100 * statistics.median(abs(m) for m in cell_moves), 1),
                "p90_abs_move_pct": round(100 * sorted(abs(m) for m in cell_moves)[
                    max(0, int(0.9 * len(cell_moves)) - 1)], 1),
                "half_band_pct": round(100 * half_width_pct, 1),
                "share_over_half_band_pct": round(100 * sum(
                    1 for m in cell_moves if abs(m) > half_width_pct) / len(cell_moves), 1),
            })
    abs_moves = sorted(abs(m) for m in moves)
    return {
        "method": "monthly median USD/kg per published cell; consecutive calendar-month moves; "
                  "compared with half the width of the band that cell publishes",
        "cells": len(cells),
        "moves": counted,
        "median_abs_move_pct": round(100 * statistics.median(abs_moves), 1) if abs_moves else None,
        "p75_abs_move_pct": round(100 * abs_moves[int(0.75 * len(abs_moves))], 1) if abs_moves else None,
        "p90_abs_move_pct": round(100 * abs_moves[int(0.90 * len(abs_moves))], 1) if abs_moves else None,
        "share_over_half_band_pct": round(100 * over_half_band / counted, 1) if counted else None,
        "per_cell": cells,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true", help="print the numbers as JSON")
    parser.add_argument("--out", help="also write the JSON here")
    args = parser.parse_args()
    result = analyse()
    if args.out:
        Path(args.out).write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    if args.json:
        print(json.dumps(result, indent=2))
        return
    print(f"cells: {result['cells']}  consecutive 30-day moves: {result['moves']}")
    print(f"median |move|: {result['median_abs_move_pct']}%   p75: {result['p75_abs_move_pct']}%"
          f"   p90: {result['p90_abs_move_pct']}%")
    print(f"moves larger than half the published band width: {result['share_over_half_band_pct']}%")
    print()
    print(f"{'cell':10} {'months':>6} {'moves':>5} {'med|move|':>9} {'p90':>6} {'half-band':>9} {'>half':>6}")
    for row in result["per_cell"]:
        print(f"{row['cell']:10} {row['months']:>6} {row['moves']:>5} {row['median_abs_move_pct']:>8}%"
              f" {row['p90_abs_move_pct']:>5}% {row['half_band_pct']:>8}% {row['share_over_half_band_pct']:>5}%")


if __name__ == "__main__":
    main()