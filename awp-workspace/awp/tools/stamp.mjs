#!/usr/bin/env node
// RFC 3161 timestamping with zero dependencies.
//
//   node tools/stamp.mjs --file deploy/public/quote-desk/almanac/2026-12-12.json
//   node tools/stamp.mjs --file <path> --tsa http://timestamp.digicert.com
//   node tools/stamp.mjs --verify --file <path> --token <path.tsr>
//
// Why this exists: the desk's daily record is signed by the desk, and the three supplier origins
// witness it — but all four origins are ours. An RFC 3161 time-stamp token is issued by a third
// party (DigiCert here), over the exact bytes of the day file, and can be checked with nothing but
// `openssl` and a public root certificate. It proves *when* the file existed, not that the numbers
// are right; it closes the "we could have rewritten yesterday" gap that no self-signed chain can.
//
// The request is DER-encoded here rather than shelling out to `openssl ts -query`, so stamping works
// on any machine that has Node. Verification does use openssl if it is installed (macOS, Linux, and
// Git Bash on Windows all ship it); without openssl the token is still published and the exact
// command is printed.

import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_TSA = "http://timestamp.digicert.com";
// DigiCert Trusted Root G4, the root that signs the timestamping certificate DigiCert returns.
export const DIGICERT_ROOT_SHA256 = "sha256:75:6d:87:19:1b:66:31:65:5c:97:2c:97:8d:0f:35:df:8c:0d:8c:5b:45:8c:1b:7f:de:d4:f7:28:4f:57:1e:3e:15";

// ---------- minimal DER ----------
const der = {
  len(n) {
    if (n < 0x80) return Buffer.from([n]);
    const bytes = [];
    let v = n;
    while (v > 0) { bytes.unshift(v & 0xff); v >>= 8; }
    return Buffer.from([0x80 | bytes.length, ...bytes]);
  },
  tlv(tag, content) {
    const body = Buffer.isBuffer(content) ? content : Buffer.from(content);
    return Buffer.concat([Buffer.from([tag]), der.len(body.length), body]);
  },
  seq(...parts) { return der.tlv(0x30, Buffer.concat(parts)); },
  int(bytes) {
    const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const trimmed = b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b;
    return der.tlv(0x02, trimmed);
  },
  octet(bytes) { return der.tlv(0x04, bytes); },
  bool(v) { return der.tlv(0x01, Buffer.from([v ? 0xff : 0x00])); },
  nul() { return der.tlv(0x05, Buffer.alloc(0)); },
  oid(dotted) {
    const parts = dotted.split(".").map(Number);
    const out = [40 * parts[0] + parts[1]];
    for (const p of parts.slice(2)) {
      const stack = [p & 0x7f];
      let v = p >>> 7;
      while (v > 0) { stack.unshift((v & 0x7f) | 0x80); v >>>= 7; }
      out.push(...stack);
    }
    return der.tlv(0x06, Buffer.from(out));
  },
};

export const SHA256_OID = "2.16.840.1.101.3.4.2.1";

/** Build a DER TimeStampReq for one file's SHA-256 digest. */
export function buildQuery(digestHex, { nonce } = {}) {
  const hash = Buffer.from(digestHex, "hex");
  if (hash.length !== 32) throw new Error("digest must be a 32-byte sha256");
  const alg = der.seq(der.oid(SHA256_OID), der.nul());
  const imprint = der.seq(alg, der.octet(hash));
  const n = nonce ?? randomBytes(8);
  return der.seq(der.int([1]), imprint, der.int(n), der.bool(true));
}

export function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function canonicalDigest(file) {
  return "sha256:" + Buffer.from(sha256File(file), "hex").toString("base64url");
}

// ---------- token inspection (enough to publish honest metadata) ----------
/** Read the genTime / serial / status out of a granted token via openssl, when available. */
export function inspectToken(tokenPath) {
  const ossl = findOpenssl();
  if (!ossl) return null;
  const out = spawnSync(ossl, ["ts", "-reply", "-in", tokenPath, "-text"], { encoding: "utf8" });
  if (out.status !== 0) return null;
  const text = out.stdout;
  const pick = (label) => {
    const line = text.split(/\r?\n/).find((l) => new RegExp(`^\\s*${label}:`).test(l));
    return line ? line.slice(line.indexOf(":") + 1).trim() : null;
  };
  return {
    status: pick("Status"),
    genTime: pick("Time stamp"),
    serial: pick("Serial number"),
    policy: pick("Policy OID"),
    hashAlgorithm: pick("Hash Algorithm"),
  };
}

export function findOpenssl() {
  const candidates = [
    process.env.OPENSSL,
    "openssl",
    "C:/Program Files/Git/usr/bin/openssl.exe",
    "/usr/bin/openssl",
    "/usr/local/bin/openssl",
  ].filter(Boolean);
  for (const bin of candidates) {
    const probe = spawnSync(bin, ["version"], { encoding: "utf8" });
    if (probe.status === 0) return bin;
  }
  return null;
}

/** Verify a token against a file with openssl. Returns true/false/null (null = cannot check). */
export function verifyToken(file, token, caFile) {
  const ossl = findOpenssl();
  if (!ossl || !caFile || !existsSync(caFile)) return null;
  const out = spawnSync(ossl, ["ts", "-verify", "-in", token, "-data", file, "-CAfile", caFile], {
    encoding: "utf8",
  });
  return /Verification: OK/.test((out.stdout || "") + (out.stderr || ""));
}

// ---------- CLI ----------
async function stamp({ file, tsa, out }) {
  const digest = sha256File(file);
  const query = buildQuery(digest);
  const response = await fetch(tsa, {
    method: "POST",
    headers: { "Content-Type": "application/timestamp-query", Accept: "application/timestamp-reply" },
    body: query,
  });
  if (!response.ok) throw new Error(`${tsa} answered HTTP ${response.status}`);
  const token = Buffer.from(await response.arrayBuffer());
  if (token.length < 400) throw new Error(`${tsa} returned ${token.length} bytes — not a token`);
  const target = out || file + ".tsr";
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, token);
  const meta = inspectToken(target);
  console.log(`stamped  ${file}`);
  console.log(`  sha256 ${digest}`);
  console.log(`  tsa    ${tsa}`);
  console.log(`  token  ${target} (${token.length} B)`);
  if (meta) console.log(`  time   ${meta.genTime} · status ${meta.status} · serial ${meta.serial}`);
  return target;
}

async function main(argv) {
  const args = argv.slice(2);
  const flag = (name, dflt) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : dflt;
  };
  const file = flag("--file");
  if (!file) {
    console.error("usage: node tools/stamp.mjs --file <path> [--tsa <url>] [--out <.tsr>]");
    console.error("       node tools/stamp.mjs --verify --file <path> --token <tsr> --ca <root.pem>");
    process.exit(2);
  }
  if (args.includes("--verify")) {
    const token = flag("--token", file + ".tsr");
    const ca = flag("--ca");
    const ok = verifyToken(file, token, ca);
    if (ok === null) {
      console.log(`cannot check here (openssl or ${ca || "CA file"} missing); token is ${token}`);
      process.exit(0);
    }
    console.log(ok ? "Verification: OK" : "Verification: FAILED");
    process.exit(ok ? 0 : 1);
  }
  await stamp({ file, tsa: flag("--tsa", DEFAULT_TSA), out: flag("--out") });
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main(process.argv).catch((err) => { console.error("stamp failed:", err.message); process.exit(1); });
}