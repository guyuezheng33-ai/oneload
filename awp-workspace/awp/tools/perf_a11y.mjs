// Measure what a judge's browser actually pays to load the desk, and what an assistive
// technology can name on it. No installs: headless Edge over CDP, the same path the other
// checkers use.
//   node tools/perf_a11y.mjs            # live four origins
//   node tools/perf_a11y.mjs --local    # 127.0.0.1:9201-9204, if the AWP node is running
import { spawn } from "node:child_process";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AWP = path.resolve(HERE, "..");
const origins = JSON.parse(fs.readFileSync(path.join(AWP, "deploy", "origins.json"), "utf8"));
const LOCAL = process.argv.includes("--local");
const base = (k) => (LOCAL ? { desk: "http://127.0.0.1:9201", greenbank: "http://127.0.0.1:9202", southbay: "http://127.0.0.1:9203", eastport: "http://127.0.0.1:9204" }[k] : origins[k]);

const PAGES = [
  ["desk", "/"],
  ["desk", "/tour.html"],
  ["desk", "/mobile.html"],
  ["greenbank", "/"],
  ["southbay", "/"],
  ["eastport", "/"],
];

const PORT = 9488;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "edge-perf-"));
const child = spawn("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--window-size=1440,900", "--no-first-run", "--no-default-browser-check", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 0;
const pending = new Map();
async function wsUrl() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const p = list.find((t) => t.type === "page");
      if (p) return p.webSocketDebuggerUrl;
    } catch {}
    await sleep(250);
  }
  throw new Error("browser did not start");
}
const { WebSocket } = globalThis;
const ws = new WebSocket(await wsUrl());
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
function send(method, params = {}, timeoutMs = 45000) {
  const id = ++seq;
  return new Promise((res, rej) => {
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`${method} no reply`)); }, timeoutMs);
    pending.set(id, (m) => { clearTimeout(timer); m.error ? rej(new Error(m.error.message)) : res(m.result); });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  return r.result.value;
}

await send("Page.enable");
await send("Runtime.enable");
await send("Accessibility.enable");

const OBSERVE = `
  window.__lcp = 0; window.__cls = 0;
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = Math.max(window.__lcp, e.startTime); })
      .observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; })
      .observe({ type: "layout-shift", buffered: true });
  } catch {}
`;

const rows = [];
for (const [site, page] of PAGES) {
  const url = base(site) + page;
  await send("Page.addScriptToEvaluateOnNewDocument", { source: OBSERVE });
  await send("Page.navigate", { url });
  await sleep(2500);

  const nav = await evaluate(`(() => {
    const n = performance.getEntriesByType("navigation")[0] || {};
    const res = performance.getEntriesByType("resource");
    let bytes = 0;
    for (const r of res) bytes += r.encodedBodySize || 0;
    const imgsNoAlt = [...document.images].filter((i) => !i.hasAttribute("alt") || (i.getAttribute("alt") === "" && !i.getAttribute("aria-hidden"))).length;
    const imgs = document.images.length;
    const interactives = document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="link"]').length;
    return JSON.stringify({
      ttfb: Math.round(n.responseStart || 0),
      dcl: Math.round(n.domContentLoadedEventEnd || 0),
      load: Math.round(n.loadEventEnd || 0),
      lcp: Math.round(window.__lcp || 0),
      cls: Number((window.__cls || 0).toFixed(3)),
      kb: Math.round(bytes / 1024),
      resources: res.length,
      lang: document.documentElement.lang || "",
      h1: document.querySelectorAll("h1").length,
      imgs, imgsNoAlt, interactives,
    });
  })()`);

  const ax = await send("Accessibility.getFullAXTree", {});
  const nodes = ax.nodes || [];
  const nameless = [];
  for (const n of nodes) {
    const role = n.role && n.role.value;
    if (!["button", "link", "textbox", "combobox", "checkbox", "tab"].includes(role)) continue;
    if (n.ignored) continue;
    const name = (n.name && n.name.value || "").trim();
    if (!name) nameless.push(role);
  }

  rows.push({ site, page, ...JSON.parse(nav), nameless: nameless.length, namelessRoles: nameless.slice(0, 8) });
  console.log(`${site.padEnd(10)} ${page.padEnd(12)} ttfb=${rows.at(-1).ttfb}ms load=${rows.at(-1).load}ms lcp=${rows.at(-1).lcp}ms cls=${rows.at(-1).cls} ${rows.at(-1).kb}KB/${rows.at(-1).resources}req lang=${rows.at(-1).lang || "MISSING"} h1=${rows.at(-1).h1} img=${rows.at(-1).imgs}(noalt ${rows.at(-1).imgsNoAlt}) interactive=${rows.at(-1).interactives} nameless=${rows.at(-1).nameless}${nameless.length ? " " + JSON.stringify(nameless.slice(0, 8)) : ""}`);
}

fs.writeFileSync(path.join(os.tmpdir(), "oneload-perf-a11y.json"), JSON.stringify(rows, null, 2));
ws.close();
child.kill();
console.log("raw:", path.join(os.tmpdir(), "oneload-perf-a11y.json"));
