// The outside anchor: what must stay true even when nobody is watching.
//
// These tests do not ask the network for anything. They check that the published token still covers
// the published bytes, that the metadata agrees with the token file, and — when openssl is around —
// that the signature actually verifies against the shipped root. A stale token is a broken promise,
// so it fails here before it reaches a judge.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildQuery, canonicalDigest, sha256File, inspectToken, verifyToken, findOpenssl } from "../tools/stamp.mjs";

const AWP = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const ALMANAC = join(AWP, "deploy", "public", "quote-desk", "almanac");
const DAY = join(ALMANAC, "2026-12-12.json");
const TOKEN = `${DAY}.tsr`;
const META = join(ALMANAC, "2026-12-12.tsa.json");
const ROOT = join(ALMANAC, "tsa", "digicert-trusted-root-g4.pem");

test("the query is DER, names sha256, and carries a nonce", () => {
  const hex = sha256File(DAY);
  const query = buildQuery(hex);
  assert.equal(query[0], 0x30, "a TimeStampReq is a DER SEQUENCE");
  assert.ok(query.includes(Buffer.from("0609608648016503040201", "hex")), "sha256 OID is present");
  assert.ok(query.includes(Buffer.from(hex, "hex")), "the message imprint is the file's digest");
  const again = buildQuery(hex);
  assert.notDeepEqual(query, again, "each request uses a fresh nonce, so two requests differ");
});

test("canonical digests print the way the rest of the repo writes them", () => {
  const digest = canonicalDigest(DAY);
  assert.match(digest, /^sha256:[A-Za-z0-9_-]{43}$/);
  assert.equal(digest, "sha256:BzS-x9wUpEpcX9bY-WDQpLwBmO5C7sjr5a0_rzlCQqw");
});

test("the published token covers the published bytes", () => {
  assert.ok(existsSync(TOKEN), "the token ships with the almanac");
  assert.ok(existsSync(META), "the token metadata ships with the almanac");
  const meta = JSON.parse(readFileSync(META, "utf8"));
  assert.equal(meta.sha256_hex, sha256File(DAY), "the day file is byte-identical to the stamped one");
  assert.equal(meta.token_bytes, readFileSync(TOKEN).length, "token size in metadata matches the file");
  assert.match(meta.tsa.gen_time, /^\w{3} \d{1,2} \d{2}:\d{2}:\d{2} \d{4} GMT$/, "the token records a time");
  assert.match(meta.tsa.serial, /^0x[0-9A-F]+$/, "the token records a serial");
  assert.match(meta.tsa.policy, /^\d+(\.\d+)+$/, "the token records a policy OID");
  assert.match(meta.verify, /openssl ts -verify/, "the metadata prints the exact way to check it");
  assert.ok(existsSync(ROOT), "the root certificate ships, so no download is needed to check");
});

test("the token's own words agree with the metadata", () => {
  if (!findOpenssl()) return; // openssl is the only reader that can parse a token here
  const info = inspectToken(TOKEN);
  const meta = JSON.parse(readFileSync(META, "utf8"));
  assert.equal(info.status, "Granted.");
  assert.equal(info.genTime, meta.tsa.gen_time);
  assert.equal(info.serial, meta.tsa.serial);
  assert.equal(info.policy, meta.tsa.policy);
});

test("a third party signed it, not this desk", () => {
  if (!findOpenssl()) return;
  assert.equal(verifyToken(DAY, TOKEN, ROOT), true);
});

test("a changed day file no longer matches the token", () => {
  const copy = join(process.env.TEMP || "/tmp", `anchor-neg-${Date.now()}.json`);
  writeFileSync(copy, readFileSync(DAY, "utf8") + " ");
  assert.notEqual(sha256File(copy), sha256File(DAY), "one appended byte changes the hash");
  rmSync(copy, { force: true });
});