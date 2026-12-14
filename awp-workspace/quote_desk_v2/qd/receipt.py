"""Receipt: the signed, offline-recomputable answer to one quote."""
from __future__ import annotations

import json
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from .canon import (
    canonical_bytes,
    key_id,
    load_private_key,
    public_raw,
    r6,
    sha256_hex,
    sha256_tag,
)
from .config import ROOT

DEFAULT_KEY = ROOT.parent / "awp" / "sites" / "a" / "keys" / "private.pem"


def build(quote: dict, judged: dict, band: dict, config, key_path: Path | None = None,
          year: int = 2026, trace_ref: str | None = None) -> dict:
    quote_hash = sha256_tag(quote)
    receipt_id = "rc_qd_" + sha256_hex({"quote": quote_hash, "snapshot": band["snapshot_hash"], "params": config.params_hash})[:14]
    doc = {
        "receipt_version": "1.0",
        "receipt_id": receipt_id,
        "quote_hash": quote_hash,
        "quote_id": quote.get("quote_id"),
        "commodity": quote["commodity"],
        "grade": quote["grade"],
        "country": quote["destination"]["country"],
        "quote_date": quote["quote_date"],
        "band": judged.get("band"),
        "band_method": {
            "estimator": "weighted_median+weighted_quantile_10_90",
            "bootstrap": "cluster_BCa_by_market",
            "channel": band.get("channel", "retail"),
            "incoterm": band.get("incoterm", "RETAIL_DOMESTIC"),
        },
        "stats": judged.get("stats"),
        "staleness": judged.get("staleness"),
        "verdict": judged["verdict"],
        "verdict_reason": judged["verdict_reason"],
        "detail": judged.get("detail"),
        "comparability": judged.get("comparability"),
        "normalize_fail_rate": judged.get("normalize_fail_rate"),
        "normalize_trace_ref": trace_ref or band.get("normalize_trace_ref"),
        "params_hash": config.params_hash,
        "snapshot_hash": band["snapshot_hash"],
        "band_source": {
            "dataset": "https://data.humdata.org/dataset/global-wfp-food-prices",
            "license": "CC BY 4.0",
            "window": band["window"],
        },
        "supplier": quote.get("supplier"),
        "sig": None,
    }
    doc = _round_doc(doc)
    private_key = load_private_key(key_path or DEFAULT_KEY)
    doc["sig"] = {
        "key_id": key_id(private_key, year),
        "alg": "ed25519",
        "sig": _sign_doc(doc, private_key),
        "public_raw": public_raw(private_key),
    }
    return doc


def _b64(raw: bytes) -> str:
    import base64

    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _sign_doc(doc: dict, private_key):
    payload = {k: v for k, v in doc.items() if k != "sig"}
    return _b64(private_key.sign(canonical_bytes(payload)))


def _round_doc(doc: dict):
    if isinstance(doc, dict):
        return {k: _round_doc(v) for k, v in doc.items()}
    if isinstance(doc, list):
        return [_round_doc(v) for v in doc]
    if isinstance(doc, float):
        return r6(doc)
    return doc


def verify(doc: dict) -> bool:
    payload = {k: v for k, v in doc.items() if k != "sig"}
    public_raw = doc["sig"]["public_raw"]
    import base64

    key = Ed25519PublicKey.from_public_bytes(base64.urlsafe_b64decode(public_raw + "=" * (-len(public_raw) % 4)))
    try:
        key.verify(base64.urlsafe_b64decode(doc["sig"]["sig"] + "=" * (-len(doc["sig"]["sig"]) % 4)), canonical_bytes(payload))
        return True
    except Exception:
        return False


def write(doc: dict, path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(doc, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return path

