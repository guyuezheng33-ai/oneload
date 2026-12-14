// The seal must be safe to start twice: the scheduled task and the logon watchdog can fire in the same
// minute, and two runs walking the chain at once is the only way this pipeline could go wrong. These
// cases hold that rule: a live lock refuses the second run without touching anything, and a lock left
// behind by a killed run does not wedge the next day.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const AWP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LOCK = join(process.env.LOCALAPPDATA || homedir(), "OneLoad", "almanac-seal.lock");
const seal = () => spawnSync(process.execPath, ["tools/seal_daily.mjs", "--no-upload"], {
  cwd: AWP,
  encoding: "utf8",
});

test("a second seal is refused while a live run holds the lock", () => {
  mkdirSync(dirname(LOCK), { recursive: true });
  writeFileSync(LOCK, `${process.pid}\n`, "ascii");
  try {
    const run = seal();
    const output = `${run.stdout}${run.stderr}`;
    assert.equal(run.status, 0, "a refused run is not a failure");
    assert.match(output, /holds the lock/);
    assert.doesNotMatch(output, /^seal: sealed/m, "it must not append a day");
  } finally {
    rmSync(LOCK, { force: true });
  }
});

test("a lock left by a dead process is reclaimed and removed", () => {
  mkdirSync(dirname(LOCK), { recursive: true });
  writeFileSync(LOCK, "999999\n", "ascii");
  const run = seal();
  const output = `${run.stdout}${run.stderr}`;
  assert.equal(run.status, 0, output.slice(-400));
  assert.doesNotMatch(output, /holds the lock/);
  const released = !existsSync(LOCK) || readFileSync(LOCK, "utf8").trim() === "";
  assert.equal(released, true, "the run releases its own lock (emptied where the file system cannot unlink it)");
});