// What each site's action bridge shares with other agent sites.
//
// A partner's agents get only what the partner's bridge shares (runtime/action-transport.js,
// serveActionBridge): actions with availability "bridge" whose callerOrigins list the page the
// visitor is on, or "*". These tests pin the four bridges:
//   - each supplier shares two reads with the buyer's desk only: get_supplier_quote, which
//     returns what its page shows, and requote, which answers for a stated date from its own
//     cost file. Both are reads: the bridge never shares a write;
//   - the desk shares one read, check_quote, with every site;
//   - each shared action is the page's own definition (same name, words, input and code), and
//     the shipped runtime's registry accepts it;
//   - the desk's price check gives the page's verdicts, records nothing, issues no receipt,
//     never reads the buyer's ceiling, and follows the evidence-age rule;
//   - every network file still passes the shipped runtime's own validator, which rejects a
//     website_* entry in an agent's tools.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const PUB = new URL("../deploy/public/", import.meta.url);
const DESK_ORIGIN = "http://127.0.0.1:9201";
const SUPPLIERS = ["greenbank", "southbay", "eastport"];
const SITES = ["quote-desk", ...SUPPLIERS];
const TODAY = () => "2026-12-16T09:00:00.000Z";

const json = (site, file) => JSON.parse(fs.readFileSync(new URL(`${site}/${file}`, PUB), "utf8"));

/** What a module registers, as the runtime's register() facade receives it. */
async function registered(site, file) {
  const mod = await import(new URL(`${site}/${file}`, PUB));
  const definitions = [];
  await mod.registerActions({ register: (definition) => { definitions.push(definition); return definition.name; } });
  return definitions;
}

/** Register definitions through the site's own shipped runtime, which validates each one. */
async function throughRuntime(site, definitions) {
  const { ActionRegistry } = await import(new URL(`${site}/runtime/actions.js`, PUB));
  const registry = new ActionRegistry();
  for (const definition of definitions) registry.register({ base: "http://127.0.0.1:9999", network: "check" }, definition);
  return registry.catalog({ base: "http://127.0.0.1:9999", network: "check" });
}

/** The arguments a caller would pass for one of the desk's worked quotes. */
function argsFor(quote, quoteDate) {
  const args = { unitPrice: quote.unitPrice, certificate: Boolean(quote.certificate), quoteDate };
  if (quote.freight !== null && quote.freight !== undefined) args.freight = quote.freight;
  if (quote.coldChain !== null && quote.coldChain !== undefined) args.coldChain = quote.coldChain;
  return args;
}

for (const site of SUPPLIERS) {
  test(`${site}: the bridge names its module and shares two reads, with the desk only`, async () => {
    const main = json(site, "agent-manifest.json");
    const bridge = json(site, "bridge/agent-manifest.json");
    assert.equal(main.actions.bridge, "./bridge/action-bridge.html");
    assert.equal(bridge.actions.module, "./bridge-actions.js");
    assert.equal(bridge.networks[0].name, main.networks[0].name);
    const shared = await registered(site, "bridge/bridge-actions.js");
    assert.deepEqual(shared.map((d) => d.name), ["get_supplier_quote", "requote"]);
    for (const d of shared) {
      assert.equal(d.effect, "read", `${d.name} must be a read: the bridge never shares a write`);
      assert.equal(d.availability, "bridge");
      assert.deepEqual(d.callerOrigins, [DESK_ORIGIN]);
      assert.ok(main.actions.agentTools.includes(d.name), `agentTools lists ${d.name}`);
    }
    const catalog = await throughRuntime(site, shared);
    assert.deepEqual(catalog.map((entry) => [entry.name, entry.availability]),
      [["get_supplier_quote", "bridge"], ["requote", "bridge"]]);
  });

  test(`${site}: the shared read is the page's own action and returns what the page returns`, async () => {
    const own = (await registered(site, "site-actions.js")).find((d) => d.name === "get_supplier_quote");
    const [shared] = await registered(site, "bridge/bridge-actions.js");
    assert.ok(own, "the page registers get_supplier_quote");
    assert.equal(own.availability, undefined, "the page keeps its own copy local");
    assert.equal(shared.description, own.description);
    assert.deepEqual(shared.inputSchema, own.inputSchema);
    const { App } = await import(new URL(`${site}/script.js`, PUB));
    assert.deepEqual(await shared.execute({}), App.page.getState());
  });
}

test("desk: the bridge shares one read, check_quote, with every site", async () => {
  const main = json("quote-desk", "agent-manifest.json");
  const bridge = json("quote-desk", "bridge/agent-manifest.json");
  assert.equal(main.actions.bridge, "./bridge/action-bridge.html");
  assert.equal(bridge.actions.module, "./bridge-actions.js");
  assert.equal(bridge.networks[0].name, main.networks[0].name);
  const shared = await registered("quote-desk", "bridge/bridge-actions.js");
  assert.deepEqual(shared.map((d) => d.name), ["check_quote"]);
  assert.equal(shared[0].effect, "read");
  assert.equal(shared[0].availability, "bridge");
  assert.deepEqual(shared[0].callerOrigins, ["*"]);
  assert.ok(main.actions.agentTools.includes("check_quote"));
  const own = (await registered("quote-desk", "site-actions.js")).find((d) => d.name === "check_quote");
  assert.ok(own, "the page registers check_quote too");
  assert.equal(shared[0].description, own.description);
  assert.deepEqual(shared[0].inputSchema, own.inputSchema);
  const catalog = await throughRuntime("quote-desk", shared);
  assert.deepEqual(catalog.map((entry) => [entry.name, entry.availability]), [["check_quote", "bridge"]]);
  await throughRuntime("quote-desk", [own]);
});

test("desk: a price check gives the page's verdict for each worked quote's numbers", async () => {
  const { QuoteDeskPage } = await import(new URL("quote-desk/script.js", PUB));
  const page = new QuoteDeskPage(undefined, TODAY, null);
  const band = Object.values(page.data.bands)[0];
  for (const quote of page.data.quotes) {
    const settled = new QuoteDeskPage(undefined, TODAY, null).settle(quote.id).receipt;
    const checked = page.checkQuote(argsFor(quote, band.asOf));
    assert.equal(checked.ok, true, quote.id);
    assert.equal(checked.issued, false);
    assert.equal(checked.verdict, settled.verdict, `${quote.id} verdict`);
    assert.equal(checked.landed, settled.landed, `${quote.id} landed`);
    assert.equal(checked.deltaPct, settled.deltaPct, `${quote.id} gap`);
    assert.equal(checked.evidence.tier, settled.evidence.tier, `${quote.id} evidence`);
    assert.deepEqual(checked.band.low, band.low);
    assert.deepEqual(checked.band.high, band.high);
  }
});

test("desk: a price check records nothing, issues no receipt and never reads the ceiling", async () => {
  const { QuoteDeskPage } = await import(new URL("quote-desk/script.js", PUB));
  const page = new QuoteDeskPage(undefined, TODAY, null);
  assert.equal(page.setCeiling("9.87").ok, true);
  page.settle("Q-114");
  const snapshot = () => JSON.stringify({
    results: page.results, seq: page.seq, version: page.version, order: page.order, orderSeq: page.orderSeq,
  });
  const before = snapshot();
  const checked = page.checkQuote({ unitPrice: 1.5, freight: 0.35, coldChain: 0.15, certificate: true });
  assert.equal(checked.ok, true);
  assert.equal(snapshot(), before);
  for (const field of ["receiptId", "validUntil", "issuedAt", "deskVersion"]) assert.ok(!(field in checked), field);
  assert.ok(!JSON.stringify(checked).includes("9.87"), "the ceiling never leaves the page");
  assert.match(checked.note, /not a receipt/);
});

test("desk: a price check is dated today unless told otherwise, and follows the age rule", async () => {
  const { QuoteDeskPage } = await import(new URL("quote-desk/script.js", PUB));
  const lot = { unitPrice: 1.5, freight: 0.35, coldChain: 0.15, certificate: true };
  const today = new QuoteDeskPage(undefined, TODAY, null).checkQuote(lot);
  assert.equal(today.ok, true);
  assert.equal(today.quoteDate, "2026-12-16");
  assert.equal(today.verdict, "PASS");
  assert.equal(today.evidence.tier, "aging");
  assert.equal(today.evidence.exploratory, false);
  const late = new QuoteDeskPage(undefined, () => "2027-02-20T09:00:00.000Z", null).checkQuote(lot);
  assert.equal(late.ok, false);
  assert.equal(late.field, "quoteDate");
  assert.match(late.reason, /declines to price/);
  const early = new QuoteDeskPage(undefined, TODAY, null).checkQuote({ ...lot, quoteDate: "2026-10-01" });
  assert.equal(early.ok, false);
  assert.equal(early.field, "quoteDate");
  const blank = new QuoteDeskPage(undefined, TODAY, null).checkQuote({ freight: 0.35 });
  assert.equal(blank.ok, false);
  assert.equal(blank.field, "unitPrice");
  const holes = new QuoteDeskPage(undefined, TODAY, null).checkQuote({ unitPrice: 1.38, freight: 0.3 });
  assert.equal(holes.verdict, "INCOMPLETE", "a line the caller leaves out is not filled in");
});

test("every network file passes the shipped runtime's own validator", async () => {
  for (const site of SITES) {
    const main = json(site, "agent-manifest.json");
    const network = json(site, main.networks[0].hocon.replace(/^\.\//, ""));
    const { validate_network } = await import(new URL(`${site}/runtime/generated/validation.gen.mjs`, PUB));
    assert.deepEqual(validate_network(network), [], `${site}: the runtime rejects this network`);
    const listed = network.tools.flatMap((agent) => (agent.tools || []).filter((ref) => String(ref).startsWith("website_")));
    assert.deepEqual(listed, [], `${site}: this runtime reports a website_* entry in tools as a missing tool`);
  }
});
