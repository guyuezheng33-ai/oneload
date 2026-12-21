"""The browser desk's data-age rule is the engine's, number for number.

awp-workspace/awp/deploy/public/quote-desk/evidence-age.js re-implements qd.staleness.model for the
desk's band. This test runs both on the same band at the ages that decide something (7, 38, 62, 68,
88 and 91 days after the band's newest price) and compares every field to six decimals. The engine
runs in its own directory with the interpreter running this test; the JavaScript runs under node,
which also supplies the band exactly as the page ships it. Without node on PATH the test skips and
says so.
"""
import json
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
QD = ROOT / "awp-workspace" / "quote_desk_v2"
DESK = ROOT / "awp-workspace" / "awp" / "deploy" / "public" / "quote-desk"
AGES = (7, 38, 62, 68, 88, 91)

BROWSER = r"""
const [deskHref, ages] = process.argv.slice(1);
const { BANDS } = await import(new URL("data/bands.js", deskHref));
const { addDays, commodityOf, evidenceAge } = await import(new URL("evidence-age.js", deskHref));
const band = BANDS["band-phl-11"];
const dates = JSON.parse(ages).map((age) => addDays(band.asOfFreshest, age));
console.log(JSON.stringify({
  band: { low: band.low, high: band.high, median: band.median, asOfFreshest: band.asOfFreshest, commodity: commodityOf(band) },
  dates,
  js: dates.map((date) => evidenceAge(band, date)),
}));
"""

ENGINE = r"""
import json, sys
from qd.config import Config
from qd.staleness import model
band, dates = json.loads(sys.argv[1]), json.loads(sys.argv[2])
doc = {"commodity": band["commodity"], "band": {"lo": band["low"], "hi": band["high"]},
       "median": band["median"], "staleness_inputs": {"as_of_freshest": band["asOfFreshest"]}}
config = Config.load()
print(json.dumps([model(doc, d, config) for d in dates]))
"""


def run(cmd, cwd):
    proc = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8", check=False)
    if proc.returncode != 0:
        raise AssertionError(f"{cmd[0]} failed:\n{proc.stdout}\n{proc.stderr}")
    return json.loads(proc.stdout)


class EvidenceAgeParity(unittest.TestCase):
    def test_browser_matches_engine_on_the_board_band(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node is not on PATH, so the browser side cannot run here")
        browser = run([node, "--input-type=module", "-e", BROWSER, DESK.as_uri() + "/", json.dumps(AGES)], ROOT)
        engine = run([sys.executable, "-c", ENGINE, json.dumps(browser["band"]), json.dumps(browser["dates"])], QD)
        self.assertEqual(len(engine), len(AGES))
        for age, js, py in zip(AGES, browser["js"], engine, strict=True):
            where = f"{age} days ({js['quoteDate']})"
            self.assertEqual(js["ageDays"], py["age_days"], where)
            self.assertEqual(js["tier"], py["tier"], where)
            self.assertEqual(js["widthInflation"], py["width_inflation"], where)
            self.assertEqual(js["bandAged"]["low"], py["band_effective"]["lo"], where)
            self.assertEqual(js["bandAged"]["high"], py["band_effective"]["hi"], where)
            self.assertEqual(js["contractual"], py["contractual_use"], where)
            self.assertEqual(js["exploratory"], py["exploratory"], where)
        tiers = [js["tier"] for js in browser["js"]]
        self.assertEqual(tiers, ["fresh", "aging", "stale", "stale", "stale", "expired"])


if __name__ == "__main__":
    unittest.main()
