// The almanac, tested as rules rather than as a file that happens to exist.
//
// What has to hold:
//   1. the same day's content always hashes to the same bytes — otherwise "sealed" means nothing;
//   2. changing one cell's number, or a day's predecessor, is caught and located;
//   3. an anchor changes the signed content (so a buyer's fingerprint cannot be dropped later);
//   4. a day already sealed cannot be sealed again: the series is append-only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, existsSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const ALMANAC_DIR = join(ROOT, "deploy", "public", "quote-desk", "almanac");

const {
  cellsFrom, buildEntry, hashOf, entryBody, verifyEntry, loadChain,
} = await import(new URL(`file://${join(ROOT, "tools", "almanac.mjs").replace(/\\/g, "/")}`));

const { siteSigningKey } = await import(new URL(`file://${join(ROOT, "tools", "site_key.mjs").replace(/\\/g, "/")}`));
// The deployed private key is not in this repository. Use it when this checkout has it,
// otherwise the suite mints an ephemeral one — these assertions are about the rules, not the key.
const SITE_KEY = siteSigningKey(ROOT, "a");
const KEY_PEM = SITE_KEY.privatePem;
const PUBLIC_RAW = SITE_KEY.publicRaw;
const KEY_ID = SITE_KEY.keyId;
const BANDS = JSON.parse(readFileSync(join(ROOT, "..", "quote_desk_v2", "artifacts", "bands.json"), "utf8"));

const CELLS = cellsFrom(BANDS);
const PARAMS_HASH = Object.values(BANDS)[0].params_hash;

function day(overrides = {}) {
  return buildEntry({
    date: "2026-01-01",
    seq: 1,
    prev: "genesis",
    cells: CELLS,
    paramsHash: PARAMS_HASH,
    deskOrigin: "https://desk.example",
    privatePem: KEY_PEM,
    publicRaw: PUBLIC_RAW,
    keyId: KEY_ID,
    ...overrides,
  });
}

test("the engine publishes nineteen cells and the almanac seals all of them", () => {
  assert.equal(CELLS.length, 19);
  const entry = day();
  assert.equal(entry.cells_n, 19);
  assert.equal(entry.cells.length, 19);
  assert.equal(new Set(entry.cells.map((cell) => cell.id)).size, 19);
  for (const cell of entry.cells) {
    assert.ok(cell.low <= cell.median && cell.median <= cell.high, `${cell.id} band is ordered`);
    assert.equal(typeof cell.n, "number");
  }
});

test("the same day hashes to the same bytes, twice and in any key order", () => {
  const first = day();
  const second = day();
  assert.equal(first.hash, second.hash);
  assert.deepEqual(first, second);
  const shuffled = { ...entryBody({ date: "2026-01-01", seq: 1, prev: "genesis", cells: CELLS, anchors: [], paramsHash: PARAMS_HASH, deskOrigin: "https://desk.example" }) };
  assert.equal(hashOf(shuffled), first.hash, "hash depends on content, not on insertion order");
});

test("a genuine entry verifies, and a new date does not change an old entry's hash", () => {
  const entry = day();
  assert.deepEqual(verifyEntry(entry, "genesis").problems, []);
  const later = day({ date: "2026-01-02", seq: 2, prev: entry.hash });
  assert.equal(entry.hash, day().hash, "sealing a later day cannot rewrite an earlier hash");
  assert.deepEqual(verifyEntry(later, entry.hash).problems, []);
});

test("changing one number in one cell is caught, not merely suspected", () => {
  const entry = day();
  const edited = structuredClone(entry);
  edited.cells[0].low = 0.01;
  const result = verifyEntry(edited, "genesis");
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => p.startsWith("hash is")), "hash mismatch is named");
  assert.ok(result.problems.some((p) => p.includes("signature")), "the signature no longer matches either");
  assert.notEqual(result.hash, entry.hash);
});

test("a day whose prev does not point at the day before is located by date", () => {
  const first = day();
  const second = day({ date: "2026-01-02", seq: 2, prev: "sha256:not-yesterday" });
  const result = verifyEntry(second, first.hash);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => p.startsWith("prev is")), result.problems.join("; "));
});

test("an anchor is inside the signed content, so it cannot be removed afterwards", () => {
  const plain = day();
  const anchored = day({ anchors: [{ head: "a".repeat(64), entries: 3, note: "buyer submitted" }] });
  assert.notEqual(plain.hash, anchored.hash);
  assert.equal(anchored.anchors.length, 1);
  assert.equal(anchored.anchors[0].head, "a".repeat(64));
  assert.deepEqual(verifyEntry(anchored, "genesis").problems, []);
  const stripped = structuredClone(anchored);
  stripped.anchors = [];
  assert.equal(verifyEntry(stripped, "genesis").ok, false, "dropping the anchor breaks the hash");
});

test("the sealed series on disk verifies, and its index head is the last hash", () => {
  const { index, entries } = loadChain(ALMANAC_DIR);
  assert.ok(index && entries.length >= 1, "at least the first day is sealed");
  let prev = "genesis";
  for (const entry of entries) {
    assert.deepEqual(verifyEntry(entry, prev).problems, [], `${entry.date} verifies`);
    prev = entry.hash;
  }
  assert.equal(index.head, entries[entries.length - 1].hash);
  assert.equal(index.count, entries.length);
});

test("a day already sealed is refused, and nothing is written for it", () => {
  const out = mkdtempSync(join(tmpdir(), "almanac-"));
  try {
    const args = ["tools/almanac.mjs", "--emit", "--date", "2026-02-02", "--out", out, "--allow-past"];
    const first = spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8" });
    assert.equal(first.status, 0, first.stderr);
    const dayPath = join(out, "2026-02-02.json");
    const before = readFileSync(dayPath, "utf8");
    const second = spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8" });
    assert.equal(second.status, 2, "second seal of the same day exits 2");
    assert.match(second.stderr, /already sealed/);
    assert.equal(readFileSync(dayPath, "utf8"), before, "the sealed file is untouched");
    const index = JSON.parse(readFileSync(join(out, "index.json"), "utf8"));
    assert.equal(index.count, 1, "the index did not grow");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("appending a second day chains to the first and the offline verifier exits 0", () => {
  const out = mkdtempSync(join(tmpdir(), "almanac-"));
  try {
    const run = (date) => spawnSync(process.execPath,
      ["tools/almanac.mjs", "--emit", "--date", date, "--out", out, "--allow-past"],
      { cwd: ROOT, encoding: "utf8" });
    assert.equal(run("2026-03-03").status, 0);
    assert.equal(run("2026-03-04").status, 0);
    const index = JSON.parse(readFileSync(join(out, "index.json"), "utf8"));
    assert.equal(index.count, 2);
    assert.equal(index.days[1].prev, index.days[0].hash, "day two points at day one");

    const verify = spawnSync(process.execPath, ["tools/almanac.mjs", "--verify", "--out", out],
      { cwd: ROOT, encoding: "utf8" });
    assert.equal(verify.status, 0, verify.stdout + verify.stderr);
    assert.match(verify.stdout, /2 day\(s\), head sha256:/);

    // An editor who changes a number is caught on that day: the stored hash no longer recomputes.
    const tamperPath = join(out, "2026-03-03.json");
    const tampered = JSON.parse(readFileSync(tamperPath, "utf8"));
    tampered.cells[0].median = 99;
    writeFileSync(tamperPath, JSON.stringify(tampered, null, 2));
    const broken = spawnSync(process.execPath, ["tools/almanac.mjs", "--verify", "--out", out],
      { cwd: ROOT, encoding: "utf8" });
    assert.equal(broken.status, 1, "a tampered entry fails the offline verifier");
    assert.match(broken.stdout, /FAIL 2026-03-03/);
    assert.match(broken.stdout, /recomputed sha256:/, "the day names both hashes");
    assert.match(broken.stdout, /signature does not verify/, "and the signature no longer matches");
    assert.match(broken.stdout, /OK   2026-03-04/, "the next day still links to the hash the file declares");

    // A smarter editor also rewrites the declared hash. Now the signature is the thing that fails,
    // and the following day no longer points at the hash it used to: two independent alarms.
    const { ...body } = tampered;
    delete body.hash;
    delete body.signature;
    const rewritten = { ...body, hash: hashOf(body) };
    writeFileSync(tamperPath, JSON.stringify(rewritten, null, 2));
    const caught = spawnSync(process.execPath, ["tools/almanac.mjs", "--verify", "--out", out],
      { cwd: ROOT, encoding: "utf8" });
    assert.equal(caught.status, 1);
    assert.match(caught.stdout, /FAIL 2026-03-04/, "day two reports a prev that is not yesterday's hash");
    assert.match(caught.stdout, /prev is/, caught.stdout);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("the board the desk displays is sealed too, because a receipt cites it", async () => {
  const { loadBoard } = await import(new URL(`file://${join(ROOT, "tools", "almanac.mjs").replace(/\\/g, "/")}`));
  const board = await loadBoard(ROOT);
  assert.ok(board && board.id, "the desk's board band is readable");
  const entry = day({ board });
  assert.equal(entry.board.id, board.id);
  assert.ok(entry.board.low <= entry.board.median && entry.board.median <= entry.board.high);
  assert.notEqual(hashOf({ ...entry, board: null }), entry.hash, "removing the board changes the signed bytes");
  // The board is deliberately not one of the nineteen cells: it is a month-11 view with its own samples.
  assert.ok(!entry.cells.some((cell) => cell.id === board.id), "the board is not smuggled in as a cell");
});

test("the CLI records a buyer's ledger head in the day it seals", () => {
  const out = mkdtempSync(join(tmpdir(), "almanac-"));
  try {
    const head = "b".repeat(64);
    const run = spawnSync(process.execPath,
      ["tools/almanac.mjs", "--emit", "--date", "2026-04-04", "--out", out, "--allow-past",
        "--anchor", head, "--anchor-entries", "7", "--note", "buyer sent this by email"],
      { cwd: ROOT, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const entry = JSON.parse(readFileSync(join(out, "2026-04-04.json"), "utf8"));
    assert.equal(entry.anchors.length, 1);
    assert.equal(entry.anchors[0].head, head);
    assert.equal(entry.anchors[0].entries, 7);
    assert.equal(entry.anchors[0].kind, "buyer-ledger");
    assert.deepEqual(verifyEntry(entry, "genesis").problems, [], "the anchor is inside the signed bytes");
    const index = JSON.parse(readFileSync(join(out, "index.json"), "utf8"));
    assert.equal(index.days[0].anchors_n, 1, "the index counts it without repeating the head");
    assert.ok(!JSON.stringify(index).includes(head), "the public index does not republish the buyer's head twice");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("a past day cannot be sealed by default: a missed day stays missed", () => {
  const out = mkdtempSync(join(tmpdir(), "almanac-"));
  try {
    const refused = spawnSync(process.execPath,
      ["tools/almanac.mjs", "--emit", "--date", "2020-01-01", "--out", out],
      { cwd: ROOT, encoding: "utf8" });
    assert.equal(refused.status, 3, refused.stderr);
    assert.match(refused.stderr, /refusing to seal 2020-01-01/);
    assert.ok(!existsSync(join(out, "2020-01-01.json")), "nothing is written when a past day is refused");
    assert.ok(!existsSync(join(out, "index.json")), "and the index is not created either");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("the page and the tool agree on which files the almanac publishes", () => {
  const page = readFileSync(join(ROOT, "deploy", "public", "quote-desk", "almanac-page.js"), "utf8");
  assert.match(page, /almanac\/index\.json/, "the page reads the index");
  assert.match(page, /almanac\/\$\{day\.date\}\.json/, "and each day by date");
  assert.ok(existsSync(join(ROOT, "deploy", "public", "quote-desk", "almanac.html")));
  const index = JSON.parse(readFileSync(join(ALMANAC_DIR, "index.json"), "utf8"));
  for (const entry of index.days) {
    assert.ok(existsSync(join(ALMANAC_DIR, `${entry.date}.json`)), `${entry.date} file exists`);
  }
  mkdirSync(ALMANAC_DIR, { recursive: true });
});
