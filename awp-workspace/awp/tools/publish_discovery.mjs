// Publish the domain manifests the open agent-discovery stack reads:
//   /.well-known/ai-catalog.json  and  /.well-known/ard.json  (Agentic Resource Discovery v1.0)
// Both names carry the same document: an ARD consumer fetches both and treats either as the
// domain's entries, so one file body is written twice.
//
//   node tools/publish_discovery.mjs            # from awp-workspace/awp
//
// Every entry URL is checked against the file it points at in deploy/public/<site> before it is
// written, so a consumer never follows an entry into a 404. Origins come from deploy/origins.json,
// the same file prepare_deploy rewrites the sites with.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AWP = path.resolve(HERE, "..");
const DEPLOY = path.join(AWP, "deploy");
const PUB = path.join(DEPLOY, "public");

const origins = JSON.parse(fs.readFileSync(path.join(DEPLOY, "origins.json"), "utf8"));
const host = (o) => new URL(o).host;

const DESK_ENTRIES = [
  {
    name: "network/quote-desk",
    path: "/agent-manifest.json",
    type: "application/json",
    displayName: "One Load Quote Desk — agent network",
    description:
      "One buyer's desk and three supplier agents on their own origins. Settles a produce quote against a published WFP price band, refuses a quote that leaves a cost line out, and locks the load at one landed price after the buyer confirms in the page.",
    capabilities: ["list_quotes", "settle_quote", "get_band", "verify_receipt", "get_almanac_head"],
    representativeQueries: [
      "which Philippine tomato quote can I lock today",
      "settle a supplier quote against a published retail price band",
      "how old is the price behind this quote",
    ],
  },
  {
    name: "rule/judge",
    path: "/judge.js",
    type: "text/javascript",
    displayName: "One Load verdict rule (judge.js)",
    description:
      "The settlement rule the desk and its agent both call: landed price against the band for the quote's month, four verdicts, a price-age tier, and the missing-cost-line refusal.",
    capabilities: ["settle_quote"],
    representativeQueries: [
      "apply this band rule to my own tomato quote",
      "what verdict would 1.45 unit plus 0.35 freight get",
    ],
  },
  {
    name: "data/quotes",
    path: "/data/quotes.js",
    type: "text/javascript",
    displayName: "The five supplier quotes on the board",
    description:
      "Q-114 to Q-118 as the pages read them: unit price, freight, cold chain, certificate, and which lines each quote leaves out.",
    capabilities: ["list_quotes"],
    representativeQueries: ["what five quotes are on the buyer's board", "which quote is missing the cold-chain line"],
  },
  {
    name: "component/receipt-format",
    path: "/component/README.md",
    type: "text/markdown",
    displayName: "Receipt and witness formats, and a 48-line verifier",
    description:
      "The part another team can take: the receipt format, the almanac witness format, and a zero-dependency verifier that prints one JSON object and exits 0 only if every check passed.",
    capabilities: ["verify_receipt"],
    representativeQueries: [
      "verify a One Load receipt offline without this domain",
      "reuse the receipt and witness formats in my own site",
    ],
  },
];

const SUPPLIER_ENTRIES = [
  {
    name: "agent/manifest",
    path: "/agent-manifest.json",
    type: "application/json",
    capabilities: ["get_supplier_quote"],
  },
  {
    name: "data/quote",
    path: "/data/quote.js",
    type: "text/javascript",
    capabilities: ["get_supplier_quote"],
  },
];

const SUPPLIER_COPY = {
  greenbank: {
    displayName: "GreenBank Supply — supplier agent",
    description:
      "Cordillera highland tomatoes, cold chain included, origin certificate attached. Answers a buyer's desk from the quote it publishes on its own address.",
    queries: [
      "what is your landed cost per kg for tomatoes this month",
      "is the cold-chain surcharge included in your unit price",
      "do you attach an origin certificate, and how many days until you can load",
    ],
  },
  southbay: {
    displayName: "SouthBay Fresh — supplier agent",
    description:
      "Coastal lowland tomatoes at the lowest unit price on the board. Answers from the quote it publishes on its own address, including the cost lines it does not carry.",
    queries: [
      "what is your unit price per kg for tomatoes this month",
      "why is there no cold-chain line on your quote",
      "can you attach an origin certificate",
    ],
  },
  eastport: {
    displayName: "EastPort Produce — supplier agent",
    description:
      "Port-side consolidated produce with a full cost stack. Answers from the quote it publishes on its own address.",
    queries: [
      "what is your landed cost per kg for tomatoes this month",
      "how much of your unit price is freight",
      "what is your cold-chain surcharge",
    ],
  },
};

// ---------------------------------------------------------------------------
// Capability documents the discovery scanners read, all built from the same
// origin map: an MCP Server Card, an Agent Skills index with real SKILL.md
// files, and an RFC 9727 API catalog linkset that points at them.
// ---------------------------------------------------------------------------

const SKILLS = {
  "quote-desk": [
    {
      slug: "buy-a-load",
      description:
        "Buy a produce load on the One Load desk: settle the five supplier quotes against the published band, read the age of the price behind it, lock the landed price with the buyer, and keep the receipt.",
      body: [
        "Five tomato quotes from three suppliers on three other origins sit on one board. Every quote is judged on one number, the landed price per kg, against a published band for the quote's month.",
        "",
        "## Read the board",
        "",
        "- In the page: open the desk and read the five cards.",
        "- From an agent in the page: `get_desk_state()` returns `{quotes, order, summary, bands, baseline, version}`.",
        "- Without a browser: `data/quotes.js` and `data/bands.js` on this origin carry the same numbers.",
        "",
        "## Settle a quote",
        "",
        '`settle_quote({quoteId: "Q-114"})` returns `{ok, receipt: {receiptId, verdict, landed, ...}, version}`.',
        "",
        "- `PASS`: the landed price is inside the band for the quote's month.",
        "- `FAIL`: the landed price is outside it.",
        "- `INCOMPLETE`: the quote leaves a cost line out, and the receipt names the line. An incomplete landed price is never topped up from a guess.",
        "",
        "The receipt also carries the distance to the nearest band edge and every source the verdict used.",
        "",
        "## Read the age of the price",
        "",
        '`get_evidence_age({quoteDate: "2026-11-22"})` returns `{band, evidence: {ageDays, tier}, sentence, boardQuoteDate}`. Tiers run fresh, aging, stale, expired, and the band widens as the evidence ages.',
        "",
        "## Price-check a quote that is not on the board",
        "",
        '`check_quote({unitPrice: 1.45, freight: 0.35, certificate: true})` applies the same rule to any quote: the verdict and the band, no receipt, nothing recorded.',
        "",
        "## Lock",
        "",
        "Locking is the one step a person does: press `Lock Q-114 - irreversible` on the card and confirm in the page dialog. The desk answers with `Bought: O-001 - locked purchase intent - 1.95 USD/kg` and the receipt id.",
        "",
        "## Take the rule with you",
        "",
        "- `judge.js` on this origin is the rule itself.",
        "- `component/README.md` is the receipt format, the witness format and a zero-dependency verifier.",
        "- `mcp/oneload-mcp.mjs` in the repository serves the same five reads over stdio.",
      ].join("\n"),
    },
  ],
  greenbank: [
    {
      slug: "answer-a-buyer",
      description:
        "Answer a buyer from this supplier's published quote: the lines it states, the lines it does not carry, and the date the price was taken.",
      body: [
        "This origin publishes one tomato quote. `data/quote.js` and `agent-manifest.json` on this origin carry it.",
        "",
        "## Answer",
        "",
        "1. Read the quote: on the page, or `get_supplier_quote()` from an agent in the page.",
        "2. Answer with the lines the quote states: unit price per kg, freight, cold-chain surcharge, origin certificate, and the load window in days.",
        "3. Name the lines the quote does not carry. A cost line the quote leaves out stays out of the landed price, and the buyer's desk answers INCOMPLETE rather than filling the gap.",
        "4. Quote the date. The desk prices against a band for the quote's month, so the same numbers price differently in a later month.",
      ].join("\n"),
    },
  ],
  southbay: [
    {
      slug: "answer-a-buyer",
      description:
        "Answer a buyer from this supplier's published quote: the lines it states, the lines it does not carry, and the date the price was taken.",
      body: [
        "This origin publishes one tomato quote. `data/quote.js` and `agent-manifest.json` on this origin carry it.",
        "",
        "## Answer",
        "",
        "1. Read the quote: on the page, or `get_supplier_quote()` from an agent in the page.",
        "2. Answer with the lines the quote states: unit price per kg, freight, cold-chain surcharge, origin certificate, and the load window in days.",
        "3. Name the lines the quote does not carry. A cost line the quote leaves out stays out of the landed price, and the buyer's desk answers INCOMPLETE rather than filling the gap.",
        "4. Quote the date. The desk prices against a band for the quote's month, so the same numbers price differently in a later month.",
      ].join("\n"),
    },
  ],
  eastport: [
    {
      slug: "answer-a-buyer",
      description:
        "Answer a buyer from this supplier's published quote: the lines it states, the lines it does not carry, and the date the price was taken.",
      body: [
        "This origin publishes one tomato quote. `data/quote.js` and `agent-manifest.json` on this origin carry it.",
        "",
        "## Answer",
        "",
        "1. Read the quote: on the page, or `get_supplier_quote()` from an agent in the page.",
        "2. Answer with the lines the quote states: unit price per kg, freight, cold-chain surcharge, origin certificate, and the load window in days.",
        "3. Name the lines the quote does not carry. A cost line the quote leaves out stays out of the landed price, and the buyer's desk answers INCOMPLETE rather than filling the gap.",
        "4. Quote the date. The desk prices against a band for the quote's month, so the same numbers price differently in a later month.",
      ].join("\n"),
    },
  ],
};

const MCP_CARD_TITLES = {
  "quote-desk": ["One Load Quote Desk", "The buyer's desk as five read tools: board, settle, band, receipt, almanac head."],
  greenbank: ["GreenBank Supply agent", "This supplier's published tomato quote, answered from its own origin."],
  southbay: ["SouthBay Fresh agent", "This supplier's published tomato quote, answered from its own origin."],
  eastport: ["EastPort Produce agent", "This supplier's published tomato quote, answered from its own origin."],
};

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", "utf8");
}

// SEP-2127 server card. The scanner looks for it at /.well-known/mcp/server-card.json.
// The server the card names is the stdio one in the repository, so no remote endpoint is
// claimed: the card carries identity, the repository and the site, and nothing it cannot back.
function serverCard(site, origin) {
  const hostLabels = host(origin).split(".").reverse().join(".");
  const [title, description] = MCP_CARD_TITLES[site];
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
    name: `${hostLabels}/${site}`,
    version: "1.0.0",
    title,
    description,
    websiteUrl: origin + "/",
    repository: "https://github.com/guyuezheng33-ai/oneload",
  };
}

// Agent Skills discovery: an index whose every entry points at a SKILL.md this site actually
// serves, with the sha256 of the bytes served.
function agentSkills(site, origin, root) {
  const skills = [];
  for (const s of SKILLS[site]) {
    const dir = path.join(root, ".well-known", "agent-skills", s.slug);
    const file = path.join(dir, "SKILL.md");
    const front = ["---", `name: ${s.slug}`, `description: ${s.description}`, "---", ""].join("\n");
    const text = front + s.body + "\n";
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, text, "utf8");
    const digest = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    skills.push({
      name: s.slug,
      type: "skill-md",
      description: s.description,
      url: `${origin}/.well-known/agent-skills/${s.slug}/SKILL.md`,
      digest: `sha256:${digest}`,
    });
  }
  writeJson(path.join(root, ".well-known", "agent-skills", "index.json"), {
    $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
    skills,
  });
  return skills.length;
}

// RFC 9727 API catalog: a linkset of what this origin serves, each relation listed only when the
// file behind it exists in this site's public tree.
function apiCatalog(origin, root) {
  const has = (p) => fs.existsSync(path.join(root, p.replace(/^\//, "")));
  const link = (p, type) => (has(p) ? [{ href: origin + p, type }] : []);
  const group = {
    anchor: origin + "/",
    "service-desc": [
      ...link("/agent-manifest.json", "application/json"),
      ...link("/.well-known/ard.json", "application/json"),
      ...link("/.well-known/mcp/server-card.json", "application/json"),
    ],
    "service-doc": [
      ...link("/llms.txt", "text/plain"),
      ...link("/architecture.html", "text/html"),
      ...link("/component/README.md", "text/markdown"),
      ...link("/.well-known/agent-skills/index.json", "application/json"),
    ],
    "service-meta": [...link("/agent-mcp.json", "application/json"), ...link("/agent-manifest.json", "application/json")],
    item: [
      ...link("/data/quotes.js", "text/javascript"),
      ...link("/data/quote.js", "text/javascript"),
      ...link("/data/bands.js", "text/javascript"),
      ...link("/judge.js", "text/javascript"),
    ],
  };
  for (const k of Object.keys(group)) {
    if (Array.isArray(group[k]) && group[k].length === 0) delete group[k];
  }
  return { linkset: [group] };
}

let written = 0;
for (const site of ["quote-desk", "greenbank", "southbay", "eastport"]) {
  const key = { "quote-desk": "desk", greenbank: "greenbank", southbay: "southbay", eastport: "eastport" }[site];
  const origin = origins[key];
  if (!origin) throw new Error(`no origin for ${site} in deploy/origins.json`);
  const root = path.join(PUB, site);
  const urn = (name) => `urn:air:${new URL(origin).host}:${name}`;

  let entries;
  if (site === "quote-desk") {
    entries = DESK_ENTRIES.map((e) => ({
      identifier: urn(e.name),
      displayName: e.displayName,
      type: e.type,
      url: origin + e.path,
      description: e.description,
      capabilities: e.capabilities,
      representativeQueries: e.representativeQueries,
    }));
  } else {
    const copy = SUPPLIER_COPY[site];
    const names = ["agent", "data/quote"];
    entries = SUPPLIER_ENTRIES.map((e, i) => ({
      identifier: urn(names[i]),
      displayName: i === 0 ? copy.displayName : `${copy.displayName.split(" — ")[0]} — published quote read`,
      type: e.type,
      url: origin + e.path,
      description: copy.description,
      capabilities: e.capabilities,
      representativeQueries: i === 0 ? copy.queries : copy.queries.slice(0, 2),
    }));
  }

  // no entry may point at a file this site does not serve
  for (const e of entries) {
    const rel = new URL(e.url).pathname.replace(/^\//, "");
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) throw new Error(`${site}: entry ${e.identifier} points at missing ${rel}`);
  }

  const doc = { specVersion: "1.0", host: host(origin), entries };
  const dir = path.join(root, ".well-known");
  fs.mkdirSync(dir, { recursive: true });
  for (const name of ["ai-catalog.json", "ard.json"]) {
    fs.writeFileSync(path.join(dir, name), JSON.stringify(doc, null, 2) + "\n", "utf8");
    written++;
  }
  console.log(`${site.padEnd(10)} ${entries.length} entries -> .well-known/{ai-catalog,ard}.json`);

  // capability documents, written after the ARD files the catalog links to
  writeJson(path.join(dir, "mcp", "server-card.json"), serverCard(site, origin));
  const skillCount = agentSkills(site, origin, root);
  writeJson(path.join(dir, "api-catalog"), apiCatalog(origin, root));
  written += 3 + skillCount;
  console.log(`${site.padEnd(10)} mcp card + ${skillCount} skill(s) + api-catalog`);
}
console.log(`${written} files written`);
