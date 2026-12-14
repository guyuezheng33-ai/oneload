"""Validate every published receipt against awp/spec/quote.verdict.schema.json.

Usage:
    python awp-workspace/awp/spec/check_schema.py            # all receipts
    python awp-workspace/awp/spec/check_schema.py <file>...  # specific files

Exit 0 only when every file matches. This is the shape half of the spec; the
signature half is `python -m qd verify` (Python) or awp/spec/awp_verify.py.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

try:
    import jsonschema
except ImportError:  # pragma: no cover - dev convenience only
    sys.exit("needs jsonschema: python -m pip install jsonschema")

HERE = Path(__file__).resolve().parent
SCHEMA = json.loads((HERE / "quote.verdict.schema.json").read_text(encoding="utf-8"))
RECEIPTS = HERE.parents[1] / "quote_desk_v2" / "artifacts" / "receipts"


def _validator(ref: str) -> jsonschema.Draft202012Validator:
    doc = {k: v for k, v in SCHEMA.items() if k not in ("oneOf", "$id")}
    doc["$ref"] = ref
    return jsonschema.Draft202012Validator(doc)


def main(argv: list[str]) -> int:
    as_responses = "--responses" in argv
    argv = [a for a in argv if a != "--responses"]
    if as_responses:
        folder = Path(argv[0]) if argv else RECEIPTS.parent / "awp_responses"
        files = [p for p in sorted(folder.glob("*.json")) if p.name != "main"]
        ref, noun = "#/$defs/response", "responses"
    else:
        files = [Path(p) for p in argv] or sorted(RECEIPTS.glob("*.json"))
        ref, noun = "#/$defs/quoteReceipt", "receipts"
    if not files:
        sys.exit(f"no {noun} found")
    validator = _validator(ref)
    bad = 0
    for path in files:
        doc = json.loads(path.read_text(encoding="utf-8"))
        errors = sorted(validator.iter_errors(doc), key=lambda e: list(e.absolute_path))
        if errors:
            bad += 1
            print(f"FAIL {path.name}: {errors[0].message[:160]}")
        else:
            print(f"ok   {path.name}")
    print(f"\n{len(files) - bad}/{len(files)} {noun} match quote.verdict.schema.json")
    return 0 if bad == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
