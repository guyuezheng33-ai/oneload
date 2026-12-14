"""End-to-end build: ingest -> normalize -> backtest -> calibrate -> bands -> snapshots -> receipts -> gates -> numbers.

Every artefact on disk is produced here, in this order, from the three raw WFP files. Running it
twice must produce identical numbers; that is what B6 and B7 test downstream.
"""
from __future__ import annotations

import json
from datetime import date, timedelta

import yaml

from . import backtest, band, gates, ingest, normalize, receipt, verdict
from .canon import sha256_tag
from .config import CONFIG_DIR, ROOT, Config

ARTIFACTS = ROOT / "artifacts"
DATA = ROOT / "data"
LIVE_AS_OF = "2026-11-22"
LIVE_QUOTE_DATE = "2026-11-22"


def calibrate(config: Config, observations: list[dict]) -> dict:
    report = backtest.run(config, observations)
    (DATA / "backtest.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    calibrated = {
        "version": 1,
        "source": "qd backtest --walk-forward: half-life = least inflation needed to reach 75% coverage (MAE then longer half-life tie-break); kappa = that least inflation, floored at 0.35",
        "commodities": {
            code: {"half_life_days": data["selected"]["half_life_days"], "kappa": data["selected"]["kappa"]}
            for code, data in report["commodities"].items()
        },
    }
    (CONFIG_DIR / "half_life.calibrated.yaml").write_text(
        yaml.safe_dump(calibrated, sort_keys=True, allow_unicode=True), encoding="utf-8"
    )
    return report


def build_bands(config: Config, observations: list[dict]) -> dict:
    trace_ref = sha256_tag([obs["obs_id"] for obs in observations])
    bands = {}
    for commodity, country in config.cells:
        result = band.estimate(observations, config, commodity, country, LIVE_AS_OF, trace_ref=f"trace:{trace_ref}")
        if result["status"] == "ok":
            result["oos_covered"] = None
        bands[f"{commodity}/{country}"] = result
    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    (ARTIFACTS / "bands.json").write_text(
        json.dumps(bands, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return bands


def attach_oos(bands: dict, report: dict) -> None:
    for band_doc in bands.values():
        code = band_doc["commodity"]
        oos = report["commodities"].get(code, {}).get("oos", {})
        band_doc["oos_covered"] = oos.get("covered_rate")
        band_doc["oos_method"] = "walk-forward, monthly, band from t-1 only"


def write_snapshots(config: Config, observations: list[dict], bands: dict) -> None:
    directory = DATA / "snapshots"
    directory.mkdir(parents=True, exist_ok=True)
    for key, band_doc in bands.items():
        if band_doc["status"] != "ok":
            continue
        commodity, country = key.split("/")
        scope = [
            obs for obs in observations
            if obs["commodity"] == commodity and obs["market"]["country"] == country
            and band_doc["window"]["from"] <= obs["as_of"] <= band_doc["window"]["to"]
        ]
        payload = {
            "cell": key,
            "as_of": band_doc["as_of"],
            "snapshot_hash": band_doc["snapshot_hash"],
            "observations": sorted(scope, key=lambda o: o["obs_id"]),
        }
        path = directory / f"{commodity}_{country}.json"
        path.write_text(json.dumps(payload, ensure_ascii=False, sort_keys=True, indent=1) + "\n", encoding="utf-8")


def demo_quotes(bands: dict, config: Config) -> list[dict]:
    from .staleness import model as staleness_model

    quotes = []
    spec = {
        "C1": {"grade": "RTL-A", "ports": {"SYR": "LATTAKIA", "MWI": "LILONGWE", "LBY": "TRIPOLI"},
               "supplier": "SouthBay Fresh", "origin": "https://southbay.trycloudflare.com"},
        "C2": {"grade": "RTL-B", "ports": {"SYR": "LATTAKIA", "MWI": "LILONGWE", "LBY": "TRIPOLI"},
               "supplier": "GreenBank Supply", "origin": "https://greenbank.trycloudflare.com"},
        "C3": {"grade": "RTL-C", "ports": {"SYR": "LATTAKIA", "MWI": "LILONGWE", "LBY": "TRIPOLI"},
               "supplier": "EastPort Produce", "origin": "https://eastport.trycloudflare.com"},
    }
    for code, body in spec.items():
        for country in ("SYR", "MWI", "LBY"):
            cell = bands.get(f"{code}/{country}")
            if not cell or cell["status"] != "ok":
                continue
            mid = cell["median"]
            # 20 days after the freshest observation: the aging tier, where a verdict is still usable.
            quote_date = (date.fromisoformat(cell["staleness_inputs"]["as_of_freshest"]) + timedelta(days=20)).isoformat()
            effective = staleness_model(cell, quote_date, config)["band_effective"]
            for label, price in (("within", mid), ("above", round(effective["hi"] * 1.12, 3)),
                                 ("below", round(effective["lo"] * 0.88, 3))):
                quotes.append({
                    "quote_id": f"q_{code.lower()}_{country.lower()}_{label}",
                    "commodity": code,
                    "grade": body["grade"],
                    "price": {"value": price, "unit": "USD/kg", "incoterm": "RETAIL_DOMESTIC"},
                    "qty": {"value": 20, "unit": "t"},
                    "destination": {"country": country, "port": body["ports"][country]},
                    "quote_date": quote_date,
                    "supplier": {"id_hash": sha256_tag({"supplier": body["supplier"]}), "origin": body["origin"]},
                })
    # The same band, judged today: 68 days after the freshest Syrian observation -> stale.
    cell = bands["C1/SYR"]
    quotes.append({
        "quote_id": "q_c1_syr_today_stale",
        "commodity": "C1",
        "grade": "RTL-A",
        "price": {"value": cell["median"], "unit": "USD/kg", "incoterm": "RETAIL_DOMESTIC"},
        "qty": {"value": 20, "unit": "t"},
        "destination": {"country": "SYR", "port": "LATTAKIA"},
        "quote_date": "2026-11-22",
        "supplier": {"id_hash": sha256_tag({"supplier": "SouthBay Fresh"}), "origin": "https://southbay.trycloudflare.com"},
    })
    # And a quote past the 90-day line: the band is withdrawn rather than shown with a caveat.
    quotes.append({
        "quote_id": "q_c1_syr_expired",
        "commodity": "C1",
        "grade": "RTL-A",
        "price": {"value": cell["median"], "unit": "USD/kg", "incoterm": "RETAIL_DOMESTIC"},
        "qty": {"value": 20, "unit": "t"},
        "destination": {"country": "SYR", "port": "LATTAKIA"},
        "quote_date": (date.fromisoformat(cell["staleness_inputs"]["as_of_freshest"]) + timedelta(days=120)).isoformat(),
        "supplier": {"id_hash": sha256_tag({"supplier": "SouthBay Fresh"}), "origin": "https://southbay.trycloudflare.com"},
    })
    (DATA / "demo_quotes.json").write_text(
        json.dumps(quotes, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return quotes


def build_receipts(config: Config, observations: list[dict], bands: dict, quotes: list[dict]) -> list[dict]:
    directory = ARTIFACTS / "receipts"
    directory.mkdir(parents=True, exist_ok=True)
    # Rebuild means "only receipts from this run" — stale files from earlier parameter sets would
    # otherwise linger and quietly disagree with receipt_index.json.
    for stale in directory.glob("rc_qd_*.json"):
        stale.unlink()
    report = json.loads((DATA / "normalize_report.json").read_text(encoding="utf-8"))
    out = []
    for quote in quotes:
        key = f"{quote['commodity']}/{quote['destination']['country']}"
        cell = bands[key]
        fail = report["cells"].get(key, {}).get("fail_rate", 0.0)
        judged = verdict.judge(quote, cell, config, observations, fail)
        doc = receipt.build(quote, judged, cell, config, trace_ref=cell.get("normalize_trace_ref"))
        receipt.write(doc, directory / f"{doc['receipt_id']}.json")
        out.append(doc)
    (ARTIFACTS / "receipt_index.json").write_text(
        json.dumps([{"receipt_id": d["receipt_id"], "quote_id": d["quote_id"], "verdict": d["verdict"],
                     "tier": d["staleness"]["tier"], "band": d["band"]} for d in out],
                   ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return out


def run_all() -> dict:
    base = Config.load()
    ingest_report = ingest.build(base)
    normalize_report = normalize.run(base)
    observations = normalize.load_admitted()
    backtest_report = calibrate(base, observations)
    calibrated = Config.load()
    bands = build_bands(calibrated, observations)
    attach_oos(bands, backtest_report)
    (ARTIFACTS / "bands.json").write_text(
        json.dumps(bands, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    write_snapshots(calibrated, observations, bands)
    quotes = demo_quotes(bands, calibrated)
    receipts = build_receipts(calibrated, observations, bands, quotes)
    gate_report = gates.run(calibrated)
    from .report import write_numbers

    numbers = write_numbers(calibrated)
    return {
        "ingest": ingest_report["observations"],
        "normalize": normalize_report["admitted_total"],
        "bands": {k: (v["band"] if v["status"] == "ok" else v["status"]) for k, v in bands.items()},
        "receipts": len(receipts),
        "gates": gate_report["summary"],
        "numbers": str(numbers),
    }


