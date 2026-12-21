#!/usr/bin/env node
// Capture the receipt card a desk issues, exactly as it renders, from any desk origin.
//
//   node tools/shot_receipt_at.mjs <base-url> <quote> <out.png> [scale=2] [viewport=1440] [clipHeight=0]
//
// The same capture as tools/shot_receipt.mjs (which always opens the public site), for a desk
// served anywhere, such as the source bundle on http://127.0.0.1:9201/ before it is published.
// It clicks the real "Settle <quote>" button and screenshots the card that comes back.
// clipHeight keeps only the top N CSS pixels of the card; 0 keeps the whole card. It prints the
// card's CSS size, so a figure can be sized to it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [base, quote = "Q-114", out] = process.argv.slice(2);
const scale = Number(process.argv[5] || 2);
const vw = Number(process.argv[6] || 1440);
const clipH = Number(process.argv[7] || 0);
if (!base || !out) {
  console.error("usage: node tools/shot_receipt_at.mjs <base-url> <quote> <out.png> [scale] [viewport] [clipHeight]");
  process.exit(2);
}
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const PORT = 9459;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "edge-rec-"));
const child = spawn(EDGE, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  `--window-size=${vw},1200`, "--hide-scrollbars", "--no-first-run", "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let wsUrl;
for (let i = 0; i < 60 && !wsUrl; i += 1) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    wsUrl = list.find((t) => t.type === "page")?.webSocketDebuggerUrl;
  } catch { /* not up yet */ }
  if (!wsUrl) await sleep(250);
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
  const i = ++id;
  pending.set(i, res);
  ws.send(JSON.stringify({ id: i, method, params }));
});
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  return r.result && r.result.value;
};

try {
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: vw, height: 1200, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: base });
  await sleep(2500);
  const clicked = await js(`(() => {
    const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === ${JSON.stringify(`Settle ${quote}`)});
    if (!b) return "missing";
    b.click();
    return "ok";
  })()`);
  await sleep(1400);
  const rect = await js(`(() => {
    const cards = [...document.querySelectorAll("#receipt-list > *")];
    const el = cards.find((c) => c.textContent.includes(${JSON.stringify(quote)}));
    if (!el) return null;
    el.scrollIntoView({ block: "start" });
    const r = el.getBoundingClientRect();
    return { x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height };
  })()`);
  if (!rect) throw new Error(`no receipt card for ${quote} (click=${clicked})`);
  await sleep(400);
  const height = clipH ? Math.min(clipH, rect.height) : rect.height;
  const shot = await send("Page.captureScreenshot", {
    format: "png",
    clip: { x: rect.x, y: rect.y, width: rect.width, height, scale },
  });
  fs.writeFileSync(out, Buffer.from(shot.data, "base64"));
  console.log(`${out} card ${Math.round(rect.width)}x${Math.round(rect.height)} css, kept ${Math.round(height)} px @${scale}x, click=${clicked}`);
} finally {
  ws.close();
  child.kill();
}
