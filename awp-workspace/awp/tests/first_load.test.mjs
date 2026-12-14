// The first load budget, as a test rather than a claim.
//
// The desk's own settlement runs in ~90 KB of HTML, CSS and JavaScript. The optional assistant is a
// 1.8 MB chat runtime (LangChain bundle included), and it must not be on that path: a judge who
// lands on the page and never opens the assistant should not download it, and the page should not
// quietly start an LLM client on their behalf. These four assertions keep that true.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(HERE, "..", "deploy", "public");
const SITES = ["quote-desk", "greenbank", "southbay", "eastport"];

const FIRST_LOAD = ["index.html", "styles.css", "site.js", "script.js", "desk-ui.js"];
const BUDGET_BYTES = 200 * 1024;

for (const site of SITES) {
  const dir = join(PUBLIC, site);

  test(`${site}: no script tag pulls the assistant runtime`, () => {
    const html = readFileSync(join(dir, "index.html"), "utf8");
    const external = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1]);
    const runtime = external.filter((src) => /(^|\/)runtime\//.test(src));
    assert.deepEqual(runtime, [], `${site}/index.html loads ${runtime.join(", ")} before the visitor asks`);
  });

  test(`${site}: the assistant has a start control and waits for it`, () => {
    const html = readFileSync(join(dir, "index.html"), "utf8");
    const js = readFileSync(join(dir, "site.js"), "utf8");
    assert.ok(html.includes('id="assistant-start"'), `${site}: no start control`);
    assert.ok(!/^\s*await\s+AssistantMount\.start\(\);/m.test(js), `${site}: site.js still boots the assistant on load`);
    assert.ok(js.includes("booted = booted || AssistantMount.start()"), `${site}: site.js has no lazy start`);
  });

  test(`${site}: first load stays under the budget`, () => {
    let total = 0;
    const used = [];
    for (const name of FIRST_LOAD) {
      try {
        const bytes = statSync(join(dir, name)).size;
        total += bytes;
        used.push(name);
      } catch {
        // A site may not ship every file; the budget covers what it does ship.
      }
    }
    assert.ok(total > 0, `${site}: nothing measured`);
    assert.ok(total < BUDGET_BYTES, `${site}: first load is ${total} bytes across ${used.join(", ")}`);
  });
}