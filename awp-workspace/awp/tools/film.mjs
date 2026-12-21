#!/usr/bin/env node
// One Load — record the two-minute walkthrough in a real browser.
//
//   node tools/film.mjs --capture-only            # frames, scenes and captions from the public site
//   node tools/film.mjs --capture-only --local    # the same from the source bundle on 127.0.0.1:9201
//   node tools/film.mjs [--local]                 # also encode a silent preview, _video/oneload-preview.mp4
//
// The storyboard is the agent-first cut: the desk's agent settles the cheapest quote and asks a
// supplier behind a consent card, the receipt says how old the price data is, the lock is confirmed
// in the page, other sites can price-check here, and the daily record closes it. Every scene is the
// real site; nothing is mocked. A pointer dot is drawn into the page so the viewer can see where a
// click lands (a recording aid, not product UI). Scene names match _video/vo/<scene>.wav, the voice
// clips tools/film_assemble.mjs mixes in, and _video/YOUTUBE.md lists the lines.
//
// The two agent scenes need a model. The key comes from the environment only, so it is never
// typed on camera, never printed, and the settings panel never has to open:
//   ONELOAD_FILM_KEY     an API key for the router below (needed for the agent scenes)
//   ONELOAD_FILM_ROUTER  default https://openrouter.ai/api/v1
//   ONELOAD_FILM_MODEL   default google/gemma-4-31b-it:free (the runtime's Connect with OpenRouter model)
// It is written into the desk tab's own setup before the page loads, under the names
// runtime/byok.js saveTabByokSetup uses, as the settings panel would save it, and the settings
// slot is collapsed while filming. Without a key, the agent scenes film the key-free path and
// the console says so.
//
// Each run writes its frames to a new folder, _video/frames-<time>/, and rewrites frames.txt,
// scenes.json and captions.ass for that run. Nothing from an earlier run is deleted, and the
// narrated cut, _video/oneload-demo.mp4, is only ever written by tools/film_assemble.mjs.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const OUT = path.join(ROOT, "_video");
const STAMP = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
const FRAMES_DIR = `frames-${STAMP}`;
const FRAMES = path.join(OUT, FRAMES_DIR);
const FFMPEG = path.join(ROOT, "_tools", "ffmpeg.exe");
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const LOCAL = process.argv.includes("--local");
const BASE = LOCAL ? "http://127.0.0.1:9201/" : "https://guyue001aaa-oneload-desk.static.hf.space/";
const PORT = 9444;
const CAPTURE_ONLY = process.argv.includes("--capture-only");
const KEY = process.env.ONELOAD_FILM_KEY || "";
const ROUTER = process.env.ONELOAD_FILM_ROUTER || "https://openrouter.ai/api/v1";
const MODEL = process.env.ONELOAD_FILM_MODEL || "google/gemma-4-31b-it:free";
const QUESTION = "Settle Q-115. It is the cheapest quote, so ask SouthBay why the cold-chain line is missing.";

fs.mkdirSync(FRAMES, { recursive: true });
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

let frameNo = 0;
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Page.screencastFrame") {
    const file = `f_${String(++frameNo).padStart(5, "0")}.jpg`;
    fs.writeFileSync(path.join(FRAMES, file), Buffer.from(m.params.data, "base64"));
    // ms: when the frame arrived; shot: when the browser says it was drawn (seconds since epoch)
    frames.push({ file, ms: Date.now() - t0, shot: m.params.metadata?.timestamp ?? null });
    send("Page.screencastFrameAck", { sessionId: m.params.sessionId }).catch(() => {});
  } else if (m.method === "Page.screencastVisibilityChanged" && !m.params.visible) {
    console.log("screencast: the page is not visible, so no frames until it is");
  } else if (m.method === "Page.javascriptDialogOpening") {
    // A blocking dialog would freeze every later step; this site opens none, so say so loudly.
    console.log(`unexpected ${m.params.type} dialog: ${m.params.message}`);
    send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
  }
};
// Every command gets an answer or an error within 25 s, so one lost reply cannot stall the take.
function send(method, params = {}, timeoutMs = 25000) {
  const id = ++seq;
  return new Promise((res, rej) => {
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`${method}: no reply in ${timeoutMs / 1000} s`)); }, timeoutMs);
    pending.set(id, (m) => { clearTimeout(timer); m.error ? rej(new Error(method + ": " + m.error.message)) : res(m.result); });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
const SCREENCAST = { format: "jpeg", quality: 85, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 };
// Restarting the screencast at each scene costs nothing and recovers a capture that stalled.
async function freshScreencast() {
  await send("Page.stopScreencast").catch(() => {});
  await send("Page.bringToFront").catch(() => {});
  await send("Page.startScreencast", SCREENCAST).catch((e) => console.log("screencast:", e.message));
}
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, 10000);
  return r.result && r.result.value;
};
const waitLoad = async () => {
  // wait for the document AND its images: a scroll issued before they lay out lands on the
  // wrong offset.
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
// Poll until the expression is truthy, or the time runs out; returns its value or null.
async function until(expression, timeoutMs, stepMs = 400) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = await js(expression).catch(() => null);
    if (value) return value;
    await sleep(stepMs);
  }
  return null;
}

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
const go = async (url) => {
  for (let attempt = 0; attempt < 2; attempt++) {
    try { await send("Page.navigate", { url }); } catch (e) { console.log("navigate:", e.message); }
    await waitLoad();
    const ready = await js(`document.readyState === "complete"`).catch(() => false);
    if (ready) break;
    await sleep(500);
  }
  await ensureCursor();
};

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
  return `${label}: ${r}`;
}
// park the pointer on an element without pressing it
async function pointAt(matchExpr) {
  const box = await js(`(() => {
    const el = ${matchExpr};
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + Math.min(r.width / 2, 260), y: r.top + Math.min(r.height / 2, 40) };
  })()`);
  if (!box) return "missing";
  await ensureCursor();
  await moveCursorTo(box.x, box.y);
  return "ok";
}
const byText = (text) => `[...document.querySelectorAll("button,a")].find((x) => x.textContent.trim().startsWith(${JSON.stringify(text)}))`;
const headingByText = (text) => `[...document.querySelectorAll("h2,h3")].find((x) => x.textContent.trim().startsWith(${JSON.stringify(text)}))`;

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
const jumpTo = (matchExpr, offset = 0) => js(`(() => {
  const el = ${matchExpr};
  if (!el) return "no";
  window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - ${offset}, behavior: "auto" });
  return "ok";
})()`);
const scrollBy = (px) => js(`window.scrollTo({ top: window.scrollY + ${px}, behavior: "smooth" })`);
const focusQuote = (tag, offset = 110) => js(`(() => {
  const cards = [...document.querySelectorAll("#receipt-list > *")];
  const el = cards.find((c) => c.textContent.includes(${JSON.stringify(tag)}));
  if (!el) return "no card " + ${JSON.stringify(tag)};
  const y = el.getBoundingClientRect().top + window.scrollY - ${offset};
  window.scrollTo({ top: y, behavior: "auto" });
  return "ok";
})()`);
const cardPart = (tag, selector) => `[...document.querySelectorAll("#receipt-list > *")]
  .find((c) => c.textContent.includes(${JSON.stringify(tag)}))?.querySelector(${JSON.stringify(selector)})`;

// The assistant's settings slot holds the key field; it stays collapsed and out of frame.
const hideSettings = () => js(`(() => {
  const slot = document.querySelector('[data-ns-slot="settings"]');
  if (!slot) return "no slot";
  slot.querySelectorAll("details").forEach((d) => { d.open = false; });
  slot.style.visibility = "hidden";
  return "ok";
})()`);
const chatToEnd = () => js(`(() => {
  const m = document.querySelector("#ns-msgs");
  if (m) m.scrollTop = m.scrollHeight;
  const chat = document.querySelector("#ns-msgs")?.closest(".ns-chat") || document.querySelector("#assistant");
  chat?.scrollIntoView({ block: "center", behavior: "smooth" });
  return "ok";
})()`);
async function typeQuestion(text) {
  await js(`document.querySelector("#ns-input")?.focus()`);
  for (let i = 0; i < text.length; i += 6) {
    await send("Input.insertText", { text: text.slice(i, i + 6) });
    await sleep(55);
  }
  await sleep(500);
  return press(`document.querySelector("#ns-send")`, "Send");
}

const scenes = [];
async function scene(name, ms, fn) {
  const start = Date.now() - t0;
  await freshScreencast();
  try { await fn(); } catch (e) { console.log("scene", name, "step failed:", e.message); }
  const left = ms - (Date.now() - t0 - start);
  if (left > 0) await sleep(left);
  scenes.push({ name, start, end: Date.now() - t0 });
  console.log(`${name.padEnd(10)} ${Math.round(start / 100) / 10}s → ${Math.round((Date.now() - t0) / 100) / 10}s`);
}

// The silent preview's captions. The narrated cut takes its captions from SPOKEN in
// tools/film_assemble.mjs, which say the same thing with numbers written as words.
const CAPTIONS = {
  open: "A food price expires. The data behind a quote gets older every day, and a buyer should know how old.",
  ask: "I ask the desk's agent about the cheapest quote. It runs the same code as the buttons: no cold-chain line, no certificate, so it can't be compared at all.",
  consent: "Before it contacts SouthBay Fresh, on SouthBay's own site, it asks me. SouthBay's own agent calls the shared quote read on its own origin and answers from the returned lines; the published terms are a fallback only, and the desk keeps that answer next to its record.",
  evidence: "Q-114 passes, and the receipt says how old the price data is. At 7 days the band is tight. At 68 it is twice as wide, and a PASS on it can no longer be locked.",
  lock: "Locking is the one step that can't be undone, so the browser asks me, not the model.",
  others: "Other agent sites can ask this desk the same question. It shares a read-only price check.",
  record: "Every day the desk seals its prices, three supplier sites countersign them, and DigiCert timestamps the file.",
  address: "One Load. Try it at the address on screen.",
};

try {
  await send("Page.enable");
  await send("Runtime.enable");
  if (KEY) {
    // The tab's own BYOK setup, set before any page script runs, on the desk's origin only.
    const deskOrigin = new URL(BASE).origin;
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
      if (location.origin !== ${JSON.stringify(deskOrigin)}) return;
      try {
        sessionStorage.setItem("nsweb-byok-tab-key", ${JSON.stringify(KEY)});
        sessionStorage.setItem("nsweb-byok-key", ${JSON.stringify(KEY)});
        sessionStorage.setItem("nsweb-byok-model", ${JSON.stringify(MODEL)});
        sessionStorage.setItem("nsweb-byok-router", ${JSON.stringify(ROUTER)});
      } catch {}
    })();` });
    console.log(`agent scenes: a key from ONELOAD_FILM_KEY, router ${ROUTER}, model ${MODEL}`);
  } else {
    console.log("agent scenes: no ONELOAD_FILM_KEY, so they film the key-free path (the chat asks for a key)");
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 810, deviceScaleFactor: 1.3333, mobile: false });
  await send("Page.startScreencast", SCREENCAST);
  await sleep(400);

  // 0:00 the claim and the two ways in (the first 3.4 s sit under film_assemble's title card,
  // so the line has about eight seconds)
  await scene("open", 11000, async () => {
    await go(BASE);
    await js("window.scrollTo(0,0)");
    await sleep(700);
    await pointAt(`document.getElementById("ask-desk")`);
    await sleep(2400);
  });

  // 0:08 the desk's agent settles the cheapest quote
  await scene("ask", 27000, async () => {
    console.log(await press(`document.getElementById("ask-desk")`, "Ask the desk"));
    const ready = await until(`!!document.querySelector("#ns-input")`, 30000);
    if (!ready) { console.log("missing: the chat input never appeared"); return; }
    await hideSettings();
    await jump("#assistant", 20);
    await sleep(800);
    if (!KEY) {
      await pointAt(`document.querySelector("#ns-msgs .ns-msg.bot")`);
      await sleep(3000);
      return;
    }
    console.log(await typeQuestion(QUESTION));
    const card = await until(`!!document.querySelector("#ns-msgs .ns-consent .ns-consent-actions")`, 90000);
    console.log(card ? "consent card on screen" : "no consent card within 90 s: the model did not ask the supplier");
    await chatToEnd();
  });

  // 0:35 the consent card, then the supplier's answer as a claim
  await scene("consent", 45000, async () => {
    if (!KEY) { await sleep(1500); return; }
    const allow = `document.querySelector("#ns-msgs .ns-consent .ns-consent-actions button[data-d='allow']")`;
    if (await js(`!!${allow}`)) {
      await pointAt(`document.querySelector("#ns-msgs .ns-consent")`);
      await sleep(2600);
      console.log(await press(allow, "Allow"));
    }
    // The cross-site round trip needs two model turns; give it up to 120 s before cutting.
    await until(`document.querySelector(".ns-inputbar")?.dataset.turnActive === "false"`, 120000, 600);
    const answer = await until(`[...document.querySelectorAll("#ns-msgs .ns-msg.bot")].some((m) => /1\.38|Unit price|Freight|Certificate/i.test(m.textContent))`, 30000, 600);
    console.log(answer ? "supplier answer on screen" : "supplier answer never appeared on screen");
    await chatToEnd();
  });

  // 0:55 the receipt says how old the price data is; the replay widens the band with age
  await scene("evidence", 30000, async () => {
    // The deterministic settlement runs on a clean page: the agent turn above is left behind,
    // so a stalled chat state cannot hold the settle panel.
    await go(BASE);
    await until(`!!document.querySelector("#settle-bar button")`, 10000, 300);
    await jump("#settle-panel", 60);
    await sleep(500);
    console.log(await press(byText("Settle Q-114"), "Settle Q-114"));
    await sleep(900);
    await focusQuote("Q-114", 90);
    await pointAt(cardPart("Q-114", ".evidence"));
    await sleep(3400);
    await jump("#evidence-panel", 40);
    await sleep(600);
    for (const label of ["7 days", "38 days", "68 days"]) {
      console.log(await press(`[...document.querySelectorAll("#evidence-replay button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`, label));
      await sleep(2300);
    }
  });

  // 1:15 the lock, confirmed in the page
  await scene("lock", 16000, async () => {
    await focusQuote("Q-114", 90);
    await sleep(400);
    console.log(await press(cardPart("Q-114", ".lock-btn"), "Lock Q-114"));
    const dialog = await until(`!!document.querySelector("dialog .lock-confirm")`, 5000, 200);
    await sleep(2600);
    if (dialog) console.log(await press(`document.querySelector("dialog .lock-confirm")`, "Lock the price"));
    await sleep(900);
    await jump("#order-box", 160);
  });

  // 1:30 other agent sites can ask this desk
  await scene("others", 10000, async () => {
    const note = `[...document.querySelectorAll("#assistant .assistant-note")].find((p) => p.textContent.includes("Other sites can ask too"))`;
    await jumpTo(note, 240);
    await pointAt(note);
    await sleep(4200);
    await go(BASE + "architecture.html");
    await jumpTo(headingByText("The piece another team can reuse"), 60);
    await sleep(800);
    await scrollBy(220);
  });

  // 1:40 the daily record, countersigned, timestamped outside
  await scene("record", 11000, async () => {
    await go(BASE + "almanac.html");
    await sleep(900);
    await jump("#almanac-witness", 160);
    await sleep(3400);
    await go(BASE + "anchor.html");
    await sleep(900);
    await scrollBy(320);
  });

  // 1:53 the address
  await scene("address", 7000, async () => {
    await go(BASE);
    await js("window.scrollTo({top:0,behavior:'smooth'})");
    await sleep(1200);
  });
} finally {
  await send("Page.stopScreencast", {}, 5000).catch(() => {});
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

// ---- frame list -----------------------------------------------------------
if (!frames.length) {
  console.error("no frames were captured");
  process.exit(1);
}
const list = [];
for (let i = 0; i < frames.length; i++) {
  // no floor above ~2 ms: during a smooth scroll the screencast bursts at 60-100 fps, and any
  // larger minimum silently stretches the picture timeline away from the narration clock
  const dur = i + 1 < frames.length ? Math.max(0.002, (frames[i + 1].ms - frames[i].ms) / 1000) : 0.6;
  list.push(`file '${FRAMES_DIR}/${frames[i].file}'`, `duration ${dur.toFixed(3)}`);
}
list.push(`file '${FRAMES_DIR}/${frames[frames.length - 1].file}'`);
// the screencast stops a little before the last scene ends; stretch the final frame so the
// picture timeline matches the scene clock the narration is mixed against
const tailMs = scenes[scenes.length - 1].end;
const lastMs = frames[frames.length - 1].ms;
if (tailMs > lastMs + 200) list[list.length - 2] = `duration ${((tailMs - lastMs + 600) / 1000).toFixed(3)}`;
fs.writeFileSync(path.join(OUT, "frames.txt"), list.join("\n"), "utf8");
fs.writeFileSync(path.join(FRAMES, "frames.json"), JSON.stringify({ t0, scenes, frames }, null, 1), "utf8");
console.log(`frames: ${frames.length} in _video/${FRAMES_DIR}, length: ${Math.round(tailMs / 100) / 10}s`);
console.log("next: node _video/build_frames30.mjs, then record _video/vo/<scene>.wav and run node tools/film_assemble.mjs");

if (!CAPTURE_ONLY) {
  const args = [
    "-y", "-f", "concat", "-safe", "0", "-i", "frames.txt",
    "-vf", "scale=in_range=full:out_range=tv,fps=30,ass=captions.ass,format=yuv420p",
    "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-r", "30",
    "-movflags", "+faststart", "oneload-preview.mp4",
  ];
  const r = spawnSync(FFMPEG, args, { cwd: OUT, encoding: "utf8" });
  if (r.status !== 0) { console.error(r.stderr.slice(-1500)); process.exit(1); }
  const st = fs.statSync(path.join(OUT, "oneload-preview.mp4"));
  console.log(`silent preview: _video/oneload-preview.mp4, ${(st.size / 1024 / 1024).toFixed(1)} MB`);
}
