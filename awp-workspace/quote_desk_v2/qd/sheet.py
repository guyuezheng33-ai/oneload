"""一车货：一张单，三个时点（订 / 在库 / 交）。

主题层：老板在同一张单上做三次决定——进多少、几天内出手、机构客户那行签不签。
依据层（降级）：每行只带三个数（带下、带上、保底价）与一个时效档位，落单时随单写盘。
"""
from __future__ import annotations

import json
from datetime import date, timedelta
from pathlib import Path

_STAGES = ("order", "stock", "ship")
# 越旧越难卖：允许的出手窗口越短，保底价折得越深
_WINDOW = {"fresh": (5, 1.00), "aging": (3, 0.92), "stale": (2, 0.85)}
SHEETS = Path(__file__).resolve().parents[1] / "artifacts" / "sheets"


def _window(tier: str) -> tuple[int, float]:
    """时效档位 → 还能卖几天、保底价打几折；过期档不给窗口。"""
    if tier not in _WINDOW:
        raise ValueError(f"no_window:{tier}")
    return _WINDOW[tier]


def row(line: dict, band_doc: dict, stale: dict, as_of: str) -> dict:
    """一行：量、报价、能卖几天、保底价；依据只有三个数加一个档位。"""
    base = {"cell": f"{line['commodity']}/{line['country']}",
            "qty_tonnes": float(line["qty_tonnes"]),
            "quote_usd_kg": float(line["quote_usd_kg"])}
    if band_doc.get("status") != "ok":
        return {**base, "status": "no_band", "why": band_doc.get("reason") or band_doc.get("status")}
    try:
        days, keep = _window(stale.get("tier", ""))
    except ValueError:
        return {**base, "status": "no_window", "why": stale.get("tier")}
    lo, hi = stale["band_effective"]["lo"], stale["band_effective"]["hi"]
    return {**base, "status": "ok", "tier": stale["tier"], "band": [lo, hi],
            "median": band_doc["median"], "sell_days": days,
            "sell_by": (date.fromisoformat(as_of) + timedelta(days=days)).isoformat(),
            "floor_usd_kg": round(float(lo) * keep, 4), "snapshot": band_doc.get("snapshot_hash")}


def customer_line(cost_usd_kg: float, unit_price: float, band_hi: float, qty_tonnes: float) -> dict:
    """客户那行签不签：价在带内且不亏才签，否则砍。"""
    margin = (float(unit_price) - float(cost_usd_kg)) * float(qty_tonnes) * 1000.0
    inside = float(unit_price) <= float(band_hi)
    return {"decision": "sign" if inside and margin >= 0 else "cut",
            "margin_usd": round(margin, 2), "over_band": (not inside)}


def advance(sheet: dict, stage: str) -> dict:
    """按 订 → 在库 → 交 走，只能一步，不许跳回。"""
    if stage not in _STAGES or _STAGES.index(stage) != _STAGES.index(sheet.get("stage", "order")) + 1:
        raise ValueError(f"cannot_advance:{sheet.get('stage')}->{stage}")
    return {**sheet, "stage": stage}


def build(as_of: str, rows: list[dict], customer: dict | None = None) -> dict:
    return {"as_of": as_of, "stage": "order", "rows": rows, "customer": customer,
            "total_tonnes": round(sum(r["qty_tonnes"] for r in rows), 3),
            "blocked": [r["cell"] for r in rows if r["status"] != "ok"]}


def place(sheet: dict, out_dir: Path | None = None) -> Path:
    """落单：拒绝空单与零量，落盘后可被读回。"""
    rows = sheet.get("rows") or []
    if not rows:
        raise ValueError("empty_sheet")
    if any(float(r["qty_tonnes"]) <= 0 for r in rows):
        raise ValueError("zero_qty")
    out = Path(out_dir or SHEETS)
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"sh_{sheet['as_of'].replace('-', '')}_{len(rows)}r.json"
    path.write_text(json.dumps({**sheet, "sheet_id": path.stem}, ensure_ascii=False,
                               indent=2, sort_keys=True), encoding="utf-8")
    return path


def load(path: Path) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))