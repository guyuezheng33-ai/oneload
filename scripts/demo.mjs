#!/usr/bin/env node
// One Load — one command to bring the whole thing up.
// Windows / macOS / Linux all run this same file; zero dependencies.
//
//   node scripts/demo.mjs              start 9300 + 9201..9204, wait for readiness, run the live check
//   node scripts/demo.mjs --no-check   start only
//   node scripts/demo.mjs --deep       also run the signed 4-origin round trip (writes artifacts/gates_b8_live.json)
//   node scripts/demo.mjs --stop       stop everything listening on those ports

import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AWP = path.join(ROOT, "awp-workspace", "awp");
const QD = path.join(ROOT, "awp-workspace", "quote_desk_v2");
const DESK = path.join(ROOT, "awp-workspace");
const LOGS = path.join(ROOT, ".demo-logs");

const SITES = [
  ["a", "quote-desk"],
  ["b", "greenbank"],
  ["c", "southbay"],
  ["d", "eastport"],
];

const argv = process.argv.slice(2);
const has = (n) => argv.includes(n);
const num = (n, d) => {
  const i = argv.indexOf(n);
  const v = i >= 0 ? Number(argv[i + 1]) : NaN;
  return Number.isFinite(v) ? v : d;
};

const STOP = has("--stop");
const NOCHECK = has("--no-check");
const DEEP = has("--deep");
const DESK_PORT = num("--desk-port", 9300);
const BASE_PORT = num("--base-port", 9201);

const paint = (code) => (s) => (process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = paint(90);
const cyan = paint(36);
const green = paint(32);
const red = paint(31);
const step = (msg) => console.log(`  ${dim(msg)}`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// node:http instead of fetch: undici in Node 22.x throws ERR_ASSERTION when a
// timed-out response body is abandoned, and this script must not depend on that.
function get(port, p, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: p, timeout: timeoutMs }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode, body }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

function isBusy(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host: "127.0.0.1" });
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(v);
    };
    sock.setTimeout(800);
    sock.once("connect", () => finish(true));
    sock.once("timeout", () => finish(false));
    sock.once("error", () => finish(false));
  });
}

function portPid(port) {
  try {
    if (process.platform === "win32") {
      const out = spawnSync("netstat", ["-ano", "-p", "tcp"], { encoding: "utf8" }).stdout || "";
      for (const line of out.split(/\r?\n/)) {
        const cols = line.trim().split(/\s+/);
        if (cols.length < 5) continue;
        if (!cols[1].endsWith(`:${port}`)) continue;
        if (cols[3] !== "LISTENING") continue;
        const pid = Number(cols[4]);
        if (Number.isFinite(pid) && pid > 0) return pid;
      }
      return null;
    }
    const out = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" }).stdout || "";
    const pid = Number(out.trim().split(/\s+/)[0]);
    return Number.isFinite(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

async function waitHttp(port, p = "/", tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await get(port, p, 2000);
      if (res.status === 200) return true;
    } catch {
      if (await isBusy(port)) return true;
      await sleep(500);
    }
  }
  return false;
}

function findPython() {
  const probes = [
    // Prefer this repo's own venv (locked deps). Never another project's interpreter:
    // an absolute path to some other workspace made "works on my machine" meaningless.
    [path.join(ROOT, ".venv", "Scripts", "python.exe"), ["-c", "import numpy, yaml, cryptography"]],
    [path.join(ROOT, ".venv", "bin", "python"), ["-c", "import numpy, yaml, cryptography"]],
    ["python", ["-c", "import numpy, yaml, cryptography"]],
    ["python3", ["-c", "import numpy, yaml, cryptography"]],
    ["py", ["-3", "-c", "import numpy, yaml, cryptography"]],
  ];
  for (const [exe, args] of probes) {
    const r = spawnSync(exe, args, { stdio: "ignore" });
    if (r.status === 0) return { exe, pre: args.slice(0, -2) };
  }
  return null;
}

function startDetached(exe, args, cwd, log) {
  fs.mkdirSync(LOGS, { recursive: true });
  const fd = fs.openSync(log, "a");
  const child = spawn(exe, args, { cwd, detached: true, stdio: ["ignore", fd, fd] });
  child.unref();
  fs.closeSync(fd);
  return child.pid;
}

// ---------------------------------------------------------------- stop
if (STOP) {
  const ports = [DESK_PORT, ...SITES.map((_, i) => BASE_PORT + i)];
  for (const port of ports) {
    const pid = portPid(port);
    if (!pid) {
      step(`:${port} already free`);
      continue;
    }
    try {
      process.kill(pid, "SIGKILL");
      step(`stopped :${port} (pid ${pid})`);
    } catch (err) {
      step(`could not stop :${port} (pid ${pid}): ${err.message}`);
    }
  }
  console.log("Stopped.");
  process.exit(0);
}

// ---------------------------------------------------------------- start
const py = findPython();
if (!py) {
  console.log(red("No Python with numpy/yaml/cryptography found. Run: pip install -r awp-workspace/quote_desk_v2/requirements.lock"));
  process.exit(1);
}

console.log("");
console.log(cyan("One Load - starting"));

for (let i = 0; i < SITES.length; i++) {
  const [site, dir] = SITES[i];
  const port = BASE_PORT + i;
  if (await isBusy(port)) {
    step(`site ${site} :${port} already up, reusing`);
    continue;
  }
  startDetached(
    process.execPath,
    ["server.mjs", "--site", site, "--port", String(port), "--static", path.join(AWP, "deploy", "public", dir)],
    AWP,
    path.join(LOGS, `site-${site}.log`),
  );
  step(`site ${site} :${port}`);
}

if (await isBusy(DESK_PORT)) {
  step(`quote desk :${DESK_PORT} already up, reusing`);
} else {
  startDetached(py.exe, [...py.pre, "-m", "qd", "serve", "--port", String(DESK_PORT)], QD, path.join(LOGS, "desk.log"));
  step(`quote desk :${DESK_PORT}`);
}

console.log("");
console.log(cyan("Waiting for readiness"));
let ok = true;
for (let i = 0; i < SITES.length; i++) {
  const port = BASE_PORT + i;
  if (await waitHttp(port, "/v1/health")) step(`site ${SITES[i][0]} :${port} ready`);
  else {
    step(`site ${SITES[i][0]} :${port} TIMEOUT - see .demo-logs`);
    ok = false;
  }
}
if (await waitHttp(DESK_PORT)) step(`quote desk :${DESK_PORT} ready`);
else {
  step(`quote desk :${DESK_PORT} TIMEOUT - see .demo-logs`);
  ok = false;
}

console.log("");
console.log(cyan("Open these:"));
console.log(`  quote desk   http://127.0.0.1:${DESK_PORT}/`);
for (let i = 0; i < SITES.length; i++) console.log(`  site ${SITES[i][0]}       http://127.0.0.1:${BASE_PORT + i}/`);
console.log("");
console.log(dim("Stop everything:  node scripts/demo.mjs --stop"));

if (!ok) process.exit(2);

if (!NOCHECK) {
  console.log("");
  console.log(cyan("Live check (read-only)"));
  let verdicts = 0;
  for (let i = 0; i < SITES.length; i++) {
    const port = BASE_PORT + i;
    try {
      const body = JSON.parse((await get(port, "/v1/health", 5000)).body);
      const caps = Array.isArray(body.capabilities) ? body.capabilities : [];
      const hasVerdict = caps.some((c) => String(c).startsWith("quote.verdict"));
      if (hasVerdict) verdicts++;
      step(`site ${SITES[i][0]} :${port}  [${hasVerdict ? "quote.verdict" : "NO quote.verdict"}]  ${caps.join(",")}`);
    } catch {
      step(`site ${SITES[i][0]} :${port} health FAILED`);
      ok = false;
    }
  }
  if (verdicts === 4) console.log(green("  4/4 origins up - each one implements quote.verdict"));
  else {
    console.log(red(`  only ${verdicts}/4 origins implement quote.verdict`));
    ok = false;
  }
  try {
    const res = await get(DESK_PORT, "/", 5000);
    step(`quote desk :${DESK_PORT}  ${res.status}  ${Buffer.byteLength(res.body)} B`);
    if (res.status !== 200) ok = false;
  } catch {
    step(`quote desk :${DESK_PORT} FAILED`);
    ok = false;
  }

  if (DEEP) {
    console.log("");
    console.log(cyan("Deep check: signed 4-origin round trip"));
    const r = spawnSync(process.execPath, ["awp/tools/b8_origins.mjs"], { cwd: DESK, stdio: "inherit" });
    if (r.status !== 0) ok = false;
  }
}

process.exit(ok ? 0 : 2);