#!/usr/bin/env node
// prepare_deploy.mjs — build four upload-ready static bundles for the Open Agentic
// Web Challenge nsDeploy surface from deploy/public, rewriting the three supplier
// origins from one origins file. It READS deploy/public only and writes a separate
// deploy/dist; it never modifies the source bundles.
//
//   node tools/prepare_deploy.mjs --check
//       Validate the committed source bundles (three-way peer consistency), no copy.
//   node tools/prepare_deploy.mjs
//       Read deploy/origins.json (committed default = local 9201-9204) -> deploy/dist.
//   node tools/prepare_deploy.mjs --local
//       Force the local reference origins (9201-9204) -> deploy/dist.
//   node tools/prepare_deploy.mjs --origins deploy/origins.json --out deploy/dist
//
// Zero dependencies (node: builtins only). Node 22.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadChain, verifyEntry } from "./almanac.mjs";
import { verifyWitness, checkAgainstChain } from "./witness.mjs";

const AWP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUB = path.join(AWP, "deploy", "public");
const DEFAULT_ORIGINS = path.join(AWP, "deploy", "origins.json");
const DEFAULT_OUT = path.join(AWP, "deploy", "dist");
const SITES = ["quote-desk", "greenbank", "southbay", "eastport"];
const DESK = path.join(PUB, "quote-desk");

const LOCAL = {
  desk: "http://127.0.0.1:9201",
  greenbank: "http://127.0.0.1:9202",
  southbay: "http://127.0.0.1:9203",
  eastport: "http://127.0.0.1:9204",
};
// Older committed defaults, keyed by peer identity so a copy made from an older
// source still rewrites to the right public origin.
const LEGACY = {
  "http://127.0.0.1:8111": "desk",
  "http://127.0.0.1:8112": "greenbank",
  "http://127.0.0.1:8113": "southbay",
  "http://127.0.0.1:8114": "eastport",
  "https://conceptual-omissions-smaller-passes.trycloudflare.com": "greenbank",
  "https://accomplish-translations-premises-coupons.trycloudflare.com": "southbay",
  "https://sorts-binary-around-disclaimers.trycloudflare.com": "eastport",
};

const args = process.argv.slice(2);
const argOf = (name, fb) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fb; };
const checkOnly = args.includes("--check");
const forceLocal = args.includes("--local");
const originsPath = path.resolve(argOf("origins", DEFAULT_ORIGINS));
const outDir = path.resolve(argOf("out", DEFAULT_OUT));

function parsePeersJs(text) {
  const peers = [];
  const re = /\{\s*network:\s*"([^"]+)"[\s\S]*?label:\s*"([^"]+)"[\s\S]*?origin:\s*"([^"]+)"[\s\S]*?quoteId:\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(text))) peers.push({ network: m[1], label: m[2], origin: m[3], quoteId: m[4] });
  return peers;
}

function checkConsistency(deskDir, { publicMode }) {
  const errors = [];
  const read = (rel) => fs.readFileSync(path.join(deskDir, rel), "utf8");
  let peers, manifest, network;
  try {
    peers = parsePeersJs(read(path.join("data", "peers.js")));
    manifest = JSON.parse(read("agent-manifest.json"));
    network = JSON.parse(read("quote_desk.network.json"));
  } catch (e) {
    return { ok: false, errors: [`cannot read/parse desk config: ${e.message}`], peers: [] };
  }
  if (peers.length !== 3) errors.push(`peers.js has ${peers.length} peers, expected 3`);
  const origins = peers.map((p) => p.origin);
  if (new Set(origins).size !== origins.length) errors.push("peers.js origins are not unique");
  const allowed = manifest.allowed_peers || [];
  if (JSON.stringify(allowed) !== JSON.stringify(origins)) {
    errors.push(`allowed_peers ${JSON.stringify(allowed)} != peers.js origins ${JSON.stringify(origins)}`);
  }
  const labels = network.link_labels || {};
  for (const p of peers) {
    const key = `${p.origin}/${p.network}`;
    if (labels[key] !== p.label) errors.push(`link_labels missing/mismatch for ${key} (got ${labels[key]})`);
  }
  const challenge = (network.tools || []).find((t) => t.name === "challenge_agent");
  const tools = (challenge && challenge.tools) || [];
  const wantTools = peers.map((p) => `${p.origin}/${p.network}`).sort();
  if (JSON.stringify([...tools].sort()) !== JSON.stringify(wantTools)) {
    errors.push(`challenge_agent.tools ${JSON.stringify([...tools].sort())} != ${JSON.stringify(wantTools)}`);
  }
  if (publicMode) {
    // Validate the actual configuration VALUES, not explanatory comments: a comment
    // may still describe the local reference ports without failing a public build.
    const values = [
      ...peers.map((p) => p.origin),
      ...(manifest.allowed_peers || []),
      ...Object.keys(labels),
      ...tools,
    ];
    for (const v of values) {
      let origin;
      try { origin = new URL(v).origin; } catch { errors.push(`cannot parse origin from value: ${v}`); continue; }
      if (/127\.0\.0\.1|localhost/.test(origin)) errors.push(`public config value still points at localhost: ${v}`);
      if (/trycloudflare\.com/.test(origin)) errors.push(`public config value still uses a dead tunnel: ${v}`);
      if (!/^https:\/\//.test(origin)) errors.push(`public peer must be https: ${v}`);
    }
  }
  return { ok: errors.length === 0, errors, peers };
}

const isLocalOrigin = (v) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(v);

function loadOrigins() {
  if (forceLocal) return { ...LOCAL, _mode: "local" };
  if (!fs.existsSync(originsPath)) {
    console.error(`origins file not found: ${originsPath}\nCopy deploy/origins.example.json to deploy/origins.json and fill the four stable https origins, or pass --local.`);
    process.exit(2);
  }
  const o = JSON.parse(fs.readFileSync(originsPath, "utf8"));
  const keys = ["desk", "greenbank", "southbay", "eastport"];
  for (const k of keys) {
    if (!o[k]) throw new Error(`origins.json missing "${k}"`);
    if (!/^https?:\/\/[^\s/]+$/.test(o[k])) throw new Error(`origins.${k} must be origin-only (scheme://host, no path): ${o[k]}`);
    if (/YOUR-|placeholder|example\.com/i.test(o[k])) throw new Error(`origins.${k} is still a placeholder: ${o[k]}`);
  }
  const localFlags = keys.map((k) => isLocalOrigin(o[k]));
  if (localFlags.every(Boolean)) return { desk: o.desk, greenbank: o.greenbank, southbay: o.southbay, eastport: o.eastport, _mode: "local" };
  if (localFlags.some(Boolean)) throw new Error("origins.json mixes localhost and public origins; all four must be local or all public");
  for (const k of keys) {
    if (!/^https:\/\//.test(o[k])) throw new Error(`public origins must be https: ${o[k]}`);
  }
  return { desk: o.desk, greenbank: o.greenbank, southbay: o.southbay, eastport: o.eastport, _mode: "public" };
}

function isInside(parent, child) {
  // path.relative returns an absolute path when the two are on different Windows
  // drives; that must count as "not inside", not as a parent-relative path.
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function assertSafeOut(dir) {
  const resolved = path.resolve(dir);
  if (resolved === path.parse(resolved).root) throw new Error(`refuse to write to filesystem root: ${resolved}`);
  if (resolved === os.homedir()) throw new Error(`refuse to write to home directory: ${resolved}`);
  if (resolved === AWP) throw new Error(`refuse to write to awp package root: ${resolved}`);
  if (isInside(PUB, resolved)) throw new Error(`refuse to write inside the source public dir: ${resolved}`);
  return resolved;
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function walkFiles(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, acc);
    else acc.push(p);
  }
  return acc;
}

function buildReplacements(o) {
  const map = new Map();
  const target = { desk: o.desk, greenbank: o.greenbank, southbay: o.southbay, eastport: o.eastport };
  for (const [site, origin] of Object.entries(LOCAL)) {
    map.set(origin, target[site]);
    const port = origin.split(":")[2];
    map.set(`http://localhost:${port}`, target[site]);
  }
  for (const [oldOrigin, site] of Object.entries(LEGACY)) map.set(oldOrigin, target[site]);
  return map;
}

function main() {
  if (checkOnly) {
    const r = checkConsistency(DESK, { publicMode: false });
    console.log("Source desk peers:\n  " + r.peers.map((p) => `${p.network} -> ${p.origin}`).join("\n  "));
    if (r.ok) console.log("CHECK OK: peers.js / agent-manifest.json / quote_desk.network.json are consistent.");
    else { console.error("CHECK FAILED:\n - " + r.errors.join("\n - ")); process.exit(1); }
    return;
  }

  const o = loadOrigins();
  const safeOut = assertSafeOut(outDir);
  console.log(`mode=${o._mode}  desk=${o.desk}  greenbank=${o.greenbank}  southbay=${o.southbay}  eastport=${o.eastport}`);
  console.log(`source : ${PUB}`);
  console.log(`output : ${safeOut}`);

  fs.rmSync(safeOut, { recursive: true, force: true });
  for (const site of SITES) copyDir(path.join(PUB, site), path.join(safeOut, site));

  const replacements = buildReplacements(o);
  const textExt = /\.(json|js|mjs|html|css|txt|md)$/i;
  let touchedFiles = 0;
  let totalReplacements = 0;
  let sealedDays = 0;
  for (const file of walkFiles(safeOut)) {
    if (!textExt.test(file)) continue;
    if (file.includes(`${path.sep}runtime${path.sep}`)) continue; // framework code keeps its own loopback logic
    // A sealed almanac day is signed over its own bytes, including the desk origin it names.
    // Rewriting that field would invalidate the hash, so the day files travel verbatim; the
    // unsigned index and the pages are rewritten as usual. Below, the built chain is verified.
    // A witness file is signed the same way by the supplier that issued it.
    if (/[\\/]almanac[\\/]\d{4}-\d{2}-\d{2}\.json$/.test(file)
      || /[\\/]witness[\\/]\d{4}-\d{2}-\d{2}\.json$/.test(file)) { sealedDays += 1; continue; }
    // component/samples/ are signed receipts and witnesses shipped so a stranger can run the
    // verifier out of the box. Rewriting the origin inside them would break their signatures —
    // which is the one thing the sample exists to prove. They travel verbatim, and the check
    // below re-verifies them exactly as a reader will.
    if (/[\\/]component[\\/]/.test(file)) continue;
    let text = fs.readFileSync(file, "utf8");
    let count = 0;
    for (const [from, to] of replacements) {
      if (from === to) continue;
      const parts = text.split(from);
      if (parts.length > 1) { count += parts.length - 1; text = parts.join(to); }
    }
    if (count > 0) { fs.writeFileSync(file, text, "utf8"); touchedFiles += 1; totalReplacements += count; }
  }

  const r = checkConsistency(path.join(safeOut, "quote-desk"), { publicMode: o._mode === "public" });
  console.log(`rewrote ${totalReplacements} origin occurrence(s) across ${touchedFiles} file(s).`);
  console.log(`copied ${sealedDays} sealed almanac day(s) verbatim (signed bytes are not rewritten).`);
  console.log("dist desk peers:\n  " + r.peers.map((p) => `${p.network} -> ${p.origin}`).join("\n  "));
  if (!r.ok) { console.error("DIST SELF-CHECK FAILED:\n - " + r.errors.join("\n - ")); process.exit(1); }
  console.log("DIST SELF-CHECK OK.");

  // The action bridges. A supplier shares its quote read with the desk's origin, written in
  // bridge/bridge-actions.js, so that origin is rewritten like every other. Check that each built
  // bridge module ships where its manifest says, that every caller it lists is the target desk,
  // and, for a public build, that no local origin is left in it.
  const bridgeProblems = [];
  let sharing = 0;
  for (const site of SITES) {
    const manifestFile = path.join(safeOut, site, "bridge", "agent-manifest.json");
    if (!fs.existsSync(manifestFile)) { bridgeProblems.push(`${site}: no bridge/agent-manifest.json`); continue; }
    const named = JSON.parse(fs.readFileSync(manifestFile, "utf8")).actions?.module;
    if (!named) continue; // a bridge that shares nothing is still a valid bridge
    const moduleFile = path.join(safeOut, site, "bridge", named);
    if (!fs.existsSync(moduleFile)) { bridgeProblems.push(`${site}: bridge names ${named}, which is not in the build`); continue; }
    const text = fs.readFileSync(moduleFile, "utf8");
    const callers = [...text.matchAll(/static CALLERS = \[([^\]]*)\]/g)]
      .flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));
    for (const caller of callers) {
      if (caller !== o.desk) bridgeProblems.push(`${site}: the bridge shares with ${caller}, not with the desk ${o.desk}`);
    }
    if (o._mode === "public" && /127\.0\.0\.1|localhost/.test(text)) bridgeProblems.push(`${site}: bridge module still names a local origin`);
    sharing += 1;
  }
  if (bridgeProblems.length) { console.error("DIST BRIDGE FAILED:\n - " + bridgeProblems.join("\n - ")); process.exit(1); }
  console.log(`DIST BRIDGE OK: ${sharing} bridge module(s); every supplier read names ${o.desk} as its caller.`);

  const almanacDir = path.join(safeOut, "quote-desk", "almanac");
  if (fs.existsSync(almanacDir)) {
    const { index, entries } = loadChain(almanacDir);
    let prev = "genesis";
    const problems = [];
    for (const entry of entries) {
      const check = verifyEntry(entry, prev);
      if (!check.ok) problems.push(`${entry.date}: ${check.problems.join("; ")}`);
      prev = entry.hash;
    }
    if (index && index.head !== prev) problems.push(`index head ${index.head} != ${prev}`);
    if (problems.length) { console.error("DIST ALMANAC FAILED:\n - " + problems.join("\n - ")); process.exit(1); }
    if (entries.length) console.log(`DIST ALMANAC OK: ${entries.length} day(s) still verify after the rewrite.`);

    // A witness is signed over bytes that name a desk origin, so it travels verbatim as well.
    // Check the copies the way the page will: signature valid, and the day still in this chain.
    let witnesses = 0;
    const witnessProblems = [];
    for (const site of ["greenbank", "southbay", "eastport"]) {
      const wdir = path.join(safeOut, site, "witness");
      if (!fs.existsSync(wdir)) continue;
      for (const name of fs.readdirSync(wdir)) {
        if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(name)) continue;
        const file = JSON.parse(fs.readFileSync(path.join(wdir, name), "utf8"));
        const signature = verifyWitness(file);
        if (!signature.ok) { witnessProblems.push(`${site}/${name}: ${signature.problems.join("; ")}`); continue; }
        const against = checkAgainstChain(file, entries);
        if (!against.ok) { witnessProblems.push(`${site}/${name}: ${against.problems.join("; ")}`); continue; }
        witnesses += 1;
      }
    }
    if (witnessProblems.length) { console.error("DIST WITNESS FAILED:\n - " + witnessProblems.join("\n - ")); process.exit(1); }
    if (witnesses) console.log(`DIST WITNESS OK: ${witnesses} supplier statement(s) still verify and still match this chain.`);
  }
  console.log("\nNext: upload each directory as its own static site (four separate origins):");
  for (const site of SITES) {
    const origin = o[site === "quote-desk" ? "desk" : site];
    console.log(`  ${path.join(safeOut, site)}  ->  ${origin}`);
  }
  console.log("Then confirm each origin serves /agent-manifest.json and the desk allowed_peers match the three supplier origins.");
}

main();
