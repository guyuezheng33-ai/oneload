#!/usr/bin/env node
// One Load — an MCP server over the public desk, with no copy of the desk's numbers.
//
//   node mcp/oneload-mcp.mjs            # stdio, speaks MCP 2024-11-05
//   ONELOAD_DESK=https://your.mirror node mcp/oneload-mcp.mjs
//
// Every answer is computed here from the three files the browser loads — data/bands.js,
// data/quotes.js and judge.js — fetched from the desk at call time. The server holds no band,
// no quote and no verdict of its own; if the desk changes, this changes with it. That is the
// point: an agent and a page reach the same verdict because they run the same published bytes.
//
// What it cannot do: sign. The desk key is private; receipts are signed where they are issued.
// This server reports verdicts and verifies receipts, and says so in every answer.
import { createHash, createPublicKey, verify as verifySig } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const DESK = (process.env.ONELOAD_DESK || "https://guyue001aaa-oneload-desk.static.hf.space").replace(/\/+$/, "");
const VERSION = "1.0.0";
const CACHE_MS = 60_000;

// ---------------------------------------------------------------- the desk's own bytes

let cache = null;

async function text(path) {
  const res = await fetch(`${DESK}${path}`, { headers: { "cache-control": "no-store" } });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.text();
}

function runnable(source) {
  // The three files are ES modules written for a browser. Strip the module syntax so one script
  // can run them together in a plain context: `export const` becomes `var`, `export function`
  // stays a function, and the import of bands.js disappears because bands.js is concatenated.
  return source
    .replace(/^\s*import\s[^;\n]*;?\s*$/gm, "")
    .replace(/^\s*export\s+const\s+/gm, "var ")
    .replace(/^\s*export\s+function\s+/gm, "function ")
    .replace(/^\s*export\s+default\s+/gm, "var __default = ");
}

async function desk() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const [bands, quotes, judge] = await Promise.all([
    text("/data/bands.js"),
    text("/data/quotes.js"),
    text("/judge.js"),
  ]);
  const code = `${runnable(bands)}\n${runnable(quotes)}\n${runnable(judge)}\n` +
    "globalThis.__out = { DESK, BANDS, BAND_SOURCE, judgeQuote };";
  const context = vm.createContext({});
  vm.runInContext(code, context, { filename: "desk-bundle.js", timeout: 1000 });
  if (!context.__out?.DESK) throw new Error("the desk bundle did not expose DESK");
  cache = { at: Date.now(), value: context.__out };
  return cache.value;
}

// ---------------------------------------------------------------- receipt canonicalisation
// Identical to component/verify_receipt.mjs: JCS canonical JSON (RFC 8785 subset), then Ed25519.

const canon = (v) => v === null ? "null"
  : typeof v === "number" ? (Object.is(v, -0) ? "0" : String(v))
  : typeof v === "string" ? JSON.stringify(v)
  : typeof v === "boolean" ? String(v)
  : Array.isArray(v) ? `[${v.map(canon).join(",")}]`
  : `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}`;

const utf8 = (s) => Buffer.from(s, "utf8");
const sha = (buf) => "sha256:" + createHash("sha256").update(buf).digest("base64url");
const pub = (raw) => createPublicKey({
  key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(raw, "base64url")]),
  format: "der", type: "spki",
});

function checkReceipt(doc) {
  const witness = doc.kind === "oneload.almanac.witness";
  const { sig: outer, signature, hash, ...body } = doc;
  const sig = witness ? signature : outer;
  if (!sig?.sig) throw new Error("no signature field in this document");
  const raw = witness ? sig.public_key : (doc.output?.receipt?.sig?.public_raw ?? sig.public_raw);
  const checks = {
    signature: verifySig(null, utf8(canon(body)), pub(raw), Buffer.from(sig.sig, "base64url")),
    hash: witness ? hash === sha(utf8(canon(body))) : doc.output_hash === sha(utf8(canon(doc.output))),
  };
  if (!witness && doc.expires_at) checks.expired = Date.parse(doc.expires_at) < Date.now();
  return { kind: witness ? "witness" : "receipt", receipt_id: doc.receipt_id, day: doc.day?.date, checks };
}

// ---------------------------------------------------------------- tools

const TOOLS = [
  {
    name: "list_quotes",
    description: "The five supplier quotes on the desk, with the cost lines each one states. Read from the desk at call time.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "settle_quote",
    description: "Run the desk's own verdict on one quote: PASS, FAIL or INCOMPLETE, with the landed cost, the band and the distance to the nearest edge. Computed from the same judge.js the page loads; it does not sign (only the desk key can).",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "quote id, e.g. Q-114" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "get_band",
    description: "The public retail band a verdict is measured against: range, median, sample size, coverage and the source's own description.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "verify_receipt",
    description: "Check a receipt or witness statement offline: canonical JSON, Ed25519 signature against the public key inside the document, and the hash over its contents.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "path to receipt.json or witness.json" } },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "get_almanac_head",
    description: "The dated record: how many UTC days are sealed, the head hash, and each day's hash and previous link.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

async function call(name, args) {
  if (name === "list_quotes") {
    const { DESK: deskBody } = await desk();
    return {
      desk: DESK,
      as_of: deskBody.asOf,
      month: deskBody.month,
      unit: deskBody.unit,
      currency: deskBody.currency,
      quotes: deskBody.quotes.map((q) => ({
        id: q.id, supplier: q.supplier, origin: q.origin, band: q.band,
        unit_price: q.unitPrice, freight: q.freight ?? null, cold_chain: q.coldChain ?? null,
        origin_certificate: !!q.certificate, lead_days: q.leadDays ?? null,
      })),
      note: "Prices are illustrative; the band and the verdict rule are not. settle_quote runs the rule.",
    };
  }

  if (name === "settle_quote") {
    const { DESK: deskBody, BANDS, judgeQuote } = await desk();
    const quote = deskBody.quotes.find((q) => q.id.toLowerCase() === String(args?.id || "").toLowerCase());
    if (!quote) throw new Error(`no quote ${args?.id}; try one of ${deskBody.quotes.map((q) => q.id).join(", ")}`);
    const band = deskBody.bands?.[quote.band] ?? BANDS?.[quote.band];
    if (!band) throw new Error(`band ${quote.band} is not published by the desk`);
    const verdict = judgeQuote(quote, band, deskBody.month);
    return {
      ...verdict,
      quote: { id: quote.id, supplier: quote.supplier, unit_price: quote.unitPrice },
      band: { low: band.low, high: band.high, median: band.median, samples: band.samples, origin: band.origin },
      signed: false,
      why_not_signed: "The verdict is reproducible from the desk's published judge.js; the signature needs the desk key, so signed receipts are issued by the desk, not by this client.",
      to_get_a_signed_receipt: `${DESK}/component/samples/receipt.json`,
    };
  }

  if (name === "get_band") {
    const { DESK: deskBody, BANDS, BAND_SOURCE } = await desk();
    const bands = Object.entries(BANDS || deskBody.bands || {}).map(([id, b]) => ({
      id, origin: b.origin, low: b.low, high: b.high, median: b.median,
      samples: b.samples ?? b.n, coverage: b.outOfSample ?? null, season: b.season ?? null,
    }));
    const source = BAND_SOURCE || {};
    return {
      bands,
      source: { id: source.id, label: source.label, publisher: source.publisher, nature: source.nature, license: source.license },
      note: "A band is a published measurement, not an estimate made at query time.",
    };
  }

  if (name === "verify_receipt") {
    const path = args?.path;
    if (!path) throw new Error("path is required");
    const doc = JSON.parse(readFileSync(path, "utf8"));
    const out = checkReceipt(doc);
    return { file: path, ...out, ok: out.checks.signature && out.checks.hash };
  }

  if (name === "get_almanac_head") {
    const idx = JSON.parse(await text("/almanac/index.json"));
    return {
      desk: idx.desk,
      count: idx.count,
      head: idx.head,
      days: idx.days.map((d) => ({ date: d.date, seq: d.seq, hash: d.hash, prev: d.prev, cells: d.cells_n })),
      verify: "node awp-workspace/awp/tools/almanac.mjs --verify",
    };
  }

  const err = new Error(`unknown tool ${name}`);
  err.code = -32602;
  throw err;
}

// ---------------------------------------------------------------- stdio transport

function send(message) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

async function handle(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
  }
  if (!msg.id && msg.method?.startsWith("notifications/")) return; // notifications get no reply

  try {
    if (msg.method === "initialize") {
      return send({
        jsonrpc: "2.0", id: msg.id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "oneload-desk", version: VERSION },
          instructions: `The One Load desk at ${DESK}. settle_quote runs the desk's published rule and never invents a price; a quote missing a cost line comes back INCOMPLETE and is not compared.`,
        },
      });
    }
    if (msg.method === "ping") return send({ jsonrpc: "2.0", id: msg.id, result: {} });
    if (msg.method === "tools/list") return send({ jsonrpc: "2.0", id: msg.id, result: { tools: TOOLS } });
    if (msg.method === "tools/call") {
      const { name, arguments: args } = msg.params || {};
      const result = await call(name, args);
      return send({
        jsonrpc: "2.0", id: msg.id,
        result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], isError: false },
      });
    }
    send({ jsonrpc: "2.0", id: msg.id ?? null, error: { code: -32601, message: `method not found: ${msg.method}` } });
  } catch (e) {
    send({
      jsonrpc: "2.0", id: msg.id ?? null,
      result: { content: [{ type: "text", text: String(e.message || e) }], isError: true },
    });
  }
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  const lines = buffer.split("\n");
  buffer = lines.pop() ?? "";
  for (const line of lines) if (line.trim()) handle(line);
});
process.stdin.on("end", () => {
  if (buffer.trim()) handle(buffer);
});