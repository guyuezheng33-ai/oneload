"""Landed-cost cross-check: what did imported tomatoes actually cost at the border?

The desk compares a landed figure to a retail band, and until now explained the gap with an
assumed 20-40% channel margin. That assumption can be replaced by an observation: UN Comtrade
reports import value and net weight for HS 0702 (tomatoes, fresh or chilled), and value/weight is
a CIF unit value — the price at the border, before duty, inland freight and retail margin.

What this is not: it is not a wholesale price inside the country, it says nothing about domestic
production that never crosses a border, and it carries a customs-declaration lag. It is used only
to bound the retail-minus-landed gap with something measured, and the output records how much of
each market it actually covers.
"""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXT = ROOT / "data" / "ext" / "comtrade"
API = "https://comtradeapi.un.org/public/v1/preview/C/A/HS"
REPORTERS = {"PHL": 608, "SYR": 760, "IRQ": 368, "LBY": 434, "ETH": 231, "MWI": 454, "TJK": 762}
YEARS = (2021, 2022, 2023, 2024)
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36"}


def _fetch(url: str, attempts: int = 4) -> dict:
    wait = 2.0
    for attempt in range(attempts):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            if exc.code != 429 or attempt == attempts - 1:
                raise
            time.sleep(wait)
            wait *= 2
    raise RuntimeError("unreachable")


def _year(country: str, reporter: int, year: int) -> dict:
    """One row per year: partnerCode=0 asks for the World total, so nothing is double counted."""
    path = EXT / f"{country}_{year}_world.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    url = f"{API}?reporterCode={reporter}&period={year}&cmdCode=0702&flowCode=M&partnerCode=0"
    body = _fetch(url)
    path.write_text(json.dumps(body, ensure_ascii=False), encoding="utf-8")
    time.sleep(1.2)
    return body


def _plausible(cif: float, weight: float) -> str | None:
    """Reject declarations that cannot be tomatoes, instead of reporting them as a price."""
    if weight < 1000:
        return "net weight below 1 t: a declaration, not a market"
    if not 0.05 <= cif <= 8.0:
        return "outside 0.05-8 USD/kg: not a tomato price"
    return None


def run() -> dict:
    EXT.mkdir(parents=True, exist_ok=True)
    bands = json.loads((ROOT / "artifacts" / "bands.json").read_text(encoding="utf-8"))
    cells = {}
    for country, reporter in REPORTERS.items():
        rows = []
        for year in YEARS:
            try:
                body = _year(country, reporter, year)
            except Exception as exc:  # a source hiccup must not fake a number
                rows.append({"year": year, "status": f"error: {type(exc).__name__}"})
                continue
            records = body.get("data") or []
            value = sum(float(r.get("primaryValue") or 0) for r in records)
            weight = sum(float(r.get("netWgt") or 0) for r in records)
            cif = value / weight if weight > 0 else None
            reject = _plausible(cif, weight) if cif else "no weight reported"
            rows.append({
                "year": year,
                "status": "ok" if not reject else f"rejected: {reject}",
                "records": len(records),
                "import_value_usd": round(value, 2),
                "net_weight_kg": round(weight, 2),
                "cif_usd_per_kg": round(cif, 4) if cif and not reject else None,
            })
        usable = [r for r in rows if r.get("cif_usd_per_kg")]
        latest = usable[-1] if usable else None
        key = f"C1/{country}"
        band = bands.get(key, {})
        retail = band.get("median")
        cells[key] = {
            "reporter_code": reporter,
            "years": rows,
            "latest": latest,
            "retail_median_usd": retail,
            "retail_over_cif": round(retail / latest["cif_usd_per_kg"], 3) if latest and retail else None,
            "reading": (
                "retail survey median divided by the border CIF unit value: duty, inland freight, "
                "wholesale and retail margin combined. Imported share of consumption is unknown, so "
                "this bounds the channel gap rather than measuring a domestic wholesale price."
            ),
        }
    usable = [c for c in cells.values() if c["retail_over_cif"]]
    ratios = sorted(c["retail_over_cif"] for c in usable)
    return {
        "status": "ok" if usable else "no_data",
        "source": "UN Comtrade, HS 0702 (tomatoes, fresh or chilled), import flow, CIF value / net weight",
        "commodity_note": "HS 0702 aggregates all tomato varieties; no grade distinction, same as the retail source",
        "generated": date.today().isoformat(),
        "cells": cells,
        "summary": {
            "cells_with_imports": len(usable),
            "cells_total": len(cells),
            "retail_over_cif_min": ratios[0] if ratios else None,
            "retail_over_cif_median": ratios[len(ratios) // 2] if ratios else None,
            "retail_over_cif_max": ratios[-1] if ratios else None,
        },
    }


def main() -> int:
    report = run()
    out = ROOT / "artifacts" / "crosscheck_comtrade.json"
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    for key, cell in report["cells"].items():
        latest = cell["latest"] or {}
        print(
            f"{key:9} {latest.get('year', '-'):>5} cif {latest.get('cif_usd_per_kg')} "
            f"retail {cell['retail_median_usd']} ratio {cell['retail_over_cif']}"
        )
    print(json.dumps(report["summary"], ensure_ascii=False))
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())