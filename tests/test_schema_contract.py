"""The published JSON Schema must accept what the product actually emits.

Written for unittest (CI runs `python -m unittest discover -s tests -t .`) and skipped
when jsonschema is not installed, so a bare dev venv stays green. What this pins:
every receipt in artifacts/receipts and every captured origin response in
artifacts/awp_responses validates against awp/spec/quote.verdict.schema.json, using
the same sub-schema split the published tool uses (`#/$defs/quoteReceipt` and
`#/$defs/response`).
"""
from __future__ import annotations

import json
import unittest
from pathlib import Path

try:
    import jsonschema
except ImportError:  # pragma: no cover - dev convenience
    jsonschema = None

ROOT = Path(__file__).resolve().parents[1]
SCHEMA_PATH = ROOT / "awp-workspace" / "awp" / "spec" / "quote.verdict.schema.json"
RECEIPTS = ROOT / "awp-workspace" / "quote_desk_v2" / "artifacts" / "receipts"
RESPONSES = ROOT / "awp-workspace" / "quote_desk_v2" / "artifacts" / "awp_responses"


def _validator(ref: str):
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    doc = {k: v for k, v in schema.items() if k not in ("oneOf", "$id")}
    doc["$ref"] = ref
    return jsonschema.Draft202012Validator(doc)


def _problems(folder: Path, ref: str) -> list[str]:
    files = sorted(folder.glob("*.json"))
    validator = _validator(ref)
    out = []
    for path in files:
        doc = json.loads(path.read_text(encoding="utf-8"))
        errors = sorted(validator.iter_errors(doc), key=lambda e: list(e.absolute_path))
        if errors:
            out.append(f"{path.name}: {list(errors[0].absolute_path)} {errors[0].message[:120]}")
    return out


@unittest.skipUnless(jsonschema is not None, "jsonschema not installed")
class SchemaContractTest(unittest.TestCase):
    def test_schema_accepts_every_receipt(self):
        self.assertTrue(list(RECEIPTS.glob("*.json")), f"no receipts under {RECEIPTS}")
        self.assertEqual(_problems(RECEIPTS, "#/$defs/quoteReceipt"), [])

    def test_schema_accepts_every_origin_response(self):
        self.assertTrue(list(RESPONSES.glob("*.json")), f"no responses under {RESPONSES}")
        self.assertEqual(_problems(RESPONSES, "#/$defs/response"), [])


if __name__ == "__main__":
    unittest.main()