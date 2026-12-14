#!/usr/bin/env node
// Check the outside anchors of the daily record.
//
//   node tools/verify_anchors.mjs                 # every sealed day that has a .tsa.json
//   node tools/verify_anchors.mjs --date 2026-12-12
//
// Two independent things are checked, and they fail differently:
//   1. the published RFC 3161 token covers *these exact bytes* (sha256 in 2026-12-12.tsa.json)
//   2. a third party issued that token (openssl verifies it against DigiCert's public root)
// If openssl is missing, step 2 is reported as "not checked here" rather than as a pass — the token
// is still published, and the exact command is printed so anyone can run it.

import { readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256File, verifyToken, findOpenssl } from "./stamp.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const AWP = resolve(HERE, "..");
const ALMANAC = join(AWP, "deploy", "public", "quote-desk", "almanac");

function days() {
  const index = JSON.parse(readFileSync(join(ALMANAC, "index.json"), "utf8"));
  return index.days.map((d) => d.date);
}

export function checkAnchors({ dir = ALMANAC, only = null, log = console.log } = {}) {
  const problems = [];
  let checked = 0;
  let verified = 0;
  let uncheckable = 0;
  const list = only ? [only] : days();
  for (const date of list) {
    const file = join(dir, `${date}.json`);
    const metaFile = join(dir, `${date}.tsa.json`);
    const token = join(dir, `${date}.json.tsr`);
    if (!existsSync(metaFile) || !existsSync(token)) {
      problems.push(`${date}: no timestamp token published`);
      continue;
    }
    const meta = JSON.parse(readFileSync(metaFile, "utf8"));
    const root = join(dir, meta.root);
    const hex = sha256File(file);
    if (hex !== meta.sha256_hex) {
      problems.push(`${date}: the day file changed after it was stamped (${hex.slice(0, 16)}… vs ${meta.sha256_hex.slice(0, 16)}…)`);
      continue;
    }
    checked += 1;
    const ok = verifyToken(file, token, root);
    if (ok === true) {
      verified += 1;
      log(`day ${date}: token covers these bytes · ${meta.tsa.gen_time} · serial ${meta.tsa.serial} · Verification: OK`);
    } else if (ok === false) {
      problems.push(`${date}: openssl rejected the token`);
    } else {
      uncheckable += 1;
      log(`day ${date}: token covers these bytes · ${meta.tsa.gen_time} · not checked here (openssl or root cert missing)`);
    }
  }
  if (!findOpenssl()) log("note: openssl not found, so signatures were matched by hash only. Try: openssl ts -verify …");
  return { problems, checked, verified, uncheckable };
}

function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf("--date");
  const only = i >= 0 ? args[i + 1] : null;
  const { problems, checked, verified, uncheckable } = checkAnchors({ only });
  if (problems.length) {
    console.error("ANCHOR PROBLEMS:\n - " + problems.join("\n - "));
    process.exit(1);
  }
  if (!checked) {
    console.error("no stamped day found");
    process.exit(1);
  }
  console.log(`${checked} day(s) stamped: ${verified} verified by a third-party TSA${uncheckable ? `, ${uncheckable} hash-checked only` : ""}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) main();