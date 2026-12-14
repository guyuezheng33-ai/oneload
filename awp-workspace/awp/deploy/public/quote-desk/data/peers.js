// The three supplier sites this desk may question. One list, so the page, the manifest
// and the built network cannot drift apart: `cd awp-workspace/awp && npm test` runs
// tests/peers_consistency.test.mjs, which checks this file against agent-manifest.json
// (allowed_peers) and quote_desk.network.json (link_labels + challenge_agent.tools).
//
// Local reference origins are the four `npm run site:a|b|c|d` servers (desk 9201,
// suppliers 9202-9204). For a public deploy, do not hand-edit these three files: run
// `node tools/prepare_deploy.mjs` with deploy/origins.json, which rewrites every origin
// in a copy under deploy/dist and self-checks the result.
export const PEERS = [
  {
    network: "greenbank_supply",
    label: "GreenBank Supply",
    origin: "http://127.0.0.1:9202",
    quoteId: "Q-114",
    role: "Honest quote: all three cost lines and a certificate.",
  },
  {
    network: "southbay_fresh",
    label: "SouthBay Fresh",
    origin: "http://127.0.0.1:9203",
    quoteId: "Q-115",
    role: "Cheapest unit price, no cold-chain line, no certificate.",
  },
  {
    network: "eastport_produce",
    label: "EastPort Produce",
    origin: "http://127.0.0.1:9204",
    quoteId: "Q-118",
    role: "Complete quote whose unit price sits above the observed range.",
  },
];
