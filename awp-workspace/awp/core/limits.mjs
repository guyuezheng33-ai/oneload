// Budgets that are enforced rather than promised: body size, request age, nonce reuse, rate.
//
// These are the four ways a stateless HTTP endpoint gets abused, and each has a documented
// rejection code so a caller can tell "you sent too much" from "you sent it twice".
export class NonceStore {
  constructor({ ttlMs = 600_000, now = () => Date.now() } = {}) {
    this.ttlMs = ttlMs;
    this.now = now;
    this.seen = new Map();
  }

  /** true when this nonce is fresh; false when it is a replay inside the window. */
  take(nonce, scope = "") {
    const key = `${scope}|${nonce}`;
    const at = this.now();
    const previous = this.seen.get(key);
    if (previous && at - previous < this.ttlMs) return false;
    this.seen.set(key, at);
    for (const [entry, stamp] of this.seen) {
      if (at - stamp >= this.ttlMs) this.seen.delete(entry);
    }
    return true;
  }
}

export class RateWindow {
  constructor({ windowMs = 60_000, now = () => Date.now() } = {}) {
    this.windowMs = windowMs;
    this.now = now;
    this.hits = new Map();
  }

  /** Record a hit and return {allowed, remaining, retryAfterSec}. */
  hit(key, limit) {
    if (limit <= 0) return { allowed: false, remaining: 0, retryAfterSec: 60 };
    const at = this.now();
    const bucket = this.hits.get(key) || [];
    const fresh = bucket.filter((stamp) => at - stamp < this.windowMs);
    if (fresh.length >= limit) {
      const oldest = fresh[0];
      return { allowed: false, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((this.windowMs - (at - oldest)) / 1000)) };
    }
    fresh.push(at);
    this.hits.set(key, fresh);
    return { allowed: true, remaining: limit - fresh.length, retryAfterSec: 0 };
  }
}

export function checkRequestAge(ts, { now = Date.now(), windowMs = 120_000 } = {}) {
  const stamp = Date.parse(ts);
  if (Number.isNaN(stamp)) return { ok: false, code: "ts_malformed" };
  const skew = Math.abs(now - stamp);
  if (skew > windowMs) return { ok: false, code: "stale_request", skewMs: skew };
  return { ok: true, skewMs: skew };
}

export function checkBodySize(bytes, maxKb) {
  const limit = maxKb * 1024;
  if (bytes > limit) return { ok: false, code: "payload_too_large", limit, got: bytes };
  return { ok: true, limit, got: bytes };
}
