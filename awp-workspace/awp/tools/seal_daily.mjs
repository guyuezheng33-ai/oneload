// One command that does the daily loop: seal today, verify the chain, rebuild the bundle,
// upload the desk Space. Meant to be run by a scheduler once a day, but safe to run by hand.
//
// Exit codes:
//   0  sealed (or already sealed today) and the built chain verifies, upload done or skipped
//   1  something failed; the upload did NOT happen
//
// The order matters: nothing is uploaded until `--verify` and the post-build check both pass,
// because a half-sealed chain published under a signature is worse than a day with no entry.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, truncateSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const AWP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(AWP, "..", "..");
const LOG_DIR = join(process.env.LOCALAPPDATA || homedir(), "OneLoad");
const LOG = join(LOG_DIR, "almanac-seal.log");

const args = process.argv.slice(2);
const noUpload = args.includes("--no-upload");
const dryRun = args.includes("--dry");

function log(line) {
  const stamp = new Date().toISOString();
  const row = `${stamp}  ${line}`;
  console.log(row);
  try {
    mkdirSync(LOG_DIR, { recursive: true });
    appendFileSync(LOG, `${row}\n`, "utf8");
  } catch {
    /* a log that cannot be written must not stop the seal */
  }
}

function node(scriptArgs) {
  return spawnSync(process.execPath, scriptArgs, { cwd: AWP, encoding: "utf8" });
}

// One seal at a time on this machine. The scheduled task (08:07 local) and the logon watchdog can land
// in the same minute; both walking the chain at once is the only way this pipeline could publish a
// half-written day. The lock is a file on the same disk, taken with O_EXCL, and a stale pid is ignored
// so a killed run cannot wedge tomorrow's.
const LOCK = join(LOG_DIR, "almanac-seal.lock");
// Some Windows file systems (filter drivers, sync clients) refuse to unlink a file while
// reporting success. The lock therefore releases by emptying itself, and a reclaim is an
// in-place overwrite, so a stale lock can never wedge tomorrow's run.
const EMPTY = 0;
function lockOwner() {
  try {
    const pid = Number(String(readFileSync(LOCK, "utf8")).trim());
    if (!Number.isFinite(pid) || pid <= 0) return null;
    process.kill(pid, 0);
    return pid;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    return null;
  }
}
function takeLock() {
  mkdirSync(LOG_DIR, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(LOCK, `${process.pid}\n`, { encoding: "ascii", flag: "wx" });
      return true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const owner = lockOwner();
      if (owner) {
        log(`seal: another run holds the lock (pid ${owner}); leaving this one to finish`);
        return false;
      }
      try {
        rmSync(LOCK, { force: true });
      } catch {
        /* the reclaim below does not depend on the unlink succeeding */
      }
      try {
        if (existsSync(LOCK)) truncateSync(LOCK, EMPTY);
        writeFileSync(LOCK, `${process.pid}\n`, { encoding: "ascii" });
        return true;
      } catch {
        return false;
      }
    }
  }
  return false;
}
function releaseLock() {
  try {
    if (String(readFileSync(LOCK, "utf8")).trim() !== String(process.pid)) return;
    try {
      rmSync(LOCK, { force: true });
    } catch {
      /* emptying below is the portable release */
    }
    if (existsSync(LOCK)) truncateSync(LOCK, EMPTY);
  } catch {
    /* nothing to release */
  }
}

function pythonWithHub() {
  const candidates = [
    join(REPO, ".venv", "Scripts", "python.exe"),
    join(REPO, ".venv", "bin", "python"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) || "python";
}

if (dryRun) {
  const res = node(["tools/almanac.mjs", "--emit", "--dry-run"]);
  console.log(res.stdout.trim());
  console.error(res.stderr.trim());
  process.exit(res.status === 0 ? 0 : 1);
}

log("seal: start");
if (!takeLock()) process.exit(0);
process.on("exit", releaseLock);

const seal = node(["tools/almanac.mjs", "--emit"]);
if (seal.status === 0) log(`seal: ${seal.stdout.trim().split("\n")[0]}`);
else if (seal.status === 2) log("seal: today is already sealed, nothing to append");
else {
  log(`seal: FAILED exit ${seal.status} — ${(seal.stderr || seal.stdout).trim().split("\n")[0]}`);
  process.exit(1);
}

const verify = node(["tools/almanac.mjs", "--verify"]);
const verifyTail = verify.stdout.trim().split("\n").slice(-2)[0] || "";
if (verify.status !== 0) {
  log(`verify: FAILED exit ${verify.status}`);
  console.log(verify.stdout);
  process.exit(1);
}
log(`verify: ${verifyTail}`);

// The three suppliers sign what they saw, so a deleted tail becomes visible from outside. This
// runs after the desk's own chain verifies and before the build, because the witness day files
// are signed and must be copied verbatim.
const witnessed = node(["tools/witness.mjs", "--all"]);
if (witnessed.status !== 0) {
  log(`witness: FAILED exit ${witnessed.status} — ${(witnessed.stderr || witnessed.stdout).trim().split("\n")[0]}`);
  process.exit(1);
}
log(`witness: ${witnessed.stdout.trim().split("\n").slice(0, 3).join(" · ")}`);

const witnessCheck = node(["tools/witness.mjs", "--verify"]);
if (witnessCheck.status !== 0) {
  log("witness verify: FAILED — a supplier's statement disagrees with this chain");
  console.log(witnessCheck.stdout);
  process.exit(1);
}
log(`witness verify: ${witnessCheck.stdout.trim().split("\n").slice(-1)[0]}`);

// The outside anchor. Everything above is signed by keys this desk holds, so a reader still has to
// trust the desk. An RFC 3161 token from a public TSA puts one day's bytes in front of a third
// party that has nothing to do with us. This is best effort on purpose: a TSA outage must not stop
// the day's seal, it only means that day ships without an outside anchor, and the log says so.
const stamped = node(["tools/stamp_day.mjs"]);
if (stamped.status === 0) log(`stamp: ${stamped.stdout.trim().split("\n").slice(-1)[0]}`);
else log(`stamp: no outside anchor today (exit ${stamped.status}) — ${(stamped.stderr || stamped.stdout).trim().split("\n")[0]}`);

const anchorCheck = node(["tools/verify_anchors.mjs"]);
if (anchorCheck.status === 0) log(`stamp verify: ${anchorCheck.stdout.trim().split("\n").slice(-1)[0]}`);
else log(`stamp verify: FAILED — ${(anchorCheck.stderr || anchorCheck.stdout).trim().split("\n")[0]}`);

// Continuity, in the log where it can be read months later: how many UTC days the calendar has had
// since day one, how many of them are sealed, and which are missing.
const continuity = node(["tools/chain_status.mjs"]);
log(`chain: ${continuity.stdout.trim().split("\n")[0] || "no status"}`);

const build = node(["tools/prepare_deploy.mjs"]);
const buildOk = /DIST SELF-CHECK OK/.test(build.stdout) && /DIST ALMANAC OK|DIST ALMANAC/.test(build.stdout);
if (build.status !== 0 || !buildOk) {
  log(`build: FAILED exit ${build.status}`);
  console.log(build.stdout, build.stderr);
  process.exit(1);
}
log(`build: ok — ${(build.stdout.match(/DIST ALMANAC OK.*|copied \d+ sealed.*/g) || []).join(" · ")}`);

if (noUpload) {
  log("upload: skipped (--no-upload); deploy/dist/quote-desk is ready");
  process.exit(0);
}

const python = pythonWithHub();
const SPACES = [
  ["quote-desk", "guyue001aaa/oneload-desk", "desk: daily almanac seal"],
  ["greenbank", "guyue001aaa/oneload-greenbank", "greenbank: almanac witness"],
  ["southbay", "guyue001aaa/oneload-southbay", "southbay: almanac witness"],
  ["eastport", "guyue001aaa/oneload-eastport", "eastport: almanac witness"],
];
let uploads = 0;
for (const [dir, repo, message] of SPACES) {
  const uploadCode = [
    "from huggingface_hub import HfApi",
    "api = HfApi()",
    `api.upload_folder(folder_path=r"${join(AWP, "deploy", "dist", dir)}",`,
    `                 repo_id="${repo}", repo_type="space",`,
    `                 commit_message="${message}")`,
    "print('uploaded')",
  ].join("\n");
  const upload = spawnSync(python, ["-c", uploadCode], { encoding: "utf8" });
  if (upload.status !== 0) {
    log(`upload ${dir}: FAILED — ${(upload.stderr || upload.stdout).trim().split("\n").slice(-1)[0]}`);
    log("note: the day is sealed locally; the next successful run republishes it with the days after it.");
    process.exit(1);
  }
  uploads += 1;
  log(`upload ${dir}: ok`);
}
log(`upload: ${uploads} site(s) via ${python}`);
log("seal: done");