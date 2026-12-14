"""HTTP surface of the desk: the four endpoints the design document promises.

`GET  /v1/health`
`GET  /v1/band?commodity=C1&country=SYR&as_of=2026-11-22`
`POST /v1/quote`                     (JSON quote in, judged quote + receipt id out)
`GET  /v1/receipt/{receipt_id}`      (exact bytes that were signed)
`GET  /v1/oos`                       (walk-forward out-of-sample table)
`GET  /v1/params`                    (parameter fingerprint, so a caller can pin it)

Everything is served from artefacts on disk plus the same Python code the CLI uses; there is no
second implementation of the estimator behind HTTP. Standard library only, so the desk runs
anywhere Python does.
"""
from __future__ import annotations

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from . import band, normalize, receipt, verdict
from . import sheet as sheet_mod
from .config import ROOT, Config
from .staleness import model as staleness_model

ARTIFACTS = ROOT / "artifacts"
DATA = ROOT / "data"
RUNTIME = ARTIFACTS / "runtime"


def _load(path: Path, default=None):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


class Desk:
    """All state the endpoints need, loaded once per process."""

    def __init__(self) -> None:
        self.config = Config.load()
        self.bands = _load(ARTIFACTS / "bands.json", {})
        self.normalize_report = _load(DATA / "normalize_report.json", {"cells": {}})
        self.backtest = _load(DATA / "backtest.json", {"commodities": {}})
        self.keys = {b["receipt_id"]: b for b in _load(ARTIFACTS / "receipt_index.json", [])}
        self._snapshot_cache: dict[str, list[dict]] = {}

    # --- data -------------------------------------------------------------------------------
    def snapshot_observations(self, commodity: str, country: str) -> list[dict]:
        key = f"{commodity}_{country}"
        if key not in self._snapshot_cache:
            snap = _load(DATA / "snapshots" / f"{key}.json", {})
            self._snapshot_cache[key] = snap.get("observations", [])
        return self._snapshot_cache[key]

    def observations(self) -> list[dict]:
        if not hasattr(self, "_observations"):
            self._observations = normalize.load_admitted()
        return self._observations

    # --- endpoints --------------------------------------------------------------------------
    def band_for(self, commodity: str, country: str, as_of: str) -> dict:
        obs = self.snapshot_observations(commodity, country)
        if not obs:
            return {"status": "error", "reason": "unknown_cell"}
        return band.estimate(obs, self.config, commodity, country, as_of)

    def matrix(self, as_of: str) -> dict:
        """All ten cells at one reference date: band, staleness, effective band, and the gate result.

        The page reads this instead of re-implementing the tier maths in JavaScript — one authority,
        one place where a boundary could be wrong.
        """
        rows = {}
        for key in sorted(self.bands):
            commodity, country = key.split("/")
            band_doc = self.band_for(commodity, country, as_of)
            if band_doc.get("status") != "ok":
                rows[key] = {"cell": key, "status": band_doc.get("status"),
                             "reason": band_doc.get("reason"), "band": None, "staleness": None}
                continue
            stale = staleness_model(band_doc, as_of, self.config)
            rows[key] = {
                "cell": key,
                "status": "ok",
                "band": band_doc["band"],
                "median": band_doc["median"],
                "ci95": band_doc["ci95"],
                "stats": {k: band_doc["stats"][k] for k in ("n_obs", "n_markets", "dispersion_cv")},
                "staleness": stale,
                "snapshot_hash": band_doc["snapshot_hash"],
            }
        return {"as_of": as_of, "params_hash": self.config.params_hash, "cells": rows}

    def quote(self, quote: dict) -> dict:
        key = f"{quote['commodity']}/{quote['destination']['country']}"
        cell = self.bands.get(key)
        if cell is None:
            return {"error": "unknown_cell", "cell": key}
        fail = float(self.normalize_report["cells"].get(key, {}).get("fail_rate", 0.0))
        judged = verdict.judge(quote, cell, self.config, self.observations(), fail)
        doc = receipt.build(quote, judged, cell, self.config, trace_ref=cell.get("normalize_trace_ref"))
        receipt.write(doc, RUNTIME / f"{doc['receipt_id']}.json")
        return doc

    def sheet_rows(self, lines: list[dict], as_of: str) -> list[dict]:
        """把每一行报价翻成一张单上的行：量、能卖几天、保底价，外加一格依据。"""
        rows = []
        for line in lines:
            band_doc = self.band_for(line["commodity"], line["country"], as_of)
            stale = (staleness_model(band_doc, as_of, self.config)
                     if band_doc.get("status") == "ok" else {"tier": "expired"})
            rows.append(sheet_mod.row(line, band_doc, stale, as_of))
        return rows

    def place_sheet(self, payload: dict) -> dict:
        """落单：算行 → 拼单 → 写盘，落下来的单可被读回。"""
        as_of = payload.get("as_of") or "2026-11-22"
        rows = self.sheet_rows(payload.get("lines") or [], as_of)
        ok = [r for r in rows if r["status"] == "ok"]
        customer = None
        ask = payload.get("customer")
        if ask and ok:
            tonnes = sum(r["qty_tonnes"] for r in ok)
            cost = sum(r["median"] * r["qty_tonnes"] for r in ok) / tonnes
            customer = sheet_mod.customer_line(cost, ask["unit_price"], ask["band_hi"], ask["qty_tonnes"])
        sheet = sheet_mod.build(as_of, rows, customer)
        path = sheet_mod.place(sheet)
        return {"sheet_id": path.stem, "path": str(path), "sheet": sheet_mod.load(path)}

    def saved_sheet(self, sheet_id: str) -> dict | None:
        path = sheet_mod.SHEETS / f"{sheet_id}.json"
        return sheet_mod.load(path) if path.exists() else None

    def runtime_receipt(self, receipt_id: str) -> dict | None:
        path = RUNTIME / f"{receipt_id}.json"
        if path.exists():
            return _load(path)
        published = ARTIFACTS / "receipts" / f"{receipt_id}.json"
        if published.exists():
            return _load(published)
        return None


DESK: Desk | None = None


def _sheet_post(handler, desk: Desk, body: dict) -> None:
    """落单：几行量进来，一张单出去；缺字段就说缺哪个。"""
    lines = body.get("lines") or []
    if not lines:
        return handler._send(400, {"error": "missing_field:lines"})
    for line in lines:
        for field in ("commodity", "country", "qty_tonnes", "quote_usd_kg"):
            if field not in line:
                return handler._send(400, {"error": f"missing_field:{field}"})
    try:
        doc = desk.place_sheet(body)
    except (KeyError, TypeError, ValueError) as exc:
        return handler._send(422, {"error": "bad_sheet", "detail": f"{type(exc).__name__}: {exc}"})
    return handler._send(200, doc)


def make_handler(desk: Desk):
    class Handler(BaseHTTPRequestHandler):
        server_version = "qd-desk/2.0"

        def _send(self, code: int, payload) -> None:
            body = json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True).encode("utf-8")
            self.send_response(code)
            self.send_header("content-type", "application/json; charset=utf-8")
            self.send_header("content-length", str(len(body)))
            self.send_header("access-control-allow-origin", "*")
            self.send_header("access-control-allow-headers", "content-type")
            self.send_header("access-control-allow-methods", "GET, POST, OPTIONS")
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self) -> None:
            self._send(204, {})

        def do_GET(self) -> None:
            url = urlparse(self.path)
            query = {k: v[-1] for k, v in parse_qs(url.query).items()}
            if url.path == "/v1/health":
                return self._send(200, {"ok": True, "params_hash": desk.config.params_hash,
                                        "cells": sorted(desk.bands.keys())})
            if url.path == "/v1/band":
                commodity, country = query.get("commodity"), query.get("country")
                if not commodity or not country:
                    return self._send(400, {"error": "commodity and country are required"})
                result = desk.band_for(commodity, country, query.get("as_of") or "2026-11-22")
                code = 200 if result.get("status") == "ok" else 422
                return self._send(code, result)
            if url.path.startswith("/v1/sheet/"):
                sid = url.path.rsplit("/", 1)[-1]
                doc = desk.saved_sheet(sid)
                return self._send(200, doc) if doc else self._send(404, {"error": "unknown_sheet", "id": sid})
            if url.path.startswith("/v1/receipt/"):
                rid = url.path.rsplit("/", 1)[-1]
                doc = desk.runtime_receipt(rid)
                return self._send(200, doc) if doc else self._send(404, {"error": "unknown_receipt", "id": rid})
            if url.path == "/v1/matrix":
                return self._send(200, desk.matrix(query.get("as_of") or "2026-11-22"))
            if url.path == "/v1/oos":
                return self._send(200, {
                    code: {"selected": body["selected"], "oos": body["oos"],
                           "baseline_prior": body["selected"]["baseline_prior"]}
                    for code, body in desk.backtest.get("commodities", {}).items()
                })
            if url.path in ("/", "/index.html"):
                page = (ROOT / "web" / "index.html")
                if not page.exists():
                    return self._send(404, {"error": "ui_not_built"})
                body = page.read_bytes()
                self.send_response(200)
                self.send_header("content-type", "text/html; charset=utf-8")
                self.send_header("content-length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return None
            if url.path == "/v1/params":
                return self._send(200, {"params_hash": desk.config.params_hash,
                                        "cells": {k: {"half_life_days": v.half_life_days, "kappa": v.kappa}
                                                  for k, v in desk.config.commodities.items()}})
            return self._send(404, {"error": "not_found", "path": url.path})

        def do_POST(self) -> None:
            path = urlparse(self.path).path
            if path not in ("/v1/quote", "/v1/sheet"):
                return self._send(404, {"error": "not_found"})
            length = int(self.headers.get("content-length") or 0)
            try:
                body = json.loads(self.rfile.read(length) or b"{}")
            except (json.JSONDecodeError, UnicodeDecodeError) as exc:
                return self._send(400, {"error": "bad_json", "detail": str(exc)})
            if path == "/v1/sheet":
                return _sheet_post(self, desk, body)
            for field in ("commodity", "grade", "quote_date", "destination"):
                if field not in body:
                    return self._send(400, {"error": f"missing_field:{field}"})
            try:
                doc = desk.quote(body)
            except (KeyError, TypeError, ValueError) as exc:
                return self._send(400, {"error": "bad_quote", "detail": f"{type(exc).__name__}: {exc}"})
            if "error" in doc:
                return self._send(422, doc)
            return self._send(200, doc)

        def log_message(self, fmt: str, *args) -> None:  # keep the console readable
            print("[qd] " + fmt % args)

    return Handler


def serve(host: str = "127.0.0.1", port: int = 9300) -> None:
    global DESK
    DESK = Desk()
    RUNTIME.mkdir(parents=True, exist_ok=True)
    httpd = ThreadingHTTPServer((host, port), make_handler(DESK))
    print(f"qd desk on http://{host}:{port}  params_hash={DESK.config.params_hash}")
    httpd.serve_forever()
