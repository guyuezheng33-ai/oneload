"""多页一致 + 独立校验面：四站首页共用同一版式条；校验器不牵进引擎依赖。

不 import qd / 不 import cryptography：只读文件与 AST，保证任何一台机器
`python -m unittest discover -s tests -t .` 都能跑完。
"""
import ast
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITES = ROOT / "awp-workspace" / "awp" / "deploy" / "public"
PAGES = ("quote-desk", "greenbank", "southbay", "eastport")
CLAIM = "A food price expires."
VERIFIER = ROOT / "awp-workspace" / "awp" / "verify" / "awp_verify.py"
ENGINE_DEPS = {"numpy", "yaml", "pandas", "scipy", "qd"}


def band_of(html: str) -> str:
    start = html.index('<section class="oneload-band"')
    return re.sub(r'data-stage="\w+"', "", html[start:html.index("</section>", start)])


def imports_of(path: Path) -> set:
    found = set()
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            found |= {alias.name.split(".")[0] for alias in node.names}
        elif isinstance(node, ast.ImportFrom) and node.module and not node.level:
            found.add(node.module.split(".")[0])
    return found


class WebConsistencyTest(unittest.TestCase):
    def test_four_site_homepages_share_one_layout(self):
        pages = {name: (SITES / name / "index.html").read_text(encoding="utf-8") for name in PAGES}
        for name, html in pages.items():
            self.assertIn('data-one-load="v2"', html, "首页不是 v2 版式：" + name)
            self.assertIn(CLAIM, html, "首页缺首屏第一句：" + name)
        self.assertEqual(len({band_of(html) for html in pages.values()}), 1, "四站首页版式条不是同一份")

    def test_independent_verifier_pulls_no_engine_dependency(self):
        modules = imports_of(VERIFIER)
        self.assertEqual(modules & ENGINE_DEPS, set(), "独立校验器牵进了引擎依赖")
        self.assertIn("cryptography", modules, "校验器应只需要 cryptography 提供签名原语")


if __name__ == "__main__":
    unittest.main()