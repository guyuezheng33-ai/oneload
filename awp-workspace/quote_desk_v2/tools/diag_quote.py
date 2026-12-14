import json

from qd.serve import Desk

desk = Desk()
quote = {
    "quote_id": "http_probe_1",
    "commodity": "C1",
    "grade": "RTL-A",
    "quote_date": "2026-11-22",
    "price": {"value": 0.41, "unit": "USD/kg", "incoterm": "RETAIL_DOMESTIC"},
    "qty": {"value": 20, "unit": "t"},
    "destination": {"country": "SYR", "port": "LATTAKIA"},
    "supplier": {"id_hash": "sha256:probe", "origin": "http://127.0.0.1:9300"},
}
doc = desk.quote(quote)
print(json.dumps({k: doc.get(k) for k in ("receipt_id", "verdict", "band", "staleness", "verdict_reason")},
                 ensure_ascii=False, indent=2))
