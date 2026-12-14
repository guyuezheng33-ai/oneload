// How long a receipt stays a statement about today.
//
// The rule is a policy, not a measurement, and the receipt prints it in those words:
// a supplier's quote is treated as firm for 48 hours after the desk answers it. That is
// roughly how long a verbal price survives a market week, and it is the honest unit here —
// the desk's band is built from monthly observations, so a verdict is always a statement
// about a moment, never a standing truth.
//
// Nothing in this file guesses. A receipt without a window (issued before this rule) is
// treated as having no window at all, so old evidence keeps verifying instead of silently
// turning invalid.

export const VALIDITY_HOURS = 48;

export const VALIDITY_POLICY =
  "This receipt says what one quote looked like at one moment. The desk treats it as current "
  + `for ${VALIDITY_HOURS} hours, then as a record of a past decision: it still verifies, `
  + "it no longer locks a price.";

/**
 * When a receipt issued at `issuedAt` stops being current.
 *
 * :param issuedAt: ISO 8601 timestamp.
 * :param hours: Window length in hours; defaults to the desk policy.
 * :return: ISO 8601 timestamp, or null when `issuedAt` cannot be parsed.
 */
export function validUntil(issuedAt, hours = VALIDITY_HOURS) {
  const start = Date.parse(issuedAt);
  if (!Number.isFinite(start)) return null;
  return new Date(start + hours * 3600 * 1000).toISOString();
}

/**
 * Whether a receipt has lapsed at `now`.
 *
 * :param validUntilIso: The window end carried by the receipt, or null.
 * :param nowIso: The instant to judge against.
 * :return: true only when both ends parse and now is past the window.
 */
export function isLapsed(validUntilIso, nowIso) {
  if (!validUntilIso) return false;
  const end = Date.parse(validUntilIso);
  const now = Date.parse(nowIso);
  if (!Number.isFinite(end) || !Number.isFinite(now)) return false;
  return now > end;
}

/**
 * Hours left in a window, rounded down; null when there is no window.
 */
export function hoursLeft(validUntilIso, nowIso) {
  if (!validUntilIso) return null;
  const end = Date.parse(validUntilIso);
  const now = Date.parse(nowIso);
  if (!Number.isFinite(end) || !Number.isFinite(now)) return null;
  return Math.floor((end - now) / 3600000);
}

/**
 * The three states a receipt can be in, in the words the page prints.
 */
export function receiptState(validUntilIso, nowIso) {
  if (!validUntilIso) return "no-window";
  return isLapsed(validUntilIso, nowIso) ? "lapsed" : "current";
}