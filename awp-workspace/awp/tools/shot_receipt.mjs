#!/usr/bin/env node
// Capture the receipt card the live desk issues, exactly as it renders.
//
//   node tools/shot_receipt.mjs Q-114 out.png [scale]
//
// Clicks the real "Settle <quote>" button on the public site, then screenshots the card
// that comes back. Used for the first-screen figure and for refreshing the stale receipt
// shots under deploy/shots.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const quote = process.argv[2] || "Q-114";
const out = process.argv[3];
const scale = Number(process.argv[4] || 2);
const vw = Number(process.argv[5] || 1440);
const clipH = Number(process.argv[6] || 0); // 0 = whole card, else keep the top N CSS px
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const PORT = 9457;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "edge-rec-"));
const child = spawn(EDGE, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  `--window-size=${vw},1200`, "--hide-scrollbars", "--no-first-run", "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let wsUrl;
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const p = list.find((t) => t.type === "page");
    if (p) { wsUrl = p.webSocketDebuggerUrl; break; }
  } catch {}
  await sleep(250);
}
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
};
const send = (method, params = {}) => new Promise((res) => {
  const i = ++id; pending.set(i, res);
  ws.send(JSON.stringify({ id: i, method, params }));
});
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  return r.result && r.result.value;
};

await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: vw, height: 1200, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "https://guyue001aaa-oneload-desk.static.hf.space/" });
await sleep(2500);
const clicked = await js(`(() => {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Settle ${quote}");
  if (!b) return "missing";
  b.click(); return "ok";
})()`);
await sleep(1400);
const rect = await js(`(() => {
  const cards = [...document.querySelectorAll("#receipt-list > *")];
  const el = cards.find((c) => c.textContent.includes("${quote}"));
  if (!el) return null;
  el.scrollIntoView({ block: "start" });
  const r = el.getBoundingClientRect();
  return { x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height };
})()`);
if (!rect) { console.error("no receipt card for " + quote + " (click=" + clicked + ")"); process.exit(1); }
await sleep(400);
const shot = await send("Page.captureScreenshot", {
  format: "png",
  clip: { x: rect.x, y: rect.y, width: rect.width, height: clipH ? Math.min(clipH, rect.height) : rect.height, scale },
});
fs.writeFileSync(out, Buffer.from(shot.data, "base64"));
console.log(`${out} ${Math.round(rect.width)}x${Math.round(rect.height)} @${scale}x click=${clicked}`);
ws.close();
child.kill();
