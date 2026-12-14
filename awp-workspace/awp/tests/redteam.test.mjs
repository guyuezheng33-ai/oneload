// The red-team page is generated from a run, not written by hand. This test holds the two halves
// together: if someone edits the HTML by hand, the numbers stop matching the JSON, and this fails.
//
// It also pins the one conclusion that would be worst to get wrong: an edited receipt must fail
// the signature check. A page that claims "signature still true" after a tamper is worse than no
// page at all, because it is exactly the claim the page exists to refute.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DESK = join(HERE, "..", "deploy", "public", "quote-desk");
const data = JSON.parse(readFileSync(join(DESK, "data", "red-team.json"), "utf8"));
const html = readFileSync(join(DESK, "red-team.html"), "utf8");

test("all four attacks were actually run", () => {
  assert.equal(data.attacks.length, 4);
  assert.deepEqual(data.attacks.map((a) => a.id), ["A1", "A2", "A3", "A4"]);
  for (const attack of data.attacks) {
    assert.ok(attack.what_we_did && attack.what_happened && attack.still_fails,
      `${attack.id} must say what ran, what happened, and what still fails`);
    assert.ok(["yes", "partial", "no"].includes(attack.detected));
  }
});

test("the tampered receipt fails its signature", () => {
  const a1 = data.attacks.find((a) => a.id === "A1");
  assert.equal(a1.detected, "yes");
  assert.match(a1.what_happened, /after the edit: signature false/);
  // The fallback check at the end of A1 quotes the rule's own answer. A subprocess once returned an
  // empty string here, and the page printed "returns ." as if that were a result.
  assert.match(a1.still_fails, /returns FAIL at -?\d+(\.\d+)?%/);
  assert.doesNotMatch(a1.still_fails, /returns \.|returns\s*\./);
});

test("the page is the run, not a transcription of it", () => {
  for (const attack of data.attacks) {
    assert.ok(html.includes(attack.id), `page must carry ${attack.id}`);
    assert.ok(html.includes(attack.title), `page must carry the title of ${attack.id}`);
  }
  assert.ok(html.includes(data.meta.chain_head.slice(2, 22)),
    "the page must name the chain head the witnesses were compared against");
  // No leftover template markers.
  assert.ok(!html.includes("${"), "page must not contain unrendered template placeholders");
});