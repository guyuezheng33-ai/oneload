// w2_real_run.mjs — W2 acceptance #6: one REAL model-driven run in a real Edge.
//
// Drives the desk page (http://127.0.0.1:9201) exactly like a visitor: start the assistant,
// ask it to get SouthBay's Q-115 through the shared quote read, click "Allow" on the consent
// card, then capture (a) the rendered transcript, (b) the runtime's structured trace, and
// (c) a screenshot. The proof we want: the supplier partner agent actually invokes
// website_get_supplier_quote and the returned lines (Q-115, unit 1.38, freight 0.30) appear in
// the SouthBay answer, instead of the agent reciting the published fallback terms.
//
// The key is read from the environment only and never printed:
//   ONELOAD_FILM_KEY first, else OPENROUTER_API_KEY.
// Optional CLI flags (override env): --model, --out, --router, --desk.
// Env fallbacks: ONELOAD_FILM_ROUTER, ONELOAD_FILM_MODEL, W2_DESK, W2_OUT.
//
// This script does NOT modify the repo. It writes evidence files to --out (default %TEMP%/oaw-w2-evidence).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
const arg = (name, envName, dflt) => {
  const i = argv.indexOf(`--${name}`);
  if (i !== -1 && argv[i + 1]) return argv[i + 1];
  return process.env[envName] || dflt;
};
const KEY = process.env.ONELOAD_FILM_KEY || process.env.OPENROUTER_API_KEY || "";
const ROUTER = arg("router", "ONELOAD_FILM_ROUTER", "https://openrouter.ai/api/v1");
const MODEL = arg("model", "ONELOAD_FILM_MODEL", "google/gemma-4-31b-it:free");
const DESK = arg("desk", "W2_DESK", "http://127.0.0.1:9201/");
const OUT = arg("out", "W2_OUT", path.join(os.tmpdir(), "oaw-w2-evidence"));
const PORT = 9462;
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const QUESTION = "Ask SouthBay Fresh for quote Q-115 using its shared quote read. Report the unit price, freight and certificate status exactly as the read returns them.";

// Normalise the various Unicode hyphens the rendered page may use (e.g. Q‑115 U+2011).
const norm = (s) => String(s || "").replace(/[‐-―−﹣－]/g, "-");

fs.mkdirSync(OUT, { recursive: true });
if (!KEY) {
  console.log("W2 REAL RUN: NO_KEY (neither ONELOAD_FILM_KEY nor OPENROUTER_API_KEY is set); no real run attempted.");
  process.exit(2);
}
console.log(`W2 REAL RUN: key present (length ${KEY.length}); router ${ROUTER}; model ${MODEL}; desk ${DESK}`);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "edge-w2run-"));
const child = spawn(EDGE, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--window-size=1440,940", "--force-device-scale-factor=1", "--hide-scrollbars",
  "--no-first-run", "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required",
  "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function pageWs() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const p = list.find((t) => t.type === "page");
      if (p) return p.webSocketDebuggerUrl;
    } catch {}
    await sleep(250);
  }
  throw new Error("browser did not start");
}
const ws = new WebSocket(await pageWs());
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
const consoleLines = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Runtime.consoleAPICalled") {
    const args = (m.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
    consoleLines.push(`[console.${m.params.type}] ${args}`);
  } else if (m.method === "Log.entryAdded") {
    consoleLines.push(`[log.${m.params.entry.level}] ${m.params.entry.text}`);
  }
};
function send(method, params = {}, timeoutMs = 30000) {
  const id = ++seq;
  return new Promise((res, rej) => {
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`${method}: no reply in ${timeoutMs / 1000}s`)); }, timeoutMs);
    pending.set(id, (m) => { clearTimeout(timer); m.error ? rej(new Error(method + ": " + m.error.message)) : res(m.result); });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, 15000);
  if (r.exceptionDetails) throw new Error("page exception: " + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result && r.result.value;
};
const safeJs = async (expression) => {
  try { return await js(expression); } catch (e) { return `__read_error__: ${e.message}`; }
};
const until = async (expr, timeoutMs, stepMs = 500) => {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await js(expr).catch(() => null);
    if (v) return v;
    await sleep(stepMs);
  }
  return null;
};

try {
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  // Inject the tab BYOK setup before any page script runs, on the desk origin only.
  const deskOrigin = new URL(DESK).origin;
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    if (location.origin !== ${JSON.stringify(deskOrigin)}) return;
    try {
      sessionStorage.setItem("nsweb-byok-tab-key", ${JSON.stringify(KEY)});
      sessionStorage.setItem("nsweb-byok-key", ${JSON.stringify(KEY)});
      sessionStorage.setItem("nsweb-byok-model", ${JSON.stringify(MODEL)});
      sessionStorage.setItem("nsweb-byok-router", ${JSON.stringify(ROUTER)});
    } catch (e) {}
  })();` });

  await send("Page.navigate", { url: DESK });
  await until(`document.readyState === "complete"`, 30000);
  await sleep(1200);

  // Start the assistant (hero CTA, with the section start control as fallback).
  const started = await js(`(() => {
    const b = document.getElementById("ask-desk") || document.getElementById("assistant-start");
    if (!b) return "no-start-button";
    b.click();
    return b.id;
  })()`);
  console.log("start clicked:", started);
  await until(`!!document.querySelector("#ns-input") && !!window.__nsweb`, 40000);
  await sleep(1500);

  const engineState = await js(`(() => {
    const e = window.__nsweb && window.__nsweb.engine;
    return {
      hasEngine: !!e,
      keyPresent: !!(e && e.byokKey),
      keyLength: e && e.byokKey ? e.byokKey.length : 0,
      mockLLM: !!(e && e.mockLLM),
      router: (e && (e.top && e.top.llm && e.top.llm.baseUrl) || (e && e.llm && e.llm.baseUrl) || null),
    };
  })()`);
  console.log("engine state:", JSON.stringify(engineState));

  // Type and send the question.
  await js(`document.querySelector("#ns-input")?.focus()`);
  for (let i = 0; i < QUESTION.length; i += 6) {
    await send("Input.insertText", { text: QUESTION.slice(i, i + 6) });
    await sleep(40);
  }
  await sleep(400);
  await js(`document.querySelector("#ns-send")?.click()`);
  console.log("question sent:", QUESTION);

  // Consent-card auto-allow loop, and turn-idle wait.
  const deadline = Date.now() + 240000;
  let sawTurn = false;
  let allowed = 0;
  let lastIdle = 0;
  while (Date.now() < deadline) {
    const tick = await js(`(() => {
      const bar = document.querySelector(".ns-inputbar");
      const active = bar ? bar.dataset.turnActive : null;
      if (active === "true") window.__w2sawTurn = true;
      const cards = [...document.querySelectorAll("#ns-msgs .ns-consent")];
      let acted = 0;
      for (const c of cards) {
        if (c.dataset.w2handled) continue;
        const btn = c.querySelector("button[data-d='allow']");
        if (btn) { c.dataset.w2handled = "1"; btn.click(); acted += 1; }
      }
      return { active, cards: cards.length, acted, sawTurn: !!window.__w2sawTurn };
    })()`).catch(() => null);
    if (tick) {
      if (tick.acted) { allowed += tick.acted; console.log(`consent: allowed ${tick.acted} card(s) (total ${allowed})`); }
      if (tick.sawTurn) sawTurn = true;
      if (sawTurn && tick.active === "false" && tick.cards === 0) {
        lastIdle += 1;
        if (lastIdle >= 3) break; // three consecutive idle polls (~1.5s)
      } else {
        lastIdle = 0;
      }
    }
    await sleep(500);
  }
  console.log(`turn finished: sawTurn=${sawTurn}, consentAllowed=${allowed}`);
  await sleep(2500);

  // Collect textual evidence FIRST. A CDP screenshot can hang on a busy page and must not
  // discard the trace/dom; every read is best-effort.
  const dom = await safeJs(`document.querySelector("#ns-msgs") ? document.querySelector("#ns-msgs").innerText : ""`);
  const agentText = await safeJs(`document.querySelector("#agent-app") ? document.querySelector("#agent-app").innerText : ""`);
  const traceRaw = await safeJs(`window.__nsweb && window.__nsweb.trace ? window.__nsweb.trace.export() : null`);
  const trace = traceRaw && typeof traceRaw === "object" ? traceRaw : null;

  // Analyse the trace + DOM for the shared read.
  const traceText = JSON.stringify(trace || {});
  const toolEvents = (trace?.events || []).filter((ev) => /supplier_quote|website_get|bridge|remote|consent/i.test(JSON.stringify(ev)));
  const compact = toolEvents.map((ev) => {
    const s = JSON.stringify(ev);
    return s.length > 1400 ? s.slice(0, 1400) + " …[truncated]" : s;
  });
  const sawTool = /get_supplier_quote/.test(traceText);
  const sawReadValues = /Q-115/.test(traceText) && /1\.38/.test(traceText);
  const normDom = norm(dom);
  const domHasAnswer = /Q-115/.test(normDom) && /1\.38/.test(normDom) && /0\.30/.test(normDom);
  const domHasConsent = /Contact SouthBay Fresh/.test(normDom) && /Allowed/.test(normDom);
  const summary = {
    at: new Date().toISOString(),
    model: MODEL, router: ROUTER, desk: DESK,
    engineState, sawTurn, consentAllowed: allowed,
    traceEventCount: trace?.events?.length || 0,
    sawSupplierQuoteTool: sawTool,
    traceHasQ115And138: sawReadValues,
    domHasQ115And138And030: domHasAnswer,
    domHasConsentCardAllowed: domHasConsent,
    toolEventCount: toolEvents.length,
  };

  fs.writeFileSync(path.join(OUT, "w2-real-run-dom.txt"), dom || "");
  fs.writeFileSync(path.join(OUT, "w2-real-run-agent-app.txt"), agentText || "");
  fs.writeFileSync(path.join(OUT, "w2-real-run-trace.json"), JSON.stringify(trace, null, 2));
  fs.writeFileSync(path.join(OUT, "w2-real-run-console.log"), consoleLines.join("\n"));
  fs.writeFileSync(path.join(OUT, "w2-real-run-summary.json"), JSON.stringify(summary, null, 2));

  // Screenshot is best-effort: a CDP timeout here must not lose the textual evidence.
  try {
    const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }, 45000);
    fs.writeFileSync(path.join(OUT, "w2-real-run-southbay.png"), Buffer.from(shot.data, "base64"));
    console.log("screenshot saved: w2-real-run-southbay.png");
  } catch (e) {
    console.log("screenshot skipped (non-fatal):", e.message);
  }

  console.log("\n--- tool/bridge/consent trace events (" + toolEvents.length + ") ---");
  for (const line of compact) console.log(line);
  console.log("\n--- summary ---");
  console.log(JSON.stringify(summary, null, 2));
  console.log(`\nEvidence written to ${OUT}`);
  if (sawTool && sawReadValues) {
    console.log("W2 REAL RUN: PASS — supplier shared read was invoked and its returned lines are in the trace.");
    process.exitCode = 0;
  } else if (domHasAnswer && (allowed > 0 || domHasConsent)) {
    console.log("W2 REAL RUN: PARTIAL — consent-gated cross-origin answer with the read values is in the DOM/screenshot, but the top-frame structured trace did not capture the supplier-frame tool event (the deterministic Node check is the primary tool-delivery evidence).");
    process.exitCode = 0;
  } else {
    console.log("W2 REAL RUN: INCONCLUSIVE — artifacts saved; inspect trace/dom. (The deterministic Node check remains the primary evidence.)");
    process.exitCode = 1;
  }
} catch (e) {
  console.error("W2 REAL RUN ERROR:", e && e.stack || e);
  try {
    const dom = await js(`document.querySelector("#ns-msgs") ? document.querySelector("#ns-msgs").innerText : ""`).catch(() => "");
    fs.writeFileSync(path.join(OUT, "w2-real-run-error-dom.txt"), dom || "");
    const shot = await send("Page.captureScreenshot", { format: "png" }, 20000).catch(() => null);
    if (shot) fs.writeFileSync(path.join(OUT, "w2-real-run-error.png"), Buffer.from(shot.data, "base64"));
  } catch {}
  process.exitCode = 1;
} finally {
  await sleep(300);
  try { ws.close(); } catch {}
  try { child.kill(); } catch {}
  // msedge spawns helper processes; kill the whole tree so port 9462 is released.
  try { spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  setTimeout(() => process.exit(process.exitCode || 0), 300);
}
