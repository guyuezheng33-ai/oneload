#!/usr/bin/env node
// One Load — assemble the narration track onto the captured frames.
//
//   node tools/film_assemble.mjs
//
// Reads _video/scenes.json + _video/vo/<scene>.wav, writes captions that change at the
// sentence that is being spoken, mixes the clips at their scene start, and burns
// everything into _video/oneload-demo.mp4. Run tools/film.mjs --capture-only first.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const OUT = path.join(ROOT, "_video");
const FFMPEG = path.join(ROOT, "_tools", "ffmpeg.exe");

// One line per scene, written the way it is spoken: numbers as words, so the caption
// does not disagree with the audio.
const SPOKEN = {
  board: "A food price expires in forty eight hours. This is what a buyer answers with.",
  incomplete: "Q one fifteen is the cheapest quote. And it has no cold chain line and no certificate, so it cannot be compared at all.",
  pass: "Q one fourteen passes: one point four five, inside a band of one point one five to one point eight nine. The receipt prints the window, the rules it used, and the desk version.",
  fail: "Q one sixteen is three point two percent over the top edge. Refused. The edge is the rule, not a suggestion.",
  ledger: "Every settlement enters a hash chained ledger in the buyer's own browser. Export it, and anyone can verify it with no server.",
  origins: "The same receipt came back from all four origins, each one signing it with its own key.",
  tour: "Six clicks, and what each one proves. The shortest path through the product.",
  week: "One week, five quotes: three clear, one that cannot be compared, one three percent over. On a twenty tonne truck, the gap is eight thousand dollars.",
  notdo: "No model in the verdict. No filling in a supplier's missing costs. No price on stale evidence. And we withdrew our own first number.",
  almanac: "Once a day the board is sealed, signed, and witnessed by the three supplier origins on their own domains.",
  anchor: "One file a day goes to DigiCert: an RFC three one six one token anyone can check offline, without trusting us.",
  mobile: "The same desk at three ninety by eight forty four. Same rule, same receipt, one thumb.",
  close: "One Load. A price that expires, and a record that does not.",
};

const dur = (file) => {
  const r = spawnSync(FFMPEG, ["-i", file], { encoding: "utf8" });
  const m = (r.stderr || "").match(/Duration: (\d+):(\d+):(\d+\.\d+)/);
  if (!m) return 0;
  return (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]);
};

const scenes = JSON.parse(fs.readFileSync(path.join(OUT, "scenes.json"), "utf8"));
const lead = 250;
const cc = (ms) => {
  const cs = Math.floor(ms / 10) % 100;
  const s = Math.floor(ms / 1000) % 60;
  const m = Math.floor(ms / 60000) % 60;
  const h = Math.floor(ms / 3600000);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
};
// captions are cut on sentence boundaries and never wider than two lines
const wrap = (text, width = 56) => {
  const words = text.split(" ");
  const lines = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > width) { lines.push(line.trim()); line = w; }
    else line += " " + w;
  }
  if (line.trim()) lines.push(line.trim());
  return lines.slice(0, 2).join("\\N");
};
// one cue per sentence; a sentence over 84 characters is split once at its middle comma so
// the caption changes mid-sentence instead of sitting still for nine seconds
const cues = (text) => {
  const out = [];
  for (const s of text.split(/(?<=[.:])\s+/).map((x) => x.trim()).filter(Boolean)) {
    if (s.length <= 84) { out.push(s); continue; }
    const commas = [...s.matchAll(/,\s/g)].map((m) => m.index);
    if (!commas.length) { out.push(s); continue; }
    const mid = s.length / 2;
    const cut = commas.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a));
    out.push(s.slice(0, cut + 1).trim(), s.slice(cut + 2).trim());
  }
  return out;
};

let ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,Arial,32,&H00FFFFFF,&H00FFFFFF,&H00000000,&H8C000000,-1,0,0,0,100,100,0,0,3,1.8,0,2,190,190,44,1
Style: Fill,Arial,20,&H00181F14,&H00181F14,&H00181F14,&H00181F14,-1,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
Style: Big,Arial,96,&H00F7F7F2,&H00F7F7F2,&H00101822,&H00101822,-1,0,0,0,100,100,1,0,3,0,0,5,80,80,0,1
Style: Mid,Arial,44,&H00E9EFEA,&H00E9EFEA,&H00101822,&H00101822,0,0,0,0,100,100,0,0,3,0,0,5,80,80,0,1
Style: Kicker,Arial,26,&H0090A79A,&H0090A79A,&H00101822,&H00101822,-1,0,0,0,100,100,6,0,3,0,0,5,80,80,0,1
Style: Mark,Arial,20,&H0056661C,&H0056661C,&H00FFFFFF,&H00FFFFFF,-1,0,0,0,100,100,3,0,1,0,0,7,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

const inputs = [];
const filters = [];
const labels = [];
// Two cards are drawn in ASS over the existing frames: a title card at the head and an
// address card at the tail. No extra footage, no change in length, no re-capture.
const TITLE_END = 3400;
const tail = scenes[scenes.length - 1];
const END_START = Math.round(tail.end - 5200);
const START = { board: TITLE_END + 150, close: END_START + 300 };
// the click scenes need the receipt on screen before the line is spoken, so the narration
// starts after the interaction instead of over the previous card
const LEAD = { incomplete: 450, pass: 450, fail: 450, ledger: 200, origins: 300, tour: 600, week: 600, notdo: 300, almanac: 400, anchor: 400, mobile: 400 };
// a quiet label in the left margin (the pages are centred, so this strip is empty on every
// screen): it names the beat and the one number that beat is about
const CALLOUT = {
  board: ["QUOTE DESK · C1 / PHL", "ONE BAND, FIVE QUOTES"],
  incomplete: ["Q-115", "CHEAPEST · INCOMPARABLE"],
  pass: ["Q-114", "PASS · 1.45 IN BAND"],
  fail: ["Q-116", "FAIL · 3.2% OVER BAND"],
  ledger: ["LEDGER", "HASH-CHAINED, IN TAB"],
  origins: ["AWP", "4 ORIGINS · 4 KEYS"],
  tour: ["TOUR", "SIX CLICKS · NO INSTALL"],
  week: ["ONE WEEK", "3 PASS · 1 REFUSED"],
  notdo: ["BOUNDARIES", "FOUR REFUSALS"],
  almanac: ["ALMANAC", "SEALED · 3 WITNESSES"],
  anchor: ["ANCHOR", "RFC 3161 · OFFLINE"],
  mobile: ["MOBILE", "390 × 844 · SAME RULE"],
};

const report = [];
scenes.forEach((s) => {
  const text = SPOKEN[s.name];
  const wav = path.join(OUT, "vo", s.name + ".wav");
  if (!text || !fs.existsSync(wav)) return;
  const start = START[s.name] ?? s.start + (LEAD[s.name] ?? lead);
  const wavDur = dur(wav) * 1000;
  const windowMs = s.end - start - 120;
  const speed = Math.max(1, wavDur / Math.max(400, windowMs));
  report.push({ name: s.name, wav: +(wavDur / 1000).toFixed(2), window: +(windowMs / 1000).toFixed(2), speed: +speed.toFixed(2) });

  // caption cues follow the clauses, timed in proportion to their length
  const parts = cues(text);
  const total = parts.reduce((n, p) => n + p.length, 0);
  let cursor = start;
  const spoken = wavDur / speed;
  parts.forEach((p, i) => {
    const share = (p.length / total) * spoken;
    const end = i === parts.length - 1 ? Math.min(s.end - 80, cursor + share + 240) : cursor + share;
    ass += `Dialogue: 0,${cc(cursor)},${cc(end)},Cap,,0,0,0,,${wrap(p)}\n`;
    cursor = end;
  });

  inputs.push("-i", wav);
  const idx = inputs.filter((x) => x === "-i").length; // 1-based among wavs, video is input 0
  const tempo = speed > 1.02 ? `atempo=${speed.toFixed(3)},` : "";
  filters.push(`[${idx}:a]${tempo}adelay=${Math.round(start)}|${Math.round(start)},volume=1.0[a${idx}]`);
  labels.push(`[a${idx}]`);
});

filters.push(`${labels.join("")}amix=inputs=${labels.length}:normalize=0,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,loudnorm=I=-16:TP=-1.5:LRA=11[aout]`);

const endAt = tail.end;
// the address card is a rendered PNG laid over the tail: ASS drawings at this layer proved
// unreliable inside the concat/timestamp path, and a real image keeps the type crisp
inputs.push("-loop", "1", "-i", "endcard.png");
const pngIdx = inputs.filter((x) => x === "-i").length;
filters.push(`[0:v]scale=1920:1080:force_original_aspect_ratio=increase:in_range=full:out_range=tv,crop=1920:1080[bg]`);
filters.push(`[bg][${pngIdx}:v]overlay=0:0:enable='gte(t,${(END_START / 1000).toFixed(2)})',ass=captions.ass,format=yuv420p[vout]`);
const fill = "{\\p1}m 0 0 l 1920 0 1920 1080 0 1080{\\p0}";
// the margin labels: a 6 px rule and two lines of spaced capitals, upper left of the frame
const rule = "{\\p1}m 0 0 l 5 0 5 74 0 74{\\p0}";
// the 1.33x capture leaves only ~260 px of margin, so a margin label would land on the page
const NO_MARK = true;
for (const s of scenes) {
  const c = NO_MARK ? null : CALLOUT[s.name];
  if (!c) continue;
  const a = Math.max(s.start + 260, 3700), b = s.end - 160;
  ass += `Dialogue: 2,${cc(a)},${cc(b)},Mark,,0,0,0,,{\\pos(72,344)}${rule}\n`;
  ass += `Dialogue: 2,${cc(a)},${cc(b)},Mark,,0,0,0,,{\\pos(94,346)}${c[0]}\n`;
  ass += `Dialogue: 2,${cc(a)},${cc(b)},Mark,,0,0,0,,{\\pos(94,386)}${c[1]}\n`;
}
ass += `Dialogue: 0,${cc(0)},${cc(TITLE_END)},Fill,,0,0,0,,${fill}\n`;
ass += `Dialogue: 1,${cc(150)},${cc(TITLE_END)},Kicker,,0,0,0,,OPEN AGENTIC WEB CHALLENGE · 2027 · QUOTE DESK SG\n`;
ass += `Dialogue: 1,${cc(520)},${cc(TITLE_END)},Big,,0,0,0,,One Load\n`;
ass += `Dialogue: 1,${cc(1500)},${cc(TITLE_END)},Mid,,0,0,0,,A food price expires. A receipt does not.\n`;

fs.writeFileSync(path.join(OUT, "captions.ass"), ass, "utf8");
console.table(report);

const args = [
  "-y", "-f", "concat", "-safe", "0", "-i", fs.existsSync(path.join(OUT, "frames30.txt")) ? "frames30.txt" : "frames.txt",
  ...inputs,
  "-filter_complex", filters.join(";"),
  "-map", "[vout]", "-map", "[aout]",
  "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-r", "30",
  "-c:a", "aac", "-b:a", "160k", "-ar", "48000",
  "-shortest", "-movflags", "+faststart", "oneload-demo.mp4",
];
const r = spawnSync(FFMPEG, args, { cwd: OUT, encoding: "utf8" });
if (r.status !== 0) { console.error(r.stderr.slice(-2000)); process.exit(1); }
const st = fs.statSync(path.join(OUT, "oneload-demo.mp4"));
const d = spawnSync(FFMPEG, ["-i", "oneload-demo.mp4"], { cwd: OUT, encoding: "utf8" }).stderr.match(/Duration: ([0-9:.]+)/);
console.log(`mp4 ${(st.size / 1024 / 1024).toFixed(1)} MB, ${d ? d[1] : "?"}`);




