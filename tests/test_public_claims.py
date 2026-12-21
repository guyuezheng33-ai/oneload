"""Judge-facing copy says only what the shipped code does.

Three guards:

- The README keeps its section headings. They were lost once (commit 3edabec), when every '#' in
  the file became a space and GitHub rendered the whole README as one long paragraph.
- Command comments inside the README's shell blocks keep their '#'. Without it, copying
  `npm run site:a   http://127.0.0.1:9201  quote-desk (the buyer's desk)` into bash is a syntax
  error, and `python -m qd numbers   regenerates NUMBERS.md` passes stray arguments.
- The pages a judge opens, the README and the Devpost copy do not repeat claims the public static
  sites cannot back: receipts settled on the static desk are not signed (the signed records are the
  daily seals, the supplier statements and the Python desk's receipts), the HTTP server is the
  Python standard library, four origins return the same desk receipt rather than the same receipt,
  and the five worked quotes are illustrative.
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "awp-workspace" / "awp" / "deploy" / "public"
RECEIPTS = ROOT / "awp-workspace" / "quote_desk_v2" / "artifacts" / "receipts"
# Docs outside test_artifacts_are_consistent.py's list that also cite receipt ids.
CITING = ("README.zh.md", "DEVPOST.md", "AI_DISCLOSURE.md", "PRODUCT.md", "PUBLIC_DEPLOY.md")

README_HEADINGS = (
    "# One Load",
    "## Run it",
    "## The four static sites",
    "## What is actually in the box",
    "## Data in this repository",
    "## Numbers you can recompute",
    "## Scope and limits",
    "## Docs",
    "## License",
)

FORBIDDEN = (
    "signed receipt that expires",
    "returns a signed receipt",
    "issues a signed receipt",
    "own signed receipt for every answer",
    "fastapi",
    "same receipt on all four",
    "five real quotes",
)

COMMAND = re.compile(r"\s*(node|npm|python|pwsh|bash|cd|Copy-Item)\b")
UNMARKED_COMMENT = re.compile(r"\S {3,}[^#\s]")


def judge_facing_texts():
    for page in sorted(PUBLIC.glob("*/*.html")):
        yield page, page.read_text(encoding="utf-8")
    for name in ("README.md", "DEVPOST.md"):
        path = ROOT / name
        yield path, path.read_text(encoding="utf-8")


class PublicClaimsTest(unittest.TestCase):
    def test_readme_keeps_its_headings(self):
        lines = (ROOT / "README.md").read_text(encoding="utf-8").splitlines()
        missing = [h for h in README_HEADINGS if not any(line.startswith(h) for line in lines)]
        self.assertEqual(missing, [], "README lost these headings: " + ", ".join(missing))

    def test_readme_command_comments_keep_their_hash(self):
        text = (ROOT / "README.md").read_text(encoding="utf-8")
        blocks = re.findall(r"```(?:bash|powershell|sh)\n(.*?)```", text, re.S)
        bad = [
            line.strip()
            for block in blocks
            for line in block.splitlines()
            if COMMAND.match(line) and UNMARKED_COMMENT.search(line)
        ]
        self.assertEqual(bad, [], "README command lines with a comment but no '#':\n" + "\n".join(bad))

    def test_every_cited_receipt_exists(self):
        missing = []
        for name in CITING:
            text = (ROOT / name).read_text(encoding="utf-8")
            missing += [
                f"{name}: {rid}"
                for rid in sorted(set(re.findall(r"rc_qd_[0-9a-f]{14}", text)))
                if not (RECEIPTS / f"{rid}.json").exists()
            ]
        self.assertEqual(missing, [], "cited receipt ids with no receipt file:\n" + "\n".join(missing))

    def test_chinese_readme_quotes_the_english_figures(self):
        # The Chinese README once read 696/696 and 9201-9206 where the English one reads 494/494 and
        # 9201-9204. Every N/N tally it quotes has to be one the English README also quotes.
        def tallies(name):
            text = (ROOT / name).read_text(encoding="utf-8")
            return {m.group(0) for m in re.finditer(r"\b(\d+)/(\d+)\b", text) if m.group(1) == m.group(2)}

        extra = sorted(tallies("README.zh.md") - tallies("README.md"))
        self.assertEqual(extra, [], "README.zh.md quotes tallies the English README does not: " + ", ".join(extra))

    def test_no_claim_the_static_sites_cannot_back(self):
        found = []
        for path, text in judge_facing_texts():
            lowered = text.lower()
            found += [f"{path.relative_to(ROOT)}: {p}" for p in FORBIDDEN if p in lowered]
        self.assertEqual(found, [], "\n".join(found))


if __name__ == "__main__":
    unittest.main()
