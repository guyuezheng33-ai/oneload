"""Independent AWP verifier in Python.

This exists to be a second implementation, not a wrapper: it re-derives JCS bytes itself and
verifies Ed25519 with `cryptography`, so a receipt that only this file accepts is a receipt
whose bytes agree across two languages. Used by the conformance suite (black-box) and by the
"offline" gate (A6): no network call, no issuer involvement.
"""

from __future__ import annotations

import json
import sys
from base64 import urlsafe_b64decode
from hashlib import sha256

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

# --- JCS (RFC 8785), the subset AWP emits ------------------------------------------------


def _number(value) -> str:
    if isinstance(value, bool):  # bool check must precede int
        raise TypeError("bool is not a number")
    if isinstance(value, int):
        return str(value)
    # ECMAScript Number::toString differs from Python repr in two visible ways: integral
    # floats lose their ".0", and exponent zero-padding is dropped. AWP payloads carry
    # ordinary prices and integers, and anything outside that is rejected rather than guessed.
    if value != value or value in (float("inf"), float("-inf")):
        raise ValueError("non-finite number cannot be canonicalized")
    if value == 0:
        return "0"
    if value == int(value) and abs(value) < 1e21:
        return str(int(value))
    text = repr(value)
    if "e" in text or "E" in text:
        mantissa, exp = text.split("e")
        sign = "-" if exp.startswith("-") else "+"
        digits = exp.lstrip("+-").lstrip("0") or "0"
        return f"{mantissa}e{sign}{digits}" if sign == "+" else f"{mantissa}e-{digits}"
    return text


def _string(value: str) -> str:
    # json.dumps with ensure_ascii=False escapes quotes/backslashes/control chars the way JCS
    # wants, and leaves non-ASCII alone.
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def canonical(value) -> str:
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, (int, float)):
        return _number(value)
    if isinstance(value, str):
        return _string(value)
    if isinstance(value, list):
        return "[" + ",".join(canonical(item) for item in value) + "]"
    if isinstance(value, dict):
        items = [f"{_string(key)}:{canonical(value[key])}"
                 for key in sorted(value.keys(), key=lambda k: k.encode("utf-16-be"))]
        return "{" + ",".join(items) + "}"
    raise TypeError(f"cannot canonicalize {type(value)!r}")


def canonical_bytes(value) -> bytes:
    return canonical(value).encode("utf-8")


def digest(value) -> str:
    return "sha256:" + urlsafe_b64encode_sha(canonical_bytes(value))


def urlsafe_b64encode_sha(data: bytes) -> str:
    import base64

    return base64.urlsafe_b64encode(sha256(data).digest()).decode().rstrip("=")


# --- Ed25519 -----------------------------------------------------------------------------


def _b64(text: str) -> bytes:
    return urlsafe_b64decode(text + "=" * (-len(text) % 4))


def verify_sig(payload, signature_b64url: str, public_raw_b64url: str) -> bool:
    key = Ed25519PublicKey.from_public_bytes(_b64(public_raw_b64url))
    try:
        key.verify(_b64(signature_b64url), payload)
        return True
    except (InvalidSignature, ValueError):
        return False


# --- Documents ---------------------------------------------------------------------------


def verify_manifest(manifest: dict) -> dict:
    reasons = []
    sig = manifest.get("manifest_sig") or {}
    key = next((k for k in manifest.get("keys", []) if k.get("key_id") == sig.get("key_id")), None)
    if not key:
        return {"ok": False, "reasons": ["manifest_sig_missing"], "tier": "untrusted", "pub": None}
    # Presence of method_hash is checked before the signature, on purpose: a manifest that
    # cannot name the method it binds is not attestable, so it must never read as "trusted".
    reasons = reasons + [f"method_hash_missing:{cap.get('name')}"
                         for cap in manifest.get("capabilities", []) if not cap.get("method_hash")]
    if reasons:
        return {"ok": False, "reasons": reasons, "tier": "unverified", "pub": key["pub"], "key_id": key["key_id"]}
    body = {k: v for k, v in manifest.items() if k != "manifest_sig"}
    if not verify_sig(canonical_bytes(body), sig.get("sig", ""), key["pub"]):
        return {"ok": False, "reasons": ["sig_invalid"], "tier": "untrusted", "pub": key["pub"]}
    return {"ok": True, "reasons": [], "tier": "unverified", "pub": key["pub"], "key_id": key["key_id"]}


def verify_receipt(receipt: dict, public_raw: str) -> dict:
    reasons = []
    body = {k: v for k, v in receipt.items() if k != "sig"}
    if not verify_sig(canonical_bytes(body), (receipt.get("sig") or {}).get("sig", ""), public_raw):
        reasons.append("sig_invalid")
    actual = digest(receipt["output"]) if "output" in receipt else None
    if receipt.get("output_hash") != actual:
        reasons.append("output_hash_mismatch")
    return {"ok": not reasons, "reasons": reasons, "output_hash": actual, "checks": {"signature": "sig_invalid" not in reasons, "output_hash": receipt.get("output_hash") == actual}}


def main(argv: list[str]) -> int:
    if len(argv) < 3:
        print("usage: awp_verify.py <manifest|receipt> <file> [pub_raw]", file=sys.stderr)
        return 2
    kind, path = argv[1], argv[2]
    with open(path, encoding="utf-8") as handle:
        doc = json.loads(handle.read())
    if kind == "manifest":
        result = verify_manifest(doc)
    else:
        pub = argv[3] if len(argv) > 3 else None
        if not pub:
            print("a receipt needs the issuer's public raw key as the third argument", file=sys.stderr)
            return 2
        result = verify_receipt(doc, pub)
    print(json.dumps(result, indent=2))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
