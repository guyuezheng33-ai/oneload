"""CLI: run the forward holdout and write artifacts/holdout_3m.json."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from qd import holdout, normalize  # noqa: E402
from qd.config import Config  # noqa: E402


def main() -> int:
    config = Config.load()
    observations = normalize.load_admitted()
    published_path = ROOT / "artifacts" / "bands.json"
    published = json.loads(published_path.read_text(encoding="utf-8")) if published_path.exists() else {}
    report = holdout.run(config, observations, published)
    out = ROOT / "artifacts" / "holdout_3m.json"
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")

    print(f"{'cell':10} {'cutoff':11} {'test':5} {'n':4} {'raw':>6} {'aged':>6} {'mape':>7} {'drift':>7}")
    for key, cell in report["cells"].items():
        if cell.get("status") != "ok":
            print(f"{key:10} {cell.get('cutoff', '-'):11} {cell.get('status')}")
            continue
        drift = cell["median_drift"]
        drift_text = f"{drift:+7.3f}" if drift is not None else "      -"
        print(
            f"{key:10} {cell['cutoff']:11} {len(cell['test_months']):5} {cell['n_test']:4} "
            f"{cell['coverage_raw']:6.3f} {cell['coverage_aged']:6.3f} "
            f"{cell['mape_vs_median']:7.3f} {drift_text}"
        )
    o = report["overall"]
    print(
        f"\noverall: {o['cells_ok']}/{o['cells_total']} cells, {o['n_test_market_months']} test market-months, "
        f"coverage raw {o['coverage_raw']}, aged {o['coverage_aged']}, mape {o['mape_vs_median']}"
    )
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())