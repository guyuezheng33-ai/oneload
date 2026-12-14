"""Canonical JSON, hashing and signing helpers shared by every v2 artefact.

The point of this module is that a receipt signed here must verify in the AWP verifier that
already exists (JS canonicalisation, Ed25519 over SPKI raw keys). Two rules make that true:

* numbers are rounded to 6 decimals and written in plain decimal form, which is the range where
  ECMAScript's Number::toString and Python's formatting agree;
* keys are sorted, whitespace is removed, and non-finite numbers raise instead of being written.

Anything the receipts compute is rounded through ``r6`` before it reaches the document, so the
signed bytes are stable across runs and across machines.
"""
from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

SPKI_PREFIX = bytes.fromhex("302a300506032b6570032100")


def r6(value: float | None) -> float | int | None:
    """Round to six decimals; integral values stay ints so '120.0' never appears in a receipt."""
    if value is None:
        return None
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return value
    if not math.isfinite(value):
        raise ValueError("non-finite number cannot enter a receipt")
    rounded = round(float(value), 6)
    if rounded == int(rounded):
        return int(rounded)
    return rounded


def _number(value: float) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if not math.isfinite(value):
        raise ValueError("jcs: non-finite number")
    if value == 0:
        return "0"
    # Six decimals is the widest field the estimator produces; plain decimal keeps JS and Python
    # byte-identical. Exponent form is refused rather than silently mismatched.
    text = f"{value:.6f}".rstrip("0").rstrip(".")
    if "e" in text or "E" in text:
        raise ValueError(f"jcs: number outside plain-decimal range: {value!r}")
    return text


def _string(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def canonicalize(value) -> str:
    if value is None:
        return "null"
    if isinstance(value, (bool, str, int, float)):
        if isinstance(value, str):
            return _string(value)
        return _number(value)
    if isinstance(value, (list, tuple)):
        return "[" + ",".join(canonicalize(item) for item in value) + "]"
    if isinstance(value, dict):
        parts = []
        for key in sorted(value.keys()):
            if value[key] is None and key.startswith("_"):
                continue
            parts.append(f"{_string(key)}:{canonicalize(value[key])}")
        return "{" + ",".join(parts) + "}"
    raise TypeError(f"jcs: cannot canonicalize {type(value)!r}")


def canonical_bytes(value) -> bytes:
    return canonicalize(value).encode("utf-8")


def sha256_hex(value) -> str:
    data = value if isinstance(value, bytes) else canonical_bytes(value)
    return hashlib.sha256(data).hexdigest()


def sha256_tag(value) -> str:
    """sha256 as base64url, the tag format AWP receipts use."""
    data = value if isinstance(value, bytes) else canonical_bytes(value)
    digest = hashlib.sha256(data).digest()
    return "sha256:" + _b64url(digest)


def _b64url(data: bytes) -> str:
    import base64

    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def load_private_key(path: str | Path) -> Ed25519PrivateKey:
    pem = Path(path).read_bytes()
    return serialization.load_pem_private_key(pem, password=None)


def public_raw(private_key: Ed25519PrivateKey) -> str:
    raw = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.Raw, format=serialization.PublicFormat.Raw
    )
    return _b64url(raw)


def key_id(private_key: Ed25519PrivateKey, year: int) -> str:
    raw = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.Raw, format=serialization.PublicFormat.Raw
    )
    return f"k-{year}-{hashlib.sha256(raw).hexdigest()[:12]}"


def sign(value, private_key: Ed25519PrivateKey) -> str:
    return _b64url(private_key.sign(canonical_bytes(value)))
