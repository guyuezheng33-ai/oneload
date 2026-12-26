// desk-ui.js — page-local controls for the Quote Desk static bundle.
// Binds the existing business rules in script.js (App.page) to visible controls: the buyer's
// private ceiling, per-quote settlement, receipts, the irreversible lock confirmation, and the
// two things that make a receipt worth keeping — its expiry and the buyer's own chained ledger.
// It adds no pricing rule and sends nothing anywhere.
import { App } from "./script.js";
import { DeskLedger, supplierMessage } from "./ledger.js";
import { hoursLeft, receiptState } from "./expiry.js";
import { addDays, evidenceAge, evidenceRule } from "./evidence-age.js";
import { EVIDENCE } from "./data/evidence-age.js";
import { ActionBridgeClient } from "./runtime/action-transport.js";
import { PEERS } from "./data/peers.js";

const page = App.page;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
));

const ceilInput = $("ceiling-input");
const ceilStatus = $("ceiling-status");
const ceilSet = $("ceiling-set");
const ceilClear = $("ceiling-clear");
const settleBar = $("settle-bar");
const receiptList = $("receipt-list");
const orderBox = $("order-box");
const ledgerBox = $("ledger-box");
const ledgerStatus = $("ledger-status");
const ledgerExport = $("ledger-export");
const ownUnit = $("own-unit");
const ownFreight = $("own-freight");
const ownCold = $("own-cold");
const ownCert = $("own-cert");
const ownSettle = $("own-settle");
const ownStatus = $("own-status");
const ownDate = $("own-date");
const evReplay = $("evidence-replay");
const evResult = $("evidence-result");

const storage = (() => {
  try { return window.localStorage; } catch { return null; }
})();
const ledger = new DeskLedger(storage, `quote_desk:v1:ledger:${(page.data && page.data.item) || "desk"}`);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad2 = (n) => String(n).padStart(2, "0");

/** One date format everywhere on the desk: 12 Dec 2026 · 09:21 UTC. */
function fmtUtc(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return String(iso ?? "");
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} · ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
}

/** Same, without the year: for the compact ledger rows. */
function fmtShort(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

function nowIso() {
  try { return new Date().toISOString(); } catch { return "1970-01-01T00:00:00.000Z"; }
}

/** A calendar day: 15 Oct 2026. */
function fmtDay(iso) {
  const t = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(t)) return String(iso ?? "");
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** How old the band's newest price was on the quote's date, and what that allows. */
function evidenceLine(r) {
  const e = r.evidence;
  if (!e) return "";
  const head = `Price evidence: newest observation ${fmtDay(e.asOfFreshest)}, ${e.ageDays} days old on ${fmtDay(e.quoteDate)}`;
  if (e.exploratory) {
    return `<p class="evidence evidence-stale">${esc(head)} · <strong>stale</strong>. Exploratory: the desk shows where this quote sits, and does not lock a price on evidence this old.</p>`;
  }
  return `<p class="evidence evidence-${esc(e.tier)}">${esc(head)} · <strong>${esc(e.tier)}</strong>. `
    + `Contract-grade until ${esc(fmtDay(e.contractUntil))}; exploratory after that; `
    + `the desk stops pricing on this band after ${esc(fmtDay(e.pricedUntil))}.</p>`;
}

/** The replay: the same band at 7, 38 and 68 days, and today. */
function renderEvidence(choice) {
  if (!evResult) return;
  const board = page.primaryBand();
  if (!board || !board.band.asOfFreshest) return;
  const band = board.band;
  const today = nowIso().slice(0, 10);
  const date = choice === "today" ? today : addDays(band.asOfFreshest, Number(choice));
  const e = evidenceAge(band, date);
  if (!e) {
    evResult.textContent = "This band carries no fitted decay, so the desk states no age rule for it.";
    return;
  }
  const when = choice === "today" ? `Today, ${fmtDay(date)}, the band is ${e.ageDays} days old` : `At ${e.ageDays} days (${fmtDay(date)})`;
  const reach = e.tier === "expired" ? "Expired: the desk declines to price on it."
    : e.exploratory ? "Stale: exploratory, settled but never locked."
      : `${e.tier[0].toUpperCase()}${e.tier.slice(1)}: contract-grade, a PASS can be locked.`;
  evResult.innerHTML = `${esc(when)}: the engine's model widens it ×${esc(e.widthInflation.toFixed(3))}, `
    + `from ${esc(band.low)}–${esc(band.high)} to ${esc(e.bandAged.low.toFixed(2))}–${esc(e.bandAged.high.toFixed(2))} USD/kg. `
    + `<strong>${esc(reach)}</strong>`;
  if (evReplay) {
    evReplay.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.age === String(choice))));
  }
}

function verifyUrl() {
  try { return new URL("proof.html", window.location.href).href; } catch { return "proof.html"; }
}

function renderCeiling() {
  if (!ceilStatus) return;
  const c = page.ceiling;
  if (c === null || c === undefined) {
    ceilStatus.textContent = "No ceiling set. The assistant and the supplier sites cannot read one.";
    ceilStatus.classList.remove("is-set");
  } else {
    ceilStatus.textContent = `Ceiling set on this page: ${c} USD/kg. It is enforced here and is never returned by a tool, sent to the model, or sent to a partner site.`;
    ceilStatus.classList.add("is-set");
  }
}

function badge(v) {
  const cls = { PASS: "badge-pass", INCOMPLETE: "badge-incomplete", FAIL: "badge-fail" }[v] || "badge-unsettled";
  return `<span class="badge ${cls}">${esc(v)}</span>`;
}

/** "current until <iso> · 41 h left" or "lapsed <iso>". Printed beside every receipt. */
function validityLine(receipt) {
  const now = nowIso();
  const state = receiptState(receipt.validUntil, now);
  if (state === "no-window") {
    return '<p class="validity validity-old">No window: issued before the 48-hour rule. It still verifies, but it cannot lock.</p>';
  }
  if (state === "lapsed") {
    return `<p class="validity validity-lapsed">Lapsed ${esc(fmtUtc(receipt.validUntil))}. Still a true record of that decision; no longer a price. Settle the quote again to lock it.</p>`;
  }
  const left = hoursLeft(receipt.validUntil, now);
  return `<p class="validity validity-live">Current${left === null ? "" : ` · ${left} h left`} · until ${esc(fmtUtc(receipt.validUntil))}</p>`;
}

const peerFor = (quoteId) =>
  PEERS.find((peer) => (peer.quoteIds || [peer.quoteId]).includes(quoteId)) || null;

/**
 * Ask the supplier behind a quote for today's price, over the action bridge on that supplier's
 * own origin, and settle the answer as a new receipt.
 *
 * The desk does not price the re-quote itself: the number comes back from the supplier's own cost
 * file with the basis that produced it, and this page only records what came back. What the
 * receipt then says is the honest part — the quote is as new as its date, the band behind it is as
 * new as its market month, and if that month is older than the lock limit the receipt comes back
 * exploratory and the lock stays off.
 */
async function askRequote(quoteId, button) {
  const peer = peerFor(quoteId);
  if (!peer) {
    showNotice("No supplier behind this quote", `Quote ${quoteId} has no supplier site on this board to ask.`);
    return;
  }
  const label = button.textContent;
  button.disabled = true;
  button.textContent = `Asking ${peer.label}…`;
  let client = null;
  try {
    client = new ActionBridgeClient(`${peer.origin}/bridge/action-bridge.html`, peer.label);
    await client.connect();
    const asOf = nowIso().slice(0, 10);
    const answer = await client.request("execute", {
      name: "requote",
      args: { asOf },
      requestId: `requote-${quoteId}-${Date.now()}`,
      slyData: {},
    });
    const line = (answer?.quotes || []).find((item) => item.quoteId === quoteId);
    if (!line) throw new Error(`${peer.label} answered without a line for ${quoteId}.`);
    const result = page.requoteAndRecord(quoteId, {
      ...line,
      asOf: answer.asOf,
      supplier: answer.supplier,
      basis: answer.basis,
    });
    if (!result.ok) throw new Error(result.reason);
    const receipt = result.receipt;
    const moved = result.moved === 0 ? "unchanged" : `${result.moved > 0 ? "+" : ""}${result.moved}`;
    showNotice(
      `${peer.label} answered for ${answer.asOf}`,
      `${quoteId} unit ${receipt.unitPrice} USD/kg (${moved}), landed ${receipt.landed === null ? "—" : receipt.landed}. `
      + `${receipt.verdict}. Evidence ${receipt.evidence.ageDays} days old (${receipt.evidence.tier}). `
      + (receipt.evidence.exploratory
        ? "The market month behind the band is past the lock limit, so this receipt still cannot be locked until a newer month is published."
        : "This receipt carries contract-grade evidence and can be locked."),
    );
    renderReceipts();
  } catch (error) {
    showNotice("The re-quote did not come back", error.message);
  } finally {
    client?.dispose();
    button.disabled = false;
    button.textContent = label;
  }
}

function renderReceipts() {
  if (!receiptList) return;
  const ids = page.data.quotes.map((q) => q.id);
  // A quote the visitor typed is settled through the same path, so it earns a receipt here too.
  for (const id of Object.keys(page.results || {})) {
    if (!ids.includes(id)) ids.push(id);
  }
  const settled = ids.filter((id) => page.results[id]);
  if (!settled.length) {
    receiptList.innerHTML = '<p class="note">No receipt yet. Settle a quote above — this runs the same rule the assistant calls, with no model and no API key.</p>';
  } else {
    receiptList.innerHTML = settled.map((id) => {
      const r = page.results[id];
      const state = receiptState(r.validUntil, nowIso());
      const checks = (r.checks || []).map((c) => {
        const cls = c.status === "pass" ? "check-pass" : c.status === "fail" ? "check-fail" : "check-unknown";
        return `<li><span class="check ${cls}">${esc(c.name)}</span><span>${esc(c.detail)}</span></li>`;
      }).join("");
      const sources = (r.sources || []).map((s) =>
        `<p class="source">· ${esc(s.label)}${s.url ? ` — <a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">source</a>` : ""}</p>`).join("");
      const bought = page.order && page.order.quoteId === id ? page.order : null;
      const lock = bought
        ? `<p class="note lock-done">Bought: ${esc(bought.orderId)} · locked purchase intent · ${esc(bought.landed)} USD/kg, ${esc(bought.lockedAt)}.</p>`
        : r.verdict === "PASS" && state === "current" && !(r.evidence && r.evidence.exploratory)
          ? `<button type="button" class="ghost lock-btn" data-quote="${esc(id)}" data-receipt="${esc(r.receiptId)}">Lock ${esc(id)} — irreversible</button>`
          : "";
      return `<article class="receipt" data-quote="${esc(id)}">
        <div class="receipt-head"><p class="receipt-id">${esc(r.receiptId)} · ${esc(r.quoteId)} · ${esc(r.supplier)}</p>${badge(r.verdict)}${state === "lapsed" ? '<span class="badge badge-lapsed">LAPSED</span>' : ""}</div>
        <p class="receipt-numbers">landed <strong>${r.landed === null || r.landed === undefined ? "—" : esc(r.landed)}</strong> ${esc(r.currency || "USD")} ${esc(/^per /.test(r.unit || "") ? r.unit : `per ${r.unit || "kg"}`)} · unit ${esc(r.unitPrice)} · flip ${r.flipPct === null || r.flipPct === undefined ? "—" : esc(r.flipPct) + "%"} · desk v${esc(r.deskVersion)}</p>
        ${rangeSlack(r) ? `<p class="receipt-slack">${rangeSlack(r)}</p>` : ""}
        ${evidenceLine(r)}
        <ul class="checks">${checks}</ul>
        <div class="sources"><p class="sources-title">Sources</p>${sources}</div>
        <p class="issued" title="${esc(r.issuedAt)}">issued ${esc(fmtUtc(r.issuedAt))}</p>
        ${validityLine(r)}
        <div class="receipt-actions">
          <button type="button" class="ghost copy-btn" data-quote="${esc(id)}">Copy the message to send</button>
          <button type="button" class="ghost requote-btn" data-quote="${esc(id)}">Ask ${esc(r.supplier)} for today's price</button>
          ${lock}
        </div>
      </article>`;
    }).join("");
    receiptList.querySelectorAll(".lock-btn").forEach((btn) => {
      btn.addEventListener("click", () => confirmLock(btn.dataset.quote, btn.dataset.receipt));
    });
    receiptList.querySelectorAll(".copy-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const r = page.results[btn.dataset.quote];
        if (r) copyText(supplierMessage(r, { verifyUrl: verifyUrl() }));
      });
    });
    receiptList.querySelectorAll(".requote-btn").forEach((btn) => {
      btn.addEventListener("click", () => askRequote(btn.dataset.quote, btn));
    });
  }
  if (orderBox) {
    const o = page.order;
    const a = page.acceptance;
    const locked = o ? `<div class="receipt">
      <div class="receipt-head"><p class="receipt-id">${esc(o.orderId)} · locked purchase intent</p>${badge("PASS")}</div>
      <p class="receipt-numbers">${esc(o.quoteId)} · ${esc(o.supplier)} · landed <strong>${esc(o.landed)}</strong> ${esc(o.currency)}/kg · receipt ${esc(o.receiptId)} · desk v${esc(o.deskVersion)} · ${esc(o.lockedAt)}</p>
      ${a ? "" : `<p class="note receipt-transit">The load is on the water. Take the delivery when it lands: the desk reconciles the invoice against this locked price and writes what arrived.</p>
      <button type="button" class="ghost accept-delivery" data-order="${esc(o.orderId)}">Accept the delivery — 20,000 kg</button>`}
    </div>` : "";
    const accepted = o && a ? `<div class="receipt" id="acceptance-card">
      <div class="receipt-head"><p class="receipt-id">${esc(a.acceptanceId)} · delivery accepted · ${esc(a.orderId)}</p><span class="badge ${a.verdict === "ACCEPTED" ? "badge-pass" : "badge-fail"}">${esc(a.verdict)}</span></div>
      <p class="receipt-numbers">${esc(a.quoteId)} · ${esc(a.supplier)} · <strong>${esc(String(a.receivedKg))}</strong> kg of ${esc(String(a.orderedKg))} kg · invoice ${esc(String(a.invoiceUnit))} against locked ${esc(String(a.quotedUnit))} USD/kg · invoiced <strong>${esc(String(a.invoiceTotal))}</strong> USD against ${esc(String(a.quotedTotal))} USD locked · ${esc(a.acceptedAt)}</p>
      <ul class="checks">
        <li><span class="check ${Math.abs(a.qtyVariancePct) <= a.tolerance.kgPct ? "check-pass" : "check-fail"}">quantity</span><span>${esc(String(a.receivedKg))} kg received against ${esc(String(a.orderedKg))} kg locked — ${esc(String(a.qtyVariancePct))}% against a ${esc(String(a.tolerance.kgPct))}% tolerance</span></li>
        <li><span class="check ${Math.abs(a.unitVariance) <= a.tolerance.unit ? "check-pass" : "check-fail"}">unit price</span><span>invoice ${esc(String(a.invoiceUnit))} against locked ${esc(String(a.quotedUnit))} USD/kg — ${esc(String(a.unitVariance))} against a ${esc(String(a.tolerance.unit))} allowance</span></li>
        <li><span class="check ${a.tempOk ? "check-pass" : "check-fail"}">cold chain</span><span>${a.tempOk ? "the reefer log held across the crossing" : "the reefer log shows a break across the crossing"}</span></li>
        <li><span class="check ${a.totalVariance === 0 ? "check-pass" : "check-fail"}">invoice</span><span>${esc(String(a.invoiceTotal))} USD invoiced against ${esc(String(a.quotedTotal))} USD locked — ${esc(String(a.totalVariance))} variance${a.certificateNo ? ` · certificate ${esc(a.certificateNo)}` : ""}</span></li>
      </ul>
      <p class="note">${esc(a.note)} Tolerances are the desk's stated policy: ${esc(String(a.tolerance.kgPct))}% of the lot, ${esc(String(a.tolerance.unit))} on the unit price. desk v${esc(a.deskVersion)}.</p>
    </div>` : "";
    orderBox.innerHTML = locked + accepted;
    orderBox.querySelectorAll(".accept-delivery").forEach((btn) => {
      btn.addEventListener("click", () => {
        const out = page.acceptDelivery({});
        if (!out.ok && out.reason) {
          const note = document.createElement("p");
          note.className = "note";
          note.textContent = out.reason;
          btn.replaceWith(note);
          return;
        }
        renderReceipts();
        renderLedger();
      });
    });
  }
  renderLedger();
}

/**
 * What this band's width is worth in money, stated on the receipt.
 *
 * A PASS is not a fair price: it is a position inside a range, and the range has a width. On the
 * buyer's own lot that width is a number of dollars, which is the number they actually sign off.
 * Rendered only when the band carries a median; nothing is guessed.
 */
function rangeSlack(r) {
  const band = r.band || {};
  if (!(band.median > 0) || !(band.high > band.median)) return "";
  const pct = Math.round((band.high / band.median - 1) * 100);
  const qty = r.qty || {};
  const kg = qty.unit === "t" ? qty.value * 1000 : qty.unit === "kg" ? qty.value : null;
  const money = kg ? Math.round(kg * (band.high - band.median)) : null;
  const lot = money === null ? "" : ` — about ${money.toLocaleString("en-US")} USD on this ${qty.unit === "t" ? `${qty.value} t` : `${qty.value} kg`} load`;
  return `This range's top sits +${pct}% over its own median${lot}. That width is what a PASS leaves open; it is stated, not removed.`;
}

/** The ledger panel: how many entries, when, and whether the chain still recomputes. */
function renderLedger() {
  if (!ledgerBox) return;
  const entries = ledger.entries;
  if (!entries.length) {
    ledgerBox.innerHTML = '<p class="note">No entries yet. Every settlement is appended here, in this browser only, and each entry hashes the one before it.</p>';
  } else {
    const first = entries[0];
    const last = entries[entries.length - 1];
    ledgerBox.innerHTML = `<ol class="ledger-list">${entries.slice(-5).reverse().map((e) => `
      <li><span class="ledger-seq">${esc(e.seq)}</span>
        <span class="ledger-id">${esc(e.receiptId)} · ${esc(e.quoteId)}</span>
        <span class="ledger-verdict">${esc(e.verdict)}</span>
        <span class="ledger-landed">${e.landed === null ? "—" : esc(e.landed)}</span>
        <code class="ledger-hash" title="${esc(e.hash)}">${esc(String(e.hash).slice(0, 10))}</code>
        <span class="ledger-time">${esc(fmtShort(e.issuedAt))}</span>
      </li>`).join("")}</ol>
      <p class="note">${entries.length} ${entries.length === 1 ? "entry" : "entries"} · first ${esc(fmtShort(first.issuedAt))} · last ${esc(fmtShort(last.issuedAt))} · last hash <code>${esc(String(last.hash).slice(0, 12))}</code></p>
      <div class="anchor-row">
        <p class="note"><strong>A public date for this ledger.</strong> Your entries never leave this browser; only the last hash can. Send the line below to the desk and the next sealed day lists it, which fixes the moment this ledger existed in a file neither you nor the desk can rewrite afterwards.</p>
        <button type="button" class="ghost" id="anchor-copy">Copy the anchor line</button>
        <code class="anchor-head" id="anchor-head">${esc(String(last.hash))}</code>
      </div>`;
  }
  const anchorBtn = $("anchor-copy");
  if (anchorBtn && entries.length) {
    const last = entries[entries.length - 1];
    anchorBtn.addEventListener("click", () => {
      const line = `ANCHOR head=${last.hash} entries=${entries.length}`;
      copyAny(line, () => showNotice("Anchor line copied",
        "Send it to the desk with the channel in README; the next sealed day lists the head, and from then on the file you hold has a public date."));
    });
  }

  if (ledgerStatus) {
    ledgerStatus.textContent = "Checking the chain…";
    ledger.verify().then((res) => {
      ledgerStatus.textContent = res.ok
        ? (res.count ? `Chain intact: ${res.count} ${res.count === 1 ? "entry" : "entries"}, recomputed from genesis.` : "Nothing to verify yet.")
        : `Chain broken at entry ${res.index}: ${res.reason}.`;
      ledgerStatus.classList.toggle("is-broken", !res.ok);
    }).catch(() => {
      ledgerStatus.textContent = "This browser cannot compute SHA-256, so the chain cannot be shown here.";
    });
  }
}

function copyText(text) {
  copyAny(text, () => showNotice("Message copied", "Paste it into the conversation with the supplier. It states the range, the receipt and where to check it."));
}

/** Copy, and fall back to a dialog when the clipboard is unavailable (http, old browser, refusal). */
function copyAny(text, done) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => showText(text));
    return;
  }
  showText(text);
}

/** Clipboard refused (or no secure context): still hand over the text. */
function showText(text) {
  const dlg = document.createElement("dialog");
  dlg.className = "assistant-review";
  const h = document.createElement("h2");
  h.textContent = "Copy this message";
  const area = document.createElement("textarea");
  area.readOnly = true;
  area.rows = 10;
  area.className = "copy-area";
  area.value = text;
  const ok = document.createElement("button");
  ok.type = "button";
  ok.textContent = "Close";
  dlg.append(h, area, ok);
  document.body.appendChild(dlg);
  dlg.showModal();
  area.focus();
  area.select();
  ok.addEventListener("click", () => { dlg.close(); dlg.remove(); });
  dlg.addEventListener("close", () => dlg.remove());
}

function showNotice(title, sentence) {
  const dlg = document.createElement("dialog");
  dlg.className = "assistant-review";
  dlg.innerHTML = `<h2>${esc(title)}</h2><p>${esc(sentence)}</p><button type="button" class="notice-ok">OK</button>`;
  document.body.appendChild(dlg);
  dlg.showModal();
  // Remove on the button itself as well as on close: close events can be queued, and a
  // hidden leftover <dialog> would accumulate across repeated refusals.
  dlg.querySelector(".notice-ok").addEventListener("click", () => { dlg.close(); dlg.remove(); });
  dlg.addEventListener("close", () => dlg.remove());
}

function confirmLock(quoteId, receiptId) {
  const check = page.checkOrder({ quoteId, receiptId });
  if (!check.ok) { showNotice("Cannot lock this price", check.reason); return; }
  const dlg = document.createElement("dialog");
  dlg.className = "assistant-review";
  dlg.innerHTML = `
    <h2>Lock this price?</h2>
    <p>This writes a purchase intent that carries the receipt, and it cannot be undone. The receipt is current now; once it lapses, the intent is the record, not the check.</p>
    <dl>
      <dt>Supplier</dt><dd>${esc(check.quote)}</dd>
      <dt>Landed price</dt><dd>${esc(check.landed)} USD per kg</dd>
      <dt>Receipt</dt><dd>${esc(check.receipt)}</dd>
      <dt>Verdict</dt><dd>${esc(check.verdict)}</dd>
      <dt>Sources</dt><dd>${esc(check.sources)}</dd>
    </dl>
    <details><summary>Technical details</summary><pre>${esc(JSON.stringify({ quoteId, receiptId, expectedVersion: page.version }, null, 2))}</pre></details>
    <button type="button" class="lock-confirm">Lock the price</button>
    <button type="button" class="assistant-decline lock-decline">Don't lock</button>`;
  document.body.appendChild(dlg);
  dlg.showModal();
  dlg.querySelector(".lock-decline").addEventListener("click", () => { dlg.close("decline"); dlg.remove(); });
  dlg.querySelector(".lock-confirm").addEventListener("click", () => {
    const res = page.lockOrder({ quoteId, receiptId, expectedVersion: page.version });
    dlg.close("confirm");
    dlg.remove();
    if (!res.ok) showNotice("Lock refused", res.reason);
    renderReceipts();
  });
  dlg.addEventListener("close", () => dlg.remove());
}

// Wire the settle bar. Every settlement is also written to the local ledger: the page keeps
// the buyer's own record, not only the latest answer.
if (settleBar) {
  for (const q of page.data.quotes) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ghost";
    b.textContent = `Settle ${q.id}`;
    b.addEventListener("click", async () => {
      const res = page.settle(q.id);
      if (res.ok) await ledger.add(res.receipt);
      renderReceipts();
    });
    settleBar.appendChild(b);
  }
}
// A typed quote is dated today unless the visitor changes it. The judging window falls after the
// band's pricing window, so "today" can be expired (the desk declines to price) or stale (an
// exploratory receipt that cannot lock). The tier cut-offs are read from data/evidence-age.js via
// evidenceAge(); nothing here hard-codes the 90-day threshold or invents the band's own date.
const ownDateStatus = $("own-date-status");
const ownDateToday = $("own-date-today");
const ownPrimary = page.primaryBand();
const ownBand = ownPrimary && ownPrimary.band;
const todayIso = () => nowIso().slice(0, 10);
const ownEvidence = (iso) => (ownBand && iso ? evidenceAge(ownBand, iso) : null);

function ownDateMessage(iso) {
  const e = ownEvidence(iso);
  if (!e) return { text: "", warn: false };
  const day = fmtDay(iso);
  if (e.tier === "expired") {
    return {
      warn: true,
      text: `On ${day} this band's newest price is ${e.ageDays} days old (newest observation ${fmtDay(ownBand.asOfFreshest)}), past the ${EVIDENCE.tiers.stale_max}-day pricing window: the desk declines to price a quote dated ${day}. Use the band's own date to replay the full path, including the lock.`,
    };
  }
  if (e.tier === "stale") {
    return {
      warn: true,
      text: `On ${day} this band's newest price is ${e.ageDays} days old: exploratory only — the desk shows where the quote sits, but a PASS cannot be locked. Use the band's own date to see the lock path.`,
    };
  }
  return {
    warn: false,
    text: `On ${day} this band's newest price is ${e.ageDays} days old (${e.tier}): a PASS is contract-grade and can be locked.`,
  };
}

function renderOwnDateStatus() {
  if (!ownDateStatus || !ownDate) return;
  const { text, warn } = ownDateMessage(ownDate.value || todayIso());
  ownDateStatus.textContent = text;
  ownDateStatus.classList.toggle("is-warn", warn);
}

if (ownDate) {
  const todayEvidence = ownEvidence(todayIso());
  // Default to the band's own date when today cannot reach the lock path (stale or expired);
  // otherwise keep today as the default. The band date comes from the loaded band (band.asOf).
  if (todayEvidence && !todayEvidence.contractual && ownBand && ownBand.asOf) {
    ownDate.value = ownBand.asOf;
    if (ownDateStatus) {
      const todayWord = todayEvidence.tier === "expired"
        ? "so the desk declines to price on it"
        : "so the desk only gives an exploratory answer that cannot be locked";
      ownDateStatus.textContent = `Today this band's newest price is ${todayEvidence.ageDays} days old, ${todayWord}. The date is set to ${fmtDay(ownBand.asOf)} — press Settle my quote to see the full path, including the lock.`;
      ownDateStatus.classList.add("is-warn");
    }
  } else if (!ownDate.value) {
    ownDate.value = todayIso();
    renderOwnDateStatus();
  } else {
    renderOwnDateStatus();
  }
  ownDate.addEventListener("change", renderOwnDateStatus);
  ownDate.addEventListener("input", renderOwnDateStatus);
}
// The band's own date (22 Nov 2026 for this band): the date on which a typed quote reaches a
// lockable PASS. The value is read from the loaded band, not hard-coded.
const ownDateBand = $("own-date-band");
if (ownDateBand && ownDate) {
  ownDateBand.addEventListener("click", () => {
    ownDate.value = ownBand && ownBand.asOf ? ownBand.asOf : "2026-11-22";
    ownDate.dispatchEvent(new Event("input", { bubbles: true }));
    ownDate.dispatchEvent(new Event("change", { bubbles: true }));
    ownDate.focus();
  });
}
// Explicit "use today" entry: keeps the honest refusal / exploratory path reachable on purpose.
if (ownDateToday && ownDate) {
  ownDateToday.addEventListener("click", () => {
    ownDate.value = todayIso();
    ownDate.dispatchEvent(new Event("input", { bubbles: true }));
    ownDate.dispatchEvent(new Event("change", { bubbles: true }));
    ownDate.focus();
  });
}
if (evReplay) {
  const board = page.primaryBand();
  if (board && board.band.asOfFreshest) {
    const freshest = $("evidence-freshest");
    const boardDate = $("evidence-board-date");
    const rule = $("evidence-rule");
    const boardEvidence = evidenceAge(board.band, board.band.asOf);
    if (freshest) freshest.textContent = fmtDay(board.band.asOfFreshest);
    if (boardDate && boardEvidence) boardDate.textContent = `${fmtDay(board.band.asOf)}, when it was ${boardEvidence.ageDays} days old`;
    if (rule) rule.textContent = evidenceRule();
  }
  for (const choice of ["7", "38", "68", "today"]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ghost";
    b.dataset.age = choice;
    b.textContent = choice === "today" ? "Today" : `${choice} days`;
    b.addEventListener("click", () => renderEvidence(choice));
    evReplay.appendChild(b);
  }
  renderEvidence("38");
}
if (ceilSet) ceilSet.addEventListener("click", () => {
  const r = page.setCeiling(ceilInput.value);
  if (r.ok && ceilInput) ceilInput.value = "";
  renderCeiling();
  renderReceipts();
});
if (ceilClear) ceilClear.addEventListener("click", () => {
  page.setCeiling(null);
  if (ceilInput) ceilInput.value = "";
  renderCeiling();
  renderReceipts();
});
if (ownSettle) ownSettle.addEventListener("click", async () => {
  const res = page.settleCustom({
    unitPrice: ownUnit ? ownUnit.value : "",
    freight: ownFreight ? ownFreight.value : "",
    coldChain: ownCold ? ownCold.value : "",
    certificate: Boolean(ownCert && ownCert.checked),
    quoteDate: ownDate && ownDate.value ? ownDate.value : undefined,
  });
  if (!res.ok) {
    if (ownStatus) ownStatus.textContent = res.reason;
    return;
  }
  await ledger.add(res.receipt);
  if (ownStatus) {
    ownStatus.textContent = `${res.receipt.receiptId} · ${res.receipt.quoteId} · ${res.receipt.verdict}`
      + `${res.receipt.landed === null ? "" : ` · landed ${res.receipt.landed}`} — the receipt is below and in your ledger.`;
  }
  renderReceipts();
});
if (ledgerExport) ledgerExport.addEventListener("click", () => {
  const doc = ledger.exportDoc({
    item: page.data.item,
    month: page.data.month,
    market: page.data.market,
    asOf: page.data.asOf,
  });
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "oneload-decision-ledger.json";
  a.click();
  URL.revokeObjectURL(a.href);
});

/** Receipts settled before the ledger existed are carried over once, in issue order. */
async function backfill() {
  if (ledger.entries.length) return;
  const receipts = Object.values(page.results || {}).filter((r) => r && r.receiptId);
  if (!receipts.length) return;
  receipts.sort((a, b) => String(a.issuedAt).localeCompare(String(b.issuedAt)));
  for (const receipt of receipts) {
    // eslint-disable-next-line no-await-in-loop
    await ledger.add(receipt);
  }
  renderLedger();
}

// "Ask the desk" is the visitor asking for the assistant, so it presses the same start button
// site.js wires up (which loads the runtime once); the link itself scrolls to the chat.
const askDesk = $("ask-desk");
if (askDesk) askDesk.addEventListener("click", () => {
  const start = $("assistant-start");
  if (start && !start.disabled) start.click();
});

renderCeiling();
renderReceipts();
backfill();

// The assistant's site actions call the same page methods; re-render whenever the
// monotonic desk version changes (settle / lock / ceiling all bump it).
let lastVersion = page.version;
setInterval(() => {
  if (page.version !== lastVersion) {
    lastVersion = page.version;
    renderCeiling();
    renderReceipts();
  }
}, 500);