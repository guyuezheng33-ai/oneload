// RFC 8785 JSON Canonicalization Scheme (JCS), the subset the protocol actually needs.
//
// Why this file exists: every signature over JSON is a signature over *bytes*, so two
// implementations that disagree by one space would produce receipts that verify nowhere.
// JCS is the tie-breaker: keys sorted by UTF-16 code units, no insignificant whitespace,
// numbers in ECMAScript Number::toString form, strings escaped minimally.
//
// Limits stated rather than hidden: a lone surrogate is rejected (JCS forbids emitting
// unpaired surrogates), and non-finite numbers throw instead of becoming `null`.

const CONTROL = /[\u0000-\u001f]/;

function quoteString(value) {
  // JSON.stringify escapes quotes, backslashes and control characters, and leaves everything
  // else alone. JCS wants \u00XX for the C0 range, which JSON.stringify already emits, and
  // wants non-ASCII written as itself, which JSON.stringify also does for well-formed pairs.
  const out = JSON.stringify(value);
  if (out === undefined) throw new Error("jcs: unsupported string value");
  if (/[\ud800-\udbff](?![\udc00-\udfff])/.test(out) || /(?<![\ud800-\udbff])[\udc00-\udfff]/.test(out)) {
    throw new Error("jcs: lone surrogate is not canonicalizable");
  }
  return out;
}

function numberToString(value) {
  if (!Number.isFinite(value)) throw new Error("jcs: non-finite number");
  if (Object.is(value, -0)) return "0";
  // String() on a Number is ECMAScript Number::toString, which is exactly what JCS adopts.
  return String(value);
}

export function canonicalize(value) {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "boolean") return value ? "true" : "false";
  if (type === "number") return numberToString(value);
  if (type === "string") return quoteString(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalize(item)).join(",")}]`;
  if (type === "object") {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const body = keys.map((key) => `${quoteString(key)}:${canonicalize(value[key])}`).join(",");
    return `{${body}}`;
  }
  throw new Error(`jcs: cannot canonicalize ${type}`);
}

/** The bytes that get signed, as a UTF-8 buffer. */
export function canonicalBytes(value) {
  return Buffer.from(canonicalize(value), "utf8");
}

/** Assert that a string already looks canonical, so callers cannot smuggle formatting in. */
export function isCanonical(text) {
  return canonicalize(JSON.parse(text)) === text;
}

export const __testing = { numberToString, quoteString, CONTROL };
