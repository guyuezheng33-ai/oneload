#!/usr/bin/env node
// One file, no dependencies: check that a One Load receipt — or a supplier witness statement —
// was signed by the key it names, and that its hash still covers its contents.
//
//   node component/verify_receipt.mjs receipt.json
//   node component/verify_receipt.mjs witness.json
//
// Prints one JSON object; exits 0 only if every check passed. No network, no key of your own.
// Take this file into your own project, or re-implement it in forty lines of any language:
// JCS canonical JSON (RFC 8785) over the body without its signature, then Ed25519.
import { readFileSync } from "node:fs";
import { createHash, createPublicKey, verify } from "node:crypto";

const canon = (v) => v === null ? "null"
  : typeof v === "number" ? (Object.is(v, -0) ? "0" : String(v))
  : typeof v === "string" ? JSON.stringify(v)
  : typeof v === "boolean" ? String(v)
  : Array.isArray(v) ? `[${v.map(canon).join(",")}]`
  : `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}`;

const utf8 = (s) => Buffer.from(s, "utf8");
const sha = (buf) => "sha256:" + createHash("sha256").update(buf).digest("base64url");
const pub = (raw) => createPublicKey({
  key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(raw, "base64url")]),
  format: "der", type: "spki",
});
const signed = (body, sig, raw) => verify(null, utf8(canon(body)), pub(raw), Buffer.from(sig, "base64url"));

const doc = JSON.parse(readFileSync(process.argv[2], "utf8"));
const witness = doc.kind === "oneload.almanac.witness";
const { sig: outer, signature, hash, ...body } = doc;
const sig = witness ? signature : outer;
const checks = {
  signature: signed(body, sig.sig, witness ? sig.public_key : (doc.output?.receipt?.sig?.public_raw ?? sig.public_raw)),
  hash: witness ? hash === sha(utf8(canon(body))) : doc.output_hash === sha(utf8(canon(doc.output))),
};
if (!witness) checks.expired = Date.parse(doc.expires_at) < Date.now();

console.log(JSON.stringify({
  file: process.argv[2],
  kind: witness ? "witness" : "receipt",
  receipt_id: doc.receipt_id,
  day: doc.day?.date,
  checks,
}, null, 2));
process.exit(checks.signature && checks.hash ? 0 : 1);