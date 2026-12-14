"""L2 normaliser: the admission gate and the static half of the weight.

Being strict here is the whole trust argument: an observation that cannot show how it became
USD/kg, or that has no market identity, is quarantined and counted instead of being quietly
averaged into a band.
"""
from __future__ import annotations

import json
from pathlib import Path

from .config import ROOT, Config


def check(obs: dict, config: Config) -> list[str]:
    reasons: list[str] = []
    trace = obs.get("trace") or []
    if not trace:
        reasons.append("trace_empty")
    steps = {step.get("step") for step in trace}
    reasons.extend(f"trace_step_missing:{required}"
                   for required in config.params["admission"]["require_trace_steps"]
                   if required not in steps)
    for step in trace:
        if "factor" not in step and "delta" not in step:
            reasons.append("trace_step_without_factor_or_delta")
            break
    if not obs.get("as_of"):
        reasons.append("as_of_unparseable")
    if not (obs.get("market") or {}).get("market_id"):
        reasons.append("market_id_missing")
    grade = obs.get("grade")
    if grade not in config.grades:
        reasons.append("grade_unknown")

    normalized = obs.get("normalized") or {}
    usd = normalized.get("usd_per_kg")
    if not isinstance(usd, (int, float)) or usd <= 0:
        reasons.append("normalized_price_invalid")
    fx_lag = normalized.get("fx_lag_days")
    if isinstance(fx_lag, int) and fx_lag > 3:
        reasons.append("fx_lag_over_3")  # downgraded, not rejected; see static_weights
    return reasons


def static_weights(obs: dict, config: Config) -> dict[str, float]:
    source_type = (obs.get("source") or {}).get("type", "secondary")
    quality = float(config.params["weights"]["source_quality"].get(source_type, 0.5))
    qty = obs.get("qty") or {}
    value, unit = qty.get("value"), qty.get("unit")
    reference = float(config.params["weights"]["qty_reference_t"])
    if value is None:
        qty_weight = 1.0
    else:
        tonnes = float(value) / 1000.0 if unit == "kg" else float(value)
        import math

        qty_weight = min(1.0, math.log10(1 + tonnes) / math.log10(1 + reference))
    fx_penalty = 0.5 if (obs.get("normalized") or {}).get("fx_lag_days", 0) > 3 else 1.0
    return {
        "source_quality": quality,
        "qty_weight": round(qty_weight, 6),
        "fx_penalty": fx_penalty,
        "static": round(quality * qty_weight * fx_penalty, 6),
    }


def run(config: Config, out_path: Path | None = None) -> dict:
    from . import ingest

    observations = ingest.load()
    out_path = out_path or (ROOT / "data" / "normalized.jsonl")
    admitted: list[dict] = []
    report_cells: dict[str, dict] = {}
    quarantined: list[dict] = []

    for obs in observations:
        reasons_blocking = [r for r in check(obs, config) if r != "fx_lag_over_3"]
        cell = f"{obs['commodity']}/{obs['market']['country']}"
        bucket = report_cells.setdefault(cell, {"total": 0, "admitted": 0, "trace_complete": 0})
        bucket["total"] += 1
        if reasons_blocking:
            quarantined.append({"obs_id": obs["obs_id"], "cell": cell, "reasons": reasons_blocking})
            continue
        weights = static_weights(obs, config)
        record = dict(obs)
        record["weight_static"] = weights
        admitted.append(record)
        bucket["admitted"] += 1
        if all(any(step["step"] == name for step in obs["trace"]) for name in config.params["admission"]["require_trace_steps"]):
            bucket["trace_complete"] += 1

    for bucket in report_cells.values():
        bucket["fail_rate"] = round(
            (bucket["total"] - bucket["admitted"]) / bucket["total"], 6
        ) if bucket["total"] else 1.0
        bucket["trace_complete_rate"] = round(bucket["trace_complete"] / bucket["admitted"], 6) if bucket["admitted"] else 0.0

    admitted.sort(key=lambda o: (o["commodity"], o["market"]["country"], o["market"]["market_id"], o["as_of"], o["obs_id"]))
    with open(out_path, "w", encoding="utf-8", newline="\n") as handle:
        for record in admitted:
            handle.write(json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")

    report = {
        "cells": dict(sorted(report_cells.items())),
        "admitted_total": len(admitted),
        "quarantined_total": len(quarantined),
        "quarantine_reasons": _reason_counts(quarantined),
        "params_hash": config.params_hash,
    }
    (ROOT / "data" / "normalize_report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    (ROOT / "data" / "normalize_quarantine.jsonl").write_text(
        "".join(json.dumps(q, ensure_ascii=False, sort_keys=True) + "\n" for q in quarantined), encoding="utf-8"
    )
    return report


def _reason_counts(items: list[dict]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for item in items:
        for reason in item["reasons"]:
            counts[reason] = counts.get(reason, 0) + 1
    return dict(sorted(counts.items()))


def load_admitted(path: Path | None = None) -> list[dict]:
    path = path or (ROOT / "data" / "normalized.jsonl")
    with open(path, encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]
