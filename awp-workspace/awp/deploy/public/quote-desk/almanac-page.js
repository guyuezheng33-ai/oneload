// The almanac page: recompute the desk's daily hash chain in the browser.
//
// It reuses `canonical()` from ledger.js, so the bytes hashed here are the bytes the signer
// hashed (RFC 8785 subset: sorted keys, JSON number form, no undefined). Ed25519 verification
// is attempted with Web Crypto; browsers without it say so instead of pretending.
import { canonical } from "./ledger.js";

const $ = (id) => document.getElementById(id);
const status = $("almanac-status");
const dayBox = $("almanac-days");
const cellBox = $("almanac-cells");

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[c]));

function b64url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hashBody(body) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(body)));
  return `sha256:${b64url(digest)}`;
}

/** True when this browser can check Ed25519; false means "unknown", never "valid". */
async function canCheckEd25519() {
  try {
    const probe = await globalThis.crypto.subtle.importKey(
      "raw", new Uint8Array(32), { name: "Ed25519" }, false, ["verify"],
    );
    return Boolean(probe);
  } catch {
    return false;
  }
}

async function verifySignature(entry, supported) {
  if (!supported) return "not checked (this browser has no Ed25519 in Web Crypto)";
  try {
    const prefix = Uint8Array.from([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00]);
    const raw = Uint8Array.from(atob(entry.signature.public_key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const spki = new Uint8Array(prefix.length + raw.length);
    spki.set(prefix, 0);
    spki.set(raw, prefix.length);
    const key = await globalThis.crypto.subtle.importKey("spki", spki, { name: "Ed25519" }, false, ["verify"]);
    const { hash, signature, ...body } = entry;
    const data = new TextEncoder().encode(canonical(body));
    const sig = Uint8Array.from(atob(signature.sig.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const ok = await globalThis.crypto.subtle.verify({ name: "Ed25519" }, key, sig, data);
    return ok ? "valid" : "INVALID";
  } catch (error) {
    return `not checked (${error.message})`;
  }
}

// Where the three supplier origins live. In the local reference form these are 9202-9204; the
// deploy tool rewrites them to the published origins, so the page fetches them cross-origin in
// both forms. A supplier that has not published a witness is shown as such, never as agreement.
const WITNESS_ORIGINS = [
  ["GreenBank", "http://127.0.0.1:9202"],
  ["SouthBay", "http://127.0.0.1:9203"],
  ["EastPort", "http://127.0.0.1:9204"],
];

const witnessBox = $("almanac-witness");

async function renderWitnesses(entries, supported) {
  if (!witnessBox) return;
  const byDate = new Map(entries.map((entry) => [entry.date, entry]));
  const rows = [];
  let problems = 0;
  for (const [name, origin] of WITNESS_ORIGINS) {
    let index;
    try {
      const res = await fetch(`${origin}/witness/index.json`, { cache: "no-store" });
      if (!res.ok) throw new Error(`index ${res.status}`);
      index = await res.json();
    } catch (error) {
      rows.push(`<tr><td>${esc(name)}</td><td colspan="5" class="almanac-quiet">no witness published here (${esc(error.message)})</td></tr>`);
      continue;
    }
    const days = index.days || [];
    if (!days.length) {
      rows.push(`<tr><td>${esc(name)}</td><td colspan="5" class="almanac-quiet">has not witnessed a day yet</td></tr>`);
      continue;
    }
    for (const row of days) {
      let file;
      let note = "";
      try {
        const res = await fetch(`${origin}/witness/${row.date}.json`, { cache: "no-store" });
        if (!res.ok) throw new Error(`${res.status}`);
        file = await res.json();
      } catch (error) {
        problems += 1;
        rows.push(`<tr><td>${esc(name)}</td><td>${esc(row.date)}</td><td colspan="4" class="almanac-bad">named in its index but the file could not be read (${esc(error.message)})</td></tr>`);
        continue;
      }
      const { hash, signature, ...body } = file;
      const recomputed = await hashBody(body);
      const sigState = await verifySignature(file, supported);
      const seen = file.day || {};
      const local = byDate.get(seen.date);
      const checks = [];
      if (recomputed !== hash) checks.push("hash mismatch");
      if (sigState === "INVALID") checks.push("signature does not verify");
      if (!local) {
        problems += 1;
        checks.push(`this supplier saw ${seen.date} (seq ${seen.seq}) — <strong>this chain no longer has that day</strong>`);
      } else if (local.hash !== seen.hash) {
        problems += 1;
        checks.push(`saw ${String(seen.hash).slice(0, 18)}… on that day, this chain shows ${String(local.hash).slice(0, 18)}…`);
      } else if (local.seq !== seen.seq) {
        problems += 1;
        checks.push(`saw seq ${seen.seq}, this chain says ${local.seq}`);
      } else {
        note = "same head, same entries";
      }
      rows.push(`<tr>
        <td>${esc(name)}</td>
        <td>${esc(seen.date)}</td>
        <td>${esc(seen.seq)}</td>
        <td><code title="${esc(seen.hash)}">${esc(String(seen.hash).slice(0, 22))}…</code></td>
        <td>${esc(sigState)}</td>
        <td>${checks.length ? `<strong class="almanac-bad">${checks.join("; ")}</strong>` : esc(note)}</td>
      </tr>`);
    }
  }
  witnessBox.innerHTML = `<table><thead><tr><th>Supplier</th><th>Day</th><th>#</th><th>Head it saw</th><th>Signature</th><th>Against this chain</th></tr></thead><tbody>${rows.join("")}</tbody></table>
    <p class="note">${problems
      ? `<strong class="almanac-bad">${problems} witness problem(s): a supplier's signed statement disagrees with this chain.</strong>`
      : "Every witness that could be read agrees with this chain."}
      Signatures are ${supported ? "checked in this browser against the key printed in each witness file" : "not checkable in this browser (no Ed25519 in Web Crypto); hashes were checked"}; the bundled <code>node tools/witness.mjs --verify</code> checks all of them offline.</p>`;
}

async function main() {
  const supported = await canCheckEd25519();
  let index;
  try {
    const res = await fetch("almanac/index.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`index ${res.status}`);
    index = await res.json();
  } catch (error) {
    status.textContent = `The almanac could not be read (${error.message}).`;
    return;
  }

  const rows = [];
  const entries = [];
  let prev = "genesis";
  let broken = null;
  let lastEntry = null;

  for (const day of index.days || []) {
    let entry;
    try {
      const res = await fetch(`almanac/${day.date}.json`, { cache: "no-store" });
      if (!res.ok) throw new Error(`${res.status}`);
      entry = await res.json();
    } catch (error) {
      rows.push(`<tr><td>${esc(day.date)}</td><td colspan="4">entry could not be read (${esc(error.message)})</td></tr>`);
      broken = broken || `${day.date}: file missing`;
      continue;
    }
    const { hash, signature, ...body } = entry;
    const recomputed = await hashBody(body);
    const sigState = await verifySignature(entry, supported);
    const problems = [];
    if (recomputed !== hash) problems.push("hash mismatch");
    if (entry.prev !== prev) problems.push("prev does not match the previous entry");
    if (sigState === "INVALID") problems.push("signature does not verify");
    if (problems.length && !broken) broken = `${day.date}: ${problems.join(", ")}`;
    rows.push(`<tr>
      <td>${esc(entry.date)}</td>
      <td>${esc(entry.seq)}</td>
      <td>${esc(entry.cells_n)} cells${entry.anchors.length ? ` · ${entry.anchors.length} anchor${entry.anchors.length > 1 ? "s" : ""}` : ""}</td>
      <td><code title="${esc(entry.hash)}">${esc(String(entry.hash).slice(0, 22))}…</code></td>
      <td>${problems.length ? `<strong class="almanac-bad">${esc(problems.join("; "))}</strong>` : "hash ok · signature " + esc(sigState)}</td>
    </tr>`);
    prev = entry.hash;
    lastEntry = entry;
    entries.push(entry);
  }

  const headOk = index.head && prev === index.head;
  if (index.head && !headOk && !broken) broken = "index head does not match the chain";
  status.className = `ledger-status ${broken ? "is-broken" : "is-ok"}`;
  status.textContent = broken
    ? `Chain broken — ${broken}`
    : `Chain intact · ${index.days.length} day${index.days.length === 1 ? "" : "s"} · `
      + `${index.days.length ? `${index.days[0].date} to ${index.days[index.days.length - 1].date}` : "empty"} · `
      + `head ${String(index.head).slice(0, 16)}…`;

  // Continuity, stated plainly. A missed day is not backfilled, so the record can be shorter than
  // the calendar; saying which days are missing is stronger than letting a reader assume none are.
  const continuity = $("almanac-continuity");
  if (continuity && (index.days || []).length) {
    const dates = index.days.map((d) => d.date);
    const sealed = new Set(dates);
    const today = new Date().toISOString().slice(0, 10);
    const span = [];
    const at = new Date(`${dates[0]}T00:00:00Z`);
    const end = new Date(`${today}T00:00:00Z`);
    while (at <= end) { span.push(at.toISOString().slice(0, 10)); at.setUTCDate(at.getUTCDate() + 1); }
    const missing = span.filter((date) => !sealed.has(date));
    const missed = missing.filter((date) => date !== today);
    const gaps = missed.length
      ? ` <strong>missing ${esc(missed.join(", "))}</strong> — a missed day is not backfilled, so the index keeps the gap`
      : " no gaps";
    continuity.innerHTML = `Sealed <strong>${dates.length}</strong> of ${span.length} UTC day(s) since ${esc(dates[0])} ·${gaps} · `
      + (sealed.has(today) ? `today (${esc(today)}) is sealed` : `today (${esc(today)}) is still open`);
  }

  dayBox.innerHTML = rows.length
    ? `<table><thead><tr><th>Day</th><th>#</th><th>Sealed</th><th>Hash</th><th>Check</th></tr></thead><tbody>${rows.join("")}</tbody></table>
       <p class="note">Signature state per row: ${supported
        ? "checked in this browser against the public key printed in each entry."
        : "this browser cannot check Ed25519, so the page only verified the hashes. The bundled command checks the signatures offline."}</p>`
    : '<p class="note">No entry yet.</p>';

  if (lastEntry) {
    const cells = [...lastEntry.cells].sort((a, b) => (a.id < b.id ? -1 : 1));
    cellBox.innerHTML = `<p class="note">Sealed on ${esc(lastEntry.date)} · params_hash <code>${esc(lastEntry.params_hash)}</code></p>
      <table><thead><tr><th>Cell</th><th>Low</th><th>Median</th><th>High</th><th>n</th><th>Markets</th><th>Out-of-sample</th></tr></thead>
      <tbody>${cells.map((cell) => `<tr>
        <td>${esc(cell.commodity)} · ${esc(cell.country)} <span class="almanac-code">${esc(cell.id)}</span></td>
        <td>${esc(cell.low)}</td><td>${esc(cell.median)}</td><td>${esc(cell.high)}</td>
        <td>${esc(cell.n)}</td><td>${esc(cell.markets)}</td><td>${esc(cell.oos_pct)}%</td>
      </tr>`).join("")}</tbody></table>
      <p class="note">USD per kg. A band is a reference range for what the crop sold for, not a target price for a supplier.</p>
      ${lastEntry.board ? `<h3>The board, as displayed that day</h3>
      <p class="note"><code>${esc(lastEntry.board.id)}</code> · low ${esc(lastEntry.board.low)} · median ${esc(lastEntry.board.median)} · high ${esc(lastEntry.board.high)} ·
      ${esc(lastEntry.board.samples)} prices · ${esc(lastEntry.board.window)} · ${esc(lastEntry.board.coverage_pct)}% out-of-sample.</p>
      <p class="note">This is the band a receipt cites, and it is not one of the nineteen cells: the board is a month-11 view with its own samples, the cell table is the full-sample engine. The two differ on purpose, and both are inside the signed bytes, so a later change to either would break that day's hash.</p>` : ""}`;
  } else {
    cellBox.innerHTML = "";
  }

  await renderWitnesses(entries, supported);
}

main().catch((error) => {
  status.textContent = `The page could not finish: ${error.message}`;
});