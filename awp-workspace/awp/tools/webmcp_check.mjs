// Does this site actually behave as a WebMCP tool provider?
//
// A browser that ships the API registers the page's tools itself; a fresh CI profile does not have
// the origin trial on, so this check installs the documented interface (document.modelContext /
// navigator.modelContext with registerTool) before the page loads, records what the page registers,
// then calls the registered executes the way a browser agent would. It is one command:
//
//   node tools/webmcp_check.mjs                 # the built desk on deploy/dist
//   node tools/webmcp_check.mjs --public        # the live desk origin
//
// What it asserts: four tools on the desk, the cross-origin exposure on check_quote, a receipt from
// settle_quote, INCOMPLETE from a quote with a hole in it, the band's age from get_evidence_age,
// and that a browser without the API gets the plain page with nothing registered.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AWP = path.resolve(HERE, "..");
const DIST = path.join(AWP, "deploy", "dist", "quote-desk");
const PUBLIC = "https://guyue001aaa-oneload-desk.static.hf.space/";
const usePublic = process.argv.includes("--public");
const PORT = 8123;
const CDP = 9479;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

let server = null;
if (!usePublic) {
  if (!fs.existsSync(path.join(DIST, "index.html"))) {
    console.error(`no built desk at ${DIST} — run node tools/prepare_deploy.mjs first`);
    process.exit(1);
  }
  server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/, "") || "index.html";
    const file = path.join(DIST, rel);
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
}
const BASE = usePublic ? PUBLIC : `http://127.0.0.1:${PORT}/`;

// The interface a browser with the trial exposes, recorded instead of delivered.
const STUB = `
window.__mcp = { tools: {}, order: [] };
const reg = {
  async registerTool(tool, opts) {
    window.__mcp.tools[tool.name] = { name: tool.name, description: tool.description, inputSchema: tool.inputSchema, exposedTo: (opts && opts.exposedTo) || null };
    window.__mcp.exec = window.__mcp.exec || {};
    window.__mcp.exec[tool.name] = tool.execute;
    window.__mcp.order.push(tool.name);
    return { unregister() {} };
  },
};
try { Object.defineProperty(document, "modelContext", { value: reg, configurable: true }); } catch (e) {}
try { Object.defineProperty(navigator, "modelContext", { value: reg, configurable: true }); } catch (e) {}
`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "edge-webmcp-"));
const child = spawn("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", [
  "--headless=new", `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`,
  "--window-size=1440,900", "--no-first-run", "--no-default-browser-check", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 0;
const pending = new Map();
const { WebSocket } = globalThis;

async function wsUrl() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
      const p = list.find((t) => t.type === "page");
      if (p) return p.webSocketDebuggerUrl;
    } catch {}
    await sleep(250);
  }
  throw new Error("browser did not start");
}

const ws = new WebSocket(await wsUrl());
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
function send(method, params = {}, timeoutMs = 25000) {
  const id = ++seq;
  return new Promise((res, rej) => {
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`${method} no reply`)); }, timeoutMs);
    pending.set(id, (m) => { clearTimeout(timer); m.error ? rej(new Error(m.error.message)) : res(m.result); });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
const js = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, 30000);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " + JSON.stringify(r.exceptionDetails.exception && r.exceptionDetails.exception.description));
  return r.result && r.result.value;
};

let failures = 0;
const check = (ok, label, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  — " + detail : ""}`);
  if (!ok) failures++;
};

async function openPage(withApi) {
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.navigate", { url: "about:blank" });
  await sleep(300);
  const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: withApi ? STUB : "window.__mcp = null;" });
  await send("Page.navigate", { url: BASE });
  for (let i = 0; i < 60; i++) {
    const ready = await js(`document.readyState + "|" + Boolean(window.oneloadWebMcp)`).catch(() => "loading|false");
    if (ready === "complete|true") break;
    await sleep(250);
  }
  await sleep(500);
  return identifier;
}

try {
  // 1. a browser that has the interface
  const firstStub = await openPage(true);
  const order = await js(`window.__mcp.order`);
  check(Array.isArray(order) && order.length === 4, "desk registers four tools", JSON.stringify(order));
  const expected = ["get_desk_state", "settle_quote", "check_quote", "get_evidence_age"];
  check(expected.every((n) => (order || []).includes(n)), "the four are the documented ones", expected.join(", "));
  check(!(order || []).includes("lock_order"), "no tool can lock the load");

  const exposed = await js(`JSON.stringify(window.__mcp.tools["check_quote"] && window.__mcp.tools["check_quote"].exposedTo)`);
  const exp = JSON.parse(exposed || "null");
  check(Array.isArray(exp) && exp.length === 3 && exp.every((o) => /^https:\/\//.test(o)), "check_quote is exposed to the three supplier origins", exposed);

  const schema = JSON.parse(await js(`JSON.stringify(window.__mcp.tools["settle_quote"].inputSchema)`));
  check(schema && schema.required && schema.required[0] === "quoteId" && Array.isArray(schema.properties.quoteId.enum), "settle_quote carries the quote enum");

  const state = await js(`(async () => { const s = await window.__mcp.exec["get_desk_state"]({}); return JSON.stringify({ quotes: (s.quotes || []).length, version: s.version }); })()`);
  check(/^\{"quotes":5/.test(state || ""), "get_desk_state returns the five quotes", state);

  const settled = await js(`(async () => { const r = await window.__mcp.exec["settle_quote"]({ quoteId: "Q-114" }); const q = (r && r.receipt) || {}; return JSON.stringify({ ok: r && r.ok, verdict: q.verdict, landed: q.landed, receipt: q.receiptId }); })()`);
  check(/"ok":true/.test(settled || "") && /"verdict":"PASS"/.test(settled || "") && /"landed":1.95/.test(settled || "") && /"receipt":"R-\d+"/.test(settled || ""), "settle_quote issues a PASS receipt for Q-114", settled);

  const hole = await js(`(async () => { const r = await window.__mcp.exec["check_quote"]({ unitPrice: 1.38, freight: 0.3 }); return JSON.stringify({ verdict: r.verdict }); })()`);
  check(/"verdict":"INCOMPLETE"/.test(hole || ""), "check_quote refuses a quote with a missing line", hole);

  const age = await js(`(async () => { const r = await window.__mcp.exec["get_evidence_age"]({ quoteDate: "2026-11-22" }); const e = (r && r.evidence) || {}; return JSON.stringify({ ok: r && r.ok, ageDays: e.ageDays, tier: e.tier }); })()`);
  check(/"ok":true/.test(age || "") && /"ageDays":38/.test(age || ""), "get_evidence_age dates the band at 38 days", age);

  // 2. a browser without it: plain page, nothing registered, no error
  await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: firstStub });
  await openPage(false);
  const plain = await js(`JSON.stringify(window.oneloadWebMcp)`);
  check(/^\{"tools":\[\],"registry":false\}$/.test(plain || ""), "a browser without the API gets the plain page", plain);
  const bodyOk = await js(`Boolean(document.querySelector("#settle-bar button"))`);
  check(bodyOk === true, "the page itself still renders and works");
} catch (err) {
  console.log(`FAIL  harness — ${err.message}`);
  failures++;
} finally {
  try { child.kill(); } catch {}
  if (server) server.close();
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nWEBMCP CHECK: ALL PASSED");
process.exit(failures ? 1 : 0);
