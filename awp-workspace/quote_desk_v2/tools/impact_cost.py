"""CLI: false-accept cost of a band, and of a stale band, on the forward holdout months."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from qd import falsepass, normalize  # noqa: E402
from qd.config import Config  # noqa: E402


def main() -> int:
    config = Config.load()
    observations = normalize.load_admitted()
    report = falsepass.run(config, observations)
    out = ROOT / "artifacts" / "impact_cost.json"
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")

    print(f"{'cell':10} {'n':5} " + " ".join(f"{x:>6}" for x in report["overcharges"]) + "   aged")
    for key, cell in report["cells"].items():
        if cell.get("status") != "ok":
            print(f"{key:10} {cell.get('status')}")
            continue
        raw = " ".join(f"{cell['false_accept_raw'][x]:6.3f}" for x in report["overcharges"])
        aged = " ".join(f"{cell['false_accept_aged'][x]:6.3f}" for x in report["overcharges"])
        print(f"{key:10} {cell['n_test']:5} {raw}   {aged}")

    o = report["overall"]
    print(f"\noverall n={o['n_test_market_months']} raw={o['false_accept_raw']} aged={o['false_accept_aged']}")
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())