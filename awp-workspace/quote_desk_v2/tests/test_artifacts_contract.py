"""Guards on the committed artifacts.

`artifacts/bands.json` and `artifacts/receipts/` are the only proof a reader can
check without downloading 156 MB of source data, so they have to stay
internally consistent after any regeneration. These assertions are cheap and
catch the failure that matters: a band that no longer brackets its own median,
a receipt that traces to a band nobody can find, or a document that points at a
module that has been renamed.

They run on the committed files only; nothing here reads `raw/` or `data/`.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BANDS = ROOT / "artifacts" / "bands.json"
RECEIPTS = ROOT / "artifacts" / "receipts"

VERDICTS = {"within", "above", "below", "insufficient_data"}


def _bands() -> dict:
    return json.loads(BANDS.read_text(encoding="utf-8"))


def _receipts() -> list[dict]:
    return [
        json.loads(p.read_text(encoding="utf-8"))
        for p in sorted(RECEIPTS.glob("rc_qd_*.json"))
    ]


def test_every_cell_is_ordered():
    cells = _bands()
    assert len(cells) == 19, len(cells)
    for key, cell in cells.items():
        band = cell["band"]
        assert band["lo"] < cell["median"] < band["hi"], key
        assert band["lo"] > 0, key
        assert band["unit"] == "USD/kg", key


def test_band_brackets_its_own_ci():
    for key, cell in _bands().items():
        lo, hi = cell["ci95"]
        band = cell["band"]
        assert band["lo"] <= lo <= cell["median"] <= hi <= band["hi"], key


def test_out_of_sample_coverage_stays_in_a_believable_range():
    cells = _bands()
    covered = [c["oos_covered"] for c in cells.values()]
    assert len(covered) == len(cells)
    assert all(0.55 <= x <= 0.95 for x in covered), (min(covered), max(covered))


def test_one_params_hash_across_all_cells():
    hashes = {c["params_hash"] for c in _bands().values()}
    assert len(hashes) == 1, hashes
    assert next(iter(hashes)).startswith("sha256:")


def test_receipts_trace_back_to_the_committed_bands():
    hashes = {c["params_hash"] for c in _bands().values()}
    receipts = _receipts()
    assert len(receipts) >= 20, len(receipts)
    for receipt in receipts:
        assert receipt["params_hash"] in hashes, receipt["receipt_id"]
        assert receipt["verdict"] in VERDICTS, receipt["receipt_id"]


def test_receipts_are_signed_and_named():
    for receipt in _receipts():
        assert re.fullmatch(r"rc_qd_[0-9a-f]{14}", receipt["receipt_id"]), receipt["receipt_id"]
        sig = receipt["sig"]
        assert sig.get("alg") and sig.get("key_id") and sig.get("sig"), receipt["receipt_id"]
        assert receipt["snapshot_hash"].startswith("sha256:"), receipt["receipt_id"]


def test_architecture_doc_names_only_real_modules():
    doc = (ROOT / "ARCHITECTURE.md").read_text(encoding="utf-8")
    assert doc.count("```") % 2 == 0, "unbalanced code fence"
    assert "mermaid" in doc
    named = set(re.findall(r"qd/([a-z_]+)\.py", doc))
    assert named, "architecture doc names no modules"
    for module in sorted(named):
        assert (ROOT / "qd" / f"{module}.py").is_file(), module