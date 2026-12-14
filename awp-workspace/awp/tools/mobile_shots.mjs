#!/usr/bin/env node
// Capture the desk on an iPhone-sized viewport with a real Chromium engine.
// Drives Edge headless over CDP (no third-party dependencies), clicks the same
// buttons a buyer clicks, and writes PNGs into deploy/public/quote-desk/mobile/.
//
//   node tools/mobile_shots.mjs [baseUrl]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, "..", "deploy", "public", "quote-desk", "mobile");
const BASE = process.argv[2] || "https://guyue001aaa-oneload-desk.static.hf.space/";
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const PORT = 9333;

fs.mkdirSync(OUT, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "edge-shot-"));

const child = spawn(EDGE, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function wsUrl() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(250);
  }
  throw new Error("edge did not expose a page target");
}

const url = await wsUrl();
const ws = new WebSocket(url);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
};
function send(method, params = {}) {
  const mid = ++id;
  return new Promise((res, rej) => {
    pending.set(mid, (m) => (m.error ? rej(new Error(method + ": " + m.error.message)) : res(m.result)));
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
}
const evalJs = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || "evaluate failed");
  return r.result.value;
};
const shot = async (name) => {
  const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const p = path.join(OUT, name + ".png");
  fs.writeFileSync(p, Buffer.from(data, "base64"));
  console.log("wrote", path.relative(process.cwd(), p));
};
const clickQuote = (q) => evalJs(`(() => {
  const b = [...document.querySelectorAll("button")].find((x) => /settle/i.test(x.textContent) && x.textContent.includes("${q}"));
  if (!b) return "no button for ${q}";
  b.scrollIntoView({block:"center"}); b.click(); return "clicked ${q}";
})()`);

try {
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 390, height: 844, deviceScaleFactor: 3, mobile: true, screenWidth: 390, screenHeight: 844,
  });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await send("Emulation.setUserAgentOverride", {
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });
  await send("Page.navigate", { url: BASE });
  await sleep(2500);
  await shot("01-board");

  console.log(await clickQuote("Q-115"));
  await sleep(1200);
  await shot("02-incomplete");

  console.log(await clickQuote("Q-114"));
  await sleep(1500);
  await shot("03-pass");

  console.log(await clickQuote("Q-116"));
  await sleep(1500);
  await evalJs(`document.querySelector(".receipt, #ledger-panel")?.scrollIntoView({block:"start"})`);
  await sleep(400);
  await shot("04-fail-and-ledger");

  const size = await evalJs(`({w: innerWidth, h: innerHeight, dpr: devicePixelRatio, ua: navigator.userAgent.slice(0,60)})`);
  console.log("viewport", JSON.stringify(size));
} finally {
  ws.close();
  child.kill();
  await sleep(300);
  fs.rmSync(profile, { recursive: true, force: true });
}