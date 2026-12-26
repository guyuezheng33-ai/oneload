#!/usr/bin/env node
// One Load's desk as a stdio MCP server: the same five answers the page gives, computed from the
// same published bytes.
//
//   node mcp/oneload-mcp.mjs
//
// It holds no band, quote or verdict of its own. ../judge.js is the rule authority the browser
// desk loads, ../data/quotes.js and ../data/bands.js are the board and the band the page
// renders, ../component/verify_receipt.mjs is the checker the page offers as a download, and
// ../almanac/index.json is the chain the almanac page prints. Two surfaces, one answer: an agent
// that asks here and a reader who reads the page cannot disagree.
//
// What it will not do: lock an order, or sign anything. The desk key is private, so every
// receipt needs the page and a visitor's confirm on the card. A PASS here is the same PASS the
// page prints, and still costs one human click there.
//
// Every result carries a `summary` in one sentence. That is on purpose: the caller is often a
// model passing the answer on to a person, and a sentence survives that hand-off better than a
// tree of fields does.
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { judgeQuote } from "../judge.js";
import { DESK } from "../data/quotes.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const DESK_ROOT = resolve(HERE, "..");
const PROTOCOL = "2024-11-05";
const SERVER = { name: "oneload-quote-desk", version: "1.0.0" };

// stdout carries JSON-RPC and nothing else; everything a human might want to watch goes to stderr.
const log = (...parts) => process.stderr.write(parts.join(" ") + "\n");

const money = (n) => (typeof n === "number" ? n.toFixed(2) : String(n));
const quoteById = (id) => DESK.quotes.find((q) => q.id === id);
const bandFor = (quote) => DESK.bands[quote.band] || Object.values(DESK.bands)[0];

const ALMANAC = (() => {
  try {
    return JSON.parse(readFileSync(join(DESK_ROOT, "almanac", "index.json"), "utf8"));
  } catch (error) {
    log("almanac index unavailable:", error.message);
    return null;
  }
})();

// ---------------------------------------------------------------------------- the five tools

const TOOLS = [
  {
    name: "list_quotes",
    description:
      "The five quotes on the desk's board, each with the cost lines it states. Use it to see "
      + "what is on offer before settling anything.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "settle_quote",
    description:
      "Price one quote against the published band and return PASS, FAIL or INCOMPLETE, the landed "
      + "cost per kg, and the distance to the nearest edge. A quote missing a cost line is "
      + "INCOMPLETE, not cheap: it cannot be compared, so it cannot be locked.",
    inputSchema: {
      type: "object",
      properties: {
        quote_id: { type: "string", description: "for example Q-114" },
        quantity_kg: { type: "number", description: "optional; multiplies the landed cost into a total" },
      },
      required: ["quote_id"],
      additionalProperties: false,
    },
  },
  {
    name: "get_band",
    description:
      "The published band itself: range, median, sample size, markets, out-of-sample coverage, "
      + "and the source it was built from.",
    inputSchema: {
      type: "object",
      properties: { band_id: { type: "string", description: "optional; defaults to the board's band" } },
      additionalProperties: false,
    },
  },
  {
    name: "verify_receipt",
    description:
      "Check a One Load receipt or supplier witness file offline: signature against the key it "
      + "names, and hash against its own contents. Needs a local path to the JSON file.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "absolute or relative path to the JSON file" } },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "get_almanac_head",
    description:
      "The sealed daily record: how many UTC days are anchored, the head hash, and what the "
      + "chain promises. Use it when a verdict needs a date to point at.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

const settle = ({ quote_id, quantity_kg }) => {
  const quote = quoteById(quote_id);
  if (!quote) {
    return {
      isError: true,
      body: {
        error: `no quote ${quote_id} on this board`,
        available: DESK.quotes.map((q) => q.id),
      },
    };
  }
  const band = bandFor(quote);
  const verdict = judgeQuote(quote, band, DESK.month);
  const total = typeof quantity_kg === "number" ? Number((verdict.landed * quantity_kg).toFixed(2)) : undefined;
  const missing = verdict.missing || [];
  const summary = missing.length
    ? `${quote.id} at ${money(quote.unitPrice)} is ${verdict.verdict}: it states no ${missing.join(", ")}, so the desk cannot compare it and cannot lock it.`
    : verdict.verdict === "PASS"
      ? `${quote.id} at ${money(quote.unitPrice)} lands at ${money(verdict.landed)} per kg, inside the band, and is the line the desk can lock.`
      : `${quote.id} at ${money(quote.unitPrice)} is ${verdict.verdict}: landed ${money(verdict.landed)} sits ${Math.abs(verdict.deltaPct ?? 0)}% outside the band.`;
  return {
    body: {
      summary,
      quote_id: quote.id,
      supplier: quote.supplier,
      unit_price: quote.unitPrice,
      verdict: verdict.verdict,
      landed_per_kg: verdict.landed,
      band: { low: band.low, high: band.high, median: band.median },
      delta_pct: verdict.deltaPct,
      missing,
      checks: verdict.checks,
      lockable: verdict.verdict === "PASS",
      total_for_quantity: total,
      can_this_server_lock: false,
      why_not: "the desk key is private; locking needs the page and the visitor's confirm on the card",
    },
  };
};

const band = ({ band_id }) => {
  const id = band_id || DESK.quotes[0].band;
  const found = DESK.bands[id];
  if (!found) {
    return { isError: true, body: { error: `no band ${id}`, available: Object.keys(DESK.bands) } };
  }
  return {
    body: {
      summary: `${found.origin} ${DESK.item.toLowerCase()} sold between ${money(found.low)} and ${money(found.high)} per kg, median ${money(found.median)}, on ${found.samples} observations from ${found.markets} markets.`,
      band_id: id,
      item: DESK.item,
      currency: DESK.currency,
      unit: DESK.unit,
      origin: found.origin,
      low: found.low,
      high: found.high,
      median: found.median,
      samples: found.samples,
      markets: found.markets,
      window: found.window,
      as_of: found.asOf,
      freshest_observation: found.asOfFreshest,
      method: found.method,
      out_of_sample: found.outOfSample,
      source: DESK.sources[0],
    },
  };
};

const listQuotes = () => ({
  body: {
    summary: `${DESK.quotes.length} quotes on the board for ${DESK.asOf}; ${DESK.quotes.filter((q) => judgeQuote(q, bandFor(q), DESK.month).verdict === "PASS").length} of them pass the band as stated.`,
    as_of: DESK.asOf,
    item: DESK.item,
    currency: DESK.currency,
    unit: DESK.unit,
    quotes: DESK.quotes.map((q) => {
      const verdict = judgeQuote(q, bandFor(q), DESK.month);
      return {
        id: q.id,
        supplier: q.supplier,
        origin: q.origin,
        unit_price: q.unitPrice,
        freight: q.freight,
        cold_chain: q.coldChain,
        certificate: q.certificate,
        lead_days: q.leadDays,
        verdict: verdict.verdict,
        missing: verdict.missing,
      };
    }),
  },
});

const almanacHead = () => {
  if (!ALMANAC || !Array.isArray(ALMANAC.days) || ALMANAC.days.length === 0) {
    return { isError: true, body: { error: "the almanac index is not readable from this bundle" } };
  }
  const days = ALMANAC.days;
  const head = days[days.length - 1];
  return {
    body: {
      summary: `${days.length} UTC days are sealed; the head is ${head.date} with hash ${head.hash}.`,
      desk: ALMANAC.desk,
      days_sealed: days.length,
      first: days[0].date,
      head: { date: head.date, seq: head.seq, hash: head.hash, prev: head.prev },
      policy: ALMANAC.policy,
      verify_offline: "node tools/almanac.mjs --verify",
    },
  };
};

// The checker is a CLI the page already publishes as a download, so this server runs that file
// rather than keeping a second copy of the canonicalisation rules.
const verifyReceipt = ({ path }) => new Promise((done) => {
  const script = join(DESK_ROOT, "component", "verify_receipt.mjs");
  // A caller that says component/samples/receipt.json means this desk's own file, not one beside
  // whatever directory the MCP client happened to start in.
  const target = isAbsolute(path) ? path : resolve(DESK_ROOT, path);
  const child = spawn(process.execPath, [script, target], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  child.stderr.on("data", (chunk) => { err += chunk; });
  child.on("close", (code) => {
    let parsed;
    try {
      parsed = JSON.parse(out);
    } catch {
      const spoken = (err.match(/Error: [^\n]+/) || [])[0] || (err || out).trim().split("\n")[0] || "no output";
      return done({ isError: true, body: { error: "the checker could not read that file", detail: spoken, looked_at: target } });
    }
    done({
      body: {
        summary: code === 0
          ? `the file checks out: signature and hash both hold${parsed.subject ? ` for ${parsed.subject}` : ""}.`
          : `the file does not check out: ${parsed.reason || "a check failed"}.`,
        passed: code === 0,
        result: parsed,
      },
    });
  });
  child.on("error", (error) => done({ isError: true, body: { error: `could not run the checker: ${error.message}` } }));
});

const CALL = {
  list_quotes: () => listQuotes(),
  settle_quote: settle,
  get_band: band,
  verify_receipt: verifyReceipt,
  get_almanac_head: () => almanacHead(),
};

// ------------------------------------------------------------------------- the wire itself

const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
const fail = (id, code, message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n");

async function handle(message) {
  const { id, method, params } = message;
  if (method === undefined) return;                                   // a response, not a request
  if (id === undefined) return;                                       // a notification needs no reply

  if (method === "initialize") {
    return reply(id, {
      protocolVersion: (params && params.protocolVersion) || PROTOCOL,
      capabilities: { tools: { listChanged: false } },
      serverInfo: SERVER,
      instructions:
        "This is One Load's buyer desk for one week of Philippine tomato quotes. Ask list_quotes, "
        + "then settle_quote on what interests you. A quote missing a cost line is INCOMPLETE and "
        + "cannot be locked, however cheap it looks; that is the point of the desk. Nothing here "
        + "can lock an order: that needs the page and a person's confirm on the card.",
    });
  }
  if (method === "ping") return reply(id, {});
  if (method === "tools/list") return reply(id, { tools: TOOLS });
  if (method === "tools/call") {
    const name = params && params.name;
    const args = (params && params.arguments) || {};
    const run = CALL[name];
    if (!run) return fail(id, -32602, `unknown tool ${name}`);
    try {
      const answer = await run(args);
      const body = answer.body;
      return reply(id, {
        content: [{ type: "text", text: JSON.stringify(body, null, 2) }],
        isError: Boolean(answer.isError),
      });
    } catch (error) {
      return reply(id, {
        content: [{ type: "text", text: JSON.stringify({ error: error.message }) }],
        isError: true,
      });
    }
  }
  return fail(id, -32601, `method not found: ${method}`);
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
let pending = 0;
let closed = false;
// A piped stdin closes long before an async tool answers — verifying a receipt runs a child
// process — so a request still in flight keeps the loop alive. Exiting on close alone would drop
// that answer on the floor.
const drain = () => { if (closed && pending === 0) process.exit(0); };

input.on("line", (line) => {
  const text = line.trim();
  if (!text) return;
  let message;
  try {
    message = JSON.parse(text);
  } catch {
    return fail(null, -32700, "that line was not JSON");
  }
  pending += 1;
  Promise.resolve(handle(message))
    .catch((error) => log("handler failed:", error.stack || error.message))
    .finally(() => { pending -= 1; drain(); });
});
input.on("close", () => { closed = true; drain(); });

log(`oneload-quote-desk ready over stdio: ${TOOLS.length} tools, ${DESK.quotes.length} quotes on the board`);
