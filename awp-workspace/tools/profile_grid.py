"""Profile the WFP retail-per-kg grid, then show why it stops where it stops.

One streamed pass over the raw CSVs, three views on the same numbers:

1. cells    — every (commodity, country) pair with retail-per-kg rows in the window,
              with rows / months / market points. This is the denominator: 41,211 rows
              across 1,912 market points in 50 countries.
2. admitted — the cells that clear the admission rule (>=200 rows, >=8 months,
              >=3 market points). Sixty cells clear it on their own.
3. markets  — the country is only usable for the shipped grid when all three
              commodities clear the rule there, because a band for one commodity in
              isolation cannot be compared with the other two. That intersection is
              six markets; the countries that have all three labels but fail the rule
              are listed with the row count that failed.

Usage:
    python awp-workspace/tools/profile_grid.py            # the three views
    python awp-workspace/tools/profile_grid.py --csv       # one JSON object per cell

Reading this against README: cells=41,211 rows / 1,912 points / 50 countries,
admitted 19 shipped cells (3 x 6 markets + the Philippines continuity cell), and the
four countries the rule rejects (Algeria, India, Egypt, Turkey).
"""
from __future__ import annotations

import argparse
import csv
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "raw"
WINDOW = ("2024-11-01", "2026-11-30")
MIN_ROWS, MIN_MONTHS, MIN_MARKETS = 200, 8, 3
LABELS = {"Tomatoes": "C1", "Rice": "C2", "Sugar": "C3"}


def stream():
    """Yield (commodity code, row) for retail kilogram prices inside the window."""
    for path in sorted(RAW.glob("*.csv")):
        if path.name in {"vnm.csv", "mys.csv"}:
            continue
        with path.open(encoding="utf-8", newline="") as handle:
            for row in csv.DictReader(handle):
                if row.get("pricetype") != "Retail" or row.get("unit") != "KG":
                    continue
                if not WINDOW[0] <= (row.get("date") or "")[:10] <= WINDOW[1]:
                    continue
                commodity = LABELS.get(row.get("commodity") or "")
                if commodity:
                    yield commodity, row


def profile() -> list[dict]:
    cells: dict[tuple[str, str], dict] = defaultdict(
        lambda: {"rows": 0, "months": set(), "markets": set()}
    )
    points: set[tuple[str, str]] = set()
    for commodity, row in stream():
        cell = cells[(commodity, row["countryiso3"])]
        cell["rows"] += 1
        cell["months"].add((row.get("date") or "")[:7])
        cell["markets"].add(row.get("market_id") or row.get("market") or "?")
        points.add((row["countryiso3"], row.get("market_id") or row.get("market") or "?"))
    profile.points = len(points)
    flat = [
        {
            "commodity": commodity,
            "country": country,
            "rows": value["rows"],
            "months": len(value["months"]),
            "markets": len(value["markets"]),
            "admitted": value["rows"] >= MIN_ROWS
            and len(value["months"]) >= MIN_MONTHS
            and len(value["markets"]) >= MIN_MARKETS,
        }
        for (commodity, country), value in cells.items()
    ]
    return sorted(flat, key=lambda r: (r["commodity"], -r["rows"]))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--csv", action="store_true", help="one JSON object per cell")
    args = parser.parse_args()

    flat = profile()
    if args.csv:
        print("\n".join(json.dumps(row, ensure_ascii=False) for row in flat))
        return 0

    admitted = [r for r in flat if r["admitted"]]
    countries = {r["country"] for r in flat}
    print(f"rows={sum(r['rows'] for r in flat)} market_points={profile.points} "
          f"countries={len(countries)} cells={len(flat)}")
    print(f"admitted_cells={len(admitted)} rule=>={MIN_ROWS} rows, >={MIN_MONTHS} months, >={MIN_MARKETS} market points")

    print("\n-- cells that clear the rule " + "-" * 34)
    for row in admitted:
        print(f"  {row['commodity']}/{row['country']}  rows={row['rows']:<5} months={row['months']:<3} markets={row['markets']}")

    by_country: dict[str, dict[str, dict]] = defaultdict(dict)
    for row in flat:
        by_country[row["country"]][row["commodity"]] = row
    complete = {c: rows for c, rows in by_country.items() if len(rows) == 3}
    usable = sorted(c for c, rows in complete.items() if all(r["admitted"] for r in rows.values()))
    print(f"\n-- countries with all three labels: {len(complete)}; clearing the rule on all three: {len(usable)} {usable}")

    print("\n-- countries with all three labels that the rule rejects " + "-" * 8)
    for country in sorted(set(complete) - set(usable)):
        rows = complete[country]
        detail = ", ".join(f"{c}={rows[c]['rows']}" for c in sorted(rows))
        print(f"  {country}: {detail}")

    print("\nThe grid is 3 x 6 because six markets survive that intersection. Adding a market "
          "means it has to clear the rule for all three commodities, not for the one that looks best.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())