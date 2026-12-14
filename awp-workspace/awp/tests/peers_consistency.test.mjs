// Guards the single-source-of-truth rule for the desk's three supplier origins.
// The same three origins must appear, in the same order, in:
//   1. deploy/public/quote-desk/data/peers.js        (the page's peer list)
//   2. deploy/public/quote-desk/agent-manifest.json  (allowed_peers allowlist)
//   3. deploy/public/quote-desk/quote_desk.network.json
//      (link_labels keys + challenge_agent.tools, as <origin>/<network>)
//
// Run from the awp package:  npm test   (Node 22, zero dependencies)
// The committed source ships the local reference origins 127.0.0.1:9202-9204;
// a public deploy is produced by tools/prepare_deploy.mjs into deploy/dist and is
// self-checked there, so this test stays green for any internally-consistent set.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AWP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DESK = path.join(AWP, "deploy", "public", "quote-desk");
const read = (rel) => fs.readFileSync(path.join(DESK, rel), "utf8");

// peers.js is an ESM browser module; parse its fixed-shape PEERS array as text so
// the test has no module-type dependency on the surrounding package.json.
function parsePeersJs(text) {
  const peers = [];
  const re = /\{\s*network:\s*"([^"]+)"[\s\S]*?label:\s*"([^"]+)"[\s\S]*?origin:\s*"([^"]+)"[\s\S]*?quoteId:\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(text))) {
    peers.push({ network: m[1], label: m[2], origin: m[3], quoteId: m[4] });
  }
  return peers;
}

const peers = parsePeersJs(read(path.join("data", "peers.js")));
const manifest = JSON.parse(read("agent-manifest.json"));
const network = JSON.parse(read("quote_desk.network.json"));

test("peers.js declares exactly three unique, origin-only supplier peers", () => {
  assert.equal(peers.length, 3, "expected three supplier peers");
  assert.equal(new Set(peers.map((p) => p.origin)).size, 3, "origins must be unique");
  assert.equal(new Set(peers.map((p) => p.network)).size, 3, "networks must be unique");
  for (const p of peers) {
    assert.match(p.origin, /^https?:\/\/[^\s/]+$/, `${p.network}: origin must be origin-only (no path), got ${p.origin}`);
    assert.ok(p.network && p.label && p.quoteId, `${p.network}: network/label/quoteId required`);
  }
});

test("agent-manifest.json allowed_peers equals peers.js origins in the same order", () => {
  assert.deepEqual(
    manifest.allowed_peers,
    peers.map((p) => p.origin),
    "allowed_peers must list the same origins in the same order as data/peers.js",
  );
});

test("network.json link_labels keys are <origin>/<network> with the matching label", () => {
  const labels = network.link_labels || {};
  const expectedKeys = new Set();
  for (const p of peers) {
    const key = `${p.origin}/${p.network}`;
    expectedKeys.add(key);
    assert.ok(Object.prototype.hasOwnProperty.call(labels, key), `missing link_labels key ${key}`);
    assert.equal(labels[key], p.label, `label mismatch for ${key}`);
  }
  for (const key of Object.keys(labels)) {
    assert.ok(expectedKeys.has(key), `unexpected link_labels key ${key}`);
  }
});

test("challenge_agent.tools lists every peer as <origin>/<network>", () => {
  const challenge = (network.tools || []).find((t) => t.name === "challenge_agent");
  assert.ok(challenge, "challenge_agent tool must exist in quote_desk.network.json");
  const got = [...(challenge.tools || [])].sort();
  const want = peers.map((p) => `${p.origin}/${p.network}`).sort();
  assert.deepEqual(got, want, "challenge_agent.tools must match the peer list");
});

test("no dead trycloudflare tunnel or stale 811x local port is committed as the default", () => {
  const all = [read(path.join("data", "peers.js")), JSON.stringify(manifest), JSON.stringify(network)].join("\n");
  assert.ok(!/trycloudflare\.com/.test(all), "ephemeral trycloudflare URL left in desk config (it dies with the tunnel)");
  assert.ok(!/127\.0\.0\.1:811[1-4]/.test(all), "stale 811x local port left in desk config (reference form is 9201-9204)");
});
