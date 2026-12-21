// w2_tool_table_check.mjs — W2 deterministic evidence, no model key.
//
// The old shipped runtime only handed a partner network its own manifest actions when the
// visitor's own site was top (runner.js old lines 197-208: callable = isTop ? agentTools : []),
// so a supplier's agent never received the read its bridge shared. The current runtime
// (runner.js buildToolTable) auto-delivers every action websiteToolRefusal allows when the
// network has no toolbox agents: a partner context gets the bridge-shared reads, a top context
// gets the page's local-only actions.
//
// This script constructs the real tool table buildToolTable produces for each supplier's front
// agent in a partner (desk-caller) context, using the site's OWN shipped runtime and the real
// bridge-actions.js registered through the real ActionRegistry. It also asserts the desk network
// declares no toolbox-style website_* entry in any agent's tools array, and that the desk's own
// top agent still receives its five local reads/actions.
//
//   node tools/w2_tool_table_check.mjs                 # uses ../deploy/public
//   node tools/w2_tool_table_check.mjs --pub <dir>     # any staged public root
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argPub = process.argv.includes("--pub") ? process.argv[process.argv.indexOf("--pub") + 1] : null;
const PUB = argPub ? path.resolve(argPub) : path.resolve(HERE, "..", "deploy", "public");
const DESK_ORIGIN = "http://127.0.0.1:9201";
const SUPPLIERS = [
  { site: "greenbank", network: "greenbank_supply" },
  { site: "southbay", network: "southbay_fresh" },
  { site: "eastport", network: "eastport_produce" },
];

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`); if (!cond) failures += 1; };
const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const url = (p) => pathToFileURL(p).href;

async function loadRuntime(site) {
  const rt = path.join(PUB, site, "runtime");
  const [{ AgentNetwork }, { buildToolTable }, { ActionRegistry }, { validate_network }] = await Promise.all([
    import(url(path.join(rt, "kernel.js"))),
    import(url(path.join(rt, "runner.js"))),
    import(url(path.join(rt, "actions.js"))),
    import(url(path.join(rt, "generated", "validation.gen.mjs"))),
  ]);
  return { AgentNetwork, buildToolTable, ActionRegistry, validate_network };
}

async function registerBridge(site, networkName, ActionRegistry) {
  const registry = new ActionRegistry();
  const scope = { base: DESK_ORIGIN, network: networkName };
  const mod = await import(url(path.join(PUB, site, "bridge", "bridge-actions.js")));
  await mod.registerActions({ register: (def) => registry.register(scope, def) });
  return { registry, scope };
}

async function registerLocal(site, networkName, origin, ActionRegistry) {
  const registry = new ActionRegistry();
  const scope = { base: origin, network: networkName };
  const mod = await import(url(path.join(PUB, site, "site-actions.js")));
  await mod.registerActions({ register: (def) => registry.register(scope, def) });
  return { registry, scope };
}

console.log(`W2 tool-table check against ${PUB}\n`);

// 1) Each supplier: its partner-context agent receives the bridge-shared read.
for (const { site, network: networkName } of SUPPLIERS) {
  const manifest = readJson(path.join(PUB, site, "agent-manifest.json"));
  const networkJson = readJson(path.join(PUB, site, `${networkName}.network.json`));
  const { AgentNetwork, buildToolTable, ActionRegistry, validate_network } = await loadRuntime(site);
  const network = new AgentNetwork(networkJson, networkName);

  const errors = validate_network(networkJson);
  ok(Array.isArray(errors) && errors.length === 0, `${site}: shipped runtime validator accepts the network (${JSON.stringify(errors)})`);

  const { registry } = await registerBridge(site, networkName, ActionRegistry);
  const catalog = registry.catalog({ base: DESK_ORIGIN, network: networkName });
  ok(catalog.length === 1 && catalog[0].name === "get_supplier_quote" && catalog[0].availability === "bridge",
    `${site}: bridge registry catalog has one bridge read get_supplier_quote (got ${catalog.map((a) => `${a.name}/${a.availability}`).join(", ")})`);

  const ctx = {
    isTop: false, // the supplier network runs as a partner on the desk visitor's page
    manifest,
    baseOrigin: DESK_ORIGIN,
    network,
    actions: registry,
    trace: { note() {} },
    mock: true,
  };
  const spec = network.getAgentSpec(networkName);
  const { toolByName } = await buildToolTable(ctx, spec, [], undefined);
  const names = [...toolByName.keys()].sort();
  const delivered = toolByName.get("website_get_supplier_quote");
  ok(Boolean(delivered) && delivered.kind === "website",
    `${site}: partner agent tool table contains website_get_supplier_quote (kind=${delivered?.kind || "missing"}); tools=[${names.join(", ")}]`);
  ok(manifest.actions.agentTools.includes("get_supplier_quote"),
    `${site}: manifest actions.agentTools lists get_supplier_quote (the publisher opt-in the runtime checks)`);
}

// 2) Desk network declares no toolbox-style website_* entry in any agent's tools array.
{
  const deskNetwork = readJson(path.join(PUB, "quote-desk", "quote_desk.network.json"));
  const declared = [];
  for (const agent of deskNetwork.tools || []) {
    const refs = (agent.tools || []).filter((r) => typeof r === "string" && r.startsWith("website_"));
    declared.push({ agent: agent.name, refs });
  }
  const bad = declared.filter((d) => d.refs.length);
  ok(bad.length === 0,
    `quote-desk: no agent declares a toolbox website_* in its tools array (${declared.map((d) => `${d.agent}=[${d.refs.join(",")}]`).join("; ")})`);

  const { validate_network } = await loadRuntime("quote-desk");
  const errors = validate_network(deskNetwork);
  ok(Array.isArray(errors) && errors.length === 0, `quote-desk: shipped runtime validator accepts the network (${JSON.stringify(errors)})`);
}

// 3) Desk top agent still receives its own local actions under the new runtime (no regression).
{
  const site = "quote-desk";
  const networkName = "quote_desk";
  const origin = "http://127.0.0.1:9201";
  const manifest = readJson(path.join(PUB, site, "agent-manifest.json"));
  const networkJson = readJson(path.join(PUB, site, `${networkName}.network.json`));
  const { AgentNetwork, buildToolTable, ActionRegistry } = await loadRuntime(site);
  const network = new AgentNetwork(networkJson, networkName);
  const { registry } = await registerLocal(site, networkName, origin, ActionRegistry);
  const ctx = {
    isTop: true,
    manifest,
    baseOrigin: origin,
    network,
    actions: registry,
    confirmWebsiteActions: async () => true, // irreversible lock_order confirmation stub
    trace: { note() {} },
    mock: true,
  };
  const spec = network.getAgentSpec(networkName);
  const { toolByName } = await buildToolTable(ctx, spec, [], undefined);
  const want = ["website_get_desk_state", "website_settle_quote", "website_get_evidence_age", "website_check_quote", "website_lock_order"];
  const missing = want.filter((n) => !toolByName.has(n));
  ok(missing.length === 0,
    `quote-desk: top front agent receives all five local website tools (missing=${missing.join(",") || "none"}; tools=[${[...toolByName.keys()].sort().join(", ")}])`);
}

console.log(`\n${failures === 0 ? "W2 TOOL TABLE CHECK OK" : `${failures} FAILURE(S)`}`);
process.exit(failures ? 1 : 0);
