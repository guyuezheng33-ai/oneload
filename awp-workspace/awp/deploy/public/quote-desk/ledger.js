// The decision ledger: every settlement this browser made, chained.
//
// Why a chain and not a list: the buyer keeps this file, not the desk. Each entry hashes
// the entry before it, so an edited or removed line shows up when the chain is recomputed —
// and it can be recomputed anywhere, with no server, no key and no trust in whoever sent it.
// That is the whole claim: the record travels, and it is checkable by someone who does not
// trust you either.
//
// It is deliberately small and plain. No signatures, because a signature here would only
// prove the desk wrote it; the chain proves nobody quietly rewrote it afterwards.

export const LEDGER_VERSION = 1;
export const GENESIS = "genesis";

/** A stable serialisation: keys sorted, undefined dropped, so a hash does not depend on order. */
export function canonical(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const parts = Object.keys(value).sort()
    .filter((key) => value[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`);
  return `{${parts.join(",")}}`;
}

/** SHA-256 of a UTF-8 string, as lowercase hex. Web Crypto, available in the browser and Node 22. */
export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The part of a receipt the ledger keeps. Numbers and ids only: no supplier prose, no sources. */
export function entryBody(receipt, seq, prev) {
  return {
    seq,
    quoteId: receipt.quoteId,
    receiptId: receipt.receiptId,
    supplier: receipt.supplier,
    verdict: receipt.verdict,
    unitPrice: receipt.unitPrice ?? null,
    landed: receipt.landed ?? null,
    band: receipt.band ? { id: receipt.band.id, low: receipt.band.low, high: receipt.band.high, samples: receipt.band.samples } : null,
    issuedAt: receipt.issuedAt,
    validUntil: receipt.validUntil ?? null,
    deskVersion: receipt.deskVersion,
    prev,
  };
}

/**
 * Append one receipt to an existing chain.
 *
 * :param entries: The chain so far (may be empty).
 * :param receipt: A receipt from QuoteDeskPage.settle().
 * :return: A new array; the input is not modified.
 */
export async function appendEntry(entries, receipt) {
  const list = Array.isArray(entries) ? entries : [];
  const prev = list.length ? list[list.length - 1].hash : GENESIS;
  const body = entryBody(receipt, list.length + 1, prev);
  const hash = await sha256Hex(canonical(body));
  return [...list, { ...body, hash }];
}

/**
 * Recompute a chain and say where it breaks first.
 *
 * :param entries: Entries as exported.
 * :return: {ok, count} or {ok: false, index, reason}.
 */
export async function verifyChain(entries) {
  if (!Array.isArray(entries)) return { ok: false, index: 0, reason: "the file is not a list of entries" };
  if (!entries.length) return { ok: true, count: 0 };
  let prev = GENESIS;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i] || {};
    const { hash, ...body } = entry;
    if (body.seq !== i + 1) {
      return { ok: false, index: i + 1, reason: `entry ${i + 1} is numbered ${body.seq ?? "nothing"}` };
    }
    if (body.prev !== prev) {
      return { ok: false, index: i + 1, reason: `entry ${i + 1} does not point at the entry before it` };
    }
    const want = await sha256Hex(canonical(body));
    if (want !== hash) {
      return { ok: false, index: i + 1, reason: `entry ${i + 1} was edited after it was written` };
    }
    prev = hash;
  }
  return { ok: true, count: entries.length };
}

/**
 * The message the buyer actually sends. It is the point of the exercise: the desk's answer
 * has to arrive in the conversation the buyer is already having, not in a tab.
 *
 * :param receipt: A receipt from settle().
 * :param opts: {verifyUrl} — where the supplier can check it.
 * :return: Plain text, ready to paste.
 */
export function supplierMessage(receipt, opts = {}) {
  const verify = opts.verifyUrl || "";
  const cur = receipt.currency || "USD";
  const unit = receipt.unit || "kg";
  if (receipt.verdict === "INCOMPLETE") {
    const missing = (receipt.missing && receipt.missing.length) ? receipt.missing.join(", ") : "part of the cost";
    return [
      `About ${receipt.quoteId} (${receipt.supplier}): the price cannot be compared yet.`,
      `It does not state: ${missing}.`,
      "Send those two lines and I will run the same check again the same day.",
      receipt.validUntil ? `This answer is current until ${receipt.validUntil}.` : "",
      verify ? `How the check is made: ${verify}` : "",
    ].filter(Boolean).join("\n");
  }
  const band = receipt.band || {};
  const lines = [
    `About ${receipt.quoteId} (${receipt.supplier}): ${receipt.unitPrice} ${cur}/${unit} + freight + cold chain = ${receipt.landed} landed.`,
    `The observed range for this market and month is ${band.low}–${band.high} ${cur}/${unit} (${band.samples} observations).`,
  ];
  if (receipt.verdict === "PASS") {
    lines.push(`Your unit price sits inside it, with ${receipt.flipPct}% of room to the nearest edge.`);
  } else if (receipt.verdict === "FAIL") {
    lines.push(`Your unit price sits ${Math.abs(receipt.deltaPct)}% outside it, so I cannot take it at this price today.`);
  }
  lines.push(`Checked at ${receipt.issuedAt}${receipt.validUntil ? `, current until ${receipt.validUntil}` : ""}.`);
  lines.push(`Receipt ${receipt.receiptId} — the check can be reproduced without trusting me: ${verify}`);
  return lines.join("\n");
}

/**
 * A ledger stored in one browser. Nothing leaves the device: export is a file download and
 * verification happens in the browser that opens the file.
 */
export class DeskLedger {
  constructor(storage, key) {
    this.storage = storage;
    this.key = key;
    this.entries = [];
    this.load();
  }

  load() {
    if (!this.storage) return false;
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      this.entries = Array.isArray(parsed.entries) ? parsed.entries : [];
      return true;
    } catch {
      this.entries = [];
      return false;
    }
  }

  save() {
    if (!this.storage) return false;
    try {
      this.storage.setItem(this.key, JSON.stringify({ version: LEDGER_VERSION, entries: this.entries }));
      return true;
    } catch {
      return false;
    }
  }

  /** Append a receipt; returns the new entry. */
  async add(receipt) {
    const next = await appendEntry(this.entries, receipt);
    this.entries = next;
    this.save();
    return next[next.length - 1];
  }

  /** The exportable document. The desk block says which board produced the entries. */
  exportDoc(desk) {
    return {
      version: LEDGER_VERSION,
      kind: "oneload.decision-ledger",
      desk: desk || null,
      entries: this.entries,
    };
  }

  verify() {
    return verifyChain(this.entries);
  }
}