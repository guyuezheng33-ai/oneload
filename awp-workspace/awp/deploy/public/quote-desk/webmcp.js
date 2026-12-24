// WebMCP: the page as a tool provider.
//
// A browser (or a desktop assistant driving one) can call these tools without scraping the page,
// because the page registers them itself: document.modelContext.registerTool() as shipped in
// Chrome's and Edge's origin trials, navigator.modelContext, and the spec's window.toolManager are
// all accepted, and in a browser that offers none of them this file does nothing.
//
// What is deliberately not in the list: lock_order. An agent may read the desk, settle a quote and
// price-check a stranger's quote; the lock stays on this page's own button and its confirmation
// dialog, because the load is 20,000 kg and the person at the desk is the one who presses it.
import { App } from "./script.js";
import { PEERS } from "./data/peers.js";

const registry = () =>
  (typeof document !== "undefined" && document.modelContext && document.modelContext.registerTool && document.modelContext) ||
  (typeof navigator !== "undefined" && navigator.modelContext && navigator.modelContext.registerTool && navigator.modelContext) ||
  (typeof window !== "undefined" && window.toolManager && window.toolManager.registerTool && window.toolManager) ||
  null;

const peerOrigins = () => (PEERS || []).map((p) => p.origin).filter((o) => /^https:\/\//.test(o));

const TOOLS = [
  {
    name: "get_desk_state",
    description:
      "Read the desk: every quote with its cost lines, and for settled quotes the landed price, verdict and receipt id. Start here, and again whenever a call reports a stale version.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    execute: () => App.page.getState(),
  },
  {
    name: "settle_quote",
    description:
      "Settle one quote and issue a receipt: which cost lines it leaves out, whether its origin is in season this month, and where its landed price sits against the public band. The verdict is PASS, INCOMPLETE or FAIL, and the receipt names every source it used. A receipt is not a purchase: nothing here can be locked.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["quoteId"],
      properties: {
        quoteId: { type: "string", description: "The quote to settle, exactly as listed by get_desk_state.", enum: App.page.quoteIds() },
      },
    },
    execute: (input) => App.page.settle(input && input.quoteId),
  },
  {
    name: "check_quote",
    description:
      "Price-check a tomato quote that is not on the board, without settling it: the desk's own rule, band and evidence age, and no receipt. Give the unit price, and the freight, cold-chain surcharge and certificate only as the quote states them: a line the quote leaves out stays out, and the answer is INCOMPLETE. Reads only; nothing is recorded and nothing can be locked from it.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["unitPrice"],
      properties: {
        unitPrice: { type: "number", description: "The quote's unit price in USD per kg: the number the band judges." },
        freight: { type: "number", description: "Freight in USD per kg. Leave it out if the quote does not state it." },
        coldChain: { type: "number", description: "The cold-chain surcharge in USD per kg, on its own line. Leave it out if the quote does not state it." },
        certificate: { type: "boolean", description: "True only if the quote says an origin certificate is attached." },
        quoteDate: { type: "string", description: "The quote date as YYYY-MM-DD. Leave it out for today." },
      },
    },
    execute: (input) => App.page.checkQuote(input || {}),
    exposedTo: peerOrigins(),
  },
  {
    name: "get_evidence_age",
    description:
      "How old the price evidence behind the desk's band is on a date: the band's newest observation, its age in days, the tier (fresh, aging, stale or expired), how much the engine widens the band at that age, and the dates after which a PASS stops being contract-grade and the desk stops pricing. Reads only.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { quoteDate: { type: "string", description: "The quote date as YYYY-MM-DD. Leave it out for today." } },
    },
    execute: (input) => App.page.evidenceFor(input && input.quoteDate),
  },
];

export async function register(reg = registry()) {
  if (!reg) return [];
  const done = [];
  for (const tool of TOOLS) {
    const opts = tool.exposedTo && tool.exposedTo.length ? { exposedTo: tool.exposedTo } : undefined;
    try {
      await reg.registerTool(
        { name: tool.name, description: tool.description, inputSchema: tool.inputSchema, execute: tool.execute },
        opts,
      );
      done.push(tool.name);
    } catch (err) {
      // One rejected tool must not take the rest of the page down.
      console.warn(`webmcp: ${tool.name} was not registered — ${err && err.message}`);
    }
  }
  return done;
}

register().then((names) => {
  // A single read-only hook, so a check can see what this page offered without a browser agent.
  window.oneloadWebMcp = { tools: names, registry: Boolean(registry()) };
});
