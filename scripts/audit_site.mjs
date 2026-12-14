// Static audit of a built site: every page, every local reference, every claim the browser can
// check without a browser. Run against deploy/dist so it audits what is actually served.
//
//   node scripts/audit_site.mjs                  # all four built sites
//   node scripts/audit_site.mjs quote-desk       # one of them
//
// Checks, per site:
//   1. every local href/src resolves to a file that exists (queries and #fragments stripped);
//   2. every #fragment on a local page exists as an id in the page it points at;
//   3. no duplicate id on a page (a fragment link can only mean one thing);
//   4. every page declares a viewport (the mobile claim is otherwise untestable);
//   5. every <img> has an alt (an unlabelled receipt screenshot is an accessibility hole);
//   6. no CJK anywhere in the served bytes (the submission is English-only by requirement);
//   7. every .html file is reachable from index.html by following local links (no orphans);
//   8. no page links to a path this host is known not to serve.
// Exit code 1 if anything fails, so CI can call it.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const DIST = join(ROOT, "awp-workspace", "awp", "deploy", "dist");
const SITES = ["quote-desk", "greenbank", "southbay", "eastport"];

// Paths the static host answers with its own "Entry not found" page, not our file.
const NOT_SERVED = ["/llms.txt", "/connect.html", "/robot.html"];

// Pages no human navigates to: a hidden action bridge loaded in a frame, and a 404 page kept for
// hosts that do serve one. Their links are still checked; their viewport and reachability are not.
const INFRA = [/^bridge\//, /^404\.html$/];
const isInfra = (rel) => INFRA.some((re) => re.test(rel.replace(/\\/g, "/")));

const CJK = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/;
const TEXT_EXT = new Set([".html", ".js", ".mjs", ".css", ".json", ".md", ".txt", ".xml", ".webmanifest"]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function stripTarget(raw) {
  const hashAt = raw.indexOf("#");
  const fragment = hashAt >= 0 ? raw.slice(hashAt + 1) : "";
  let path = hashAt >= 0 ? raw.slice(0, hashAt) : raw;
  const q = path.indexOf("?");
  if (q >= 0) path = path.slice(0, q);
  return { path, fragment };
}

function resolveLocal(fromFile, target) {
  if (!target) return null;
  if (/^(?:[a-z]+:|\/\/)/i.test(target)) return null; // external, mailto:, data:
  let p = target;
  if (p.startsWith("/")) p = join(DIST_SITE, p.slice(1));
  else p = resolve(dirname(fromFile), p);
  if (p.endsWith(sep)) p = join(p, "index.html");
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, "index.html");
  return p;
}

function idsOf(file) {
  const html = readFileSync(file, "utf8");
  const ids = [];
  for (const m of html.matchAll(/\sid="([^"]+)"/g)) ids.push(m[1]);
  return ids;
}

let DIST_SITE = "";

export function auditSiteDir(base) {
  DIST_SITE = base;
  const files = walk(base);
  const html = files.filter((f) => f.endsWith(".html"));
  const problems = [];

  // 2/3: ids and duplicates
  const idMap = new Map();
  for (const page of html) {
    const ids = idsOf(page);
    const seen = new Set();
    for (const id of ids) {
      if (seen.has(id)) problems.push(`${relative(base, page)}: duplicate id "${id}"`);
      seen.add(id);
    }
    idMap.set(page, seen);
  }

  let refs = 0;
  for (const page of html) {
    const html_ = readFileSync(page, "utf8");
    const rel = relative(base, page);

    if (!isInfra(rel) && !/<meta[^>]+name="viewport"/i.test(html_)) problems.push(`${rel}: no viewport meta`);

    for (const m of html_.matchAll(/<img\b[^>]*>/gi)) {
      if (!/\salt=/i.test(m[0])) problems.push(`${rel}: <img> without alt (${m[0].slice(0, 60)}…)`);
    }

    for (const m of html_.matchAll(/(?:href|src)="([^"]*)"/g)) {
      const raw = m[1];
      if (!raw || raw === "#") continue;
      if (raw.startsWith("javascript:")) { problems.push(`${rel}: javascript: URL`); continue; }
      const { path, fragment } = stripTarget(raw);
      if (NOT_SERVED.includes(path)) problems.push(`${rel}: links to ${path}, which this host does not serve`);
      const target = resolveLocal(page, path);
      if (target === null) continue;
      // This host answers "/component/" with a Hugging Face profile page, not component/index.html,
      // so a relative link to a *sub*directory is a live dead end even when the file exists.
      // The site root ("/" or "./") is fine: it really does serve index.html.
      if (path.endsWith("/") && target !== join(base, "index.html")) {
        problems.push(`${rel}: directory-style link ${raw} — name the file instead`);
      }
      refs += 1;
      if (!existsSync(target)) { problems.push(`${rel}: ${raw} -> missing ${relative(base, target)}`); continue; }
      if (fragment && target.endsWith(".html")) {
        const ids = idMap.get(target) || idsOf(target);
        if (!ids.has(fragment)) problems.push(`${rel}: ${raw} -> no id "${fragment}" in ${relative(base, target)}`);
      }
    }
  }

  // 7: reachability from index.html
  const start = join(base, "index.html");
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const page = queue.pop();
    const html_ = readFileSync(page, "utf8");
    for (const m of html_.matchAll(/href="([^"]*)"/g)) {
      const { path } = stripTarget(m[1]);
      // "./component/" and "tour.html" both count: resolve whatever the link points at.
      if (!path || !path.endsWith(".html")) {
        const t = resolveLocal(page, path);
        if (t && t.endsWith(".html") && existsSync(t) && !seen.has(t)) { seen.add(t); queue.push(t); }
        continue;
      }
      const t = resolveLocal(page, path);
      if (t && existsSync(t) && !seen.has(t)) { seen.add(t); queue.push(t); }
    }
  }
  for (const page of html) {
    const rel = relative(base, page);
    if (!isInfra(rel) && !seen.has(page)) problems.push(`${rel}: orphan (not reachable from index.html)`);
  }

  // 6: no CJK in served text
  for (const f of files) {
    if (!TEXT_EXT.has(f.slice(f.lastIndexOf(".")))) continue;
    const text = readFileSync(f, "utf8");
    const hit = text.match(CJK);
    if (hit) {
      const line = text.slice(Math.max(0, text.indexOf(hit[0]) - 40), text.indexOf(hit[0]) + 40).replace(/\s+/g, " ");
      problems.push(`${relative(base, f)}: CJK text "${line}"`);
    }
  }

  return { dir: base, pages: html.length, files: files.length, refs, problems };
}

// Only the CLI path runs the suite; verify_deploy imports auditSiteDir instead.
const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const only = process.argv[2];
  const sites = only ? [only] : SITES.filter((s) => existsSync(join(DIST, s)));
  if (!sites.length) {
    console.error(`audit_site: nothing to audit under ${DIST} — run prepare_deploy first`);
    process.exit(1);
  }

  let failed = 0;
  for (const site of sites) {
    const r = auditSiteDir(join(DIST, site));
    const verdict = r.problems.length ? "FAIL" : "ok";
    console.log(`${verdict.padEnd(4)} ${site.padEnd(11)} ${String(r.pages).padStart(3)} page(s) ${String(r.files).padStart(4)} file(s) ${String(r.refs).padStart(4)} local ref(s)`);
    for (const p of r.problems) console.log(`     ${p}`);
    failed += r.problems.length;
  }
  if (failed) {
    console.log(`\n${failed} problem(s).`);
    process.exit(1);
  }
  console.log("\nno broken local reference, no orphan page, no CJK, every image labelled.");
}