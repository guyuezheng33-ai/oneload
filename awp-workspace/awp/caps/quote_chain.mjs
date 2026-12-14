// quote.chain — the three-hop path, as a capability rather than a demo script.
//
// A buyer's agent calls this site (A). A does not answer from memory: it calls supplier B for the
// verdict, verifies B's response and receipt, then hands that receipt to arbiter C and verifies
// C's answer in turn. The output carries both hop receipts, so a third party can re-check every
// link offline without trusting A's word for any of them.
//
// Honest limit: this capability is not deterministic at the byte level, because hop receipts carry
// their own ids and timestamps. Its method document says so; the *children* are deterministic.
export const name = "quote.chain";
export const version = "1.0";
export const limits = { max_input_kb: 64, rate_per_min: 10, deterministic: false };

let supplierOrigin = null;
let arbiterOrigin = null;

export function bindMethod(methodDoc) {
  supplierOrigin = methodDoc.supplier_origin;
  arbiterOrigin = methodDoc.arbiter_origin;
  if (!supplierOrigin || !arbiterOrigin) throw new Error("quote.chain: method document must name both peers");
}

export async function run(body, ctx) {
  const outbound = ctx && ctx.outbound;
  if (!outbound) throw new Error("quote.chain: no outbound channel configured");
  const quote = body && body.quote;
  if (!quote || typeof quote !== "object") throw new Error("quote.chain: body.quote is required");

  const hop1 = await outbound.call({
    origin: supplierOrigin,
    capability: "quote.band",
    body: { quote, band_id: body.band_id || "band-phl-11", month: body.month || 11 },
  });

  const hop2 = await outbound.call({
    origin: arbiterOrigin,
    capability: "trust.attest",
    body: { receipt: hop1.receipt, public_raw: hop1.publicRaw },
  });
  if (!hop2.response.output || hop2.response.output.valid !== true) {
    throw new Error(`quote.chain: arbiter did not accept hop 1 (${JSON.stringify(hop2.response.output)})`);
  }

  const first = hop1.response.output;
  const output = {
    capability: `${name}@${version}`,
    band_id: first.band_id,
    verdict: first.verdict,
    unit_price: first.unit_price,
    landed: first.landed,
    delta_pct: first.delta_pct,
    flip_pct: first.flip_pct,
    band: first.band,
    invariants: { every_hop_verified: true, path: "A->B->C", attestation: hop2.response.output.valid },
    hops: [
      { hop: 1, origin: hop1.origin, agent_id: hop1.agentId, capability: "quote.band", receipt_id: hop1.receiptId, output_hash: hop1.receipt.output_hash, key_id: hop1.keyId },
      { hop: 2, origin: hop2.origin, agent_id: hop2.agentId, capability: "trust.attest", receipt_id: hop2.receiptId, output_hash: hop2.receipt.output_hash, key_id: hop2.keyId },
    ],
  };

  const inputs = {
    band_id: first.band_id,
    supplier_origin: hop1.origin,
    arbiter_origin: hop2.origin,
    hop_receipts: [ { receipt_id: hop1.receiptId, output_hash: hop1.receipt.output_hash }, { receipt_id: hop2.receiptId, output_hash: hop2.receipt.output_hash } ],
  };
  return { output, inputs };
}

export const recomputeDoc = {
  entrypoint: "node awp/tools/call.mjs --cap quote.chain",
  command: "node awp/conformance/run.py --only C15",
  mode: "verify_children",
  note: "This capability composes two deterministic calls. Its own output binds both child receipts by id and hash, so a third party verifies the children offline instead of re-running A.",
};
