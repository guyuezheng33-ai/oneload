// Ed25519 keys and signatures. No PKI, no CA: a site publishes its public key in its own
// signed manifest, and a peer that wants to call it pins that key in peers.json. That is the
// whole trust root, and it is deliberately the same trust model a browser has for a site.
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as nodeSign,
  verify as nodeVerify,
} from "node:crypto";

// DER prefix of an Ed25519 SubjectPublicKeyInfo: 30 2a 30 05 06 03 2b 65 70 03 21 00.
// Slicing the raw 32 bytes out of SPKI, and putting them back, keeps keys portable as base64url.
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function sha256Base64Url(bytes) {
  return createHash("sha256").update(bytes).digest("base64url");
}

export function generateKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const spki = publicKey.export({ format: "der", type: "spki" });
  const raw = spki.subarray(SPKI_PREFIX.length);
  return {
    publicRaw: raw.toString("base64url"),
    privatePem: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
  };
}

export function publicKeyFromRaw(publicRaw) {
  const raw = Buffer.from(publicRaw, "base64url");
  if (raw.length !== 32) throw new Error(`ed25519: raw public key must be 32 bytes, got ${raw.length}`);
  return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: "der", type: "spki" });
}

export function privateKeyFromPem(pem) {
  return createPrivateKey({ key: pem, format: "pem", type: "pkcs8" });
}

/** Sign canonical bytes, return base64url. */
export function signBytes(bytes, privatePem) {
  return nodeSign(null, bytes, privateKeyFromPem(privatePem)).toString("base64url");
}

export function verifyBytes(bytes, signatureB64Url, publicRaw) {
  try {
    return nodeVerify(null, bytes, publicKeyFromRaw(publicRaw), Buffer.from(signatureB64Url, "base64url"));
  } catch {
    return false;
  }
}

/** A key id that is stable for a key and date-bounded, so rotation keeps history verifiable. */
export function keyId(publicRaw, year) {
  const digest = createHash("sha256").update(Buffer.from(publicRaw, "base64url")).digest("hex").slice(0, 12);
  return `k-${year}-${digest}`;
}

export const ALG = "ed25519";
