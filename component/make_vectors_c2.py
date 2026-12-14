"""Add the second corridor to the published conformance vectors.

The vectors in the top-level `band`/`cases` are the Philippine tomato corridor, unchanged, so
anything written against v1 keeps working. This appends `secondCorridor`: the Malaysian onion
band from artifacts/band_mys_onion.json and twelve cases whose expected numbers were derived
from the rule by hand (rounding: landed 2 dp, deltaPct 1 dp), not captured from an
implementation — a vector captured from the code cannot catch the code.

Run: .venv/Scripts/python.exe component/make_vectors_c2.py
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ART = ROOT / "awp-workspace" / "quote_desk_v2" / "artifacts" / "band_mys_onion.json"
VEC = ROOT / "component" / "vectors.json"

BAND = json.loads(ART.read_text(encoding="utf-8"))["band"]
# The published band, without the artifact-only prose fields.
BAND = {k: BAND[k] for k in (
    "idNote", "origin", "scope", "low", "high", "median", "ci_low", "ci_high", "ciNote",
    "samples", "markets", "sampleUnit", "window", "asOf", "asOfFreshest", "method",
    "engine", "outOfSample", "fx", "native", "provider", "season",
)}


def quote(uid, unit, freight, cold, cert):
    return {
        "id": uid,
        "supplier": "vector",
        "origin": "MYS-JHR",
        "band": "band-mys-onion",
        "unitPrice": unit,
        "freight": freight,
        "coldChain": cold,
        "certificate": cert,
        "leadDays": 3,
    }


def expect(verdict, landed=None, delta=None, missing=None):
    return {"verdict": verdict, "landed": landed, "deltaPct": delta, "missing": missing or []}


CASES = [
    # A complete quote inside the band: 1.02 + 0.12 + 0.05 = 1.19 landed, judged on 1.02.
    {"id": "c2-01 complete quote inside the band",
     "quote": quote("V-201", 1.02, 0.12, 0.05, True), "expect": expect("PASS", 1.19)},
    # Two cost lines missing: no comparison, no landed total, both holes named.
    {"id": "c2-02 cold chain and certificate missing",
     "quote": quote("V-202", 0.92, 0.10, None, False), "expect": expect("INCOMPLETE", None, None,
                                                                     ["cold-chain surcharge", "origin certificate"])},
    # 1.78 against a top of 1.675: 6.3% over, one decimal.
    {"id": "c2-03 above the top of the band",
     "quote": quote("V-203", 1.78, 0.11, 0.06, True), "expect": expect("FAIL", 1.95, 6.3)},
    # The edges themselves are inside: the range is inclusive on both ends.
    {"id": "c2-04 exactly at the low edge",
     "quote": quote("V-204", 0.836, 0.10, 0.05, True), "expect": expect("PASS", 0.99)},
    {"id": "c2-05 exactly at the high edge",
     "quote": quote("V-205", 1.675, 0.10, 0.05, True), "expect": expect("PASS", 1.83)},
    # One thousandth outside either edge: still a refusal, still printed with a sign.
    {"id": "c2-06 one thousandth over the high edge",
     "quote": quote("V-206", 1.676, 0.10, 0.05, True), "expect": expect("FAIL", 1.83, 0.1)},
    {"id": "c2-07 one thousandth under the low edge",
     "quote": quote("V-207", 0.835, 0.10, 0.05, True), "expect": expect("FAIL", 0.99, -0.1)},
    # A freight bill that dwarfs the produce must not turn a PASS into anything else: the band
    # speaks about the onion, not about the truck.
    {"id": "c2-08 freight three times the unit price",
     "quote": quote("V-208", 1.20, 3.00, 0.05, True), "expect": expect("PASS", 4.25)},
    # Zero is a number, not a hole.
    {"id": "c2-09 zero freight and zero cold chain",
     "quote": quote("V-209", 0.90, 0, 0, True), "expect": expect("PASS", 0.9)},
    {"id": "c2-10 freight missing",
     "quote": quote("V-210", 1.10, None, 0.05, True), "expect": expect("INCOMPLETE", None, None, ["freight"])},
    {"id": "c2-11 certificate missing",
     "quote": quote("V-211", 1.10, 0.10, 0.05, False), "expect": expect("INCOMPLETE", None, None,
                                                                      ["origin certificate"])},
    # The median itself.
    {"id": "c2-12 exactly at the median",
     "quote": quote("V-212", 1.078, 0.10, 0.05, True), "expect": expect("PASS", 1.23)},
]


def main() -> int:
    doc = json.loads(VEC.read_text(encoding="utf-8"))
    doc["secondCorridor"] = {
        "name": "C4/MYS red onion — the same rule on a second provider",
        "month": 11,
        "band": BAND,
        "cases": CASES,
    }
    VEC.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {VEC}: {len(doc['cases'])} PHL vectors + {len(CASES)} MYS vectors")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())