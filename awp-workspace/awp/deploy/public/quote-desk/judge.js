// The verdict, as a function: data in, structured conclusion out.
//
// This file is the single deterministic rule authority shared by two surfaces:
//   1. the browser static desk (awp/deploy/public/quote-desk/judge.js, loaded by
//      script.js) for the five Philippine tomato quotes;
//   2. the AWP protocol capability quote.band (awp/caps/quote_band.mjs imports this
//      file via ../../quote_desk/judge.js), so the protocol path runs the same rules.
// The two physical copies are kept byte-identical; tools/verify_deploy.mjs checks that.
// The Python engine quote_desk_v2 is a separate implementation with its own parity
// artifacts (verdict_parity_js.json, 494/494); it is not this file.

const round1 = (value) => Math.round(value * 10) / 10;
const round2 = (value) => Math.round(value * 100) / 100;

/**
 * Weigh one quote against one band.
 *
 * :param quote: {id, supplier, origin, unitPrice, freight, coldChain, certificate, leadDays}.
 * :param band: {id, origin, low, high, median, samples, season, outOfSample}.
 * :param month: The month the band was fitted on; printed, and used only as context.
 * :return: {verdict, landed, unitPrice, deltaPct, flipPct, checks, missing}.
 */
export function judgeQuote(quote, band, month) {
  const checks = [];
  const missing = [];
  if (quote.freight === null || quote.freight === undefined) missing.push("freight");
  if (quote.coldChain === null || quote.coldChain === undefined) missing.push("cold-chain surcharge");
  if (!quote.certificate) missing.push("origin certificate");

  let landed = null;
  if (missing.length) {
    checks.push({
      name: "definition",
      status: "fail",
      detail: `This quote leaves out: ${missing.join(", ")}. A price with holes cannot be compared to a landed price.`,
    });
  } else {
    landed = round2(quote.unitPrice + quote.freight + quote.coldChain);
    checks.push({
      name: "definition",
      status: "pass",
      detail: `All three cost lines are present: unit ${quote.unitPrice} + freight ${quote.freight} + cold chain ${quote.coldChain} = landed ${landed}.`,
    });
  }

  const season = band.season || { label: "unknown", medianIndex: null };
  // The band may be served in a later phase than the month it was fitted on (the December
  // phase is the November band times the re-estimated 0.906), so the receipt names the month
  // the numbers were actually judged against, not the fitting month.
  const bandMonth = season.month ?? month;
  checks.push({
    name: "season",
    status: "info",
    detail: season.medianIndex === null
      ? `No monthly index was built for ${band.origin}.`
      : `Month ${bandMonth} runs at ${season.medianIndex} times the all-month median in ${band.origin} (${season.label}). `
        + "Recorded as context, not as a gate: the band is already fitted on this month.",
  });

  // The band speaks about the produce, not about delivery. A landed total compared with a
  // retail range would fail every honest quote that carries freight, and pass every quote
  // that hides it, so the comparison runs on the unit price and the receipt says so.
  //
  // A quote with holes is not compared at all: its unit price would still produce a delta,
  // and a delta printed beside an INCOMPLETE verdict reads as a price judgement.
  let deltaPct = null;
  const quoted = quote.unitPrice;
  if (!missing.length) {
    if (quoted < band.low) {
      deltaPct = -round1(((band.low - quoted) / band.low) * 100);
      checks.push({
        name: "band",
        status: "fail",
        detail: `Unit price ${quoted} is ${Math.abs(deltaPct)}% below the observed range ${band.low}-${band.high} `
          + `for ${band.origin}, month ${month} (${band.samples} observations). A price under the range is a question, not a bargain.`,
      });
    } else if (quoted > band.high) {
      deltaPct = round1(((quoted - band.high) / band.high) * 100);
      checks.push({
        name: "band",
        status: "fail",
        detail: `Unit price ${quoted} is ${deltaPct}% above the observed range ${band.low}-${band.high} `
          + `for ${band.origin}, month ${month} (${band.samples} observations).`,
      });
    } else {
      checks.push({
        name: "band",
        status: "pass",
        detail: `Unit price ${quoted} sits inside the observed range ${band.low}-${band.high} `
          + `for ${band.origin}, ${band.window || `the 12 months to ${band.asOf}`} (${band.samples} observations, `
          + `${band.outOfSample.coverage}% of held-out markets inside the same range).`,
      });
    }
  }

  let verdict = "PASS";
  if (missing.length) verdict = "INCOMPLETE";
  else if (checks.some((check) => check.status === "fail")) verdict = "FAIL";

  // How far this PASS could move before it flips: the smaller distance to either edge of
  // the range. A verdict without a flip point invites the reader to treat it as permanent.
  let flipPct = null;
  if (verdict === "PASS") {
    const toLow = ((quoted - band.low) / band.low) * 100;
    const toHigh = ((band.high - quoted) / band.high) * 100;
    flipPct = round1(Math.min(toLow, toHigh));
  }

  return { verdict, landed, unitPrice: quoted, deltaPct, flipPct, checks, missing };
}
