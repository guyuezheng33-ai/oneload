"""lint 闸门：仓库自己的 ruff 配置必须一跑就过。

这不是风格洁癖：ruff.toml 里排除了 vendor / .forge_lock / cohort-proxy，
只对随产品交付的代码下判；配置一旦被改宽，这里会立刻红。
"""
from __future__ import annotations

import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class LintGate(unittest.TestCase):
    def test_ruff_check_passes(self) -> None:
        proc = subprocess.run([sys.executable, "-m", "ruff", "check", "."],
                              cwd=ROOT, capture_output=True, text=True, check=False)
        self.assertEqual(proc.returncode, 0, f"ruff 未通过：\n{proc.stdout}\n{proc.stderr}")

    def test_config_keeps_scope(self) -> None:
        text = (ROOT / "ruff.toml").read_text(encoding="utf-8")
        for excluded in ("awp-workspace/vendor", "cohort-proxy"):
            self.assertIn(excluded, text, f"ruff.toml 丢了排除项 {excluded}")


if __name__ == "__main__":
    unittest.main()