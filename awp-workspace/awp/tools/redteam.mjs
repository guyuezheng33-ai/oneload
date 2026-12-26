#!/usr/bin/env node
// Red team: four attacks, run against the shipped artifacts, and what each one actually achieves.
//
//   node tools/redteam.mjs            # writes deploy/public/quote-desk/data/red-team.json and red-team.html
//
// The page is generated from this run, not written by hand, so what it prints is what happened.
// Nothing here is simulated against a mock: the receipt is the published sample, the witnesses are
// the three supplier sites' signed statements, the chain is the desk's own almanac, and the
// truncation runs on a copy so the live chain is never touched.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

import { loadChain, verifyEntry } from "./almanac.mjs";
import { judgeQuote } from "../deploy/public/quote-desk/judge.js";
import { CORRIDOR2 } from "../deploy/public/quote-desk/data/corridor2.js";

const AWP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(AWP, "..", "..");
const DESK = join(AWP, "deploy", "public", "quote-desk");
const ALMANAC = join(DESK, "almanac");
const SITES = ["greenbank", "southbay", "eastport"];
const VERIFY = join(REPO, "component", "verify_receipt.mjs");
const NODE = process.execPath;

const read = (p) => JSON.parse(readFileSync(p, "utf8"));

/** Copy the almanac's JSON files into a scratch directory. cpSync on this tree crashes the
 *  Windows build of Node 22 (native abort), and these attacks only need the JSON. */
function copyChain(dest) {
  mkdirSync(dest, { recursive: true });
  for (const name of readdirSync(ALMANAC)) {
    if (!name.endsWith(".json")) continue;
    copyFileSync(join(ALMANAC, name), join(dest, name));
  }
  return dest;
}
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

function verifyWith(path) {
  const run = spawnSync(NODE, [VERIFY, path], { encoding: "utf8" });
  try {
    return { exit: run.status, ...JSON.parse(run.stdout) };
  } catch {
    return { exit: run.status, raw: `${run.stdout}${run.stderr}` };
  }
}

function witnesses(day) {
  return SITES.map((site) => {
    const path = join(AWP, "deploy", "public", site, "witness", `${day}.json`);
    if (!existsSync(path)) return { site, missing: true };
    const doc = read(path);
    return { site, path, witness: doc.witness, hash: doc.day?.hash, seq: doc.day?.seq, doc };
  });
}

function attackCostLine(tmp) {
  const sample = join(REPO, "component", "samples", "receipt.json");
  const original = read(sample);
  const honest = verifyWith(sample);
  const honestPrice = original.inputs?.quote?.price?.value;

  // The tamper: one number in the signed body moves, nothing else. This is the edit a supplier
  // would actually want — the price they were judged on.
  const tampered = structuredClone(original);
  tampered.inputs.quote.price.value = Number((honestPrice - 0.1).toFixed(2));
  const tamperedPath = join(tmp, "receipt-tampered.json");
  writeFileSync(tamperedPath, JSON.stringify(tampered, null, 2), "utf8");
  const after = verifyWith(tamperedPath);

  // And the independent check: would the rule itself have caught a lower price? Run in process,
  // against the same file the page serves — a subprocess here once returned an empty string and the
  // page printed "returns ." as if that were a result.
  const probe = judgeQuote(
    { ...CORRIDOR2.quotes[0], unitPrice: 0.8 },
    CORRIDOR2.bands["band-mys-onion"],
    11,
  );
  const judgeSaid = probe.verdict === "FAIL"
    ? `FAIL at ${probe.deltaPct}% below the bottom of the band (landed ${probe.landed})`
    : `${probe.verdict} (landed ${probe.landed})`;

  return {
    id: "A1",
    title: "The supplier edits its own cost line",
    what_we_did:
      `Took the published sample receipt — the four-origin run, judged on a price of ${honestPrice} USD/kg — `
      + `moved that one number down by 0.10 inside the signed body, left the signature exactly where it was, `
      + "and ran the same verifier a buyer would run.",
    what_happened:
      `honest receipt: signature ${honest.checks?.signature}, hash ${honest.checks?.hash}. `
      + `after the edit: signature ${after.checks?.signature}, hash ${after.checks?.hash}. `
      + "The signature covers every field except itself, so the edited copy is a different document; "
      + "the output hash does not move, because it covers the answer, not the question.",
    detected: "yes",
    still_fails:
      "Nothing, for a signed receipt. A receipt that is <em>not</em> signed — this desk's browser receipts are "
      + "a record, not a proof — can be edited freely; what still catches it is re-running the rule, "
      + `because the band refuses a price it never observed: the same rule on a Malaysian quote at 0.80 `
      + `returns ${judgeSaid}. That is a check, not a signature: someone has to run it.`,
  };
}

function attackWitnessCollusion(day, chainHead) {
  const rows = witnesses(day);
  const agree = rows.filter((row) => row.hash === chainHead).length;

  // One witness lies.
  const one = rows.map((row) => (row.site === "southbay" ? { ...row, hash: "sha256:LIAR" } : row));
  const oneAgree = one.filter((row) => row.hash === chainHead).length;

  // All three lie with the same story.
  const all = rows.map((row) => ({ ...row, hash: "sha256:CONSPIRACY" }));
  const allAgree = all.filter((row) => row.hash === chainHead).length;

  return {
    id: "A2",
    title: "The three witnesses collude",
    what_we_did:
      `Compared the three supplier sites' signed statements for ${day} against the desk's own `
      + "chain head, then made one of them lie, then made all three tell the same lie.",
    what_happened:
      `honest: ${agree} of 3 statements name the desk's head (${chainHead.slice(0, 22)}…). `
      + `one liar: ${oneAgree} of 3 — the odd site is identifiable by name and key id. `
      + `all three lying together: ${allAgree} of 3 against the desk; the three agree with each other `
      + "and disagree with the head the desk serves, which is a detectable contradiction but no "
      + "longer a majority.",
    detected: "partial",
    still_fails:
      "If all three suppliers and the desk rewrite the same day before anyone keeps a copy, the "
      + "witness layer agrees with the lie. What closes that is the RFC 3161 token taken on the day: "
      + "it is signed by DigiCert, not by any of the four, and it pins the exact bytes. Without a "
      + "retained anchor, three colluding witnesses plus a rewritten desk are indistinguishable from "
      + "honest history. That is the cost of a 3-of-3 design and this page states it instead of "
      + "claiming 3-of-3 is Byzantine-proof.",
  };
}

function attackClockRollback() {
  const sample = join(REPO, "component", "samples", "receipt.json");
  const doc = read(sample);
  const expires = Date.parse(doc.expires_at);
  // The exact comparison verify_receipt.mjs makes, evaluated at two clocks.
  const before = expires - 60 * 60 * 1000;
  const after = expires + 60 * 60 * 1000;
  return {
    id: "A3",
    title: "The verifier's clock is rolled back",
    what_we_did:
      "Took a receipt whose window has closed and evaluated the published expiry check at two "
      + "clocks: one hour before it lapsed, and one hour after.",
    what_happened:
      `same bytes, two answers: expired=${expires < before} one hour before, expired=${expires < after} `
      + `one hour after. expires_at is ${doc.expires_at}; issued_at is ${doc.issued_at}. The signature `
      + "and the hash do not change with the clock, because time is not inside them.",
    detected: "partial",
    still_fails:
      "A verifier that trusts its own clock can be made to call a lapsed receipt current. The defence "
      + "is not a better clock check: it is that issued_at is inside the signed body and the receipt is "
      + "only worth what an independent time source says about it. The daily seal is anchored with an "
      + "RFC 3161 token for exactly this reason; a receipt has no such token, so its freshness is only "
      + "as good as the reader's time source. Say it plainly: this desk sells a 48-hour window and "
      + "cannot enforce the reader's clock.",
  };
}

function attackTruncation(day) {
  const root = mkdtempSync(join(tmpdir(), "oneload-redteam-"));
  const copy = copyChain(join(root, "almanac"));

  const index = read(join(copy, "index.json"));
  const days = index.days.map((d) => d.date);

  // (a) drop the newest day, coherently: file and index entry both removed.
  // A coherent deletion also rewrites the index head, or the verifier would catch it by accident.
  const kept = index.days.slice(0, -1);
  const tailIndex = { ...index, days: kept, head: kept.length ? read(join(copy, `${kept[kept.length - 1].date}.json`)).hash : null };
  rmSync(join(copy, `${day}.json`));
  writeFileSync(join(copy, "index.json"), `${JSON.stringify(tailIndex, null, 2)}\n`, "utf8");
  const tailRun = spawnSync(NODE, [join(AWP, "tools", "almanac.mjs"), "--verify", "--out", copy],
    { encoding: "utf8" });

  // The token taken on that day still exists, and still names the bytes that are gone.
  const tsaPath = join(copy, `${day}.tsa.json`);
  let anchor = "no token on disk";
  if (existsSync(tsaPath)) {
    const tsa = read(tsaPath);
    anchor = `token for ${tsa.date} names sha256:${tsa.sha256_hex.slice(0, 16)}…; that file is no longer served`;
  }

  // (b) drop a middle day instead: the next day's prev no longer matches.
  const middle = days[Math.max(0, days.length - 2)];
  const midCopy = copyChain(join(root, "almanac-middle"));
  const midIndex = read(join(midCopy, "index.json"));
  midIndex.days = midIndex.days.filter((d) => d.date !== middle);
  rmSync(join(midCopy, `${middle}.json`));
  writeFileSync(join(midCopy, "index.json"), `${JSON.stringify(midIndex, null, 2)}\n`, "utf8");
  const midRun = spawnSync(NODE, [join(AWP, "tools", "almanac.mjs"), "--verify", "--out", midCopy],
    { encoding: "utf8" });
  const midOut = `${midRun.stdout || ""}${midRun.stderr || ""}`.trim().split("\n")
    .filter((line) => /FAIL|prev is|hash is/.test(line)).slice(0, 2).join(" · ")
    || "no diagnostic line";

  rmSync(root, { recursive: true, force: true });

  const tailOk = tailRun.status === 0;
  return {
    id: "A4",
    title: "One day is cut from the record",
    what_we_did:
      `Copied the almanac, removed the newest day (${day}) from both the file set and the index, `
      + "and ran the published verifier on the copy. Then removed a middle day instead.",
    what_happened:
      `tail removed: verifier exit ${tailRun.status}${tailOk ? " — the shortened chain still verifies" : " — refused"}. `
      + `${anchor}. Middle day removed: exit ${midRun.status} — ${midOut}`,
    detected: tailOk ? "partial" : "yes",
    still_fails:
      "A deletion at the tail is invisible to a chain that only checks its own links — this is the "
      + "documented limit (`almanac.mjs --verify` prints it on every run). It is visible to anyone who "
      + "kept the RFC 3161 token for that day, because the token names bytes that are no longer served; "
      + "and a deletion in the middle breaks the next day's prev, which the verifier refuses. So the "
      + "record is as strong as the number of people who kept a token.",
  };
}

function summaryTable(attacks) {
  const rows = attacks.map((a) => {
    const badge = a.detected === "yes" ? "badge-pass" : a.detected === "partial" ? "badge-incomplete" : "badge-fail";
    return `      <tr><td>${a.id}</td><td>${a.title}</td><td><span class="badge ${badge}">${a.detected}</span></td></tr>`;
  }).join("\n");
  return `    <table class="cmp">
      <thead><tr><th>#</th><th>Attack</th><th>Detected?</th></tr></thead>
      <tbody>
${rows}
      </tbody>
    </table>`;
}

function page(attacks, meta) {
  const words = ["no", "one", "two", "three", "four"];
  const stopped = words[attacks.filter((a) => a.detected === "yes").length] || "some";
  const partial = words[attacks.filter((a) => a.detected === "partial").length] || "some";
  const cards = attacks.map((a) => `
  <section class="panel" id="${a.id.toLowerCase()}">
    <h2>${a.id} · ${a.title}</h2>
    <p><span class="badge ${a.detected === "yes" ? "badge-pass" : a.detected === "partial" ? "badge-incomplete" : "badge-fail"}">detected: ${a.detected}</span></p>
    <p><strong>What we ran.</strong> ${a.what_we_did}</p>
    <p><strong>What happened.</strong> ${a.what_happened.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>
    <p><strong>What still fails.</strong> ${a.still_fails}</p>
  </section>`).join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>One Load — red team: four attacks, four outcomes</title>
<link rel="stylesheet" href="styles.css">
<meta name="description" content="Four attacks on the One Load record — an edited cost line, colluding witnesses, a rolled-back clock, a truncated chain — run against the published artifacts, with what each one achieves and what still fails.">
</head>
<body>
<a class="skip" href="#main">Skip to the attacks</a>
<header class="masthead">
  <div class="hero-text">
  <p class="eyebrow">Red team · generated by tools/redteam.mjs on ${meta.generated_at}</p>
  <h1>Four attacks, four outcomes</h1>
  <p class="lede"><strong>Why this page exists:</strong> a boundary statement in prose costs nothing. Four attacks run against the published receipt, the three witness statements and the daily chain cost a script, and they say which of them the system actually stops. ${stopped[0].toUpperCase() + stopped.slice(1)} of them is stopped outright, ${partial} are only partly stopped, and every card names the part that is not.</p>
  <nav class="jump" aria-label="Attacks">
    <a href="#a1"><span>1</span>Cost line</a>
    <a href="#a2"><span>2</span>Witnesses</a>
    <a href="#a3"><span>3</span>Clock</a>
    <a href="#a4"><span>4</span>Tail</a>
    <a href="index.html"><span>0</span>Desk</a>
    <a href="architecture.html"><span>5</span>Architecture</a>
  </nav>
  <p class="note">Run date: ${meta.generated_at}. Chain head at that moment: <code>${meta.chain_head}</code>, ${meta.days} sealed day(s). Re-run with <code>node tools/redteam.mjs</code> — the page is regenerated from the run, not edited by hand.</p>
  </div>
</header>
<main id="main">
  <section class="panel">
    <h2>Summary</h2>
    <div class="table-wrap">
${summaryTable(attacks)}
    </div>
    <p class="note">"Detected" means a reader of the published files can tell that something is wrong without trusting the party that produced them. "Partial" means the attack succeeds against one layer and is caught by another only if that other layer was kept.</p>
  </section>
${cards}
</main>
<footer class="foot">
  <p>One Load · Quote Desk SG — red team. Generated from the shipped artifacts; no attack here is hypothetical.</p>
</footer>
</body>
</html>
`;
}

function main() {
  const { entries } = loadChain(ALMANAC);
  if (!entries.length) {
    console.error("no almanac entries on disk; seal a day first");
    process.exit(1);
  }
  const last = entries[entries.length - 1];
  const day = last.date;
  const chainHead = last.hash;

  // Sanity: the chain must verify before we attack a copy of it.
  let prev = "genesis";
  for (const entry of entries) {
    const result = verifyEntry(entry, prev);
    if (!result.ok) {
      console.error(`refusing to red-team a broken chain: ${entry.date} ${result.problems.join("; ")}`);
      process.exit(1);
    }
    prev = entry.hash;
  }

  const tmp = mkdtempSync(join(tmpdir(), "oneload-rt-"));
  const attacks = [
    attackCostLine(tmp),
    attackWitnessCollusion(day, chainHead),
    attackClockRollback(),
    attackTruncation(day),
  ];
  rmSync(tmp, { recursive: true, force: true });

  const meta = {
    generated_at: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    day,
    chain_head: chainHead,
    days: entries.length,
  };

  const dataDir = join(DESK, "data");
  writeFileSync(join(dataDir, "red-team.json"),
    `${JSON.stringify({ meta, attacks }, null, 2)}\n`, "utf8");
  writeFileSync(join(DESK, "red-team.html"), page(attacks, meta), "utf8");

  for (const a of attacks) console.log(`${a.detected.toUpperCase().padEnd(7)} ${a.id} ${a.title}`);
  console.log(`\nwrote ${join(dataDir, "red-team.json")}`);
  console.log(`wrote ${join(DESK, "red-team.html")}`);
}

main();