"""L1 ingestor: WFP VAM food prices -> observations that match the v2 contract.

The only source that clears the admission rule for all nine cells is the WFP global price
dataset, which publishes market-level retail prices per country and month. This ingestor does
not invent fields: quantity, grade and incoterm are absent in the source, so each absence is
written into the trace as an explicit identity step with a note, and flagged on the observation.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pandas as pd

from .canon import sha256_hex, sha256_tag
from .config import ROOT, Config

RAW_FILES = [
    ROOT.parent / "raw" / "wfp_food_prices_global_2024.csv",
    ROOT.parent / "raw" / "wfp_food_prices_global_2025.csv",
    ROOT.parent / "raw" / "global-2026.csv",
]
WINDOW_FROM = "2024-11-01"
WINDOW_TO = "2026-11-30"
DATASET_URL = "https://data.humdata.org/dataset/global-wfp-food-prices"
LICENSE = "CC BY 4.0 (HDX, Global WFP Food Prices)"


def _file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _obs_id(*parts) -> str:
    return "obs_" + sha256_hex("|".join(str(p) for p in parts))[:20]


def _clean_market_id(value) -> str | None:
    """WFP stores market ids as numbers in some files and strings in others."""
    if value is None:
        return None
    if isinstance(value, float):
        if pd.isna(value):
            return None
        return str(int(value)) if float(value).is_integer() else str(value)
    if isinstance(value, int):
        return str(value)
    text = str(value).strip()
    return text or None


def build(config: Config, out_path: Path | None = None) -> dict:
    countries = {"SYR", "MWI", "LBY", "PHL", "ETH", "IRQ", "TJK"}
    label_to_commodity = {}
    for code, commodity in config.commodities.items():
        for label in commodity.wfp_labels:
            label_to_commodity[label] = code

    frames = []
    for path in RAW_FILES:
        for chunk in pd.read_csv(
            path,
            usecols=[
                "countryiso3", "date", "admin1", "market", "market_id", "commodity",
                "unit", "priceflag", "pricetype", "currency", "price", "usdprice",
            ],
            chunksize=400_000,
            low_memory=False,
        ):
            chunk["date"] = pd.to_datetime(chunk["date"], errors="coerce")
            mask = (
                chunk["countryiso3"].isin(countries)
                & chunk["commodity"].isin(label_to_commodity.keys())
                & (chunk["date"] >= WINDOW_FROM)
                & (chunk["date"] <= WINDOW_TO)
                & (chunk["pricetype"].astype(str).str.strip() == "Retail")
                & (chunk["unit"].astype(str).str.strip().str.upper() == "KG")
            )
            chunk = chunk[mask]
            if not chunk.empty:
                chunk["source_file"] = path.name
                frames.append(chunk)

    df = pd.concat(frames, ignore_index=True)
    df = df.sort_values(["countryiso3", "commodity", "market_id", "date", "price"]).reset_index(drop=True)

    quarantined: list[dict] = []
    observations: list[dict] = []
    seen: set[tuple] = set()

    for row in df.itertuples(index=False):
        reasons = []
        market_id = _clean_market_id(row.market_id)
        if market_id is None:
            reasons.append("market_id_missing")
        if pd.isna(row.date):
            reasons.append("as_of_unparseable")
        if not isinstance(row.usdprice, (int, float)) or not (row.usdprice > 0):
            reasons.append("price_nonpositive")
        key = (row.countryiso3, row.commodity, market_id, str(row.date.date()) if not pd.isna(row.date) else None)
        if key in seen:
            reasons.append("duplicate_market_date")
        seen.add(key)

        if reasons:
            quarantined.append({
                "country": row.countryiso3,
                "commodity": row.commodity,
                "market_id": market_id,
                "as_of": str(row.date.date()) if not pd.isna(row.date) else None,
                "reasons": reasons,
                "file": row.source_file,
            })
            continue

        commodity = config.commodities[label_to_commodity[row.commodity]]
        grade = config.grades[commodity.grade]
        as_of = row.date.date().isoformat()
        fx_rate = round(float(row.price) / float(row.usdprice), 6) if row.price else None
        flag = str(row.priceflag).strip().lower()
        is_month_aggregate = flag != "actual"
        source_type = "public_retail_survey_aggregate" if is_month_aggregate else "public_retail_survey"
        quality_flags = ["qty_absent", "grade_unspecified", "fx_basis_source"]
        if is_month_aggregate:
            quality_flags.append("month_aggregate")
        obs = {
            "obs_id": _obs_id(row.countryiso3, row.commodity, market_id, as_of, row.price),
            "commodity": commodity.code,
            "grade": commodity.grade,
            "market": {
                "country": row.countryiso3,
                "city": row.admin1 if isinstance(row.admin1, str) else None,
                "channel": "retail",
                "market_id": f"wfp:{row.countryiso3}:{market_id}",
            },
            "price": {
                "raw": round(float(row.price), 4),
                "raw_unit": f"{row.currency}/KG",
                "raw_incoterm": "RETAIL_DOMESTIC",
            },
            "normalized": {
                "usd_per_kg": round(float(row.usdprice), 6),
                "incoterm": "RETAIL_DOMESTIC",
                "fx_date": as_of,
                "fx_rate": fx_rate,
                "fx_lag_days": 0,
            },
            "qty": {"value": None, "unit": "kg"},
            "as_of": as_of,
            "source": {
                "origin": DATASET_URL,
                "type": source_type,
                "license": LICENSE,
                "retrieved": "2026-11-22",
                "file": row.source_file,
                "label": row.commodity,
            },
            "trace": [
                {
                    "step": "unit",
                    "from": f"{row.currency}/KG",
                    "to": "USD/kg",
                    "factor": round(float(row.usdprice) / float(row.price), 6) if row.price else None,
                    "note": "source-published USD column; FX basis is the publisher's, not re-derived",
                },
                {
                    "step": "grade",
                    "from": f"{row.commodity} (ungraded)",
                    "to": grade["definition"],
                    "factor": 1.0,
                    "note": grade["rationale"],
                },
                {
                    "step": "incoterm",
                    "from": "RETAIL_DOMESTIC",
                    "to": "RETAIL_DOMESTIC",
                    "delta": 0.0,
                    "note": "domestic retail observation; no freight or duty basis exists",
                },
                {
                    "step": "qty",
                    "from": "absent",
                    "to": "1.0",
                    "factor": 1.0,
                    "note": "WFP publishes unit prices, not transaction quantities; qty weight is identity",
                },
            ],
            "quality": {
                "complete": True,
                "flags": quality_flags,
            },
        }
        observations.append(obs)

    observations.sort(key=lambda o: (o["commodity"], o["market"]["country"], o["market"]["market_id"], o["as_of"]))
    out_path = out_path or (ROOT / "data" / "observations.jsonl")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", encoding="utf-8", newline="\n") as handle:
        for obs in observations:
            handle.write(json.dumps(obs, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")

    cell_counts: dict[str, dict] = {}
    for obs in observations:
        key = f"{obs['commodity']}/{obs['market']['country']}"
        cell = cell_counts.setdefault(key, {"obs": 0, "markets": set(), "months": set(), "first": obs["as_of"], "last": obs["as_of"]})
        cell["obs"] += 1
        cell["markets"].add(obs["market"]["market_id"])
        cell["months"].add(obs["as_of"][:7])
        cell["first"] = min(cell["first"], obs["as_of"])
        cell["last"] = max(cell["last"], obs["as_of"])
    for cell in cell_counts.values():
        cell["markets"] = len(cell["markets"])
        cell["months"] = len(cell["months"])

    report = {
        "dataset": DATASET_URL,
        "license": LICENSE,
        "window": {"from": WINDOW_FROM, "to": WINDOW_TO},
        "files": [{"name": p.name, "sha256": _file_sha256(p)} for p in RAW_FILES],
        "rows_scanned": len(df),
        "observations": len(observations),
        "quarantined": len(quarantined),
        "quarantine_reasons": _reason_counts(quarantined),
        "cells": cell_counts,
        "observations_sha256": sha256_tag([obs["obs_id"] for obs in observations]),
    }
    (ROOT / "data" / "ingest_report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    (ROOT / "data" / "quarantine.jsonl").write_text(
        "".join(json.dumps(q, ensure_ascii=False, sort_keys=True) + "\n" for q in quarantined), encoding="utf-8"
    )
    return report


def _reason_counts(quarantined: list[dict]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for item in quarantined:
        for reason in item["reasons"]:
            counts[reason] = counts.get(reason, 0) + 1
    return dict(sorted(counts.items()))


def load(path: Path | None = None) -> list[dict]:
    path = path or (ROOT / "data" / "observations.jsonl")
    with open(path, encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]




