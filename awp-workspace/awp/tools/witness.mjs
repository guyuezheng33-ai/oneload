// Cross-origin witnessing for the daily almanac.
//
// The almanac has one honest hole: a desk that stops publishing and deletes the last files leaves a
// chain that still verifies. The page says so. A witness closes it, because a second origin has
// already signed a statement that "on this day the desk's head was X, at entry N" — and that copy
// is served from a different domain, with a different key, that the desk cannot rewrite.
//
// Each supplier site witnesses the desk it actually calls. It is the same key that signs its own
// AWP receipts; the witness file is a small, static, signed statement next to its other files.
//
// Usage, from awp-workspace/awp:
//   node tools/witness.mjs --site b|greenbank        witness the current head from that site
//   node tools/witness.mjs --all                     all three suppliers
//   node tools/witness.mjs --verify                  check every witness file against this chain
//   node tools/witness.mjs --all --dry-run           print, write nothing

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { canonicalBytes } from "../core/jcs.mjs";
import { sha256Base64Url, signBytes, verifyBytes, ALG } from "../core/crypto.mjs";
import { siteSigningKey } from "./site_key.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const PUBLIC = join(ROOT, "deploy", "public");
const DESK_DIR = join(PUBLIC, "quote-desk");
const ALMANAC = join(DESK_DIR, "almanac");

const KIND = "oneload.almanac.witness";
const VERSION = 1;
const WITNESSES = {
  greenbank: { dir: "greenbank", site: "b", network: "greenbank_supply" },
  southbay: { dir: "southbay", site: "c", network: "southbay_fresh" },
  eastport: { dir: "eastport", site: "d", network: "eastport_produce" },
};

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

function origins() {
  try {
    return readJson(join(ROOT, "deploy", "origins.json"));
  } catch {
    return {};
  }
}

function keyFor(site) {
  return siteSigningKey(ROOT, site);
}

/** The desk's latest sealed day, as the witness saw it. */
export function observedDay(deskDir = ALMANAC) {
  const index = readJson(join(deskDir, "index.json"));
  const last = index.days[index.days.length - 1];
  return {
    date: last.date,
    seq: last.seq,
    hash: last.hash,
    count: index.count,
  };
}

export function witnessBody({ name, day, deskOrigin, witnessOrigin, observedOn, network }) {
  return {
    kind: KIND,
    version: VERSION,
    witness: witnessOrigin || null,
    network,
    observed_on: observedOn,
    desk: deskOrigin || null,
    day,
  };
}

export function buildWitness({ name, day, deskOrigin, witnessOrigin, observedOn, network, privatePem, publicRaw, keyId }) {
  const body = witnessBody({ name, day, deskOrigin, witnessOrigin, observedOn, network });
  const hash = `sha256:${sha256Base64Url(canonicalBytes(body))}`;
  const signature = signBytes(canonicalBytes(body), privatePem);
  return { ...body, hash, signature: { alg: ALG, key_id: keyId, public_key: publicRaw, sig: signature } };
}

export function verifyWitness(file) {
  const problems = [];
  if (file.kind !== KIND) problems.push(`kind is ${file.kind}`);
  const { hash, signature, ...body } = file;
  const recomputed = `sha256:${sha256Base64Url(canonicalBytes(body))}`;
  if (recomputed !== hash) problems.push(`hash is ${hash}, recomputed ${recomputed}`);
  const ok = signature ? verifyBytes(canonicalBytes(body), signature.sig, signature.public_key) : false;
  if (!ok) problems.push("signature does not verify against the key in the witness file");
  return { ok: problems.length === 0, problems };
}

/**
 * Does this witness agree with the chain as it stands now? Two failures matter:
 *  - the day it names is gone (a deleted tail, seen from the outside);
 *  - the day is still there but its hash changed (a rewritten entry).
 */
export function checkAgainstChain(file, entries) {
  const problems = [];
  const day = file.day || {};
  const match = entries.find((entry) => entry.date === day.date);
  if (!match) {
    problems.push(`the witness names ${day.date} (seq ${day.seq}) but this chain no longer has that day`);
    return { ok: false, problems, status: "missing" };
  }
  if (match.hash !== day.hash) problems.push(`on ${day.date} the witness saw ${day.hash}, this chain has ${match.hash}`);
  if (match.seq !== day.seq) problems.push(`on ${day.date} the witness saw seq ${day.seq}, this chain has ${match.seq}`);
  return { ok: problems.length === 0, problems, status: problems.length ? "mismatch" : "matches" };
}

function loadChain() {
  const index = readJson(join(ALMANAC, "index.json"));
  return {
    index,
    entries: index.days.map((day) => readJson(join(ALMANAC, `${day.date}.json`))),
  };
}

function parseArgs(argv) {
  const args = { sites: [], all: false, verify: false, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--site") args.sites.push(argv[++i]);
    else if (token === "--all") args.all = true;
    else if (token === "--verify") args.verify = true;
    else if (token === "--dry-run") args.dryRun = true;
    else if (token === "--desk") args.desk = argv[++i];
    else if (token === "--date") args.date = argv[++i];
    else throw new Error(`witness: unknown argument ${token}`);
  }
  return args;
}

function resolveNames(args) {
  if (args.all) return Object.keys(WITNESSES);
  return args.sites.map((raw) => {
    const key = Object.keys(WITNESSES).find((name) => name === raw || WITNESSES[name].site === raw);
    if (!key) throw new Error(`witness: unknown site ${raw}`);
    return key;
  });
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const chain = loadChain();

  if (args.verify) {
    let failures = 0;
    for (const [name, config] of Object.entries(WITNESSES)) {
      const indexPath = join(PUBLIC, config.dir, "witness", "index.json");
      if (!existsSync(indexPath)) {
        console.log(`SKIP ${name.padEnd(9)} no witness published`);
        continue;
      }
      const index = readJson(indexPath);
      for (const row of index.days) {
        const file = readJson(join(PUBLIC, config.dir, "witness", `${row.date}.json`));
        const sig = verifyWitness(file);
        const against = checkAgainstChain(file, chain.entries);
        const ok = sig.ok && against.ok;
        if (!ok) failures += 1;
        const label = `${name} ${row.date} seq ${row.day_seq} ${String(row.hash).slice(0, 18)}…`;
        console.log(`${ok ? "OK  " : "FAIL"} ${label}${ok ? "" : `\n       ${[...sig.problems, ...against.problems].join("\n       ")}`}`);
      }
    }
    console.log(`\nchain: ${chain.index.count} day(s), head ${String(chain.index.head).slice(0, 18)}…`);
    console.log(failures
      ? `${failures} witness problem(s)`
      : "every witness agrees with this chain: the days it names are still here and unchanged.");
    process.exit(failures ? 1 : 0);
  }

  const names = resolveNames(args);
  if (!names.length) throw new Error("witness: pass --site b|c|d or --all");
  const day = observedDay();
  const observedOn = args.date || new Date().toISOString().slice(0, 10);
  const deskOrigin = args.desk || origins().desk || null;

  for (const name of names) {
    const config = WITNESSES[name];
    const witnessOrigin = origins()[name] || null;
    const entry = buildWitness({
      name,
      day,
      deskOrigin,
      witnessOrigin,
      observedOn,
      network: config.network,
      ...keyFor(config.site),
    });
    const dir = join(PUBLIC, config.dir, "witness");
    const file = join(dir, `${day.date}.json`);
    const index = { kind: "oneload.almanac.witness.index", version: VERSION, witness: witnessOrigin, days: [] };
    if (existsSync(join(dir, "index.json"))) {
      Object.assign(index, readJson(join(dir, "index.json")));
    }
    if (existsSync(file)) {
      const previous = readJson(file);
      if (previous.day && previous.day.hash === day.hash && previous.day.seq === day.seq) {
        console.log(`${name.padEnd(9)} already witnessed ${day.date} seq ${day.seq}`);
        continue;
      }
      console.log(`${name.padEnd(9)} rewriting ${day.date}: it witnessed a different head before (${String(previous.day?.hash).slice(0, 18)}…)`);
      index.days = index.days.filter((row) => row.date !== day.date);
    }
    index.days = [...index.days, {
      date: day.date,
      day_seq: day.seq,
      hash: entry.hash,
      desk_head: day.hash,
      observed_on: observedOn,
    }].sort((a, b) => (a.date < b.date ? -1 : 1));
    index.count = index.days.length;
    index.head = index.days[index.days.length - 1].desk_head;
    index.verify = "node tools/witness.mjs --verify";
    console.log(`${name.padEnd(9)} ${args.dryRun ? "would witness" : "witnessed"} ${day.date} seq ${day.seq} desk head ${String(day.hash).slice(0, 18)}…`);
    if (!args.dryRun) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, `${JSON.stringify(entry, null, 2)}\n`, "utf8");
      writeFileSync(join(dir, "index.json"), `${JSON.stringify(index, null, 2)}\n`, "utf8");
    }
  }
}

if (process.argv[1] && process.argv[1].endsWith("witness.mjs")) {
  try {
    main();
  } catch (error) {
    console.error(`witness: ${error.message}`);
    process.exit(1);
  }
}