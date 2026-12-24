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
}
console.log(`${written} files written`);
