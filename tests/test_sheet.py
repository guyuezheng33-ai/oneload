"""一张单的三个时点：窗口、签砍、落单。

只读 qd/sheet.py 一个纯标准库模块，按文件路径加载，绕开包 __init__ 的依赖，
保证没装 numpy 的机器也能 `python -m unittest discover -s tests -t .` 跑完。
"""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("qd_sheet", ROOT / "awp-workspace/quote_desk_v2/qd/sheet.py")
sheet = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(sheet)

BAND = {"status": "ok", "median": 0.34, "snapshot_hash": "sha256:abc"}
STALE = {"tier": "aging", "band_effective": {"lo": 0.207922, "hi": 0.647949}}
LINE = {"commodity": "C1", "country": "SYR", "qty_tonnes": 20, "quote_usd_kg": 0.41}


class SheetTest(unittest.TestCase):
    def test_window_shortens_as_the_band_ages(self):
        fresh, aging, stale = (sheet._window(t) for t in ("fresh", "aging", "stale"))
        self.assertGreater(fresh[0], aging[0])
        self.assertGreater(aging[0], stale[0])
        self.assertGreater(fresh[1], stale[1])
        with self.assertRaises(ValueError):
            sheet._window("expired")

    def test_only_the_current_stage_is_editable(self):
        doc = sheet.build("2026-11-22", [sheet.row(LINE, BAND, STALE, "2026-11-22")])
        self.assertEqual(doc["stage"], "order")
        moved = sheet.advance(doc, "stock")
        self.assertEqual(moved["stage"], "stock")
        with self.assertRaises(ValueError):
            sheet.advance(doc, "ship")

    def test_customer_line_signs_only_inside_the_band(self):
        inside = sheet.customer_line(0.30, 0.60, 0.647949, 10)
        self.assertEqual(inside["decision"], "sign")
        over = sheet.customer_line(0.30, 0.70, 0.647949, 10)
        self.assertEqual(over["decision"], "cut")
        thin = sheet.customer_line(0.60, 0.55, 0.647949, 10)
        self.assertEqual(thin["decision"], "cut")
        self.assertLess(thin["margin_usd"], 0)

    def test_place_writes_a_sheet_that_reads_back(self):
        row = sheet.row(LINE, BAND, STALE, "2026-11-22")
        self.assertEqual(row["sell_by"], "2026-11-25")
        self.assertAlmostEqual(row["floor_usd_kg"], round(0.207922 * 0.92, 4))
        with tempfile.TemporaryDirectory() as tmp:
            path = sheet.place(sheet.build("2026-11-22", [row]), Path(tmp))
            self.assertTrue(path.exists())
            self.assertEqual(sheet.load(path)["rows"][0]["cell"], "C1/SYR")
            self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["stage"], "order")

    def test_place_refuses_empty_and_zero_quantity(self):
        with self.assertRaises(ValueError):
            sheet.place(sheet.build("2026-11-22", []))
        zero = sheet.row({**LINE, "qty_tonnes": 0}, BAND, STALE, "2026-11-22")
        with self.assertRaises(ValueError):
            sheet.place(sheet.build("2026-11-22", [zero]))
        no_band = sheet.row(LINE, {"status": "error", "reason": "unknown_cell"}, STALE, "2026-11-22")
        self.assertEqual(no_band["status"], "no_band")


if __name__ == "__main__":
    unittest.main()