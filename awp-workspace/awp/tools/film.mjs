#!/usr/bin/env node
// One Load — record the two-minute walkthrough from the real public site.
//
//   node tools/film.mjs                # capture + encode into _video/oneload-demo.mp4
//   node tools/film.mjs --capture-only # frames and captions only
//
// Drives the installed Edge over the DevTools protocol (no Playwright, no npm install),
// records the tab's own frames, and leaves the MP4 next to the frames. Every scene is the
// deployed site; nothing is mocked. A pointer dot is drawn into the page so the viewer can
// see where the click lands (it is a recording aid, not part of the product UI).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const OUT = path.join(ROOT, "_video");
const FRAMES = path.join(OUT, "frames");
const FFMPEG = path.join(ROOT, "_tools", "ffmpeg.exe");
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const BASE = "https://guyue001aaa-oneload-desk.static.hf.space/";
const PORT = 9444;
const CAPTURE_ONLY = process.argv.includes("--capture-only");

fs.mkdirSync(FRAMES, { recursive: true });
for (const f of fs.readdirSync(FRAMES)) {
  try { fs.rmSync(path.join(FRAMES, f), { force: true }); } catch {}
}
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "edge-film-"));

const child = spawn(EDGE, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--window-size=1920,1080", "--force-device-scale-factor=1", "--hide-scrollbars",
  "--no-first-run", "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required",
  "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pageWs() {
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

const ws = new WebSocket(await pageWs());
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
const frames = [];
const t0 = Date.now();

ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Page.screencastFrame") {
    const file = `f_${String(++seq).padStart(5, "0")}.jpg`;
    fs.writeFileSync(path.join(FRAMES, file), Buffer.from(m.params.data, "base64"));
    frames.push({ file, ms: Date.now() - t0 });
    send("Page.screencastFrameAck", { sessionId: m.params.sessionId }).catch(() => {});
  }
};
function send(method, params = {}) {
  const id = ++seq * 1000 + (seq % 997);
  return new Promise((res, rej) => {
    pending.set(id, (m) => (m.error ? rej(new Error(method + ": " + m.error.message)) : res(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
}
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  return r.result && r.result.value;
};
const waitLoad = async () => {
  // wait for the document AND its images: the tour page carries two 992px receipts, and a
  // scroll issued before they lay out lands on the wrong offset.
  for (let i = 0; i < 40; i++) {
    const st = await js(`(() => {
      const imgs = [...document.images];
      const pending = imgs.filter((i) => !i.complete).length;
      return document.readyState + "|" + pending;
    })()`).catch(() => "loading|9");
    if (st === "complete|0") break;
    await sleep(200);
  }
  await sleep(700);
};

// ---- pointer dot ----------------------------------------------------------
const CURSOR = `(() => {
  let d = document.getElementById("__pt");
  if (!d) {
    d = document.createElement("div");
    d.id = "__pt";
    d.style.cssText = "position:fixed;left:-80px;top:-80px;z-index:2147483647;width:20px;height:20px;" +
      "margin:-10px 0 0 -10px;border-radius:50%;background:rgba(28,102,86,.9);" +
      "box-shadow:0 0 0 8px rgba(28,102,86,.16),0 2px 8px rgba(0,0,0,.3);pointer-events:none;" +
      "transition:left .38s cubic-bezier(.4,0,.2,1),top .38s cubic-bezier(.4,0,.2,1),transform .12s ease";
    document.body.appendChild(d);
  }
  return "ok";
})()`;
const ensureCursor = () => js(CURSOR);
const moveCursorTo = (x, y) => js(`(() => {
  const d = document.getElementById("__pt"); if (!d) return "no";
  d.style.left = ${Math.round(x)} + "px"; d.style.top = ${Math.round(y)} + "px"; return "ok";
})()`);
const pulseCursor = async () => {
  await js(`(() => { const d = document.getElementById("__pt"); if (d) d.style.transform = "scale(.62)"; })()`);
  await sleep(110);
  await js(`(() => { const d = document.getElementById("__pt"); if (d) d.style.transform = "scale(1)"; })()`);
};
const go = async (url) => { try { await send("Page.navigate", { url }); } catch (e) { console.log("navigate:", e.message); } await waitLoad(); await ensureCursor(); };

// find the element, park the pointer on it, press it
async function press(matchExpr, label) {
  const box = await js(`(() => {
    const b = ${matchExpr};
    if (!b) return null;
    b.scrollIntoView({ block: "center", behavior: "instant" });
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (!box) return "missing: " + label;
  await ensureCursor();
  await moveCursorTo(box.x, box.y);
  await sleep(420);
  await pulseCursor();
  await sleep(160);
  const r = await js(`(() => {
    const b = ${matchExpr};
    if (!b) return "gone";
    b.click(); return "ok";
  })()`);
  return r;
}
const byText = (text) => `[...document.querySelectorAll("button,a")].find((x) => x.textContent.trim().startsWith(${JSON.stringify(text)}))`;

const scrollTo = (sel, offset = 0) => js(`(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  const y = el ? el.getBoundingClientRect().top + window.scrollY - ${offset} : 0;
  window.scrollTo({ top: y, behavior: "auto" }); return Math.round(y);
})()`);
// jump() retries: right after a navigation the anchor may not exist yet, and a single
// miss leaves the camera on the previous section for the whole scene.
async function jump(sel, offset = 0) {
  for (let i = 0; i < 8; i++) {
    const ok = await js(`(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return "no";
      const y = el.getBoundingClientRect().top + window.scrollY - ${offset};
      window.scrollTo({ top: y, behavior: "auto" });
      return Math.abs(window.scrollY - Math.max(0, y)) < 60 ? "ok" : "off";
    })()`).catch(() => "err");
    if (ok === "ok") return "ok";
    await sleep(300);
  }
  return "failed";
}
const scrollBy = (px) => js(`window.scrollTo({ top: window.scrollY + ${px}, behavior: "smooth" })`);
const scrollToY = (y) => js(`window.scrollTo({ top: ${y}, behavior: "smooth" })`);
const focusQuote = (tag, offset = 110) => js(`(() => {
  const cards = [...document.querySelectorAll("#receipt-list > *")];
  const el = cards.find((c) => c.textContent.includes(${JSON.stringify(tag)}));
  if (!el) return "no card " + ${JSON.stringify(tag)};
  const y = el.getBoundingClientRect().top + window.scrollY - ${offset};
  window.scrollTo({ top: y, behavior: "auto" });
  return "ok";
})()`);
// park the pointer on a card so the eye follows the verdict that is being narrated
const pointAtCard = (tag) => js(`(() => {
  const cards = [...document.querySelectorAll("#receipt-list > *")];
  const el = cards.find((c) => c.textContent.includes(${JSON.stringify(tag)}));
  if (!el) return "no card";
  const r = el.getBoundingClientRect();
  const d = document.getElementById("__pt");
  if (!d) return "no cursor";
  d.style.left = Math.round(r.left + r.width * 0.82) + "px";
  d.style.top = Math.round(r.top + 46) + "px";
  return "ok";
})()`);

const scenes = [];
async function scene(name, ms, fn) {
  const start = Date.now() - t0;
  try { await fn(); } catch (e) { console.log("scene", name, "step failed:", e.message); }
  const left = ms - (Date.now() - t0 - start);
  if (left > 0) await sleep(left);
  scenes.push({ name, start, end: Date.now() - t0 });
  console.log(`${name.padEnd(12)} ${Math.round(start / 100) / 10}s → ${Math.round((Date.now() - t0) / 100) / 10}s`);
}

const CAPTIONS = {
  board: "A food price expires in 48 hours. This is what a buyer answers with.",
  incomplete: "Q-115 is the cheapest quote — and it has no cold-chain line and no certificate, so it cannot be compared at all.",
  pass: "Q-114 passes: unit 1.45 inside a 1.15–1.89 band. The receipt prints the window, the rules it used and the desk version.",
  fail: "Q-116 is 3.2% over the top edge. Refused — the edge is the rule, not a suggestion.",
  ledger: "Every settlement lands in a hash-chained ledger in the buyer's own browser. Export it; verify it with no server.",
  origins: "The same receipt came back from all four origins, each one signing it with its own key.",
  tour: "Six clicks, and what each one proves: the shortest path through the product.",
  week: "One week, five quotes: three clear, one cannot be compared, one is 3% over. On a 20-tonne truck the gap is 8,000 dollars.",
  notdo: "No model in the verdict. No filling in a supplier's missing costs. No price on stale evidence. And we withdrew our own first number.",
  almanac: "Once a day the board is sealed, signed, and witnessed by the three supplier origins on their own domains.",
  anchor: "One file a day goes to DigiCert: an RFC 3161 token that anyone can check offline, without trusting us.",
  mobile: "The same desk at 390 by 844. Same rule, same receipt, one thumb.",
  close: "One Load — a price that expires, and a record that does not.",
};

try {
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 810, deviceScaleFactor: 1.3333, mobile: false });
  await send("Page.startScreencast", { format: "jpeg", quality: 85, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  await sleep(400);

  await scene("board", 8400, async () => {
    await go(BASE);
    await js("window.scrollTo(0,0)");
    await sleep(600);
    // land the pointer on the primary call to action before the first scroll
    const box = await js(`(() => {
      const b = ${byText("Settle a quote")};
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (box) { await ensureCursor(); await moveCursorTo(box.x, box.y); }
    await sleep(2600);
    await scrollBy(220);
    await sleep(1200);
    await scrollBy(140);
    // settle the next quote before its scene opens, so the receipt is already on screen when
    // the line about it starts instead of arriving a second and a half late
    await sleep(400);
    await press(byText("Settle Q-115"), "Q-115");
    await sleep(700);
    await focusQuote("Q-115", 90);
  });

  await scene("incomplete", 8900, async () => {
    await sleep(300);
    await pointAtCard("Q-115");
    await sleep(2600);
    await scrollBy(80);
    await sleep(1200);
    await press(byText("Settle Q-114"), "Q-114");
    await sleep(700);
    await focusQuote("Q-114", 90);
  });

  await scene("pass", 12000, async () => {
    await sleep(300);
    await pointAtCard("Q-114");
    await sleep(2600);
    await scrollBy(240);
    await sleep(1800);
    await scrollBy(120);
    await press(byText("Settle Q-116"), "Q-116");
    await sleep(700);
    await focusQuote("Q-116", 90);
  });

  await scene("fail", 8800, async () => {
    await sleep(300);
    await pointAtCard("Q-116");
    await sleep(2600);
    await scrollBy(90);
    await sleep(1400);
  });

  await scene("ledger", 9100, async () => {
    await jump("#ledger-panel", 80);
    await sleep(1100);
    await scrollBy(60);
    await sleep(900);
    await scrollBy(50);
  });

  await scene("origins", 8400, async () => {
    await go(BASE + "proof.html");
    await jump("#captured", 80);
    await sleep(1400);
    await scrollBy(430);
    await sleep(1500);
    await scrollBy(120);
  });

  await scene("tour", 7200, async () => {
    await go(BASE + "tour.html");
    await sleep(500);
    await scrollBy(400);
    await sleep(1100);
    await scrollBy(260);
  });

  await scene("week", 11600, async () => {
    await go(BASE + "proof.html");
    await jump("#worth", 40);
    await sleep(900);
    await scrollBy(400);
    await sleep(900);
    await scrollBy(280);
    await sleep(900);
    await scrollBy(260);
  });

  await scene("notdo", 10700, async () => {
    await scrollBy(480);
    await sleep(700);
    await scrollBy(360);
    await sleep(600);
    await scrollBy(260);
  });

  await scene("almanac", 8000, async () => {
    await go(BASE + "almanac.html");
    await sleep(700);
    await scrollBy(340);
    await sleep(700);
    await scrollBy(280);
  });

  await scene("anchor", 8900, async () => {
    await go(BASE + "anchor.html");
    await sleep(700);
    await scrollBy(380);
    await sleep(700);
    await scrollBy(250);
  });

  await scene("mobile", 8500, async () => {
    await go(BASE + "mobile.html");
    await sleep(800);
    await scrollBy(360);
    await sleep(900);
    await scrollBy(220);
  });

  await scene("close", 4800, async () => {
    await go(BASE);
    await js("window.scrollTo({top:0,behavior:'smooth'})");
    await sleep(1200);
  });
} finally {
  await send("Page.stopScreencast").catch(() => {});
  ws.close();
  child.kill();
  await sleep(400);
}

// ---- captions (ASS) -------------------------------------------------------
const cc = (ms) => {
  const cs = Math.floor(ms / 10) % 100;
  const s = Math.floor(ms / 1000) % 60;
  const m = Math.floor(ms / 60000) % 60;
  const h = Math.floor(ms / 3600000);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
};
const wrap = (text, width = 72) => {
  const words = text.split(" ");
  const lines = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > width) { lines.push(line.trim()); line = w; }
    else line += " " + w;
  }
  if (line.trim()) lines.push(line.trim());
  return lines.join("\\N");
};
let ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,Arial,36,&H00FFFFFF,&H00FFFFFF,&H00000000,&H99000000,-1,0,0,0,100,100,0,0,3,3,0,2,150,150,44,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
for (const s of scenes) {
  const text = CAPTIONS[s.name];
  if (!text) continue;
  ass += `Dialogue: 0,${cc(s.start)},${cc(s.end - 120)},Cap,,0,0,0,,${wrap(text)}\n`;
}
fs.writeFileSync(path.join(OUT, "captions.ass"), ass, "utf8");
fs.writeFileSync(path.join(OUT, "scenes.json"), JSON.stringify(scenes, null, 2), "utf8");

// ---- encode ---------------------------------------------------------------
const list = [];
for (let i = 0; i < frames.length; i++) {
  // no floor above ~2 ms: during a smooth scroll the screencast bursts at 60-100 fps, and any
  // larger minimum silently stretches the picture timeline away from the narration clock
  const dur = i + 1 < frames.length ? Math.max(0.002, (frames[i + 1].ms - frames[i].ms) / 1000) : 0.6;
  list.push(`file 'frames/${frames[i].file}'`, `duration ${dur.toFixed(3)}`);
}
list.push(`file 'frames/${frames[frames.length - 1].file}'`);
// the screencast stops a little before the last scene ends; stretch the final frame so the
// picture timeline matches the scene clock the narration is mixed against
const tailMs = scenes[scenes.length - 1].end;
const lastMs = frames[frames.length - 1].ms;
if (tailMs > lastMs + 200) list[list.length - 2] = `duration ${((tailMs - lastMs + 600) / 1000).toFixed(3)}`;
fs.writeFileSync(path.join(OUT, "frames.txt"), list.join("\n"), "utf8");
console.log(`frames: ${frames.length}, length: ${Math.round(frames[frames.length - 1].ms / 100) / 10}s`);

if (!CAPTURE_ONLY) {
  const args = [
    "-y", "-f", "concat", "-safe", "0", "-i", "frames.txt",
    "-vf", "scale=in_range=full:out_range=tv,fps=30,ass=captions.ass,format=yuv420p",
    "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-r", "30",
    "-movflags", "+faststart", "oneload-demo.mp4",
  ];
  const r = spawnSync(FFMPEG, args, { cwd: OUT, encoding: "utf8" });
  if (r.status !== 0) { console.error(r.stderr.slice(-1500)); process.exit(1); }
  const st = fs.statSync(path.join(OUT, "oneload-demo.mp4"));
  console.log(`mp4: ${(st.size / 1024 / 1024).toFixed(1)} MB`);
}






