"""Turn a settlement receipt into one page a buyer can forward to a supplier.

The receipt is already the argument; this script only puts it in the order a supplier reads:
what you quoted, what it was compared with, what came out, and how the other side can check it
without trusting the buyer or installing anything.

Usage
-----
    python scripts/supplier_letter.py <receipt.json> [--quote <quote.json>] [--out letter.md]

`--quote` is optional. When given, the letter states the quoted price, the quantity and the
destination from the quote file, which reads better than a receipt id alone. Without it the
letter still stands on the receipt's band, staleness and verdict.

No engine import, no network call, no key: this reads one JSON file and writes Markdown.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

COMMODITY_NAMES = {"C1": "tomatoes", "C2": "rice", "C3": "sugar"}
COMMODITY_SINGULAR = {"C1": "tomato", "C2": "rice", "C3": "sugar"}
COUNTRY_NAMES = {
    "SYR": "Syria",
    "MWI": "Malawi",
    "LBY": "Libya",
    "ETH": "Ethiopia",
    "IRQ": "Iraq",
    "TJK": "Tajikistan",
    "PHL": "the Philippines",
}


def _money(value: float | None) -> str:
    return "—" if value is None else f"{value:.3f}"


def _pct(value: float | None) -> str:
    return "—" if value is None else f"{value * 100:.1f}%"


def build_letter(receipt: dict, quote: dict | None = None) -> str:
    staleness = receipt.get("staleness") or {}
    band = receipt.get("band") or {}
    effective = staleness.get("band_effective") or {"lo": band.get("lo"), "hi": band.get("hi")}
    raw = staleness.get("band_raw") or {}
    stats = receipt.get("stats") or {}
    source = receipt.get("band_source") or {}
    window = source.get("window") or {}
    commodity = COMMODITY_NAMES.get(receipt.get("commodity", ""), receipt.get("commodity", ""))
    singular = COMMODITY_SINGULAR.get(receipt.get("commodity", ""), commodity)
    country = COUNTRY_NAMES.get(receipt.get("country", ""), receipt.get("country", ""))
    unit = band.get("unit", "USD/kg")
    verdict = str(receipt.get("verdict", "")).upper()
    tier = staleness.get("tier", "unknown")
    exploratory = bool(staleness.get("exploratory"))
    ready = []
    supplier_name = None
    if quote:
        address = quote.get("destination") or {}
        supplier = quote.get("supplier") or {}
        supplier_name = supplier.get("name") or supplier.get("id")
        price = quote.get("price") or {}
        qty = quote.get("qty") or {}
        ready.append(
            f"**Your quote:** {_money(price.get('value'))} {price.get('unit', unit)}"
            f" ({price.get('incoterm', 'RETAIL_DOMESTIC')}),"
            f" {qty.get('value', '—')} {qty.get('unit', 't')}"
            f" to {address.get('port', address.get('country', '—'))},"
            f" dated {quote.get('quote_date', receipt.get('quote_date', '—'))}."
        )

    lines: list[str] = []
    lines.append(f"# Where this {singular} price sits — {country}")
    lines.append("")
    if supplier_name:
        lines.append(f"To: {supplier_name}")
        lines.append("")
    lines.extend(ready)
    if ready:
        lines.append("")

    lines.append("## What it was compared with")
    lines.append("")
    lines.append(
        f"A reference range for the retail price of {commodity} in {country}, built from public"
        f" observations ({source.get('dataset', 'WFP VAM / HDX')}, {source.get('license', 'CC BY 4.0')}),"
        f" over a {window.get('days', 365)}-day window"
        + (f" ending {window.get('to')}" if window.get("to") else "")
        + f": **{_money(effective.get('lo'))} – {_money(effective.get('hi'))} {unit}**"
        + (f", median {_money(band.get('median'))}" if band.get("median") is not None else "")
        + f", from {stats.get('n_obs', '—')} monthly market observations"
        f" across {stats.get('n_markets', '—')} markets."
    )
    lines.append("")
    lines.append(
        f"The range is **widened because the data is old**: the freshest underlying observation is"
        f" {staleness.get('age_days', '—')} days old"
        + (f" ({staleness.get('as_of_freshest')})" if staleness.get("as_of_freshest") else "")
        + f", which puts it in the `{tier}` tier and multiplies the raw width by"
        f" {staleness.get('width_inflation', 1):.3f}"
        + (f" (raw range was {_money(raw.get('lo'))} – {_money(raw.get('hi'))})" if raw.get("lo") is not None else "")
        + ". The printed range is the raw one widened by that factor: it only widens as the data"
        " ages, never narrows."
    )
    lines.append("")
    lines.append("## What came out")
    lines.append("")
    lines.append(f"- **Verdict:** `{verdict}`")
    lines.append(
        "- **How to read it:** "
        + (
            "the quote sits inside the range; this says where the price is, not that it is right."
            if verdict == "WITHIN"
            else "the quote sits outside the observed range in this cell."
            if verdict in {"ABOVE", "BELOW"}
            else "not enough independent observations in this cell to judge the quote against a range."
        )
    )
    if exploratory:
        lines.append(
            "- **Not a contract basis:** with data this old the settlement is recorded as exploratory"
            " context. A newer observation, or a fresh quote, is what moves it to a contractual reading."
        )
    reason = receipt.get("verdict_reason") or []
    if reason:
        lines.append("")
        lines.append("The desk's own reason lines, unchanged:")
        lines.append("")
        lines.extend(f"- `{item}`" for item in reason)
    lines.append("")

    lines.append("## How you can check this without trusting us")
    lines.append("")
    lines.append(f"- Receipt: `{receipt.get('receipt_id')}` (version {receipt.get('receipt_version', '1.0')})")
    if receipt.get("params_hash"):
        lines.append(f"- Estimator parameters: `{receipt['params_hash']}`")
    if receipt.get("quote_hash"):
        lines.append(f"- Your quote, hashed: `{receipt['quote_hash']}`")
    sig = receipt.get("sig") or {}
    if sig.get("key_id"):
        lines.append(f"- Signing key: `{sig['key_id']}` ({sig.get('alg', 'ed25519')})")
    lines.append(
        "- Recompute it offline from the receipt file:"
        f" `python -m qd verify --receipt {receipt.get('receipt_id')}.json`"
    )
    lines.append(
        "- The band is public data: "
        f"{source.get('dataset', 'https://data.humdata.org/dataset/global-wfp-food-prices')}"
    )
    lines.append(
        f"- Out-of-sample coverage for this commodity: {_pct(stats.get('oos_covered'))}"
        " of held-out markets fall inside the same range."
    )
    lines.append("")
    lines.append(
        "This letter states where a quoted price sits against a public range. It is not an"
        " accusation and not a price opinion: if the range is wrong for your market, the useful"
        " answer is a newer observation for that market, which is exactly what would narrow it."
    )
    lines.append("")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Render a settlement receipt as a supplier letter.")
    parser.add_argument("receipt", type=Path, help="receipt JSON written by `python -m qd quote`")
    parser.add_argument("--quote", type=Path, default=None, help="optional quote JSON, for price and quantity")
    parser.add_argument("--out", type=Path, default=None, help="write here instead of stdout")
    args = parser.parse_args(argv)

    receipt = json.loads(args.receipt.read_text(encoding="utf-8"))
    quote = json.loads(args.quote.read_text(encoding="utf-8")) if args.quote else None
    text = build_letter(receipt, quote)
    if args.out:
        args.out.write_text(text, encoding="utf-8")
        print(f"wrote {args.out} ({len(text)} chars)")
    else:
        print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())