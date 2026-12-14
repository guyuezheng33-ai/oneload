// ledger-page.js — verifies an exported decision ledger inside the browser.
// No fetch, no server, no key: the file is read here, hashed here, and the answer is shown here.
import { verifyChain } from "./ledger.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
));

const fileInput = $("ledger-file");
const chooseBtn = $("ledger-choose");
const fileName = $("ledger-filename");
const verifyBtn = $("ledger-verify");
const result = $("ledger-result");
const view = $("ledger-view");
let loaded = null;

/** One date format across the desk and this page: 12 Dec 2026 · 09:21 UTC. */
function fmtUtc(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return String(iso ?? "");
  const d = new Date(t);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()} · ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

function parse(text) {
  const doc = JSON.parse(text);
  if (Array.isArray(doc)) return { desk: null, entries: doc };
  if (doc && Array.isArray(doc.entries)) return { desk: doc.desk || null, entries: doc.entries };
  throw new Error("this file has no entries list");
}

function renderTable(doc) {
  if (!doc.entries.length) { view.innerHTML = ""; return; }
  const rows = doc.entries.map((e) => `<tr>
      <td>${esc(e.seq)}</td>
      <td>${esc(e.receiptId)}</td>
      <td>${esc(e.quoteId)}</td>
      <td>${esc(e.verdict)}</td>
      <td>${e.landed === null || e.landed === undefined ? "—" : esc(e.landed)}</td>
      <td>${esc(fmtUtc(e.issuedAt))}</td>
      <td><code title="${esc(e.hash)}">${esc(String(e.hash).slice(0, 10))}</code></td>
    </tr>`).join("");
  const desk = doc.desk
    ? `<p class="note">Board: ${esc(doc.desk.item)} · month ${esc(doc.desk.month)} · ${esc(doc.desk.asOf)}</p>`
    : "";
  view.innerHTML = `${desk}<table>
    <thead><tr><th>#</th><th>Receipt</th><th>Quote</th><th>Verdict</th><th>Landed</th><th>Issued (UTC)</th><th>Hash</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
}

async function run() {
  if (!loaded) { result.textContent = "Choose a ledger file first."; return; }
  result.textContent = "Recomputing the chain…";
  result.classList.remove("is-broken", "is-ok");
  try {
    const verdict = await verifyChain(loaded.entries);
    if (verdict.ok) {
      const first = loaded.entries[0];
      const last = loaded.entries[loaded.entries.length - 1];
      result.textContent = verdict.count
        ? `Chain intact · ${verdict.count} ${verdict.count === 1 ? "entry" : "entries"} · `
          + `${fmtUtc(first.issuedAt).split(" · ")[0]} to ${fmtUtc(last.issuedAt).split(" · ")[0]} · `
          + `head ${String(last.hash).slice(0, 12)}`
        : "Chain intact · the file is empty.";
      result.classList.add("is-ok");
    } else {
      result.textContent = `Chain broken at entry ${verdict.index}: ${verdict.reason}`;
      result.classList.add("is-broken");
    }
    renderTable(loaded);
  } catch (error) {
    result.textContent = `Cannot read this file: ${String(error.message || error)}`;
    result.classList.add("is-broken");
    view.innerHTML = "";
  }
}

if (chooseBtn && fileInput) chooseBtn.addEventListener("click", () => fileInput.click());
if (fileInput) {
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    if (fileName) fileName.textContent = file.name;
    try {
      loaded = parse(await file.text());
      result.textContent = `Loaded ${loaded.entries.length} ${loaded.entries.length === 1 ? "entry" : "entries"}. Press “Check the chain”.`;
      result.classList.remove("is-broken", "is-ok");
      view.innerHTML = "";
    } catch (error) {
      loaded = null;
      result.textContent = `Cannot read this file: ${String(error.message || error)}`;
      result.classList.add("is-broken");
    }
  });
}
if (verifyBtn) verifyBtn.addEventListener("click", run);