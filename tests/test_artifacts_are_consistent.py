"""Guards against the two defects that actually shipped in this repo.

1. Numbers drifting out of sync across documents (the public page still said "Ten cells,
   12,403 observations" after the grid grew to nineteen cells).
2. Evidence ids pointing at files that no longer exist (the repro scripts cited a receipt
   that a rebuild had deleted, and the four origins once minted the same receipt id).

Artifact-level only: no engine, no crypto, no network. Each test collects problems and
asserts once, so the file stays close to data checking rather than branching logic.
"""
from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DESK = ROOT / "awp-workspace" / "quote_desk_v2"
RECEIPTS = DESK / "artifacts" / "receipts"
RESPONSES = DESK / "artifacts" / "awp_responses"


def _json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _receipt_problems() -> list[str]:
    rows = [_json(p) for p in sorted(RECEIPTS.glob("rc_qd_*.json"))]
    return [r["receipt_id"] for r in rows if r["receipt_id"] + ".json" not in {p.name for p in RECEIPTS.glob("*.json")}] + [
        f"{r['receipt_id']}: bad hash" for r in rows if not r["snapshot_hash"].startswith("sha256:")
    ]


def _doc_problems() -> list[str]:
    stale = ["12,403", "十格", "十个价格带", "Ten cells", "三品类 × 三国"]
    docs = [ROOT / n for n in ("README.md", "SUBMISSION.md", "PRODUCT.md")]
    hits = [f"{p.name}: {t}" for p in docs for t in stale if t in p.read_text(encoding="utf-8")]
    return hits


def _cited_receipts() -> list[str]:
    pattern = re.compile(r"rc_qd_[0-9a-f]{14}")
    docs = [ROOT / n for n in ("README.md", "SUBMISSION.md", "HANDOVER.md", "ADOPTION.md")]
    docs += [ROOT / "awp-workspace" / "awp" / "SPEC.md", ROOT / "awp-workspace" / "awp" / "deploy" / "public" / "quote-desk" / "index.html"]
    cited = {m for p in docs if p.exists() for m in pattern.findall(p.read_text(encoding="utf-8"))}
    return sorted(c for c in cited if not (RECEIPTS / f"{c}.json").exists())


class ArtifactConsistencyTest(unittest.TestCase):
    def test_every_receipt_is_complete(self):
        self.assertEqual(_receipt_problems(), [])

    def test_origin_receipt_ids_do_not_collide(self):
        ids = [row["awp_receipt_id"] for row in _json(DESK / "artifacts" / "gates_b8_live.json")["per_origin"]]
        self.assertEqual((len(ids), len(set(ids))), (4, 4), ids)

    def test_archived_responses_are_signed(self):
        files = sorted(RESPONSES.glob("*.json"))
        self.assertEqual((len(files), sum(1 for p in files if _json(p)["response_sig"]["sig"])), (8, 8))

    def test_documents_do_not_contradict_the_grid(self):
        self.assertEqual(_doc_problems() + _cited_receipts(), [])


class ThreeSidedChecksTest(unittest.TestCase):
    """The trio the submission leans on: parity, throughput, and the gate table."""

    def test_both_parities_report_full_agreement(self):
        band = _json(DESK / "artifacts" / "band_parity_js.json")
        verdict = _json(DESK / "artifacts" / "verdict_parity_js.json")
        self.assertEqual((band["cells_compared"], band["cells_identical"]), (19, 19))
        self.assertEqual((verdict["cases"], verdict["cases_identical"]), (494, 494))

    def test_throughput_evidence_adds_up(self):
        run = _json(DESK / "artifacts" / "throughput_1k.json")
        total = sum(run["verdicts"].values())
        self.assertEqual((run["n"], run["distinct_receipts"], total), (1000, 1000, 1000))
        self.assertLess(run["p95_ms"], run["p99_ms"])

    def test_gate_table_passes_and_covers_nineteen_cells(self):
        gates = _json(DESK / "artifacts" / "gates.json")
        failed = [name for name, row in gates["checks"].items() if not row.get("pass", True)]
        self.assertTrue(gates["all_required_pass"], failed)
        self.assertEqual(len(gates["checks"]["B1"]["cells"]), 19)


if __name__ == "__main__":
    unittest.main()