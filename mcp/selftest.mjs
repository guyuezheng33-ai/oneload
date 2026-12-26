#!/usr/bin/env node
// Drives the MCP server over stdio the way an agent client does, and asserts the answers against
// the numbers the desk prints in the browser. Run: node mcp/selftest.mjs
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const SERVER = join(HERE, "oneload-mcp.mjs");

const child = spawn(process.execPath, [SERVER], { stdio: ["pipe", "pipe", "inherit"] });
let id = 0;
const pending = new Map();
let buffer = "";
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  const lines = buffer.split("\n");
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    const done = pending.get(msg.id);
    if (done) { pending.delete(msg.id); done(msg); }
  }
});

const rpc = (method, params) => new Promise((done, fail) => {
  const n = ++id;
  pending.set(n, done);
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n");
  setTimeout(() => fail(new Error(`${method} timed out`)), 30_000);
});
const tool = async (name, args = {}) => {
  const res = await rpc("tools/call", { name, arguments: args });
  if (res.result?.isError) throw new Error(`${name}: ${res.result.content[0].text}`);
  return JSON.parse(res.result.content[0].text);
};

let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? "PASS" : "FAIL"}  ${label}`); if (!cond) failed++; };

const init = await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "selftest", version: "1" } });
ok(init.result?.serverInfo?.name === "oneload-desk", `initialize names the server (${init.result?.serverInfo?.name})`);

const list = await rpc("tools/list", {});
const names = (list.result?.tools || []).map((t) => t.name);
ok(names.length === 5 && names.includes("settle_quote"), `tools/list exposes 5 tools: ${names.join(", ")}`);

const quotes = await tool("list_quotes");
ok(quotes.quotes?.length === 5, `list_quotes returns 5 quotes (as of ${quotes.as_of})`);

const q114 = await tool("settle_quote", { id: "Q-114" });
ok(q114.verdict === "PASS" && q114.landed === 1.95, `Q-114 PASS, landed ${q114.landed}`);

const q115 = await tool("settle_quote", { id: "Q-115" });
ok(q115.verdict === "INCOMPLETE" && (q115.missing || []).length > 0, `Q-115 INCOMPLETE, missing ${(q115.missing || []).join(" + ")}`);

const q116 = await tool("settle_quote", { id: "Q-116" });
ok(q116.verdict === "FAIL" && Math.abs(q116.deltaPct - 5.4) < 0.15, `Q-116 FAIL at +${q116.deltaPct}% over the top edge`);

const band = await tool("get_band");
ok(band.bands?.length >= 1 && band.bands[0].samples > 100, `get_band: ${band.bands[0].low}-${band.bands[0].high} on ${band.bands[0].samples} observations`);

const receipt = await tool("verify_receipt", { path: join(ROOT, "component", "samples", "receipt.json") });
ok(receipt.ok === true && receipt.kind === "receipt", `verify_receipt on the shipped sample: signature ${receipt.checks.signature}, hash ${receipt.checks.hash}`);

const witness = await tool("verify_receipt", { path: join(ROOT, "component", "samples", "witness.json") });
ok(witness.ok === true && witness.kind === "witness", `verify_receipt on the shipped witness: signature ${witness.checks.signature}, hash ${witness.checks.hash}`);

const almanac = await tool("get_almanac_head");
ok(almanac.count >= 3 && /^sha256:/.test(almanac.head), `get_almanac_head: ${almanac.count} sealed days, head ${almanac.head.slice(0, 22)}…`);

child.stdin.end();
child.kill();
console.log(failed === 0 ? "\nMCP SELF-TEST PASSED" : `\nMCP SELF-TEST FAILED (${failed})`);
process.exit(failed === 0 ? 0 : 1);