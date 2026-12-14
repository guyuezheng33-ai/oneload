// Three tiers, decided before any work is done, and always explainable.
//
// untrusted   -> 401 untrusted_peer          (a refusal is a product output, not an exception)
// unverified  -> read-only, 5 req/min        (we know who you are, we have not seen your evidence)
// attested    -> full, 20 req/min            (a third party verified at least one receipt)
// trusted_peer-> full + batch + queue, 60/min (you are in our peers.json, with a pinned key)
//
// No stars, no scores: the ledger records sessions and disputes, and the tier is derived from
// that record rather than assigned by anyone's opinion.
import { readFileSync } from "node:fs";

export const TIERS = ["untrusted", "unverified", "attested", "trusted_peer"];

export const POLICY = {
  untrusted: { allow: false, status: 401, code: "untrusted_peer", ratePerMin: 0, readOnly: true },
  unverified: { allow: true, status: 200, code: "ok", ratePerMin: 5, readOnly: true },
  attested: { allow: true, status: 200, code: "ok", ratePerMin: 20, readOnly: false },
  trusted_peer: { allow: true, status: 200, code: "ok", ratePerMin: 60, readOnly: false },
};

export function loadPeers(file) {
  const doc = JSON.parse(readFileSync(file, "utf8"));
  const allow = new Map((doc.allow || []).map((entry) => [entry.origin, entry]));
  const deny = new Set((doc.deny || []).map((entry) => entry.origin));
  return {
    doc,
    origin: doc.origin,
    resolve(origin) {
      if (!origin) return { tier: "untrusted", reason: "no_origin" };
      if (deny.has(origin)) return { tier: "untrusted", reason: "denied" };
      const entry = allow.get(origin);
      if (!entry) return { tier: "untrusted", reason: "not_in_allowlist" };
      return { tier: entry.tier || "untrusted", reason: "allowlisted", entry };
    },
  };
}

/** Decide what a requester at this tier may do with this capability. */
export function decide(tier, { capabilityDeclared }) {
  const policy = POLICY[tier] || POLICY.untrusted;
  if (!policy.allow) return { allow: false, status: policy.status, code: policy.code, ratePerMin: 0 };
  if (!capabilityDeclared) return { allow: false, status: 404, code: "capability_not_declared", ratePerMin: policy.ratePerMin };
  return { allow: true, status: 200, code: "ok", ratePerMin: policy.ratePerMin, readOnly: policy.readOnly };
}

/** Derive a tier from a ledger, so a site's own history can promote a peer without opinions. */
export function deriveTierFromLedger(entries, origin, { attestations = 0 } = {}) {
  const mine = entries.filter((row) => row.requester === origin);
  if (mine.length === 0) return "unverified";
  const clean = mine.filter((row) => row.dispute === 0).length;
  if (attestations > 0 && clean === mine.length && mine.length >= 3) return "trusted_peer";
  if (attestations > 0) return "attested";
  return "unverified";
}
