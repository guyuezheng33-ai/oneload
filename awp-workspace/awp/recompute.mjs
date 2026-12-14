// Recompute a receipt's output from the receipt itself and compare hashes (C11).
// Usage: node awp/recompute.mjs <receipt.json | receipt id on a running site?>
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalBytes } from "./core/jcs.mjs";
import { sha256Base64Url } from "./core/crypto.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const receiptFile = process.argv[2];
if (!receiptFile) {
  console.error("usage: node awp/recompute.mjs <receipt.json>");
  process.exit(2);
}
const receipt = JSON.parse(readFileSync(receiptFile, "utf8"));
const capability = receipt.method.name;

const mod = capability === "quote.band" ? await import("./caps/quote_band.mjs") : await import("./caps/trust_attest.mjs");
if (mod.bindMethod) mod.bindMethod({ band_sha256: receipt.inputs.snapshot_hash });

const { output } = mod.run(receipt.request.body, {});
const hash = `sha256:${sha256Base64Url(canonicalBytes(output))}`;
const declared = receipt.output_hash;
console.log(`capability ${capability}`);
console.log(`recomputed ${hash}`);
console.log(`declared   ${declared}`);
console.log(hash === declared ? "MATCH: recompute reproduces the receipt" : "MISMATCH: recompute disagrees with the receipt");
process.exit(hash === declared ? 0 : 1);
