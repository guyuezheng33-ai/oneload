// Which key signs a site's statements.
//
// The four deployed origins sign with Ed25519 keys that are deliberately *not* in this
// repository: only each site's public half (`sites/<site>/keys/public.json`) is published.
// A reader who clones this repo therefore has no private key, and every test that signs a
// witness or a seal would fail on a clean checkout.
//
// So: read the key if it is there, otherwise mint an ephemeral one for this process only.
// Nothing is written to disk and nothing is published with it — a statement signed that way
// is only ever verified inside the same test run, against the public half carried in the
// statement itself. That keeps `git clone && npm test` honest instead of red.
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const cache = new Map();

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function siteSigningKey(root, site) {
  const memo = `${root}::${site}`;
  const hit = cache.get(memo);
  if (hit) return hit;

  const dir = join(root, "sites", site, "keys");
  let keyId = "dev";
  try {
    keyId = readJson(join(root, "sites", site, "config.json")).active_key_id;
  } catch {
    // a checkout without site config still runs; the id only labels the statement
  }

  let key;
  if (existsSync(join(dir, "private.pem"))) {
    key = {
      privatePem: readFileSync(join(dir, "private.pem"), "utf8"),
      publicRaw: readJson(join(dir, "public.json")).public_raw,
      keyId,
      ephemeral: false,
    };
  } else {
    const { privateKey } = generateKeyPairSync("ed25519");
    const der = createPublicKey(privateKey).export({ type: "spki", format: "der" });
    key = {
      privatePem: privateKey.export({ type: "pkcs8", format: "pem" }),
      publicRaw: Buffer.from(der.subarray(der.length - 32)).toString("base64url"),
      keyId: `${keyId}-ephemeral`,
      ephemeral: true,
    };
    console.error(
      `site_key: site ${site} has no private key in this checkout; using an ephemeral key for this run only`,
    );
  }
  cache.set(memo, key);
  return key;
}