"""Command line: `python -m qd <command>` mirrors the interface in the design document.

Commands are thin wrappers so that every artefact the desk publishes can be rebuilt from a shell
with no notebook and no hidden state.
"""
from __future__ import annotations

import argparse
import json
from datetime import date
from pathlib import Path

from . import backtest, band, gates, ingest, normalize, receipt, verdict
from .canon import sha256_hex
from .config import ROOT, Config

ARTIFACTS = ROOT / "artifacts"
DATA = ROOT / "data"


def _config(args) -> Config:
    overrides = {}
    if getattr(args, "half_life", None):
        overrides.setdefault(args.commodity, {})["half_life_days"] = args.half_life
    return Config.load(overrides or None)


def cmd_ingest(args) -> int:
    report = ingest.build(Config.load())
    print(json.dumps({"observations": report["observations"], "quarantined": report["quarantined"],
                      "cells": len(report["cells"])}, ensure_ascii=False))
    return 0


def cmd_normalize(args) -> int:
    report = normalize.run(Config.load())
    print(json.dumps({"admitted": report["admitted_total"], "quarantined": report["quarantined_total"],
                      "fail_rates": {k: v["fail_rate"] for k, v in report["cells"].items()}}, ensure_ascii=False))
    return 0


def cmd_band(args) -> int:
    config = Config.load({args.commodity: {"half_life_days": args.half_life}} if args.half_life else None)
    observations = normalize.load_admitted()
    cells = [(args.commodity, c) for c in args.country.split(",")] if args.country else config.cells
    out = {}
    for commodity, country in cells:
        result = band.estimate(observations, config, commodity, country, args.as_of)
        out[f"{commodity}/{country}"] = result
        if result["status"] == "ok":
            print(f"{commodity}/{country}: {result['band']['lo']}-{result['band']['hi']} median {result['median']} "
                  f"n={result['stats']['n_obs']} markets={result['stats']['n_markets']}")
        else:
            print(f"{commodity}/{country}: {result['status']} ({result['reason']})")
    if args.out:
        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.out).write_text(json.dumps(out, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return 0


def cmd_backtest(args) -> int:
    config = Config.load()
    report = backtest.run(config, normalize.load_admitted())
    path = DATA / "backtest.json"
    path.write_text(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    for code, data in report["commodities"].items():
        print(f"{code}: half_life={data['selected']['half_life_days']} kappa={data['selected']['kappa']} "
              f"covered={data['oos']['covered_rate']} mae={data['oos']['mae_vs_median_rel']}")
    return 0


def cmd_quote(args) -> int:
    config = Config.load()
    quote = json.loads(Path(args.file).read_text(encoding="utf-8"))
    observations = normalize.load_admitted()
    bands = json.loads((ARTIFACTS / "bands.json").read_text(encoding="utf-8"))
    key = f"{quote['commodity']}/{quote['destination']['country']}"
    cell = bands[key]
    fail_rate = _fail_rate(quote["commodity"], quote["destination"]["country"])
    judged = verdict.judge(quote, cell, config, observations, fail_rate)
    doc = receipt.build(quote, judged, cell, config, trace_ref=cell.get("normalize_trace_ref"))
    out = Path(args.out) if args.out else ARTIFACTS / "receipts" / f"{doc['receipt_id']}.json"
    receipt.write(doc, out)
    print(json.dumps({"receipt_id": doc["receipt_id"], "verdict": doc["verdict"],
                      "band": doc["band"], "tier": doc["staleness"]["tier"], "path": str(out)}, ensure_ascii=False))
    return 0


def _fail_rate(commodity: str, country: str) -> float:
    report = json.loads((DATA / "normalize_report.json").read_text(encoding="utf-8"))
    cell = report["cells"].get(f"{commodity}/{country}", {})
    return float(cell.get("fail_rate", 0.0))


def cmd_gates(args) -> int:
    report = gates.run(Config.load())
    print(json.dumps(report["summary"], ensure_ascii=False, indent=2))
    return 0 if report["all_required_pass"] else 1


def cmd_numbers(args) -> int:
    import sys

    from .report import write_numbers

    # NUMBERS.md is rendered from the derived data/ reports as well as the
    # committed artifacts. Without data/ the renderer would silently overwrite
    # the committed NUMBERS.md with an empty shell, so refuse to do that.
    required = ("ingest_report.json", "normalize_report.json", "backtest.json")
    missing = [name for name in required if not (DATA / name).exists()]
    if missing:
        print(
            "qd numbers: missing derived data under "
            f"{DATA} ({', '.join(missing)}). Rebuild with "
            '`python -c "from qd.pipeline import run_all; run_all()"` after '
            "downloading the raw WFP CSVs (see README), or keep the committed "
            "NUMBERS.md. Refusing to overwrite it with an incomplete render.",
            file=sys.stderr,
        )
        return 2
    path = write_numbers(Config.load())
    print(str(path))
    return 0


def cmd_serve(args) -> int:
    from .serve import serve

    serve(args.host, args.port)
    return 0


def cmd_verify(args) -> int:
    """Third-party check: signature, receipt_id derivation, and band recompute from the snapshot.

    Nothing here trusts local state beyond the config parameters and the snapshot the receipt points
    at; the signature is checked against the public key embedded in the receipt itself.
    """
    doc = json.loads(Path(args.receipt).read_text(encoding="utf-8"))
    config = Config.load()
    checks = {}
    checks["signature"] = receipt.verify(doc)
    expected_id = "rc_qd_" + sha256_hex(
        {"quote": doc["quote_hash"], "snapshot": doc["snapshot_hash"], "params": config.params_hash}
    )[:14]
    checks["receipt_id_derived"] = expected_id == doc["receipt_id"]
    checks["params_match"] = doc["params_hash"] == config.params_hash
    commodity, country = doc["commodity"], doc["country"]
    snapshot_path = DATA / "snapshots" / f"{commodity}_{country}.json"
    rebuilt = None
    if snapshot_path.exists():
        snapshot = json.loads(snapshot_path.read_text(encoding="utf-8"))
        checks["snapshot_hash_match"] = snapshot["snapshot_hash"] == doc["snapshot_hash"]
        rebuilt = band.estimate(snapshot["observations"], config, commodity, country, snapshot["as_of"])
        recomputed = rebuilt.get("band") or {}
        if doc["band"] is None:
            # A withdrawn band (expired tier) is a legitimate answer, but then the verdict must be
            # insufficient_data and no band arithmetic is claimed.
            checks["band_withdrawn"] = (
                doc["verdict"] == "insufficient_data"
                and doc["staleness"]["tier"] == "expired"
                and recomputed.get("lo") == doc["staleness"]["band_raw"]["lo"]
                and recomputed.get("hi") == doc["staleness"]["band_raw"]["hi"]
            )
        else:
            raw = doc["staleness"]["band_raw"]
            checks["band_recompute"] = all(recomputed.get(k) == raw.get(k) for k in ("lo", "hi"))
            # The effective band must be the raw band widened by exactly 1 + kappa * age / half-life in
            # log space — recomputed here from the receipt's own staleness fields, not read from it.
            infl = 1 + doc["staleness"]["kappa"] * doc["staleness"]["age_days"] / doc["staleness"]["half_life_days"]
            median = doc["band"]["median"]
            lo = median * (doc["staleness"]["band_raw"]["lo"] / median) ** infl
            hi = median * (doc["staleness"]["band_raw"]["hi"] / median) ** infl
            checks["inflation_recompute"] = (
                abs(lo - doc["band"]["lo"]) < 5e-6 and abs(hi - doc["band"]["hi"]) < 5e-6
                and abs(infl - doc["staleness"]["width_inflation"]) < 5e-6
            )
    out = {"receipt_id": doc["receipt_id"], "verdict": doc["verdict"], "tier": doc["staleness"]["tier"],
           "checks": checks, "all_pass": all(checks.values()), "rebuilt_band": rebuilt.get("band") if rebuilt else None}
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0 if out["all_pass"] else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="qd", description="awp-workspace v2 desk")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("ingest")
    p.set_defaults(func=cmd_ingest)

    p = sub.add_parser("normalize")
    p.set_defaults(func=cmd_normalize)

    p = sub.add_parser("band")
    p.add_argument("--commodity", required=True)
    p.add_argument("--country", default=None)
    p.add_argument("--as-of", default=date.today().isoformat())
    p.add_argument("--half-life", type=float, default=None)
    p.add_argument("--out", default=None)
    p.set_defaults(func=cmd_band)

    p = sub.add_parser("quote")
    p.add_argument("--file", required=True)
    p.add_argument("--out", default=None)
    p.set_defaults(func=cmd_quote)

    p = sub.add_parser("backtest")
    p.set_defaults(func=cmd_backtest)

    p = sub.add_parser("gates")
    p.set_defaults(func=cmd_gates)

    p = sub.add_parser("numbers")
    p.set_defaults(func=cmd_numbers)

    p = sub.add_parser("serve")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=9300)
    p.set_defaults(func=cmd_serve)

    p = sub.add_parser("verify")
    p.add_argument("--receipt", required=True)
    p.set_defaults(func=cmd_verify)

    args = parser.parse_args(argv)
    return args.func(args)



