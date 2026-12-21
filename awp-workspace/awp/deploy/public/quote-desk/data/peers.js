// The three supplier sites this desk may question. One list, so the page, the manifest
// and the built network cannot drift apart: `cd awp-workspace/awp && npm test` runs
// tests/peers_consistency.test.mjs, which checks this file against agent-manifest.json
// (allowed_peers) and quote_desk.network.json (link_labels + challenge_agent.tools).
//
// Local reference origins are the four `npm run site:a|b|c|d` servers (desk 9201,
// suppliers 9202-9204). For a public deploy, do not hand-edit these three files: run
// `node tools/prepare_deploy.mjs` with deploy/origins.json, which rewrites every origin
// in a copy under deploy/dist and self-checks the result.
//
// quoteId is the supplier's lead quote; quoteIds is every quote it has on this desk's board.
// tools/supplier_consistency.mjs checks both against data/quotes.js and against what each
// supplier publishes on its own origin.
export const PEERS = [
  {
    network: "greenbank_supply",
    label: "GreenBank Supply",
    origin: "http://127.0.0.1:9202",
    quoteId: "Q-114",
    quoteIds: ["Q-114"],
    role: "Q-114: all three cost lines and a certificate.",
  },
  {
    network: "southbay_fresh",
    label: "SouthBay Fresh",
    origin: "http://127.0.0.1:9203",
    quoteId: "Q-115",
    quoteIds: ["Q-115", "Q-117"],
    role: "Q-115: cheapest unit price, no cold-chain line, no certificate. Q-117: every line itemised.",
  },
  {
    network: "eastport_produce",
    label: "EastPort Produce",
    origin: "http://127.0.0.1:9204",
    quoteId: "Q-116",
    quoteIds: ["Q-116", "Q-118"],
    role: "Q-116: the highest unit price on the board. Q-118: every line itemised.",
  },
];
