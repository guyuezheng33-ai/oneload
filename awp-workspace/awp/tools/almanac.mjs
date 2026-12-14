// The desk almanac: one signed entry per UTC day, chained to the day before.
//
// Why this exists. Every number on the desk is reproducible from public data, so the numbers
// cannot be a moat. A *date* cannot be reproduced. This tool seals what the desk said on a given
// day — all 19 cells, the engine's params hash and any buyer-ledger fingerprints submitted that
// day — into one file, hashes it, chains it to the previous day, and signs it with the desk key.
// Nobody, including the owner, can backdate an entry or rewrite one: the next entry carries the
// previous hash, and the file is fetched by anyone who wants to check.
//
// Honest limits, printed by `--verify` and repeated on the page:
//   - a chain of length one proves nothing about the past; it only starts the clock;
//   - the signature proves which key wrote the entry, not that the numbers are good;
//   - a deleted tail cannot be detected from the remaining files (that is what anchoring the
//     head somewhere else is for) — the page says so rather than implying otherwise.
//
// Usage, from awp-workspace/awp:
//   node tools/almanac.mjs --emit                       seal today (refuses if today is sealed)
//   node tools/almanac.mjs --emit --date 2026-12-13     seal a specific day (tests, catch-up)
//   node tools/almanac.mjs --emit --anchor <head> --anchor-entries 3
//   node tools/almanac.mjs --verify                     recompute every hash and signature
//   node tools/almanac.mjs --emit --dry-run --json      print the entry, write nothing

import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { canonicalBytes, canonicalize } from "../core/jcs.mjs";
import { sha256Base64Url, signBytes, verifyBytes, ALG } from "../core/crypto.mjs";
import { siteSigningKey } from "./site_key.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(HERE, "..");
const KIND = "oneload.almanac";
const DAY_KIND = "oneload.almanac.day";
const VERSION = 1;

const COMMODITY_LABEL = { C1: "Tomato", C2: "Rice", C3: "Sugar" };
const COUNTRY_LABEL = {
  ETH: "Ethiopia", IRQ: "Iraq", LBY: "Libya", MWI: "Malawi", PHL: "Philippines",
  SYR: "Syria", TJK: "Tajikistan",
};

const POLICY = {
  cadence: "one entry per UTC day, appended, never rewritten",
  gaps: "a missed day is not backfilled; the index keeps the gap, so the record can be shorter than the calendar but never longer",
  cells: "every cell the engine currently publishes, with its own sample size and out-of-sample coverage",
  anchors: "buyer-ledger fingerprints submitted to the desk, listed but not verified by the desk",
  backdating: "an entry's prev field is the previous day's hash; changing any past file breaks every later link",
  deletion: "a deleted tail cannot be detected from the remaining files; anchor the head elsewhere to catch it",
  signatures: "ed25519 with the desk key; verify with node tools/almanac.mjs --verify, offline",
};

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** The 19 cells as the almanac prints them: numbers only, no prose. */
export function cellsFrom(bands) {
  return Object.entries(bands)
    .map(([id, band]) => {
      const [commodity, country] = id.split("/");
      return {
        id,
        commodity: COMMODITY_LABEL[commodity] || commodity,
        country: COUNTRY_LABEL[country] || country,
        low: band.band.lo,
        median: band.median,
        high: band.band.hi,
        ci95: band.ci95,
        n: band.stats && band.stats.n_obs,
        markets: band.stats && band.stats.n_markets,
        oos_pct: Math.round((band.oos_covered || 0) * 1000) / 10,
        as_of: band.as_of,
        snapshot: band.snapshot_hash,
      };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The body that gets hashed and signed: everything except hash and signature. */
export function entryBody({ date, seq, prev, cells, anchors, paramsHash, deskOrigin, board }) {
  return {
    kind: DAY_KIND,
    version: VERSION,
    date,
    seq,
    prev,
    cells_n: cells.length,
    cells,
    board: board || null,
    params_hash: paramsHash,
    anchors: anchors.map((anchor) => ({
      kind: "buyer-ledger",
      head: anchor.head,
      entries: anchor.entries ?? null,
      note: anchor.note || "submitted by the buyer; the desk did not re-check the ledger",
    })),
    desk: deskOrigin || null,
    policy: POLICY,
  };
}

export function hashOf(body) {
  return `sha256:${sha256Base64Url(canonicalBytes(body))}`;
}

/** Build one day's entry. Pure: same inputs, same bytes. */
export function buildEntry({ date, seq, prev, cells, anchors = [], paramsHash, deskOrigin, board = null, privatePem, publicRaw, keyId }) {
  const body = entryBody({ date, seq, prev, cells, anchors, paramsHash, deskOrigin, board });
  const hash = hashOf(body);
  const signature = signBytes(canonicalBytes(body), privatePem);
  return { ...body, hash, signature: { alg: ALG, key_id: keyId, public_key: publicRaw, sig: signature } };
}

export function verifyEntry(entry, expectedPrev) {
  const problems = [];
  if (entry.kind !== DAY_KIND) problems.push(`kind is ${entry.kind}, expected ${DAY_KIND}`);
  if (expectedPrev !== undefined && entry.prev !== expectedPrev) {
    problems.push(`prev is ${entry.prev}, expected ${expectedPrev}`);
  }
  const { hash, signature, ...body } = entry;
  const recomputed = hashOf(body);
  if (recomputed !== hash) problems.push(`hash is ${hash}, recomputed ${recomputed}`);
  const ok = signature ? verifyBytes(canonicalBytes(body), signature.sig, signature.public_key) : false;
  if (!ok) problems.push("signature does not verify against the public key in the entry");
  return { ok: problems.length === 0, problems, hash: recomputed };
}

export function loadChain(dir) {
  const indexPath = join(dir, "index.json");
  if (!existsSync(indexPath)) return { index: null, entries: [] };
  const index = readJson(indexPath);
  const entries = index.days
    .map((day) => readJson(join(dir, `${day.date}.json`)))
    .filter(Boolean);
  return { index, entries };
}

function parseArgs(argv) {
  const args = { mode: "emit", anchors: [], json: false, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--verify") args.mode = "verify";
    else if (token === "--emit") args.mode = "emit";
    else if (token === "--json") args.json = true;
    else if (token === "--dry-run") args.dryRun = true;
    else if (token === "--allow-past") args.allowPast = true;
    else if (token === "--date") args.date = argv[++i];
    else if (token === "--out") args.out = argv[++i];
    else if (token === "--root") args.root = argv[++i];
    else if (token === "--anchor") args.anchors.push({ head: argv[++i] });
    else if (token === "--anchor-entries") {
      const value = Number(argv[++i]);
      if (args.anchors.length) args.anchors[args.anchors.length - 1].entries = value;
    } else if (token === "--note") {
      const value = argv[++i];
      if (args.anchors.length) args.anchors[args.anchors.length - 1].note = value;
    } else throw new Error(`almanac: unknown argument ${token}`);
  }
  return args;
}

/**
 * The band the desk actually shows on its board, read from the same file the browser loads.
 * It is not one of the 19 engine cells: the board is a month-11 view with its own 120 samples,
 * so a receipt cites this band while the cell table above is the full-sample engine. Both are
 * sealed, because a day's record has to cover what the desk actually said, not only the model.
 */
export async function loadBoard(root) {
  try {
    const href = new URL(`../deploy/public/quote-desk/data/bands.js`, `file://${join(root, "tools", "almanac.mjs").replace(/\\/g, "/")}`).href;
    const mod = await import(`${href}?t=${Date.now()}`);
    const [id, band] = Object.entries(mod.BANDS)[0];
    return {
      id,
      low: band.low,
      median: band.median,
      high: band.high,
      samples: band.samples,
      window: band.window,
      coverage_pct: band.outOfSample ? band.outOfSample.coverage : null,
    };
  } catch {
    return null;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = args.root ? resolve(args.root) : DEFAULT_ROOT;
  const outDir = args.out ? resolve(args.out) : join(root, "deploy", "public", "quote-desk", "almanac");

  if (args.mode === "verify") {
    const { index, entries } = loadChain(outDir);
    if (!index) {
      console.error(`almanac: no index at ${outDir}`);
      process.exit(1);
    }
    let prev = "genesis";
    let failures = 0;
    for (const entry of entries) {
      const result = verifyEntry(entry, prev);
      const label = `${entry.date} seq ${entry.seq} ${entry.hash.slice(0, 22)}…`;
      if (result.ok) console.log(`OK   ${label}  cells ${entry.cells_n} anchors ${entry.anchors.length}`);
      else {
        failures += 1;
        console.log(`FAIL ${label}`);
        for (const problem of result.problems) console.log(`       ${problem}`);
      }
      prev = entry.hash;
    }
    const head = entries.length ? entries[entries.length - 1].hash : null;
    if (index.head !== head) {
      failures += 1;
      console.log(`FAIL index head is ${index.head}, chain ends at ${head}`);
    }
    console.log(`\n${entries.length} day(s), head ${head ? head.slice(0, 22) + "…" : "none"}, ${failures} problem(s)`);
    console.log("limit: this proves the chain is internally consistent; a deleted tail is invisible here.");
    process.exit(failures ? 1 : 0);
  }

  const date = args.date || new Date().toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  if (!args.allowPast && date !== today) {
    console.error(`almanac: refusing to seal ${date} on ${today}. Only the current UTC day can be sealed, so a`
      + " missed day stays missed and the index shows the gap; backfilling would make the date a claim the"
      + " desk chose rather than a fact. --allow-past exists for tests and for nothing else.");
    process.exit(3);
  }
  mkdirSync(outDir, { recursive: true });
  const dayPath = join(outDir, `${date}.json`);
  if (existsSync(dayPath)) {
    console.error(`almanac: ${date} is already sealed at ${dayPath}. The almanac is append-only; pick another day.`);
    process.exit(2);
  }

  const bands = readJson(join(root, "..", "quote_desk_v2", "artifacts", "bands.json"));
  const cells = cellsFrom(bands);
  const paramsHash = Object.values(bands)[0] && Object.values(bands)[0].params_hash;
  const deskOrigin = (() => {
    try {
      const origins = readJson(join(root, "deploy", "origins.json"));
      return origins.desk;
    } catch {
      return null;
    }
  })();

  const { index } = loadChain(outDir);
  const days = index ? index.days : [];
  const seq = days.length + 1;
  const prev = days.length ? days[days.length - 1].hash : "genesis";

  const entry = buildEntry({
    date,
    seq,
    prev,
    cells,
    anchors: args.anchors,
    paramsHash,
    deskOrigin,
    board: await loadBoard(root),
    ...siteSigningKey(root, "a"),
  });

  if (args.json || args.dryRun) {
    if (args.json) console.log(JSON.stringify(entry, null, 2));
    if (args.dryRun) {
      console.error(`dry run: ${date} seq ${seq} prev ${prev.slice(0, 22)}… hash ${entry.hash.slice(0, 22)}…`);
      return;
    }
    if (args.json && !args.dryRun) return;
  }

  const nextIndex = {
    kind: KIND,
    version: VERSION,
    desk: deskOrigin,
    policy: POLICY,
    days: [...days, {
      date,
      seq,
      hash: entry.hash,
      prev: entry.prev,
      cells_n: entry.cells_n,
      anchors_n: entry.anchors.length,
    }],
    head: entry.hash,
    count: days.length + 1,
    verify: "node tools/almanac.mjs --verify",
  };

  // Write-then-rename: a day file is either absent or complete. Two seals racing (the scheduled task and
  // the logon watchdog can land in the same minute) would otherwise be able to leave a half-written day,
  // and a half-written day is worse than a missing one — it exists, so nothing would ever retry it.
  const writeAtomic = (target, text) => {
    const tmp = `${target}.tmp-${process.pid}`;
    writeFileSync(tmp, text, "utf8");
    renameSync(tmp, target);
  };
  writeAtomic(dayPath, `${JSON.stringify(entry, null, 2)}\n`);
  writeAtomic(join(outDir, "index.json"), `${JSON.stringify(nextIndex, null, 2)}\n`);
  console.log(`sealed ${date} seq ${seq}`);
  console.log(`  hash    ${entry.hash}`);
  console.log(`  prev    ${prev}`);
  console.log(`  cells   ${entry.cells_n}`);
  console.log(`  anchors ${entry.anchors.length}`);
  console.log(`  bytes   ${canonicalize(entry).length} canonical`);
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/")}` || process.argv[1].endsWith("almanac.mjs")) {
  main().catch((error) => {
    console.error(`almanac: ${error.message}`);
    process.exit(1);
  });
}