// bridge_check.mjs: check, in a real browser, what each site's action bridge shares.
//
//   node tools/bridge_check.mjs            # the four sites served locally on 127.0.0.1:9201-9204
//   node tools/bridge_check.mjs --public   # the four origins named in deploy/origins.json
//
// For each caller and partner it opens the caller's page, then loads the partner's bridge in a
// hidden frame with the caller page's own runtime (runtime/action-transport.js,
// ActionBridgeClient), which is the code the runtime runs after a visitor allows a partner call.
// It asks the bridge for its catalog and runs each shared read once. Then, on the desk, it starts
// the assistant with no key and asks the page's own consent hook to draw a card, to show the card
// a visitor answers before any partner call; no model is involved, so that part shows the card
// renders, not that a model asked for it.
//
// Needs Microsoft Edge. It starts no server: serve the sites first (npm run site:a .. site:d).
// Exit 0 when every expectation holds, 1 otherwise.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AWP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const PORT = 9461;
const PUBLIC = process.argv.includes("--public");
const O = PUBLIC
  ? JSON.parse(fs.readFileSync(path.join(AWP, "deploy", "origins.json"), "utf8"))
  : { desk: "http://127.0.0.1:9201", greenbank: "http://127.0.0.1:9202", southbay: "http://127.0.0.1:9203", eastport: "http://127.0.0.1:9204" };

// caller, partner, the reads the partner should share with that caller, arguments, and a check.
const CASES = [
  { caller: "desk", partner: "greenbank", want: ["get_supplier_quote"], args: {},
    check: (r) => r.get_supplier_quote?.quotes?.map((q) => `${q.quoteId} ${q.unitPrice}`).join(", ") === "Q-114 1.45" },
  { caller: "desk", partner: "southbay", want: ["get_supplier_quote"], args: {},
    check: (r) => r.get_supplier_quote?.quotes?.map((q) => `${q.quoteId} ${q.unitPrice}`).join(", ") === "Q-115 1.38, Q-117 1.62" },
  { caller: "desk", partner: "eastport", want: ["get_supplier_quote"], args: {},
    check: (r) => r.get_supplier_quote?.quotes?.map((q) => `${q.quoteId} ${q.unitPrice}`).join(", ") === "Q-116 1.95, Q-118 1.58" },
  { caller: "greenbank", partner: "southbay", want: [], args: {}, check: () => true },
  { caller: "greenbank", partner: "desk", want: ["check_quote"],
    args: { unitPrice: 1.45, freight: 0.35, coldChain: 0.15, certificate: true, quoteDate: "2026-11-22" },
    check: (r) => r.check_quote?.verdict === "PASS" && r.check_quote?.landed === 1.95 && r.check_quote?.issued === false },
  { caller: "eastport", partner: "desk", want: ["check_quote"], args: { unitPrice: 1.38, freight: 0.3, quoteDate: "2026-11-22" },
    check: (r) => r.check_quote?.verdict === "INCOMPLETE" },
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const report = (ok, line) => { console.log(`${ok ? "PASS" : "FAIL"}  ${line}`); if (!ok) failures += 1; };

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "edge-bridge-"));
const browser = spawn(EDGE, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "about:blank",
], { stdio: "ignore" });

async function pageSocket() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error("Edge did not start");
}

let ws;
let seq = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function open(url) {
  await send("Page.navigate", { url });
  for (let i = 0; i < 80; i += 1) {
    await sleep(250);
    const state = await evaluate("document.readyState + '|' + location.href").catch(() => "loading|");
    if (state.startsWith("complete|") && state.includes(new URL(url).host)) return;
  }
  throw new Error(`${url} did not load`);
}

try {
  ws = new WebSocket(await pageSocket());
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (event) => {
    const m = JSON.parse(event.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  await send("Page.enable");
  await send("Runtime.enable");
  console.log(`bridges, ${PUBLIC ? "public" : "local"} origins: desk ${O.desk}`);

  for (const c of CASES) {
    const callerOrigin = O[c.caller];
    const bridgeUrl = `${O[c.partner]}/bridge/action-bridge.html`;
    await open(`${callerOrigin}/`);
    const got = await evaluate(`(async () => {
      const { ActionBridgeClient } = await import("/runtime/action-transport.js");
      const client = new ActionBridgeClient(${JSON.stringify(bridgeUrl)});
      try {
        await client.connect();
        const catalog = await client.request("catalog");
        const results = {};
        for (const action of catalog) {
          results[action.name] = await client.request("execute", {
            name: action.name, args: ${JSON.stringify(c.args)}, requestId: "check-" + Date.now() + "-" + Math.random(),
          });
        }
        return { catalog: catalog.map((a) => [a.name, a.effect, a.availability]), results };
      } finally { client.dispose(); }
    })()`);
    const names = got.catalog.map(([name]) => name);
    const allRead = got.catalog.every(([, effect, availability]) => effect === "read" && availability === "bridge");
    const shared = names.length ? names.join(", ") : "nothing";
    report(JSON.stringify(names) === JSON.stringify(c.want) && allRead && c.check(got.results),
      `${c.caller} -> ${c.partner}: the bridge shares ${shared}`
      + (names.length ? `; ${names.map((n) => summary(n, got.results[n])).join("; ")}` : ""));
  }

  // The consent card, drawn by the desk page's own hook with no model and no key.
  await open(`${O.desk}/`);
  const card = await evaluate(`(async () => {
    document.querySelector("#assistant-start").click();
    const { AssistantMount } = await import("/site.js");
    for (let i = 0; i < 80 && !AssistantMount.engine; i += 1) await new Promise((r) => setTimeout(r, 250));
    if (!AssistantMount.engine) return { ok: false, why: "the assistant did not start" };
    const answer = AssistantMount.engine.onConsent({ kind: "remote", peerLabel: "SouthBay Fresh",
      peerOrigin: new URL(${JSON.stringify(O.southbay)}).host,
      requestText: "Q-115: is the cold-chain surcharge a separate line, and is an origin certificate attached?",
      est: { totalTokens: 2500 } });
    await new Promise((r) => setTimeout(r, 300));
    const el = [...document.querySelectorAll("#ns-msgs .ns-consent")].pop();
    const text = el ? el.innerText.replace(/\\s+/g, " ").trim() : "";
    el?.querySelector('button[data-d="decline"]')?.click();
    const decision = await answer;
    return { ok: Boolean(el), text, decision };
  })()`);
  report(card.ok && /Contact SouthBay Fresh on your behalf\?/.test(card.text) && card.decision === "decline",
    `the desk draws a consent card before any partner call: "${(card.text || card.why || "").slice(0, 120)}" (declined: ${card.decision})`);
} catch (error) {
  report(false, `bridge check could not run: ${error.message}`);
} finally {
  try { ws?.close(); } catch { /* closed */ }
  browser.kill();
}

function summary(name, value) {
  if (name === "get_supplier_quote") return (value?.quotes || []).map((q) => `${q.quoteId} unit ${q.unitPrice}`).join(", ");
  if (name === "check_quote") return `${value?.verdict}${value?.landed == null ? "" : ` landed ${value.landed}`}, issued ${value?.issued}`;
  return JSON.stringify(value).slice(0, 80);
}

console.log(failures === 0 ? "BRIDGE CHECK OK" : `${failures} FAILURE(S)`);
process.exit(failures ? 1 : 0);
