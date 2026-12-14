"""Independent cross-check of the C1/PHL band against DA Bantay Presyo (NCR).

Why this file exists: every number in bands.json comes from one provider (WFP VAM retail surveys,
monthly). A single provider can be wrong in a way no internal backtest can detect, so the desk needs
at least one *different institution on a different frequency* confirming the same cell.

Source: Department of Agriculture price monitoring page, daily "Noche Buena / Bantay Presyo" PDFs,
Metro Manila (NCR) retail price ranges, PHP per kg. Distinct from WFP in institution, method (market
range vs surveyed average), geography (NCR only vs 76 markets) and frequency (daily vs monthly).

Output is evidence only. It never rewrites a band; it records where the desk sits against an outside
observer, including the cases where it sits outside.
"""
from __future__ import annotations

import json
import re
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXT = ROOT / "data" / "ext" / "da_ph"
INDEX = "https://www.da.gov.ph/price-monitoring/"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"}
TOMATO = re.compile(r"Tomato\s+kg\s+([\d.]+)\s+([\d.]+)")
DATE_IN_NAME = re.compile(r"([A-Z][a-z]+)-(\d{1,2})-(\d{4})")


def _get(url: str, timeout: int = 90) -> bytes:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def _links(window: int) -> list[tuple[date, str]]:
    html = _get(INDEX, timeout=120).decode("utf-8", "replace")
    found = []
    for href in re.findall(r'href="([^"]+Noche-Buena-Price-Guide-[^"]+\.pdf)"', html):
        m = re.search(r"([A-Z][a-z]+)-(\d{1,2})-(\d{4})\.pdf$", href)
        if not m:
            continue
        day = date(int(m.group(3)), date(1900, list(_months()).index(m.group(1)) + 1, 1).month, int(m.group(2)))
        found.append((day, href))
    found.sort()
    return found[-window:]


def _months() -> tuple[str, ...]:
    return ("January", "February", "March", "April", "May", "June", "July", "August",
            "September", "October", "November", "December")


def _fx(day: date) -> float:
    """PHP per USD on that date, ECB reference via frankfurter.app (a third party, not WFP's FX)."""
    for probe in (day, day.replace(day=day.day - 1 if day.day > 1 else 28)):
        try:
            raw = _get(f"https://api.frankfurter.app/{probe.isoformat()}?from=USD&to=PHP", timeout=30)
            return float(json.loads(raw)["rates"]["PHP"])
        except Exception:
            continue
    raise RuntimeError("fx unavailable")


def _parse_pdf(path: Path) -> tuple[float, float] | None:
    from pypdf import PdfReader

    text = "\n".join((page.extract_text() or "") for page in PdfReader(str(path)).pages)
    match = TOMATO.search(text.replace("\n", " "))
    if not match:
        return None
    return float(match.group(1)), float(match.group(2))


def run(window: int = 8) -> dict:
    EXT.mkdir(parents=True, exist_ok=True)
    bands = json.loads((ROOT / "artifacts" / "bands.json").read_text(encoding="utf-8"))
    cell = bands["C1/PHL"]
    lo, hi = cell["band"]["lo"], cell["band"]["hi"]
    median = cell["median"]

    observations = []
    for day, href in _links(window):
        path = EXT / f"da_bantay_{day.isoformat()}.pdf"
        if not path.exists():
            path.write_bytes(_get(href))
        parsed = _parse_pdf(path)
        if not parsed:
            continue
        php_low, php_high = parsed
        rate = _fx(day)
        observations.append({
            "date": day.isoformat(),
            "php_per_kg": {"low": php_low, "high": php_high, "mid": round((php_low + php_high) / 2, 4)},
            "fx_php_per_usd": round(rate, 4),
            "usd_per_kg": {
                "low": round(php_low / rate, 4),
                "high": round(php_high / rate, 4),
                "mid": round((php_low + php_high) / 2 / rate, 4),
            },
            "source_url": href,
            "source": "DA Bantay Presyo, NCR retail range, daily",
        })

    if not observations:
        return {"status": "no_observations", "cell": "C1/PHL"}

    mids = sorted(o["usd_per_kg"]["mid"] for o in observations)
    mid_median = mids[len(mids) // 2] if len(mids) % 2 else (mids[len(mids) // 2 - 1] + mids[len(mids) // 2]) / 2
    inside = [o for o in observations if lo <= o["usd_per_kg"]["mid"] <= hi]
    low_inside = [o for o in observations if lo <= o["usd_per_kg"]["low"] <= hi]
    high_inside = [o for o in observations if lo <= o["usd_per_kg"]["high"] <= hi]

    return {
        "status": "ok",
        "cell": "C1/PHL",
        "commodity_note": "DA publishes one 'Tomato' line with no variety or grade; so does WFP",
        "desk_band": {"lo": lo, "median": median, "hi": hi, "as_of": cell["as_of"]},
        "desk_vs_external": {
            "n_days": len(observations),
            "windows": [observations[0]["date"], observations[-1]["date"]],
            "external_mid_median_usd": round(mid_median, 4),
            "desk_median_rel_to_external_mid": round(median / mid_median - 1, 4) if mid_median else None,
            "external_mid_inside_band": f"{len(inside)}/{len(observations)}",
            "external_low_inside_band": f"{len(low_inside)}/{len(observations)}",
            "external_high_inside_band": f"{len(high_inside)}/{len(observations)}",
        },
        "observations": observations,
    }


def main() -> int:
    report = run()
    out = ROOT / "artifacts" / "crosscheck_da_ph.json"
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k != "observations"}, ensure_ascii=False, indent=2))
    for obs in report.get("observations", []):
        print(obs["date"], obs["php_per_kg"], "->", obs["usd_per_kg"]["mid"], "USD/kg @", obs["fx_php_per_usd"])
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())