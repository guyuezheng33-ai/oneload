#!/usr/bin/env node
// Stamp one sealed day with an RFC 3161 token and write its metadata. Idempotent: if a token
// already covers the current bytes, nothing is re-requested (a re-stamp would create a second,
// later time for the same bytes, which is honest but noisy).
//
//   node tools/stamp_day.mjs                 # today's sealed day, if it exists
//   node tools/stamp_day.mjs --date 2026-12-12
//   node tools/stamp_day.mjs --all           # every sealed day that has no token yet
//   node tools/stamp_day.mjs --force         # re-stamp even if a token exists
//
// Exit codes: 0 stamped or already stamped · 1 the TSA failed · 2 nothing to stamp.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildQuery, sha256File, DEFAULT_TSA, inspectToken } from "./stamp.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const AWP = resolve(HERE, "..");
const ALMANAC = join(AWP, "deploy", "public", "quote-desk", "almanac");
const ROOT = "tsa/digicert-trusted-root-g4.pem";

function sealedDays() {
  const index = JSON.parse(readFileSync(join(ALMANAC, "index.json"), "utf8"));
  return index.days.map((d) => d.date);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

export async function stampDay(date, { tsa = DEFAULT_TSA, force = false, log = console.log } = {}) {
  const file = join(ALMANAC, `${date}.json`);
  const token = file + ".tsr";
  const metaFile = join(ALMANAC, `${date}.tsa.json`);
  if (!existsSync(file)) return { status: "missing", date };
  const hex = sha256File(file);
  if (!force && existsSync(token) && existsSync(metaFile)) {
    const meta = JSON.parse(readFileSync(metaFile, "utf8"));
    if (meta.sha256_hex === hex) {
      log(`day ${date}: already stamped (${meta.tsa.gen_time}), bytes unchanged`);
      return { status: "already", date, meta };
    }
  }
  const response = await fetch(tsa, {
    method: "POST",
    headers: { "Content-Type": "application/timestamp-query", Accept: "application/timestamp-reply" },
    body: buildQuery(hex),
  });
  if (!response.ok) throw new Error(`${tsa} answered HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 400) throw new Error(`${tsa} returned ${bytes.length} bytes — not a token`);
  writeFileSync(token, bytes);
  const info = inspectToken(token);
  const record = {
    kind: "oneload.almanac.tsa",
    version: 1,
    date,
    file: `${date}.json`,
    sha256_hex: hex,
    sha256: "sha256:" + Buffer.from(hex, "hex").toString("base64url"),
    tsa: {
      url: tsa,
      operator: "DigiCert",
      gen_time: info?.genTime ?? null,
      serial: info?.serial ?? null,
      policy: info?.policy ?? null,
      status: info?.status ?? null,
    },
    token: `${date}.json.tsr`,
    token_bytes: bytes.length,
    root: ROOT,
    verify: `openssl ts -verify -in ${date}.json.tsr -data ${date}.json -CAfile ${ROOT}`,
    proves: "the exact bytes of this day file existed no later than the stamped time, and the timestamp was signed by a third-party TSA, not by this desk",
    does_not_prove: "that the numbers are right, or that no later day was ever written",
  };
  writeFileSync(metaFile, JSON.stringify(record, null, 2) + "\n");
  log(`day ${date}: stamped ${bytes.length} B at ${record.tsa.gen_time} (serial ${record.tsa.serial})`);
  return { status: "stamped", date, meta: record };
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  const force = args.includes("--force");
  const dates = args.includes("--all") ? sealedDays() : [flag("--date") || today()];
  let done = 0;
  for (const date of dates) {
    const result = await stampDay(date, { tsa: flag("--tsa") || DEFAULT_TSA, force });
    if (result.status === "missing") {
      console.error(`${date}: no sealed day file`);
      if (dates.length === 1) process.exit(2);
      continue;
    }
    done += 1;
  }
  if (!done) process.exit(2);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((err) => { console.error("stamp_day failed:", err.message); process.exit(1); });
}