// supplier_consistency.mjs: the three supplier origins publish exactly the quotes the desk holds.
//
// The desk's board (deploy/public/quote-desk/data/quotes.js) is the one source for every quote.
// Each supplier states its own quotes on its own origin, in three places that a visitor or a
// calling agent reads: the data module its site action returns (data/quote.js), its page
// (index.html) and the instructions its assistant follows (<network>.network.json). The desk also
// describes the suppliers in data/peers.js and routes questions to them from challenge_agent in
// quote_desk.network.json. If any of these disagree, a judge who opens GreenBank from the desk
// reads a different Q-114 from the one the desk just settled.
//
//   const results = await checkSuppliers(publicDir);   // [{ group, pass, message }]
//
// tools/verify_deploy.mjs prints the results; tests/suppliers_match_desk.test.mjs asserts them.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const SUPPLIERS = [
  { site: "greenbank", network: "greenbank_supply", label: "GreenBank Supply" },
  { site: "southbay", network: "southbay_fresh", label: "SouthBay Fresh" },
  { site: "eastport", network: "eastport_produce", label: "EastPort Produce" },
];

const money = (value) => Number(value).toFixed(2);

// The landed total the desk prints: unit + freight + cold chain, two decimals, only when every
// cost line is present.
export function landedOf(quote) {
  if (quote.freight == null || quote.coldChain == null) return null;
  return money(quote.unitPrice + quote.freight + quote.coldChain);
}

// The figures a supplier may print or say about one of its quotes.
function figuresOf(quote) {
  const figures = [money(quote.unitPrice), money(quote.freight)];
  if (quote.coldChain != null) figures.push(money(quote.coldChain));
  const landed = landedOf(quote);
  if (landed) figures.push(landed);
  return figures;
}

// Two-decimal amounts such as 1.45 or 0.30. One-decimal values (model names, versions) and
// integers (days, character limits) are not prices and are ignored.
const amountsIn = (text) => [...String(text).matchAll(/(?<![\d.])\d+\.\d{2}(?!\d)/g)].map((m) => m[0]);
const quoteIdsIn = (text) => [...new Set(String(text).match(/Q-\d{3}/g) || [])];

// Every string value in a parsed JSON document, so CSS-like numbers elsewhere never count.
function stringsOf(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((item) => stringsOf(item, out));
  else if (value && typeof value === "object") Object.values(value).forEach((item) => stringsOf(item, out));
  return out;
}

// Each <dl class="quote-card"> on a supplier page, as a { label: value } map.
function quoteCardsOf(html) {
  return [...html.matchAll(/<dl class="quote-card">([\s\S]*?)<\/dl>/g)].map((block) => {
    const card = {};
    for (const pair of block[1].matchAll(/<dt>([^<]*)<\/dt>\s*<dd>([^<]*)<\/dd>/g)) card[pair[1].trim()] = pair[2].trim();
    return card;
  });
}

const claimTextOf = (html) => [...html.matchAll(/<ul class="claims">([\s\S]*?)<\/ul>/g)].map((m) => m[1]).join(" ");

async function importFresh(file) {
  return import(`${pathToFileURL(file).href}?t=${Date.now()}`);
}

function sameSet(a, b) {
  return a.length === b.length && [...a].sort().join(",") === [...b].sort().join(",");
}

export async function checkSuppliers(publicDir) {
  const results = [];
  const check = (group, pass, message) => results.push({ group, pass: Boolean(pass), message });

  const deskDir = path.join(publicDir, "quote-desk");
  const { DESK } = await importFresh(path.join(deskDir, "data", "quotes.js"));
  const { PEERS } = await importFresh(path.join(deskDir, "data", "peers.js"));
  const deskNetwork = JSON.parse(fs.readFileSync(path.join(deskDir, "quote_desk.network.json"), "utf8"));
  const deskQuotes = DESK.quotes;

  for (const supplier of SUPPLIERS) {
    const group = supplier.site;
    const dir = path.join(publicDir, supplier.site);
    const expected = deskQuotes.filter((quote) => quote.supplier === supplier.label);
    const expectedIds = expected.map((quote) => quote.id);
    const allowed = new Set(expected.flatMap(figuresOf));
    check(group, expected.length > 0, `${supplier.label}: the desk holds ${expectedIds.join(", ") || "no quote"}`);

    // 1) The data module the site action returns.
    const data = await importFresh(path.join(dir, "data", "quote.js"));
    const published = data.QUOTES || (data.QUOTE ? [data.QUOTE] : []);
    const publishedIds = published.map((quote) => quote.quoteId);
    check(group, sameSet(publishedIds, expectedIds),
      `${supplier.label}: data/quote.js publishes ${publishedIds.join(", ") || "nothing"}, the desk holds ${expectedIds.join(", ")}`);
    for (const quote of published) {
      const desk = deskQuotes.find((item) => item.id === quote.quoteId);
      if (!desk) continue;
      for (const field of ["origin", "unitPrice", "freight", "coldChain", "certificate", "leadDays"]) {
        check(group, quote[field] === desk[field],
          `${supplier.label} ${quote.quoteId}: data ${field} ${JSON.stringify(quote[field])}, desk ${JSON.stringify(desk[field])}`);
      }
      const stray = amountsIn((quote.claims || []).join(" ")).filter((amount) => !figuresOf(desk).includes(amount));
      check(group, stray.length === 0,
        `${supplier.label} ${quote.quoteId}: claims quote only this quote's own figures${stray.length ? ` (found ${stray.join(", ")})` : ""}`);
    }

    // 2) The page a visitor reads.
    const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
    const cards = quoteCardsOf(html);
    const cardIds = cards.map((card) => card["Quote ID the buyer's desk uses"]);
    check(group, sameSet(cardIds, expectedIds),
      `${supplier.label}: index.html shows ${cardIds.join(", ") || "no quote card"}, the desk holds ${expectedIds.join(", ")}`);
    for (const card of cards) {
      const desk = deskQuotes.find((item) => item.id === card["Quote ID the buyer's desk uses"]);
      if (!desk) continue;
      const want = {
        Origin: desk.origin,
        "Unit price": money(desk.unitPrice),
        Freight: money(desk.freight),
        "Cold chain": desk.coldChain == null ? "not stated" : money(desk.coldChain),
        "Origin certificate": desk.certificate ? "attached" : "not attached",
        "Loading time": `${desk.leadDays} days`,
      };
      for (const [label, value] of Object.entries(want)) {
        check(group, card[label] === value, `${supplier.label} ${desk.id}: page ${label} "${card[label]}", desk "${value}"`);
      }
    }
    const pageStray = amountsIn(claimTextOf(html)).filter((amount) => !allowed.has(amount));
    check(group, pageStray.length === 0,
      `${supplier.label}: page claims quote only the desk's figures${pageStray.length ? ` (found ${pageStray.join(", ")})` : ""}`);

    // 3) The instructions its assistant follows, here or inside the desk's page.
    const network = JSON.parse(fs.readFileSync(path.join(dir, `${supplier.network}.network.json`), "utf8"));
    const text = stringsOf(network).join("\n");
    const netStray = amountsIn(text).filter((amount) => !allowed.has(amount));
    check(group, netStray.length === 0,
      `${supplier.label}: network instructions quote only the desk's figures${netStray.length ? ` (found ${netStray.join(", ")})` : ""}`);
    const foreign = quoteIdsIn(text).filter((id) => !expectedIds.includes(id));
    check(group, foreign.length === 0,
      `${supplier.label}: network names only its own quotes${foreign.length ? ` (found ${foreign.join(", ")})` : ""}`);
    check(group, !/tomatos/i.test(text) && !/tomatos/i.test(html), `${supplier.label}: no "tomatos" typo`);

    // 4) How the desk describes this supplier.
    const peer = PEERS.find((item) => item.network === supplier.network);
    const peerIds = peer ? (peer.quoteIds || [peer.quoteId]) : [];
    check("desk", peer && sameSet(peerIds, expectedIds),
      `peers.js lists ${supplier.label} with ${peerIds.join(", ") || "nothing"}, the desk holds ${expectedIds.join(", ")}`);
    check("desk", peer && peerIds.includes(peer.quoteId),
      `peers.js lead quote for ${supplier.label} (${peer?.quoteId}) is one of its quotes`);
  }

  // 5) Who the desk's challenge_agent asks about which quote.
  const challenge = (deskNetwork.tools || []).find((tool) => tool.name === "challenge_agent");
  const routing = {};
  for (const match of String(challenge?.instructions || "").matchAll(/\b([a-z]+_[a-z]+) for (Q-\d{3}(?:(?:, | and )Q-\d{3})*)/g)) {
    routing[match[1]] = match[2].match(/Q-\d{3}/g);
  }
  for (const supplier of SUPPLIERS) {
    const expectedIds = deskQuotes.filter((quote) => quote.supplier === supplier.label).map((quote) => quote.id);
    const routed = routing[supplier.network] || [];
    check("desk", sameSet(routed, expectedIds),
      `challenge_agent routes ${routed.join(", ") || "nothing"} to ${supplier.network}, the desk holds ${expectedIds.join(", ")}`);
  }
  return results;
}
