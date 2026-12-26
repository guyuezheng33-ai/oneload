// One board, two corridors, one closing date.
//
// The same estimator built both bands and the same rule file judges both boards; what changes is
// the provider and the crop. The date below is the one a buyer cannot move — the day this entry
// closes. Read down the table: on that day the Philippine band's newest price is already older
// than the desk will lock on, and Malaysia's is not. Both lines are computed here from the bands
// themselves, with the same evidenceAge() the receipts use, so the table cannot drift from the
// desk it sits under.
import { DESK } from "./data/quotes.js";
import { CORRIDOR2 } from "./data/corridor2.js";
import { evidenceAge, daysBetween, classify, addDays } from "./evidence-age.js";

// 16:00 UTC on 11 January 2027: the closing date of the entry this desk is judged in.
const CLOSE = "2027-01-11";
const TODAY = new Date().toISOString().slice(0, 10);

const LANES = [
  {
    key: "C1/PHL",
    route: "Philippines → Singapore · tomato",
    corridor: DESK,
    bandId: "band-phl-11",
  },
  {
    key: "C4/MYS",
    route: "Malaysia → Singapore · red onion",
    corridor: CORRIDOR2,
    bandId: "band-mys-onion",
  },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function prettyDate(iso) {
  const [y, m, d] = String(iso).split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

function esc(value) {
  return String(value === null || value === undefined ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// The age of a band's newest price on a date, with the tier rule that applies to every corridor.
// A band whose commodity has a fitted decay also gets its width inflated by evidenceAge(); a
// corridor without one (Malaysia has no second agency series to calibrate a half-life against)
// keeps its published width and is judged on the same tiers. Saying which is which on the row is
// the point: the rule is shared, the calibration is not pretended.
function stateOf(band, date) {
  const full = evidenceAge(band, date);
  if (full) return full;
  if (!band || !band.asOfFreshest || !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return null;
  const ageDays = daysBetween(band.asOfFreshest, date);
  const tier = classify(ageDays);
  return {
    asOfFreshest: band.asOfFreshest,
    quoteDate: date,
    ageDays,
    tier,
    widthInflation: null,
    noFittedDecay: true,
    contractual: tier === "fresh" || tier === "aging",
    exploratory: tier === "stale",
    contractUntil: addDays(band.asOfFreshest, 45),
    pricedUntil: addDays(band.asOfFreshest, 90),
  };
}

function tone(state) {
  if (!state) return "badge-unsettled";
  if (state.tier === "fresh" || state.tier === "aging") return "badge-pass";
  if (state.tier === "stale") return "badge-fail";
  return "badge-fail";
}

function verdictCell(state) {
  if (!state) {
    return '<span class="badge badge-unsettled">NO FITTED DECAY</span>';
  }
  if (state.tier === "expired") {
    return `<span class="badge badge-fail">EXPIRED</span>
      <span class="corridor-why">The desk stopped pricing this band on ${esc(prettyDate(state.pricedUntil))}.</span>`;
  }
  if (state.exploratory) {
    return `<span class="badge badge-fail">STALE · EXPLORATORY</span>
      <span class="corridor-why">Settled and shown, never locked.</span>`;
  }
  return `<span class="badge badge-pass">${esc(state.tier.toUpperCase())} · CONTRACT-GRADE</span>
    <span class="corridor-why">Lockable until ${esc(prettyDate(state.contractUntil))}.${state.noFittedDecay ? " No fitted decay on this corridor, so the band keeps its published width; the age tiers are the same." : ""}</span>`;
}

function lockCell(state) {
  if (!state) return "No age rule on this band.";
  if (state.tier === "expired") return "No. The desk declines to price.";
  if (state.exploratory) return "No. A price is never locked on evidence this old.";
  return "Yes — and the supplier can be asked for today's price first.";
}

function row(lane, date) {
  const band = lane.corridor.bands[lane.bandId];
  const state = stateOf(band, date);
  const samples = band && band.samples ? `${band.samples.toLocaleString("en-US")} observations` : "";
  return `<tr>
    <td><strong>${esc(lane.key)}</strong><span class="corridor-route">${esc(lane.route)}</span></td>
    <td>${state ? esc(prettyDate(state.asOfFreshest)) : "—"}<span class="corridor-route">${esc(samples)}</span></td>
    <td><span class="badge ${tone(state)}">${state ? `${esc(state.ageDays)} days` : "—"}</span></td>
    <td>${verdictCell(state)}</td>
    <td>${lockCell(state)}</td>
  </tr>`;
}

function render() {
  const body = document.getElementById("corridor-rows");
  if (!body) return;
  body.innerHTML = LANES.map((lane) => row(lane, CLOSE)).join("");

  const today = document.getElementById("corridor-today");
  if (!today) return;
  const lines = LANES.map((lane) => {
    const band = lane.corridor.bands[lane.bandId];
    const state = stateOf(band, TODAY);
    if (!state) return null;
    return `${lane.key} ${state.ageDays} days (${state.tier})`;
  }).filter(Boolean);
  today.textContent = `On the desk's own date, ${prettyDate(TODAY)}, the same two bands read: ${lines.join("; ")}. `
    + "They part on the closing date above: the two providers publish on different days, and the desk "
    + "applies one age rule to both — by rule, not by choice.";
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", render);
  } else {
    render();
  }
}
