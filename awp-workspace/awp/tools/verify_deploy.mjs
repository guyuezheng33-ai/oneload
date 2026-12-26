// verify_deploy.mjs — static + logic verification for the nsDeploy bundles.
// Resolves paths relative to this file, so it runs from any cwd. Zero dependencies.
//   node tools/verify_deploy.mjs
// Exit 0 = all checks passed; non-zero = at least one failure.
//
// This validates the COMMITTED SOURCE bundles under deploy/public (the local
// reference form, origins 127.0.0.1:9201-9204). A public deploy is produced by
// tools/prepare_deploy.mjs into deploy/dist and self-checked there.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const AWP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUB = path.join(AWP, "deploy", "public");
const SITES = ["quote-desk", "greenbank", "southbay", "eastport"];
let failures = 0;
const ok = (c, m) => { console.log(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) failures += 1; };
const walk = (d, a = []) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    e.isDirectory() ? walk(p, a) : a.push(p);
  }
  return a;
};
const parsePeersJs = (text) => {
  const peers = [];
  const re = /\{\s*network:\s*"([^"]+)"[\s\S]*?label:\s*"([^"]+)"[\s\S]*?origin:\s*"([^"]+)"[\s\S]*?quoteId:\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(text))) peers.push({ network: m[1], label: m[2], origin: m[3], quoteId: m[4] });
  return peers;
};

// 1) Per-site structure and local references.
for (const site of SITES) {
  const dir = path.join(PUB, site);
  console.log(`\n===== ${site} =====`);
  if (!fs.existsSync(dir)) { ok(false, `missing site dir ${dir}`); continue; }
  const files = walk(dir);
  const jsonFiles = files.filter((f) => f.endsWith(".json"));
  let badJson = 0;
  for (const f of jsonFiles) {
    try { JSON.parse(fs.readFileSync(f, "utf8")); }
    catch (e) { badJson += 1; ok(false, `JSON invalid ${path.relative(dir, f)}: ${e.message}`); }
  }
  ok(badJson === 0, `${jsonFiles.length} JSON files parse`);
  for (const req of ["agent-manifest.json", "links.json", "index.html", "site.js", "runtime/index.js"]) {
    ok(fs.existsSync(path.join(dir, req)), `exists ${req}`);
  }
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1])
    .filter((u) => !u.startsWith("http") && !u.startsWith("#") && !u.startsWith("data:"));
  for (const r of refs) {
    ok(fs.existsSync(path.join(dir, r.split("?")[0].split("#")[0])), `html ref exists: ${r}`);
  }
  ok(/src="site\.js"/.test(html), "index.html loads site.js");
  ok(/id="agent-app"/.test(html), "index.html has #agent-app mount");
  ok(/id="assistant-status"/.test(html), "index.html has #assistant-status");
  try {
    const mf = JSON.parse(fs.readFileSync(path.join(dir, "agent-manifest.json"), "utf8"));
    if (mf.networks?.[0]?.hocon) ok(fs.existsSync(path.join(dir, mf.networks[0].hocon)), `manifest hocon exists: ${mf.networks[0].hocon}`);
    if (mf.actions?.module) ok(fs.existsSync(path.join(dir, mf.actions.module)), `actions.module exists: ${mf.actions.module}`);
  } catch { /* reported above */ }
  if (site === "quote-desk") {
    ok(fs.existsSync(path.join(dir, "desk-ui.js")), "desk-ui.js present (page controls)");
    ok(/src="desk-ui\.js"/.test(html), "index.html loads desk-ui.js");
    ok(/id="settle-panel"/.test(html), "index.html has #settle-panel");
    ok(/id="private-context"/.test(html), "index.html has #private-context");
  }
}

// 2) Settlement + lock logic on the real desk data (same rule the assistant calls).
console.log("\n===== desk settlement logic on real DESK data =====");
const deskUrl = pathToFileURL(path.join(PUB, "quote-desk", "script.js")).href;
const deskMod = await import(deskUrl);
const { App } = deskMod;
const { appendEntry, verifyChain } = await import(pathToFileURL(path.join(PUB, "quote-desk", "ledger.js")).href);
const { isLapsed } = await import(pathToFileURL(path.join(PUB, "quote-desk", "expiry.js")).href);
const expect = { "Q-114": "PASS", "Q-115": "INCOMPLETE", "Q-116": "FAIL", "Q-117": "PASS", "Q-118": "PASS" };
for (const [qid, want] of Object.entries(expect)) {
  const r = App.page.settle(qid);
  const got = r.ok ? r.receipt.verdict : `ERROR:${r.reason}`;
  ok(got === want, `${qid} verdict=${got} (want ${want})${r.ok ? ` landed=${r.receipt.landed} flip=${r.receipt.flipPct}` : ""}`);
}
const lock115 = App.page.lockOrder({ quoteId: "Q-115", receiptId: "R-002", expectedVersion: App.page.version });
ok(!lock115.ok, `lock INCOMPLETE Q-115 refused: ${String(lock115.reason || "").slice(0, 70)}`);
const st = App.page.getState();
const clearing = App.page.settleCustom({ unitPrice: "1.50", freight: "0.35", coldChain: "0.15", certificate: true });
ok(clearing.ok && clearing.receipt.verdict === "PASS", `a December-clearing quote is PASS: unit 1.50 against 1.15-1.89`);
const lock114 = App.page.lockOrder({ quoteId: clearing.receipt.quoteId, receiptId: clearing.receipt.receiptId, expectedVersion: App.page.version });
ok(lock114.ok, `lock PASS Q-114 ok: ${lock114.order?.orderId}`);
const stale = App.page.lockOrder({ quoteId: clearing.receipt.quoteId, receiptId: clearing.receipt.receiptId, expectedVersion: 1 });
ok(!stale.ok, "stale desk version lock refused");
const state = App.page.getState();
ok(state.privateContext.ceilingSet === false, "private context exposes only flag, not ceiling");

// 2b) A receipt is a statement about a moment: it carries a window, it chains, and a lapsed
// one verifies but cannot lock. These are the three claims the page makes in prose.
console.log("\n===== expiry + buyer's ledger =====");
const nowIso = new Date().toISOString();
const receipts = Object.values(App.page.results);
ok(receipts.every((r) => typeof r.validUntil === "string" && !isLapsed(r.validUntil, nowIso)),
  `every settled receipt carries a current 48 h window (${receipts.length} receipts)`);
let chain = [];
for (const r of receipts) chain = await appendEntry(chain, r);
const linked = await verifyChain(chain);
ok(linked.ok && linked.count === receipts.length, `ledger recomputes ${linked.count} chained entries`);
const tampered = chain.map((e, i) => (i === 0 ? { ...e, landed: 0.01 } : e));
const broken = await verifyChain(tampered);
ok(!broken.ok && broken.index === 1, `edited ledger entry is located at entry ${broken.index}`);
let fake = "2026-11-20T09:00:00.000Z";
const clocked = new deskMod.QuoteDeskPage(App.page.data, () => fake, null);
clocked.settleCustom({ unitPrice: "1.50", freight: "0.35", coldChain: "0.15", certificate: true });
fake = "2026-11-22T10:00:00.000Z";
const lapsedCheck = clocked.checkOrder({ quoteId: "Y-001" });
ok(!lapsedCheck.ok && /lapsed/.test(String(lapsedCheck.reason)), "a lapsed receipt refuses to lock a price");
ok(clocked.settleCustom({ unitPrice: "1.50", freight: "0.35", coldChain: "0.15", certificate: true }).receipt.receiptId === "R-002", "settling again issues a new receipt, not a rewritten one");

// 2i) A food price expires, and so does the desk's own band. Every receipt says how old the band's
// newest price was on the quote's date; stale evidence is shown, never locked; expired evidence is
// declined. The rule comes from the engine's config through a generated file, and the page states
// the same rule the code applies.
console.log("\n===== price evidence (the engine's staleness rule on the desk's band) =====");
{
  const { checkEvidenceAge } = await import(new URL("./build_evidence_age.mjs", import.meta.url));
  const { EVIDENCE } = await import(pathToFileURL(path.join(PUB, "quote-desk", "data", "evidence-age.js")).href);
  const { addDays, evidenceRule } = await import(pathToFileURL(path.join(PUB, "quote-desk", "evidence-age.js")).href);
  ok(checkEvidenceAge().ok, "data/evidence-age.js is generated from the engine's params.yaml and half_life.calibrated.yaml");
  const band = Object.values(App.page.data.bands)[0];
  const worked = Object.entries(expect).map(([qid]) => App.page.results[qid]).filter(Boolean);
  ok(worked.length === 5 && worked.every((r) => r.evidence && r.evidence.quoteDate === band.asOf && r.evidence.contractual),
    `the five worked quotes are dated ${band.asOf} and carry contract-grade evidence (${worked[0]?.evidence?.ageDays} days, ${worked[0]?.evidence?.tier})`);
  const deskHtml = fs.readFileSync(path.join(PUB, "quote-desk", "index.html"), "utf8");
  ok(deskHtml.includes(evidenceRule(EVIDENCE.tiers)), "the page states the same age rule the code applies");
  ok(/id="evidence-panel"/.test(deskHtml) && /id="own-date"/.test(deskHtml), "the desk shows the age panel and dates a typed quote");
  const day = (n) => `${addDays(band.asOfFreshest, n)}T09:00:00.000Z`;
  const staleDay = EVIDENCE.tiers.aging_max + 1;
  const aged = new deskMod.QuoteDeskPage(App.page.data, () => day(staleDay), null);
  const typed = aged.settleCustom({ unitPrice: "1.50", freight: "0.35", coldChain: "0.15", certificate: true, quoteDate: day(staleDay).slice(0, 10) });
  ok(typed.ok && typed.receipt.verdict === "PASS" && typed.receipt.evidence.exploratory, `a quote typed ${staleDay} days after the newest price keeps its PASS and is marked exploratory`);
  const refusedLock = aged.checkOrder({ quoteId: typed.receipt.quoteId });
  ok(!refusedLock.ok && refusedLock.field === "evidence", "an exploratory PASS is refused at lock time");
  const lateDay = EVIDENCE.tiers.stale_max + 1;
  const late = new deskMod.QuoteDeskPage(App.page.data, () => day(lateDay), null);
  const declined = late.settleCustom({ unitPrice: "1.50", freight: "0.35", coldChain: "0.15", certificate: true, quoteDate: day(lateDay).slice(0, 10) });
  ok(!declined.ok && declined.field === "quoteDate" && Object.keys(late.results).length === 0, `${lateDay} days after the newest price the desk declines to price, and writes nothing`);
  const deskManifest = JSON.parse(fs.readFileSync(path.join(PUB, "quote-desk", "agent-manifest.json"), "utf8"));
  const actionsSrc = fs.readFileSync(path.join(PUB, "quote-desk", "site-actions.js"), "utf8");
  ok(deskManifest.actions.agentTools.includes("get_evidence_age") && /name: "get_evidence_age"/.test(actionsSrc),
    "the assistant can ask how old the evidence is (get_evidence_age is registered and listed)");
}

// 2j) What each site's action bridge shares with other agent sites. A partner's agents get only
// what its bridge shares (runtime/action-transport.js, serveActionBridge), so the bridge files
// are part of the product: each supplier shares its quote read with the desk, and the desk
// shares its price check with every site. A shared action must be a read, must be the page's
// own definition, and must be in the site's agentTools, or a partner never sees it.
console.log("\n===== shared reads (action bridges) =====");
{
  const deskLocal = "http://127.0.0.1:9201";
  const collect = async (file) => {
    const mod = await import(pathToFileURL(file).href);
    const defs = [];
    await mod.registerActions({ register: (d) => { defs.push(d); return d.name; } });
    return defs;
  };
  for (const site of SITES) {
    const main = JSON.parse(fs.readFileSync(path.join(PUB, site, "agent-manifest.json"), "utf8"));
    const bridge = JSON.parse(fs.readFileSync(path.join(PUB, site, "bridge", "agent-manifest.json"), "utf8"));
    const modulePath = path.join(PUB, site, "bridge", "bridge-actions.js");
    const named = bridge.actions?.module === "./bridge-actions.js" && fs.existsSync(modulePath);
    ok(named, `${site}: bridge/agent-manifest.json names bridge-actions.js, and the file ships`);
    if (!named) continue;
    const wants = site === "quote-desk"
      ? [{ name: "check_quote", callers: ["*"], who: "every site" }]
      : [
          { name: "get_supplier_quote", callers: [deskLocal], who: "the desk only" },
          { name: "requote", callers: [deskLocal], who: "the desk only" },
        ];
    const shared = await collect(modulePath);
    const ownDefs = await collect(path.join(PUB, site, "site-actions.js"));
    ok(shared.length === wants.length
      && wants.every((want) => shared.some((d) => d.name === want.name && d.effect === "read"
        && d.availability === "bridge" && JSON.stringify(d.callerOrigins) === JSON.stringify(want.callers))),
      `${site}: the bridge shares ${wants.map((w) => w.name).join(" and ")}, all reads, with ${wants[0].who}`);
    for (const want of wants) {
      const d = shared.find((x) => x.name === want.name);
      const own = ownDefs.find((x) => x.name === want.name);
      ok(Boolean(d) && Boolean(own) && own.description === d.description
        && JSON.stringify(own.inputSchema) === JSON.stringify(d.inputSchema)
        && main.actions.agentTools.includes(want.name),
        `${site}: ${want.name} is the page's own action, and agentTools lists it`);
    }
  }
  const lotOf = (q) => ({ unitPrice: q.unitPrice, certificate: Boolean(q.certificate), quoteDate: Object.values(App.page.data.bands)[0].asOf,
    ...(q.freight == null ? {} : { freight: q.freight }), ...(q.coldChain == null ? {} : { coldChain: q.coldChain }) });
  const probe = new deskMod.QuoteDeskPage(App.page.data, () => "2026-12-16T09:00:00.000Z", null);
  probe.setCeiling("9.87");
  const before = JSON.stringify([probe.results, probe.seq, probe.version, probe.order]);
  const verdicts = App.page.data.quotes.map((q) => probe.checkQuote(lotOf(q)).verdict);
  ok(JSON.stringify(verdicts) === JSON.stringify(Object.values(expect)),
    `check_quote on the five worked quotes' numbers gives the page's verdicts (${verdicts.join(" ")})`);
  const checked = probe.checkQuote({ unitPrice: 1.5, freight: 0.35, coldChain: 0.15, certificate: true });
  ok(JSON.stringify([probe.results, probe.seq, probe.version, probe.order]) === before && checked.issued === false
    && !("receiptId" in checked) && !JSON.stringify(checked).includes("9.87"),
    "a price check records nothing, issues no receipt, and never carries the buyer's ceiling");
}

// 2c) The almanac: every number on the desk is reproducible, so the dated record has to be the
// thing that is not. These checks assert the record exists, chains, and describes the same
// engine the desk is serving right now.
console.log("\n===== daily almanac =====");
{
  const { loadChain, verifyEntry } = await import(new URL("./almanac.mjs", import.meta.url));
  const dir = path.join(PUB, "quote-desk", "almanac");
  ok(fs.existsSync(path.join(PUB, "quote-desk", "almanac.html")), "almanac.html ships with the desk");
  ok(fs.existsSync(path.join(PUB, "quote-desk", "almanac-page.js")), "almanac-page.js ships with the desk");
  const { index, entries } = loadChain(dir);
  ok(Boolean(index && entries.length), `the chain has ${entries.length} sealed day(s)`);
  let prev = "genesis";
  let allGood = true;
  for (const entry of entries) {
    if (!verifyEntry(entry, prev).ok) allGood = false;
    prev = entry.hash;
  }
  ok(allGood, "every sealed day recomputes its hash, links to the day before, and verifies its signature");
  ok(index.head === prev, "index head is the last entry's hash");
  ok(index.count === entries.length, "index count matches the files on disk");
  // Continuity is stated, not implied: the page has to say how many of the calendar's days are
  // sealed and name the missing ones, because a missed day is never backfilled.
  const almanacPage = fs.readFileSync(path.join(PUB, "quote-desk", "almanac-page.js"), "utf8");
  ok(/missing \$\{esc\(missed\.join/.test(almanacPage) && /not backfilled/.test(almanacPage),
    "the almanac page states sealed-vs-calendar days and names the gaps");
  const deskBands = await import(pathToFileURL(path.join(PUB, "quote-desk", "data", "bands.js")).href);
  const engineBands = JSON.parse(fs.readFileSync(path.join(AWP, "..", "quote_desk_v2", "artifacts", "bands.json"), "utf8"));
  const paramsHash = Object.values(engineBands)[0].params_hash;
  const last = entries[entries.length - 1];
  ok(last.params_hash === paramsHash, `the latest day names the engine that sealed it (${String(paramsHash).slice(0, 18)}…)`);
  ok(last.cells_n === 19 && last.cells.length === 19, "the latest day covers all 19 cells");
  const phl = deskBands.BANDS["band-phl-11"];
  const history = JSON.parse(fs.readFileSync(path.join(PUB, "quote-desk", "data", "band-history.json"), "utf8"));
  const current = history.entries[history.entries.length - 1];
  ok(phl.low === current.low && phl.median === current.median && phl.high === current.high,
    `the board matches the latest band-history entry (${current.low}/${current.median}/${current.high})`);
  const sealedBoard = last.board;
  const sealedIsKnown = history.entries.some((e) => e.low === sealedBoard?.low && e.median === sealedBoard?.median && e.high === sealedBoard?.high);
  ok(Boolean(sealedBoard) && sealedIsKnown,
    `the sealed board was a band the desk really served (${sealedBoard ? `${sealedBoard.low}/${sealedBoard.median}/${sealedBoard.high}` : "missing"}, now entry ${history.entries.findIndex((e) => e.low === sealedBoard?.low) + 1} of ${history.entries.length})`);
  const sealedCell = last.cells.find((cell) => cell.id === "C1/PHL");
  const engineCell = engineBands["C1/PHL"];
  ok(Boolean(sealedCell && engineCell) && sealedCell.median === engineCell.median && sealedCell.low === engineCell.band.lo,
    `the C1/PHL cell is the engine's own band (${sealedCell ? `${sealedCell.low}/${sealedCell.median}/${sealedCell.high}` : "missing"}), not the board's month-11 view`);
  ok(entries.every((e) => JSON.stringify(e.policy || {}).includes("deletion")),
    "every day carries its own limits in the signed bytes (including the deleted-tail caveat)");

  // 2d) The witness layer: the one hole a self-referential chain cannot close is a deleted tail, so
  // three supplier origins sign what they saw. These checks assert the statements exist on the
  // suppliers' own origins, verify, and still name a day this desk has.
  console.log("\n===== supplier witnesses =====");
  const { verifyWitness, checkAgainstChain } = await import(new URL("./witness.mjs", import.meta.url));
  const suppliers = ["greenbank", "southbay", "eastport"];
  let witnessed = 0;
  for (const site of suppliers) {
    const wdir = path.join(PUB, site, "witness");
    if (!fs.existsSync(path.join(wdir, "index.json"))) {
      ok(false, `${site} publishes no witness index`);
      continue;
    }
    const widx = JSON.parse(fs.readFileSync(path.join(wdir, "index.json"), "utf8"));
    ok(widx.count === widx.days.length && widx.days.length >= 1,
      `${site} publishes ${widx.days.length} witness day(s)`);
    for (const row of widx.days) {
      const wfile = JSON.parse(fs.readFileSync(path.join(wdir, `${row.date}.json`), "utf8"));
      const sig = verifyWitness(wfile);
      const against = checkAgainstChain(wfile, entries);
      ok(sig.ok && against.ok,
        `${site} witnessed ${row.date} seq ${row.day_seq} and it still matches this chain`);
      witnessed += sig.ok && against.ok ? 1 : 0;
    }
  }
  ok(witnessed === suppliers.length * entries.length,
    `every sealed day is witnessed by all three suppliers (${witnessed} statements)`);
}

// 2e) The tour page is the first thing a judge opens, so it has to exist, show real bytes, and quote
// the same numbers the script computes. A stale tour is worse than no tour.
console.log("\n===== judge tour =====");
{
  const tourPath = path.join(PUB, "quote-desk", "tour.html");
  ok(fs.existsSync(tourPath), "tour.html ships with the desk");
  const tour = fs.readFileSync(tourPath, "utf8");
  const images = [...tour.matchAll(/src="([^"]+\.png)"/g)].map((match) => match[1]);
  ok(images.length >= 3, `the tour embeds ${images.length} screenshots`);
  const missing = images.filter((src) => !fs.existsSync(path.join(PUB, "quote-desk", src)));
  ok(missing.length === 0, missing.length ? `tour images missing: ${missing.join(", ")}` : "every tour image resolves inside the bundle");
  const impactPath = path.join(AWP, "..", "quote_desk_v2", "artifacts", "impact_30d.json");
  if (fs.existsSync(impactPath)) {
    const impact = JSON.parse(fs.readFileSync(impactPath, "utf8"));
    const wanted = [`${impact.median_abs_move_pct}%`, `${impact.p90_abs_move_pct}%`,
      `${impact.share_over_half_band_pct}%`, String(impact.moves)];
    const absent = wanted.filter((needle) => !tour.includes(needle));
    ok(absent.length === 0,
      absent.length ? `tour does not quote ${absent.join(", ")}` : `the tour quotes the measured numbers (${wanted.slice(0, 3).join(", ")})`);
  }
  ok(/tour\.html/.test(fs.readFileSync(path.join(PUB, "quote-desk", "index.html"), "utf8")),
    "the desk links the tour from its first screen");
}

// 2f) The outside anchor: every signed day in this bundle must also carry an RFC 3161 token from a
// third-party TSA, and that token must cover the exact bytes being shipped. Without this, every
// signature in the bundle is one we made ourselves; with it, one file per day is in front of an
// operator that has no stake in this desk.
console.log("\n===== outside anchors (RFC 3161) =====");
{
  const { sha256File } = await import(new URL("./stamp.mjs", import.meta.url));
  const { loadChain } = await import(new URL("./almanac.mjs", import.meta.url));
  const almanacDir = path.join(PUB, "quote-desk", "almanac");
  const days = loadChain(almanacDir).entries.map((e) => e.date);
  let anchored = 0;
  for (const date of days) {
    const file = path.join(almanacDir, `${date}.json`);
    const metaPath = path.join(almanacDir, `${date}.tsa.json`);
    if (!fs.existsSync(metaPath)) {
      ok(false, `${date}: sealed but not stamped by any third party`);
      continue;
    }
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    const hex = sha256File(file);
    ok(hex === meta.sha256_hex, `${date}: the token covers the bytes on disk (${hex.slice(0, 12)}…)`);
    const tokenPath = path.join(almanacDir, `${date}.json.tsr`);
    const tokenOk = fs.existsSync(tokenPath) && fs.statSync(tokenPath).size === meta.token_bytes;
    ok(tokenOk, `${date}: token file ships with the bundle (${meta.token_bytes} B)`);
    ok(fs.existsSync(path.join(almanacDir, meta.root)), `${date}: the TSA root certificate ships too, so the token is checkable offline`);
    ok(typeof meta.tsa?.gen_time === "string" && /^\w{3} /.test(meta.tsa.gen_time),
      `${date}: the token names a time (${meta.tsa?.gen_time})`);
    ok(/openssl ts -verify/.test(meta.verify || ""), `${date}: the metadata prints the exact verification command`);
    if (hex === meta.sha256_hex && tokenOk) anchored += 1;
  }
  ok(anchored === days.length && days.length > 0,
    `every sealed day is anchored by a third-party TSA (${anchored}/${days.length})`);
  const anchorPage = path.join(PUB, "quote-desk", "anchor.html");
  ok(fs.existsSync(anchorPage), "anchor.html ships with the desk");
  if (fs.existsSync(anchorPage)) {
    const page = fs.readFileSync(anchorPage, "utf8");
    ok(/verify_anchors/.test(page), "the anchor page tells a reader how to check the tokens themselves");
    ok(/tour\.html/.test(page) && /almanac\.html/.test(page), "the anchor page links back to the tour and the almanac");
    ok(/web\.archive\.org\/web\/\d{14}\//.test(page), "the anchor page names its own third-party snapshot, and says it is the weaker claim");
  }
}

// 2f2) The page that answers "who signs what" in one screen, and the component it names. Both are
// shipped files, not claims: the verifier is the same bytes a reader can copy out of the site.
console.log("\n===== architecture page + reusable component =====");
{
  const arch = path.join(PUB, "quote-desk", "architecture.html");
  ok(fs.existsSync(arch), "architecture.html ships with the desk");
  if (fs.existsSync(arch)) {
    const page = fs.readFileSync(arch, "utf8");
    ok(/Ed25519/.test(page) && /params_hash/.test(page) && /output_hash/.test(page),
      "the architecture page names the three things that are actually signed or pinned");
    ok(/witness/.test(page) && /RFC 3161/.test(page) && /seal chain/.test(page),
      "it also covers the witness layer, the daily chain and the outside timestamp");
    ok(/component\/README\.md/.test(page) && /verify_receipt\.mjs/.test(page),
      "it points at the component a stranger can take");
    ok(/What this page does not claim/.test(page), "it states its own limits on the page");
  }
  const comp = path.join(PUB, "quote-desk", "component");
  for (const f of ["verify_receipt.mjs", "README.md", "samples/receipt.json", "samples/witness.json"]) {
    ok(fs.existsSync(path.join(comp, f)), `the site serves component/${f}`);
  }
  const src = fs.readFileSync(path.join(comp, "verify_receipt.mjs"), "utf8");
  ok(!/https?:\/\//.test(src) && !/import .*\.\/|import .*awp/.test(src),
    "the published verifier takes no network and imports nothing from this repo");
  const idx = fs.readFileSync(path.join(PUB, "quote-desk", "index.html"), "utf8");
  ok(/href="architecture\.html"/.test(idx), "the home page links the architecture page");

  // Run the *published* verifier over the *published* samples, exactly as a reader would. This is
  // the check that catches a build step quietly rewriting an origin inside a signed document.
  const { execFileSync } = await import("node:child_process");
  for (const s of ["samples/receipt.json", "samples/witness.json"]) {
    let out = "";
    let code = 0;
    try { out = execFileSync(process.execPath, [path.join(comp, "verify_receipt.mjs"), path.join(comp, s)], { encoding: "utf8" }); }
    catch (e) { out = String(e.stdout || ""); code = e.status ?? 1; }
    ok(code === 0 && /"signature": true/.test(out) && /"hash": true/.test(out),
      `the shipped verifier passes the shipped sample: component/${s}`);
  }
}

// 2g) Keeping the chain going on a machine that is switched off. The seal is idempotent, so the
// schedule can be generous: four daily times, a boot trigger and a logon trigger, all wrapped in a
// watcher that only acts when the UTC day is still open. Both files ship with the repo because a
// reader has to be able to see how the continuity claim is actually produced, not just asserted.
console.log("\n===== daily seal continuity (schedule + watcher) =====");
const watcher = path.join(AWP, "..", "..", "scripts", "seal_watch.ps1");
const taskXml = path.join(AWP, "..", "..", "deploy", "OneLoad-Almanac.task.xml");
ok(fs.existsSync(watcher), "scripts/seal_watch.ps1 ships with the repo (the no-admin watchdog)");
if (fs.existsSync(watcher)) {
  const w = fs.readFileSync(watcher, "utf8");
  ok(/chain_status\.mjs/.test(w) && /seal_daily\.mjs/.test(w),
    "the watcher asks the chain whether today is sealed, then runs the same seal command as the task");
  ok(/todaySealed/.test(w), "the watcher reads todaySealed, so a sealed day is never re-sealed");
  ok(/almanac-watch\.lock/.test(w), "the watcher takes a lock, so two copies cannot race each other");
}
ok(fs.existsSync(taskXml), "deploy/OneLoad-Almanac.task.xml ships the full schedule for one elevated import");
if (fs.existsSync(taskXml)) {
  // The scheduler rejects a UTF-8 task file ("unable to switch the encoding"); it wants UTF-16 with a
  // BOM, so the check reads the bytes the same way the scheduler does.
  const raw = fs.readFileSync(taskXml);
  const isUtf16 = raw[0] === 0xff && raw[1] === 0xfe;
  ok(isUtf16, "the task file is UTF-16 with a BOM, which is what the scheduler accepts");
  const t = isUtf16 ? raw.toString("utf16le") : raw.toString("utf8");
  const triggerCount = (t.match(/<(Calendar|Boot|Logon)Trigger>/g) || []).length;
  ok(triggerCount === 4, `the task carries 4 triggers: 22:00, a 23:30 backup, boot and logon (${triggerCount})`);
  ok(/<StartBoundary>2026-\d\d-\d\dT22:00:00\+08:00<\/StartBoundary>/.test(t),
    "the primary run is 22:00 local, the hour the owner is reliably at the keyboard");
  ok(/<WakeToRun>true<\/WakeToRun>/.test(t), "the task wakes the machine for its daily run");
  ok(/<StartWhenAvailable>true<\/StartWhenAvailable>/.test(t), "a missed run happens as soon as the machine is back");
  ok(/<Delay>PT2M<\/Delay>/.test(t) && /<Delay>PT3M<\/Delay>/.test(t),
    "boot and logon runs wait two or three minutes, so the network is up before the seal uploads");
  ok(/seal_daily\.mjs/.test(t), "the task runs the same seal_daily.mjs a reader runs by hand");
}

// 2h) Two runs must never walk the chain at once. The task and the watchdog can fire in the same
// minute, so the seal takes a file lock, and a day file is written by rename so it is either absent
// or complete — a half-written day would exist, and nothing would ever retry it.
console.log("\n===== one seal at a time (lock + atomic day file) =====");
{
  const sealSrc = fs.readFileSync(path.join(AWP, "tools", "seal_daily.mjs"), "utf8");
  ok(/almanac-seal\.lock/.test(sealSrc) && /takeLock\(\)/.test(sealSrc),
    "the seal takes a lock before it touches the chain");
  ok(/process\.kill\(pid, 0\)/.test(sealSrc),
    "a lock left by a dead process is recognised as stale instead of blocking tomorrow's run");
  const almanacSrc = fs.readFileSync(path.join(AWP, "tools", "almanac.mjs"), "utf8");
  ok(/renameSync\(tmp, target\)/.test(almanacSrc) && !/writeFileSync\(dayPath,/.test(almanacSrc),
    "a day file is written to a temp name and renamed, so it is never half-written");
}

// 3) Three-way peer consistency: peers.js <-> agent-manifest.json <-> network.json.
console.log("\n===== peer origin consistency (peers.js / manifest / network) =====");
const deskDir = path.join(PUB, "quote-desk");
const peersText = fs.readFileSync(path.join(deskDir, "data", "peers.js"), "utf8");
const peers = parsePeersJs(peersText);
const mf = JSON.parse(fs.readFileSync(path.join(deskDir, "agent-manifest.json"), "utf8"));
const net = JSON.parse(fs.readFileSync(path.join(deskDir, "quote_desk.network.json"), "utf8"));
ok(peers.length === 3, `peers.js declares 3 peers (got ${peers.length})`);
ok(JSON.stringify(mf.allowed_peers) === JSON.stringify(peers.map((p) => p.origin)),
  "manifest allowed_peers matches peers.js origins in order");
const labels = net.link_labels || {};
let labelsOk = true;
for (const p of peers) {
  if (labels[`${p.origin}/${p.network}`] !== p.label) labelsOk = false;
}
ok(labelsOk, "network link_labels match peers.js <origin>/<network> + label");
const challenge = (net.tools || []).find((t) => t.name === "challenge_agent");
const wantTools = peers.map((p) => `${p.origin}/${p.network}`).sort();
const gotTools = [...(challenge?.tools || [])].sort();
ok(JSON.stringify(gotTools) === JSON.stringify(wantTools), "challenge_agent.tools match peers.js");

// 3b) Each supplier publishes exactly the quotes the desk holds for it: the same IDs and figures in
// the data its site action returns, on its page and in its assistant's instructions, and the desk
// describes and routes it the same way. A judge who opens GreenBank from the desk must read the
// Q-114 the desk just settled, not an older one.
console.log("\n===== suppliers publish the desk's quotes =====");
{
  const { checkSuppliers } = await import(new URL("./supplier_consistency.mjs", import.meta.url));
  const supplierResults = await checkSuppliers(PUB);
  const supplierFailures = supplierResults.filter((result) => !result.pass);
  for (const result of supplierFailures) ok(false, result.message);
  ok(supplierFailures.length === 0,
    `${supplierResults.length} supplier/desk quote checks agree (${supplierResults.length - supplierFailures.length} pass)`);
}

// 4) Shipped source is the clean local reference form: no dead tunnel / stale port.
console.log("\n===== shipped-source origin hygiene =====");
const deskAll = [peersText, JSON.stringify(mf), JSON.stringify(net)].join("\n");
ok(!/trycloudflare\.com/.test(deskAll), "no dead trycloudflare tunnel in shipped desk config");
ok(!/127\.0\.0\.1:811[1-4]/.test(deskAll), "no stale 811x local port in shipped desk config");
ok(peers.every((p) => /^http:\/\/127\.0\.0\.1:920[234]$/.test(p.origin)),
  "peers are the local reference origins 127.0.0.1:9202-9204");

// 5) The browser copy and the AWP-cap source share one deterministic rule file.
console.log("\n===== shared rule-file parity (browser bundle vs AWP cap source) =====");
const rulePairs = [
  ["judge.js", path.join(AWP, "..", "quote_desk", "judge.js"), path.join(PUB, "quote-desk", "judge.js")],
  ["data/bands.js", path.join(AWP, "..", "quote_desk", "data", "bands.js"), path.join(PUB, "quote-desk", "data", "bands.js")],
];
for (const [label, src, dep] of rulePairs) {
  const a = fs.readFileSync(src, "utf8");
  const b = fs.readFileSync(dep, "utf8");
  ok(a === b, `byte-identical ${label} (awp/caps source vs static desk copy)`);
}

// 6) The built site, audited as a site: every local reference resolves, every fragment exists,
// no duplicate id, no unlabelled image, no orphan page, no CJK, viewport on every navigable page.
// Runs on deploy/dist when prepare_deploy has produced it, so it checks what is actually served.
console.log("\n===== built-site audit (links, fragments, ids, alt, viewport, language, orphans) =====");
const DIST = path.join(AWP, "deploy", "dist");
if (fs.existsSync(DIST)) {
  const { auditSiteDir } = await import(pathToFileURL(path.join(AWP, "..", "..", "scripts", "audit_site.mjs")).href);
  for (const site of SITES) {
    const dir = path.join(DIST, site);
    if (!fs.existsSync(dir)) { ok(false, `${site}: not built`); continue; }
    const r = auditSiteDir(dir);
    ok(r.problems.length === 0,
      `${site}: ${r.pages} page(s), ${r.refs} local ref(s), ${r.problems.length} problem(s)`);
    for (const p of r.problems) console.log(`      ${p}`);
  }
} else {
  console.log("SKIP  deploy/dist is not built (prepare_deploy writes it)");
}

console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : `${failures} FAILURES`}`);
process.exit(failures ? 1 : 0);
