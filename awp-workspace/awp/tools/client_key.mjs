// The conformance client's loopback identity.
//
// There is deliberately no such file in the repository: a private key in a public repo is a smell,
// even when it can only ever claim http://127.0.0.1:9299. Every tool that needs the identity calls
// ensureClientKey(), which reads conformance/client-key.json when it exists and otherwise writes a
// fresh one — so the suite still runs with no setup, and what is published contains no key at all.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { generateKeyPairSync, createPublicKey } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const CLIENT_KEY_PATH = join(HERE, "..", "conformance", "client-key.json");
const ORIGIN = "http://127.0.0.1:9299";

export function ensureClientKey() {
  if (existsSync(CLIENT_KEY_PATH)) {
    return JSON.parse(readFileSync(CLIENT_KEY_PATH, "utf8"));
  }
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const spki = createPublicKey(privateKey).export({ type: "spki", format: "der" });
  // The raw 32-byte key is the tail of the SPKI DER: 12 bytes of header, then the key.
  const raw = spki.subarray(spki.length - 32);
  const doc = {
    public_raw: raw.toString("base64url"),
    private_pem: pem,
    origin: ORIGIN,
    note: "generated locally on first use; loopback identity only, not a site key, not shipped",
  };
  writeFileSync(CLIENT_KEY_PATH, JSON.stringify(doc, null, 2) + "\n", "utf8");
  console.error(`conformance: wrote a fresh loopback key to ${CLIENT_KEY_PATH} (generated, not from the repo)`);
  return doc;
}