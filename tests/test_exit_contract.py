"""出口契约：护照、价格带矩阵、回执、判据 sha 都在磁盘上可核。

不 import qd（引擎依赖 numpy/cryptography），只读产物，保证任何一台机器
`python -m unittest discover -s tests -t .` 都能跑完。
"""
import hashlib
import json
import os
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PRODUCT = ROOT / "awp-workspace"
SKIP_PARTS = {"node_modules", "__pycache__", "vendor", "dist", "build",
              ".venv", ".venv-dev", "suppliers", ".git"}
PASSPORTS = ("meta.json", "index.json", "manifest.json")
# 可选：指向一份冻结判据目录（含 rubric.frozen.json + rubric.meta.json）。
# 不设置时这条测试自行跳过，仓库里不放任何本机路径。
_ENV_RUBRIC = os.environ.get("OAW_RUBRIC_DIR")
RUBRIC_DIR = Path(_ENV_RUBRIC) if _ENV_RUBRIC else None


def tables() -> list:
    return [p for p in PRODUCT.rglob("*.csv")
            if not any(part in SKIP_PARTS for part in p.parts)]


class ExitContractTest(unittest.TestCase):
    def test_every_table_has_passport_with_nature(self):
        found = tables()
        self.assertTrue(found, "没有找到 csv 表")
        for p in found:
            docs = [p.parent / n for n in PASSPORTS if (p.parent / n).is_file()]
            self.assertTrue(docs, "缺护照：" + str(p.relative_to(ROOT)))
            declared = False
            for doc in docs:
                obj = json.loads(doc.read_text(encoding="utf-8"))
                if isinstance(obj, dict) and obj.get("nature"):
                    declared = True
                files = obj.get("files") if isinstance(obj, dict) else None
                if isinstance(files, list) and files:
                    for item in files:
                        if isinstance(item, dict) and item.get("nature"):
                            declared = True
            self.assertTrue(declared, "护照没写 nature：" + str(doc.relative_to(ROOT)))

    def test_band_matrix_has_ten_cells(self):
        bands = json.loads((PRODUCT / "quote_desk_v2/artifacts/bands.json").read_text(encoding="utf-8"))
        self.assertEqual(len(bands), 19, "价格带矩阵应为 19 格（6x3 + C1/PHL）")
        for cell, row in bands.items():
            band = row["band"]
            self.assertLess(band["lo"], band["hi"], cell)
            self.assertEqual(band["unit"], "USD/kg", cell)
            self.assertLessEqual(row["median"], band["hi"], cell)
            self.assertGreaterEqual(row["median"], band["lo"], cell)

    def test_receipts_exist(self):
        receipts = list((PRODUCT / "quote_desk_v2/artifacts/receipts").glob("*.json"))
        self.assertGreaterEqual(len(receipts), 20, "回执数量不足")

    def test_b8_live_evidence_present(self):
        ev = PRODUCT / "quote_desk_v2/artifacts/gates_b8_live.json"
        self.assertTrue(ev.is_file(), "缺 B8 实测证据")
        obj = json.loads(ev.read_text(encoding="utf-8"))
        self.assertTrue(obj.get("one_desk_receipt"), "四个 origin 未共用同一张回执")
        ids = re.findall(r"rc_qd_[0-9a-f]{14}", json.dumps(obj, ensure_ascii=False))
        self.assertTrue(ids, "B8 证据里没有回执 id")

    def test_frozen_rubric_sha_matches_meta(self):
        if RUBRIC_DIR is None:
            self.skipTest("未设 OAW_RUBRIC_DIR，跳过冻结判据比对")
        frozen = RUBRIC_DIR / "rubric.frozen.json"
        meta = RUBRIC_DIR / "rubric.meta.json"
        if not frozen.is_file():
            self.skipTest("OAW_RUBRIC_DIR 下没有 rubric.frozen.json")
        sha = hashlib.sha256(frozen.read_bytes()).hexdigest()
        self.assertEqual(sha, json.loads(meta.read_text(encoding="utf-8"))["sha256"])


if __name__ == "__main__":
    unittest.main()
