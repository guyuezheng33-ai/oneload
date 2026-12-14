"""AWP conformance suite, C1–C14, black box over HTTP.

The suite never imports the server's code. It speaks HTTP, signs its own requests with its own
key, and verifies answers with a second implementation (awp_verify.py). That is the difference
between "our tests pass" and "a stranger can check us".

Run: python awp/conformance/run.py [--base http://127.0.0.1:9201]
Requires the four sites to be running (ports 9201-9204).
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import UTC, datetime, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
AWP = HERE.parent
sys.path.insert(0, str(AWP / "verify"))

import awp_verify as V
from cryptography.hazmat.primitives import serialization

CLIENT_PATH = HERE / "client-key.json"


def client_identity() -> dict:
    """The suite's own loopback identity: read if present, otherwise generate.

    No private key ships in the repository. A key that can only ever claim
    http://127.0.0.1:9299 is still a private key in a public tree, and a reader who greps for
    "PRIVATE KEY" should find nothing. Writing it on first use keeps the suite zero-setup.
    """
    import base64

    if CLIENT_PATH.exists():
        return json.loads(CLIENT_PATH.read_text(encoding="utf-8"))
    from cryptography.hazmat.primitives import serialization as S
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    key = Ed25519PrivateKey.generate()
    pem = key.private_bytes(
        S.Encoding.PEM, S.PrivateFormat.PKCS8, S.NoEncryption()
    ).decode("ascii")
    raw = key.public_key().public_bytes(S.Encoding.Raw, S.PublicFormat.Raw)
    doc = {
        "public_raw": base64.urlsafe_b64encode(raw).decode("ascii").rstrip("="),
        "private_pem": pem,
        "origin": "http://127.0.0.1:9299",
        "note": "generated locally on first use; loopback identity only, not a site key, not shipped",
    }
    CLIENT_PATH.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
    print(f"conformance: wrote a fresh loopback key to {CLIENT_PATH} (generated, not from the repo)")
    return doc


CLIENT = client_identity()
CLIENT_KEY = serialization.load_pem_private_key(CLIENT["private_pem"].encode(), password=None)
CLIENT_ORIGIN = CLIENT["origin"]
AGENT_ID = "did:awp:conformance-client"

PORTS = {"a": 9201, "b": 9202, "c": 9203, "d": 9204}
BASE = {k: f"http://127.0.0.1:{v}" for k, v in PORTS.items()}


def iso(offset_seconds: int = 0) -> str:
    return (datetime.now(UTC) + timedelta(seconds=offset_seconds)).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def envelope(capability: str, body, *, ts: str | None = None, nonce: str | None = None, origin: str | None = None, agent_id: str = AGENT_ID):
    ts = ts or iso()
    nonce = nonce or f"conf-{time.time_ns()}"
    body_hash = V.digest(body)
    signed = {
        "agent_id": agent_id,
        "capability": capability,
        "method": "POST",
        "path": "/v1/invoke",
        "body_hash": body_hash,
        "nonce": nonce,
        "ts": ts,
    }
    from base64 import urlsafe_b64encode

    sig = urlsafe_b64encode(CLIENT_KEY.sign(V.canonical_bytes(signed))).decode().rstrip("=")
    return {
        "awp_version": "0.1",
        "agent_id": agent_id,
        "origin": origin or CLIENT_ORIGIN,
        "capability": capability,
        "method": "POST",
        "path": "/v1/invoke",
        "ts": ts,
        "nonce": nonce,
        "body": body,
        "sig": sig,
    }


def post(site: str, env: dict, *, raw_override: bytes | None = None):
    payload = raw_override if raw_override is not None else json.dumps(env).encode()
    req = urllib.request.Request(f"{BASE[site]}/v1/invoke", data=payload, method="POST", headers={"content-type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.status, json.loads(resp.read().decode()), dict(resp.headers)
    except urllib.error.HTTPError as error:
        body = error.read().decode()
        try:
            parsed = json.loads(body)
        except json.JSONDecodeError:
            parsed = {"raw": body}
        return error.code, parsed, dict(error.headers)


def get_json(site: str, path: str, attempts: int = 3):
    # A tunnel or a cold TLS stack can drop the first handshake; retrying is the honest fix for a
    # network flake, and it must not be mistaken for a protocol failure.
    last = None
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(f"{BASE[site]}{path}", timeout=25) as resp:
                return resp.status, json.loads(resp.read().decode()), dict(resp.headers)
        except (urllib.error.URLError, TimeoutError) as error:
            last = error
            if attempt < attempts - 1:
                time.sleep(1.5)
    raise last


def get_raw(site: str, path: str):
    req = urllib.request.Request(f"{BASE[site]}{path}", method="OPTIONS", headers={"origin": "http://127.0.0.1:8111", "access-control-request-method": "POST"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status, dict(resp.headers)


def quote_body(unit=1.90, freight=0.35, cold=0.15, cert=True, pad=None):
    body = {"quote": {"id": "CONF-1", "supplier": "conformance", "origin": "PHL", "unit_price": unit, "freight": freight, "cold_chain": cold, "certificate": cert}, "band_id": "band-phl-11"}
    if pad:
        body["pad"] = pad
    return body


RESULTS: list[tuple[str, bool, str]] = []


def case(name: str):
    def wrap(fn):
        def inner():
            try:
                ok, note = fn()
            except Exception as error:  # a thrown test is a failed test, not a skipped one
                ok, note = False, f"exception: {type(error).__name__}: {error}"
            RESULTS.append((name, ok, note))
            label = "SKIP" if ok is None else ("PASS" if ok else "FAIL")
            print(f"{label}  {name}  {note}")
            return ok

        inner.__name__ = name
        return inner

    return wrap


@case("C1 agent.json fetched and its manifest_sig verifies")
def c1():
    status, doc, _ = get_json("a", "/.well-known/agent.json")
    result = V.verify_manifest(doc)
    return status == 200 and result["ok"], f"status={status} tier={result['tier']}"


@case("C2 manifest without method_hash is unverified, not accepted")
def c2():
    _, doc, _ = get_json("a", "/.well-known/agent.json")
    tampered = json.loads(json.dumps(doc))
    for cap in tampered["capabilities"]:
        cap.pop("method_hash", None)
    result = V.verify_manifest(tampered)
    rejected = result["tier"] == "unverified" and any("method_hash_missing" in r for r in result["reasons"])
    return rejected, f"tier={result['tier']} reasons={result['reasons'][:2]}"


@case("C3 wrong public key is rejected as sig_invalid")
def c3():
    _, doc, _ = get_json("a", "/.well-known/agent.json")
    tampered = json.loads(json.dumps(doc))
    pub = tampered["keys"][0]["pub"]
    flipped = ("B" if pub[0] == "A" else "A") + pub[1:]
    tampered["keys"][0]["pub"] = flipped
    result = V.verify_manifest(tampered)
    return (not result["ok"]) and "sig_invalid" in result["reasons"], f"reasons={result['reasons']}"


@case("C4 one-byte change in a receipt output fails verification")
def c4():
    _, body, _ = post("a", envelope("quote.band", quote_body()))
    receipt = body["receipt"]
    pub = get_json("a", "/.well-known/agent.json")[1]["keys"][0]["pub"]
    good = V.verify_receipt(receipt, pub)
    tampered = json.loads(json.dumps(receipt))
    tampered["output"]["band"]["low"] = round(tampered["output"]["band"]["low"] + 0.01, 4)
    bad = V.verify_receipt(tampered, pub)
    return good["ok"] and not bad["ok"], f"clean={good['ok']} tampered={bad['ok']} reasons={bad['reasons']}"


@case("C5 replayed nonce gets 409")
def c5():
    env = envelope("quote.band", quote_body())
    first, _, _ = post("a", env)
    second, body, _ = post("a", env)
    return first == 200 and second == 409 and body.get("code") == "replay_detected", f"first={first} second={second} code={body.get('code')}"


@case("C6 timestamp 130s away gets stale_request")
def c6():
    status, body, _ = post("a", envelope("quote.band", quote_body(), ts=iso(-130)))
    return status == 400 and body.get("code") == "stale_request", f"status={status} code={body.get('code')}"


@case("C7 undeclared capability gets 404")
def c7():
    status, body, _ = post("a", envelope("foo.bar", {"x": 1}))
    return status == 404 and body.get("code") == "capability_not_declared", f"status={status} code={body.get('code')}"


@case("C8 origin outside peers.json gets 401")
def c8():
    status, body, _ = post("a", envelope("quote.band", quote_body(), origin="http://evil.example:9999", agent_id="did:awp:evil"))
    return status == 401 and body.get("code") == "untrusted_peer", f"status={status} code={body.get('code')}"


@case("C9 CORS preflight answers with the caller origin")
def c9():
    status, headers = get_raw("a", "/v1/invoke")
    acao = headers.get("Access-Control-Allow-Origin") or headers.get("access-control-allow-origin")
    return status in (200, 204) and acao == "http://127.0.0.1:8111", f"status={status} acao={acao}"


@case("C10 same body twice yields the same output hash")
def c10():
    _, first, _ = post("a", envelope("quote.band", quote_body()))
    _, second, _ = post("a", envelope("quote.band", quote_body()))
    return first["receipt"]["output_hash"] == second["receipt"]["output_hash"], f"{first['receipt']['output_hash'][:22]}… vs {second['receipt']['output_hash'][:22]}…"


@case("C11 recompute entrypoint reproduces output_hash")
def c11():
    _, body, _ = post("a", envelope("quote.band", quote_body()))
    path = HERE / "fixtures" / "receipt-c11.json"
    path.write_text(json.dumps(body["receipt"], indent=2), encoding="utf-8")
    run = subprocess.run(["node", str(AWP / "recompute.mjs"), str(path)], capture_output=True, text=True, timeout=30)
    return run.returncode == 0 and "MATCH" in run.stdout, run.stdout.strip().splitlines()[-1] if run.stdout else run.stderr.strip()[:120]


@case("C12 payload over the declared limit gets 413")
def c12():
    body = quote_body(pad="x" * (70 * 1024))
    status, parsed, _ = post("a", envelope("quote.band", body))
    return status == 413 and parsed.get("code") == "payload_too_large", f"status={status} code={parsed.get('code')}"


@case("C13 rate limit gets 429 with Retry-After")
def c13():
    legacy = (HERE / "fixtures" / "legacy-receipt.json").read_text(encoding="utf-8")
    pub = json.loads((HERE / "fixtures" / "legacy-pub.json").read_text(encoding="utf-8"))["public_raw"]
    body = {"receipt": json.loads(legacy), "public_raw": pub}
    seen = None
    for _ in range(40):
        status, parsed, headers = post("c", envelope("trust.attest", body))
        if status == 429:
            seen = headers.get("Retry-After") or headers.get("retry-after")
            return parsed.get("code") == "rate_limited" and seen is not None, f"429 after n calls, retry-after={seen}"
    return False, "no 429 within 40 calls"


@case("C14 a pre-rotation receipt still verifies with its historical key")
def c14():
    fixture = json.loads((HERE / "fixtures" / "legacy-receipt.json").read_text(encoding="utf-8"))
    pub = json.loads((HERE / "fixtures" / "legacy-pub.json").read_text(encoding="utf-8"))["public_raw"]
    manifest = json.loads((AWP / "sites" / "c" / "public" / ".well-known" / "agent.json").read_text(encoding="utf-8"))
    key_id = fixture["sig"]["key_id"]
    listed = any(k["key_id"] == key_id and k["pub"] == pub for k in manifest["keys"])
    verified = V.verify_receipt(fixture, pub)["ok"]
    return listed and verified, f"key={key_id} listed={listed} verified={verified}"


@case("C15 three-hop A->B->C chain returns two independently verifiable child receipts")
def c15():
    status, body, _ = post("a", envelope("quote.chain", quote_body()))
    if status != 200:
        return False, f"status={status} code={body.get('code')} detail={body.get('detail')}"
    output = body["output"]
    if not output.get("invariants", {}).get("every_hop_verified") or not output.get("invariants", {}).get("attestation"):
        return False, f"invariants={output.get('invariants')}"
    manifests = {site: get_json(site, "/.well-known/agent.json")[1] for site in PORTS}
    checked = []
    for hop in output["hops"]:
        site = next((s for s, m in manifests.items() if m["agent_id"] == hop["agent_id"]), None)
        if not site:
            return False, f"hop origin {hop['origin']} names an unknown agent {hop['agent_id']}"
        receipt_status, receipt, _ = get_json(site, f"/v1/receipt/{hop['receipt_id']}")
        pub = manifests[site]["keys"][-1]["pub"]
        result = V.verify_receipt(receipt, pub)
        if receipt_status != 200 or not result["ok"]:
            return False, f"hop {hop['hop']} {hop['capability']} {result['reasons']}"
        checked.append(f"hop{hop['hop']}={hop['capability']}@{site}")
    own = V.verify_receipt(body["receipt"], manifests["a"]["keys"][-1]["pub"])
    return own["ok"], f"{' '.join(checked)} own={own['ok']}"


def quote_v2_body(price=0.41, country="SYR", quote_date="2026-11-22", commodity="C1", grade="RTL-A"):
    return {
        "quote": {
            "id": "CONF-V2",
            "commodity": commodity,
            "grade": grade,
            "quote_date": quote_date,
            "price": {"value": price, "unit": "USD/kg", "incoterm": "RETAIL_DOMESTIC"},
            "qty": {"value": 20, "unit": "t"},
            "destination": {"country": country, "port": "LATTAKIA"},
            "supplier": {"id_hash": "sha256:conformance", "origin": CLIENT_ORIGIN},
        }
    }


def desk_alive() -> bool:
    try:
        with urllib.request.urlopen("http://127.0.0.1:9300/v1/health", timeout=2) as resp:
            return resp.status == 200
    except Exception:
        return False


@case("C16 quote.verdict returns the v2 desk's four-state receipt")
def c16():
    if not desk_alive():
        return None, "skipped: the v2 desk is not running on 127.0.0.1:9300"
    status, body, _ = post("a", envelope("quote.verdict", quote_v2_body()))
    if status != 200 or not body.get("output"):
        return False, f"status={status} code={body.get('code')}"
    out = body["output"]
    receipt = out.get("receipt") or {}
    ok = (
        out.get("verdict_state") in {"within", "above", "below", "insufficient_data"}
        and out.get("receipt_id", "").startswith("rc_qd_")
        and receipt.get("receipt_id") == out.get("receipt_id")
        and isinstance(receipt.get("sig"), dict)
        and str(receipt.get("snapshot_hash", "")).startswith("sha256:")
        and out.get("staleness", {}).get("tier") in {"fresh", "aging", "stale", "expired"}
    )
    return ok, f"verdict={out.get('verdict_state')} tier={out.get('staleness', {}).get('tier')} receipt={out.get('receipt_id')}"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", default="")
    parser.add_argument("--base", default="", help="a=https://…,b=https://…,c=https://…,d=https://…")
    args = parser.parse_args()
    if args.base:
        for pair in args.base.split(","):
            slug, url = pair.split("=", 1)
            BASE[slug.strip()] = url.strip().rstrip("/")
    tests = [c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11, c12, c13, c14, c15, c16]
    if args.only:
        wanted = {name.strip().upper() for name in args.only.split(",")}
        tests = [t for t in tests if t.__name__.upper() in wanted]
    for test in tests:
        test()
    passed = sum(1 for _, ok, _ in RESULTS if ok is True)
    skipped = sum(1 for _, ok, _ in RESULTS if ok is None)
    failed = len(RESULTS) - passed - skipped
    print(f"\n{passed}/{len(RESULTS)} passed" + (f", {skipped} skipped" if skipped else ""))
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
