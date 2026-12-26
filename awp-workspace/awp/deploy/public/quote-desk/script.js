// The desk's business rules live here, once. The page, the site actions and the tests
// all call the same methods, so no rule is copied a second time.
import { DESK } from "./data/quotes.js";
import { CORRIDOR2 } from "./data/corridor2.js";
import { judgeQuote } from "./judge.js";
import { VALIDITY_HOURS, VALIDITY_POLICY, isLapsed, validUntil } from "./expiry.js";
import { EVIDENCE } from "./data/evidence-age.js";
import { evidenceAge, evidenceSentence, isIsoDate } from "./evidence-age.js";

// One container load of tomato is the lot the desk quotes against: twenty tonnes, the size a
// Singapore importer actually books on this corridor. It is a constant of the desk, not a
// quantity read from anywhere, so an acceptance can reconcile against it without guessing.
const LOT_KG = 20000;

const round2 = (value) => Math.round(value * 100) / 100;
const round1 = (value) => Math.round(value * 10) / 10;
const BOOTSTRAP_RESAMPLES = 2000;
const BOOTSTRAP_SEED = 42;

/** A deterministic PRNG, so the same desk always reports the same interval. */
function mulberry32(seed) {
  let state = seed;
  return function next() {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return round2(value);
}

function percentile(sorted, fraction) {
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round(fraction * (sorted.length - 1))));
  return sorted[index];
}

/**
 * One procurement desk: quotes on one side, a price band on the other, receipts in between.
 */
export class QuoteDeskPage {
  /**
   * :param data: The desk data, shaped like data/quotes.js.
   * :param clock: Returns an ISO timestamp. Tests pass a fixed one, so receipts repeat.
   * :param storage: Optional browser storage for receipts and orders. Null in tests, so a
   *   test run leaves nothing behind and nothing is hidden from it.
   */
  constructor(data = DESK, clock = () => new Date().toISOString(), storage = null) {
    this.data = data;
    this.clock = clock;
    this.storage = storage;
    this.version = 0;
    this.seq = 0;
    this.orderSeq = 0;
    this.results = {};
    this.order = null;
    // The trade closes here: an acceptance records what arrived against what was locked.
    this.acceptance = null;
    // The buyer's ceiling lives here and nowhere else: not in a tool schema, not in a tool
    // result, not in any prompt. checkOrder enforces it without restating the number, so a
    // model that reads the refusal still does not learn what the visitor is willing to pay.
    // It is also deliberately not persisted: a ceiling belongs to this page, not to this browser.
    this.ceiling = null;
    if (this.storage) this.restore();
  }

  /** The storage slot for this desk. Item name only, no prices, no ceiling. */
  storageKey() {
    return `quote_desk:v1:${(this.data && this.data.item) || "desk"}`;
  }

  /**
   * Bring back the receipts and the order from this browser, if any. A receipt that cannot
   * survive a reload is not a receipt: it is a message.
   *
   * :return: true when something was restored.
   */
  restore() {
    if (!this.storage) return false;
    try {
      const raw = this.storage.getItem(this.storageKey());
      if (!raw) return false;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== "object") return false;
      this.results = saved.results && typeof saved.results === "object" ? saved.results : {};
      this.order = saved.order && typeof saved.order === "object" ? saved.order : null;
      this.acceptance = saved.acceptance && typeof saved.acceptance === "object" ? saved.acceptance : null;
      this.seq = Number.isInteger(saved.seq) ? saved.seq : Object.keys(this.results).length;
      this.orderSeq = Number.isInteger(saved.orderSeq) ? saved.orderSeq : (this.order ? 1 : 0);
      // The version is restored too, so a receipt's deskVersion still matches and the lock
      // guard keeps refusing stale reads instead of quietly accepting them.
      this.version = Number.isInteger(saved.version) ? saved.version : 0;
      return true;
    } catch {
      return false;
    }
  }

  /** Write receipts and the order back to this browser. Never writes the ceiling. */
  persist() {
    if (!this.storage) return false;
    try {
      this.storage.setItem(this.storageKey(), JSON.stringify({
        seq: this.seq,
        orderSeq: this.orderSeq,
        version: this.version,
        results: this.results,
        order: this.order,
        acceptance: this.acceptance,
      }));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Set the buyer's ceiling. Page-only: it is not a site action, so no assistant and no
   * partner can read it.
   *
   * :param value: A positive number of currency units per unit, or null to clear it.
   * :return: {ok: true, ceiling} or {ok: false, reason, field}.
   */
  setCeiling(value) {
    if (value === null || value === "") {
      this.ceiling = null;
      this.version += 1;
      return { ok: true, ceiling: null };
    }
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) {
      return { ok: false, reason: "The ceiling must be a positive number.", field: "ceiling" };
    }
    this.ceiling = round2(number);
    this.version += 1;
    return { ok: true, ceiling: this.ceiling };
  }

  /** Whether a ceiling is set. The value itself never crosses this method. */
  ceilingSet() {
    return this.ceiling !== null;
  }

  /**
   * Everything the page shows and every read action returns. No rules run here.
   */
  getState() {
    const quotes = this.data.quotes.map((quote) => {
      const receipt = this.results[quote.id];
      return {
        id: quote.id,
        supplier: quote.supplier,
        origin: quote.origin,
        unitPrice: quote.unitPrice,
        freight: quote.freight,
        coldChain: quote.coldChain,
        certificate: quote.certificate,
        leadDays: quote.leadDays,
        landed: receipt ? receipt.landed : null,
        verdict: receipt ? receipt.verdict : "UNSETTLED",
        receiptId: receipt ? receipt.receiptId : null,
        validUntil: receipt ? receipt.validUntil ?? null : null,
        evidenceTier: receipt && receipt.evidence ? receipt.evidence.tier : null,
      };
    });
    const board = this.primaryBand();
    return {
      asOf: this.data.asOf,
      // How old the band's newest price is: on the date the worked quotes carry, and today.
      evidence: board ? {
        boardQuoteDate: board.band.asOf,
        board: evidenceAge(board.band, board.band.asOf),
        today: evidenceAge(board.band, String(this.clock()).slice(0, 10)),
      } : null,
      item: this.data.item,
      month: this.data.month,
      currency: this.data.currency,
      unit: this.data.unit,
      market: this.data.market,
      version: this.version,
      quotes,
      order: this.order,
      summary: this.deskSummary(),
      baseline: this.baseline(),
      bands: this.bandState(),
      // A flag, never the number: this object is what a tool returns to a model.
      privateContext: {
        ceilingSet: this.ceilingSet(),
        note: "The buyer's ceiling is set on the page and enforced there. It is not returned here, "
          + "not carried by any tool, and not sent to a partner site.",
      },
      sources: this.data.sources,
    };
  }

  /**
   * The bands in play, with the sample size and the out-of-sample check behind each one.
   *
   * :return: [{id, origin, scope, low, high, median, samples, window, season, coverage, method}].
   */
  bandState() {
    return Object.entries(this.data.bands).map(([id, band]) => ({
      id,
      origin: band.origin,
      scope: band.scope,
      low: band.low,
      high: band.high,
      median: band.median,
      ciLow: band.ci_low,
      ciHigh: band.ci_high,
      samples: band.samples,
      window: band.window,
      season: band.season,
      coverage: band.outOfSample.coverage,
      coverageSamples: band.outOfSample.n,
      method: band.method,
    }));
  }

  /**
   * The baseline this desk is measured against: rank every quote by the advertised unit
   * price, the way a buyer does without a receipt. The difference is the whole point.
   *
   * :return: {samples, naive_pick, naive_unit, desk_pick, desk_landed, differs, method}.
   */
  baseline() {
    const naive = [...this.data.quotes].sort((a, b) => a.unitPrice - b.unitPrice)[0];
    const passed = this.data.quotes
      .filter((quote) => this.results[quote.id] && this.results[quote.id].verdict === "PASS")
      .sort((a, b) => this.results[a.id].landed - this.results[b.id].landed);
    const settled = this.data.quotes.filter((quote) => this.results[quote.id]).length;
    const deskPick = passed.length ? passed[0].id : null;
    return {
      samples: settled,
      naive_pick: naive ? naive.id : null,
      naive_unit: naive ? naive.unitPrice : null,
      desk_pick: deskPick,
      desk_landed: deskPick ? this.results[deskPick].landed : null,
      differs: Boolean(naive && deskPick && naive.id !== deskPick),
      method: "baseline ranks every quote by advertised unit price; the desk ranks settled PASS quotes by landed price",
    };
  }

  /**
   * The only computed estimate on the desk: where the comparable prices sit, with an
   * interval and the count behind it. It resamples the settled PASS quotes, so its scope
   * is this desk, not the market, and it says so in `method`.
   *
   * :return: {samples, median, ci_low, ci_high, resamples, seed, method}.
   */
  deskSummary() {
    const landed = Object.values(this.results)
      .filter((receipt) => receipt.verdict === "PASS" && receipt.landed !== null)
      .map((receipt) => receipt.landed);
    if (!landed.length) {
      return {
        samples: 0,
        median: null,
        ci_low: null,
        ci_high: null,
        resamples: 0,
        seed: BOOTSTRAP_SEED,
        method: "no quote has passed yet, so there is nothing to estimate",
      };
    }
    const random = mulberry32(BOOTSTRAP_SEED);
    const medians = [];
    for (let round = 0; round < BOOTSTRAP_RESAMPLES; round += 1) {
      const sample = [];
      for (let i = 0; i < landed.length; i += 1) {
        sample.push(landed[Math.floor(random() * landed.length)]);
      }
      medians.push(median(sample));
    }
    const sorted = [...medians].sort((a, b) => a - b);
    const ciLow = round2(percentile(sorted, 0.025));
    const ciHigh = round2(percentile(sorted, 0.975));
    return {
      samples: landed.length,
      median: median(landed),
      ci_low: ciLow,
      ci_high: ciHigh,
      resamples: BOOTSTRAP_RESAMPLES,
      seed: BOOTSTRAP_SEED,
      method: "bootstrap over this desk's settled PASS quotes, "
        + `${BOOTSTRAP_RESAMPLES} resamples, seed ${BOOTSTRAP_SEED}; scope is this desk, not a market index`,
    };
  }

  /** The quote ids a caller may name. Keeps tool schemas from inventing one. */
  quoteIds() {
    return this.data.quotes.map((quote) => quote.id);
  }

  /** The band a typed quote is judged against: the first one on this desk. */
  primaryBand() {
    const id = Object.keys(this.data.bands || {})[0];
    return id ? { id, band: this.data.bands[id] } : null;
  }

  /**
   * How old the price evidence behind the desk's band is on a given date, and what that age
   * allows. Reads only; nothing is written.
   *
   * :param quoteDate: YYYY-MM-DD; defaults to today.
   * :return: {ok: true, band, evidence, sentence, boardQuoteDate} or {ok: false, reason, field}.
   */
  evidenceFor(quoteDate) {
    const board = this.primaryBand();
    if (!board) return { ok: false, reason: "No price band is loaded.", field: "band" };
    const date = quoteDate || String(this.clock()).slice(0, 10);
    if (!isIsoDate(date)) return { ok: false, reason: "Give the date as YYYY-MM-DD.", field: "quoteDate" };
    const evidence = evidenceAge(board.band, date);
    if (!evidence) {
      return {
        ok: false,
        reason: "This band carries no fitted decay, so the desk states no age rule for it.",
        field: "band",
      };
    }
    return {
      ok: true,
      band: board.id,
      evidence,
      sentence: evidenceSentence(evidence),
      boardQuoteDate: board.band.asOf,
    };
  }

  /**
   * Take a supplier's re-quote for one of the board's quotes and write a fresh receipt for it.
   *
   * The re-quote is what the supplier answered when asked again; this method does not invent a
   * price and does not touch the band. What it changes is the date the evidence is measured from:
   * a quote dated to the band's own month carries fresh evidence, the same quote re-asked today
   * carries the band's age today. That is the whole mechanism behind "ask again before you lock":
   * the market band ages by the calendar, and only a new answer moves the quote forward with it.
   *
   * The receipt it replaces is kept in requoteTrail, so the refused one stays on the record
   * beside the one that followed it.
   *
   * :param quoteId: One of quoteIds().
   * :param requote: {asOf, unitPrice, freight, coldChain, certificate, leadDays, supplier, basis}.
   * :return: {ok: true, receipt, version, moved, requote} or {ok: false, reason, field}.
   */
  requoteAndRecord(quoteId, requote) {
    const board = this.data.quotes.find((item) => item.id === quoteId);
    const primary = this.primaryBand();
    if (!board) return { ok: false, reason: `No quote ${quoteId} on this board.`, field: "quoteId" };
    if (!primary) return { ok: false, reason: "No price band is loaded.", field: "band" };
    if (!requote || !isIsoDate(requote.asOf)) {
      return {
        ok: false,
        reason: "A re-quote carries the date it was made for, as YYYY-MM-DD.",
        field: "requote",
      };
    }
    if (!Number.isFinite(requote.unitPrice)) {
      return { ok: false, reason: "A re-quote carries a unit price.", field: "unitPrice" };
    }

    const priced = {
      ...board,
      unitPrice: requote.unitPrice,
      freight: requote.freight,
      coldChain: requote.coldChain,
      certificate: requote.certificate,
      leadDays: requote.leadDays,
      quoteDate: requote.asOf,
    };

    this.requoteTrail ||= {};
    const trail = (this.requoteTrail[quoteId] ||= []);
    if (this.results[quoteId]) trail.push(this.results[quoteId]);

    const result = this.record(priced, primary.band);
    if (!result.ok) return result;

    return {
      ...result,
      moved: round2(requote.unitPrice - board.unitPrice),
      requote: {
        quoteId,
        supplier: requote.supplier || board.supplier,
        asOf: requote.asOf,
        boardUnitPrice: board.unitPrice,
        unitPrice: requote.unitPrice,
        basis: requote.basis || null,
      },
    };
  }

  /**
   * Settle one quote: what it left out, whether its origin is in season, and where its
   * landed price sits against the public band. Returns a receipt, not a score.
   *
   * :param quoteId: One of quoteIds().
   * :return: {ok: true, receipt, version} or {ok: false, reason, field}.
   */
  settle(quoteId) {
    const quote = this.data.quotes.find((item) => item.id === quoteId);
    if (!quote) {
      return { ok: false, reason: `No quote ${quoteId} on this desk.`, field: "quoteId" };
    }
    const band = this.data.bands[quote.band];
    if (!band) {
      return { ok: false, reason: `No price band defined for ${quoteId}.`, field: "quoteId" };
    }
    return this.record(quote, band);
  }

  /**
   * Settle a quote the visitor typed in: the same rule, the same receipt shape, an id of its
   * own (`Y-001`, `Y-002`, …). A blank cost line stays blank on purpose, so the verdict comes
   * back INCOMPLETE instead of being filled in for the visitor.
   *
   * :param input: {unitPrice, freight, coldChain, certificate}.
   * :return: {ok: true, receipt, version} or {ok: false, reason, field}.
   */
  settleCustom(input) {
    const bandId = Object.keys(this.data.bands)[0];
    const band = this.data.bands[bandId];
    if (!band) {
      return { ok: false, reason: "No price band is loaded, so there is nothing to judge against.", field: "band" };
    }
    const number = (value) => {
      if (value === "" || value === null || value === undefined) return null;
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    };
    const unitPrice = number(input && input.unitPrice);
    if (unitPrice === null || unitPrice <= 0) {
      return { ok: false, reason: "Enter the unit price in USD per kg — that is the number the band judges.", field: "unitPrice" };
    }
    const freight = number(input.freight);
    const coldChain = number(input.coldChain);
    if (freight !== null && freight < 0) {
      return { ok: false, reason: "Freight cannot be negative.", field: "freight" };
    }
    if (coldChain !== null && coldChain < 0) {
      return { ok: false, reason: "The cold-chain surcharge cannot be negative.", field: "coldChain" };
    }
    // A typed quote may carry its own date; the page sends today's. Without one it is judged on
    // the date the worked quotes carry, so older callers see no change.
    let quoteDate = null;
    if (input && input.quoteDate !== undefined && input.quoteDate !== null && input.quoteDate !== "") {
      if (!isIsoDate(input.quoteDate)) {
        return { ok: false, reason: "Enter the quote date as YYYY-MM-DD.", field: "quoteDate" };
      }
      quoteDate = input.quoteDate;
      const evidence = evidenceAge(band, quoteDate);
      if (evidence && evidence.ageDays < 0) {
        return {
          ok: false,
          reason: `This band's newest price is from ${band.asOfFreshest}, after ${quoteDate}. `
            + "A quote is judged only against prices that existed on its date.",
          field: "quoteDate",
        };
      }
      if (evidence && evidence.tier === "expired") {
        return {
          ok: false,
          reason: `This band's newest price is from ${band.asOfFreshest}, ${evidence.ageDays} days before ${quoteDate}. `
            + `After ${EVIDENCE.tiers.stale_max} days the desk declines to price on it: a food price expires, `
            + "and that includes the desk's own. "
            + `To replay it on a day the desk still priced this band, date it between ${band.asOfFreshest} and ${evidence.pricedUntil}.`,
          field: "quoteDate",
        };
      }
    }
    const used = Object.keys(this.results).filter((id) => id.startsWith("Y-")).length;
    const quote = {
      id: `Y-${String(used + 1).padStart(3, "0")}`,
      supplier: "Your quote",
      origin: band.origin,
      band: bandId,
      unitPrice,
      freight,
      coldChain,
      certificate: Boolean(input && input.certificate),
      leadDays: null,
      quoteDate,
    };
    return this.record(quote, band);
  }

  /**
   * Price-check a quote without settling it: the read another site's assistant may call
   * through this desk's action bridge. It runs settleCustom on a scratch copy of this desk, so
   * the rule, the band, the evidence age and every refusal are the page's own, while this
   * desk's receipts, ledger, order and version stay as they are. No receipt is issued, nothing
   * can be locked from the answer, and the buyer's ceiling is never read.
   *
   * :param input: {unitPrice, freight, coldChain, certificate, quoteDate}. A line the quote does
   *   not state is left out and stays out. quoteDate defaults to today, not to the worked
   *   quotes' date, because a check is about a price someone is holding now.
   * :return: {ok: true, issued: false, verdict, landed, band, evidence, ...} or
   *   {ok: false, reason, field}.
   */
  checkQuote(input) {
    const args = input && typeof input === "object" ? input : {};
    const scratch = new QuoteDeskPage(this.data, this.clock, null);
    const res = scratch.settleCustom({ ...args, quoteDate: args.quoteDate || String(this.clock()).slice(0, 10) });
    if (!res.ok) return res;
    const r = res.receipt;
    return {
      ok: true,
      issued: false,
      verdict: r.verdict,
      unitPrice: r.unitPrice,
      landed: r.landed,
      deltaPct: r.deltaPct,
      flipPct: r.flipPct,
      missing: r.missing,
      checks: r.checks,
      currency: r.currency,
      unit: r.unit,
      band: r.band,
      quoteDate: r.quoteDate,
      evidence: r.evidence,
      evidenceNote: r.evidenceNote,
      sources: r.sources,
      note: "A price check, not a receipt: nothing was recorded on the desk and nothing can be locked from it. "
        + "To keep a receipt, settle the quote on the desk's own page.",
    };
  }

  /**
   * The one place a receipt is written: used by the five worked quotes and by a typed quote,
   * so both get the same fields, the same window and the same persistence.
   *
   * :param quote: A quote object; `band` names the band it is judged against.
   * :param band: The band object from the data file.
   * :return: {ok: true, receipt, version}.
   */
  record(quote, band) {
    const judged = judgeQuote(quote, band, this.data.month);
    // The worked quotes are dated the day their band was published; a typed quote carries its own
    // date. The verdict above does not depend on it. The evidence below says how far it reaches.
    const evidence = evidenceAge(band, quote.quoteDate || band.asOf);

    this.seq += 1;
    this.version += 1;
    const issuedAt = this.clock();
    const receipt = {
      receiptId: `R-${String(this.seq).padStart(3, "0")}`,
      quoteId: quote.id,
      supplier: quote.supplier,
      origin: quote.origin,
      currency: this.data.currency,
      unit: this.data.unit,
      verdict: judged.verdict,
      landed: judged.landed,
      unitPrice: judged.unitPrice,
      deltaPct: judged.deltaPct,
      flipPct: judged.flipPct,
      missing: judged.missing,
      checks: judged.checks,
      band: {
        id: quote.band,
        origin: band.origin,
        scope: band.scope,
        low: band.low,
        high: band.high,
        median: band.median,
        samples: band.samples,
        window: band.window,
        method: band.method,
        season: band.season || { label: "unknown", medianIndex: null },
        outOfSample: band.outOfSample,
        regionalAttempt: band.regionalAttempt,
        comparedAgainst: "unit price",
      },
      // The number that carries an interval is the band's median, because that is the one
      // built from observations. A quote's landed total is arithmetic, not an estimate, so
      // it is printed with no interval rather than a borrowed one.
      uncertainty: {
        what: "the band median for this origin and month, not this quote's price",
        estimate: band.median,
        ci_low: band.ci_low,
        ci_high: band.ci_high,
        samples: band.samples,
        interval: { low: band.low, high: band.high },
        coverage: band.outOfSample.coverage,
        method: `${band.method}; out-of-sample ${band.outOfSample.inside} of ${band.outOfSample.n} `
          + `held-out market prices fall inside the same range (${band.outOfSample.coverage}%)`,
      },
      sources: this.data.sources.filter((source) => (source.bandId ? source.bandId === quote.band : true)),
      // A verdict is a statement about a moment, so the receipt says which moment and for how
      // long. The window is the desk's stated policy, printed as policy, not sold as a finding.
      validUntil: validUntil(issuedAt, VALIDITY_HOURS),
      validity: { hours: VALIDITY_HOURS, policy: VALIDITY_POLICY },
      // How old the band's newest price was on the quote's date, and what that allows. Null for a
      // band without a fitted decay (the second corridor), which then behaves as before.
      quoteDate: evidence ? evidence.quoteDate : null,
      evidence,
      evidenceNote: evidenceSentence(evidence),
      deskVersion: this.version,
      issuedAt,
    };
    this.results[quote.id] = receipt;
    this.persist();
    return { ok: true, receipt, version: this.version };
  }

  /**
   * Check whether a quote may be locked, without changing anything. The confirmation
   * dialog calls this too, so its details are the desk's own answer.
   *
   * :param args: {quoteId, receiptId}.
   * :return: {ok: true, quote, landed, receipt, verdict, sources} or {ok: false, reason}.
   */
  checkOrder(args) {
    const receipt = this.results[args && args.quoteId];
    if (!receipt) {
      return {
        ok: false,
        reason: `Quote ${args && args.quoteId} has no receipt yet. Run the settlement before locking a price.`,
        field: "quoteId",
      };
    }
    if (args.receiptId && args.receiptId !== receipt.receiptId) {
      return {
        ok: false,
        reason: `Receipt ${args.receiptId} does not belong to ${args.quoteId}; this quote carries ${receipt.receiptId}.`,
        field: "receiptId",
      };
    }
    if (receipt.verdict !== "PASS") {
      return {
        ok: false,
        reason: `${receipt.receiptId} is ${receipt.verdict}, not PASS. A price that cannot be settled is not locked.`,
        field: "receiptId",
      };
    }
    // A lapsed receipt still verifies and still proves what was decided; it is no longer a
    // statement about today, so it cannot be the thing a price is locked on.
    if (isLapsed(receipt.validUntil, this.clock())) {
      return {
        ok: false,
        reason: `${receipt.receiptId} was current until ${receipt.validUntil} and has lapsed. `
          + `A lapsed receipt is a record of a past decision, not a price: settle ${args.quoteId} again and lock the new one.`,
        field: "receiptId",
      };
    }
    // A PASS on stale evidence is shown, not signed off: the engine treats a band past the aging
    // limit as exploratory, and the desk applies the same rule to its own band.
    if (receipt.evidence && receipt.evidence.exploratory) {
      return {
        ok: false,
        reason: `${receipt.receiptId} is exploratory: on ${receipt.evidence.quoteDate} the newest price in this band `
          + `was ${receipt.evidence.ageDays} days old, past the ${EVIDENCE.tiers.aging_max}-day limit for a `
          + "contract-grade answer. The desk settles it so you can see where it sits, and does not lock a price "
          + "on evidence that old.",
        field: "evidence",
      };
    }
    // The ceiling is enforced here, in the page's own rule. The refusal deliberately does not
    // restate the number: a tool result is read by a model, and a budget is not the model's
    // to know.
    if (this.ceiling !== null && receipt.landed > this.ceiling) {
      return {
        ok: false,
        reason: "The landed price is above the ceiling you set in Private context on this page. "
          + "The desk will not lock a price over that ceiling, and it does not restate the ceiling in a tool result.",
        field: "ceiling",
      };
    }
    return {
      ok: true,
      quote: receipt.supplier,
      landed: receipt.landed,
      receipt: receipt.receiptId,
      verdict: receipt.verdict,
      sources: receipt.sources.map((source) => source.label).join("; "),
    };
  }

  /**
   * Lock a settled price. This is the one irreversible step: it writes a purchase intent
   * that carries the receipt, and the desk refuses a stale version.
   *
   * :param args: {quoteId, receiptId, expectedVersion}.
   * :return: {ok: true, order, version} or {ok: false, reason, field}.
   */
  lockOrder(args) {
    if (!args || args.expectedVersion === undefined || args.expectedVersion === null) {
      return { ok: false, reason: "expectedVersion is required: read the desk state first.", field: "expectedVersion" };
    }
    if (args.expectedVersion !== this.version) {
      return {
        ok: false,
        reason: `The desk changed since version ${args.expectedVersion}; it is now at ${this.version}. Read the state again.`,
        field: "expectedVersion",
      };
    }
    const check = this.checkOrder(args);
    if (!check.ok) return check;

    this.version += 1;
    this.orderSeq += 1;
    const order = {
      orderId: `O-${String(this.orderSeq).padStart(3, "0")}`,
      quoteId: args.quoteId,
      receiptId: check.receipt,
      supplier: check.quote,
      landed: check.landed,
      currency: this.data.currency,
      unit: this.data.unit,
      lockedAt: this.clock(),
      deskVersion: this.version,
    };
    this.order = order;
    this.persist();
    return { ok: true, order, version: this.version };
  }

  /**
   * Take the delivery on a locked order and reconcile the invoice against the quote.
   *
   * A lock says what was bought. This says what arrived, whether the cold chain held, and
   * whether the invoice matches the locked price — the step that turns a purchase intent into
   * a closed trade. A gap is not refused: it is recorded, because the number argued about
   * later is the one on the invoice.
   *
   * :param args: {orderId, orderedKg, receivedKg, invoiceUnit, tempOk, certificateNo}.
   * :return: {ok: true, acceptance, version} or {ok: false, reason, field}.
   */
  acceptDelivery(args = {}) {
    const order = this.order;
    if (!order || typeof order !== "object") {
      return { ok: false, reason: "Nothing to accept yet: lock a PASS quote first, then take the delivery.", field: "order" };
    }
    if (args.orderId && args.orderId !== order.orderId) {
      return { ok: false, reason: `This desk holds ${order.orderId}, not ${args.orderId}.`, field: "orderId" };
    }
    if (this.acceptance && this.acceptance.orderId === order.orderId && this.acceptance.verdict === "ACCEPTED") {
      return {
        ok: false,
        reason: `${this.acceptance.acceptanceId} already closed ${order.orderId} on ${this.acceptance.acceptedAt}.`,
        field: "orderId",
      };
    }
    const num = (value, fallback) => {
      if (value === undefined || value === null || value === "") return fallback;
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : fallback;
    };
    const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places;
    const orderedKg = num(args.orderedKg, LOT_KG);
    const receivedKg = num(args.receivedKg, orderedKg);
    const quotedUnit = order.landed;
    const invoiceUnit = num(args.invoiceUnit, quotedUnit);
    const quotedTotal = round(quotedUnit * orderedKg, 2);
    const invoiceTotal = round(invoiceUnit * receivedKg, 2);
    const unitVariance = round(invoiceUnit - quotedUnit, 4);
    const totalVariance = round(invoiceTotal - quotedTotal, 2);
    const qtyVariancePct = orderedKg ? round(((receivedKg - orderedKg) / orderedKg) * 100, 3) : 0;
    const tempOk = args.tempOk !== false;
    // Acceptance tolerances are stated policy on the record: half a percent of the lot, half a
    // cent on the unit price, and a cold chain that held.
    const clean = tempOk && Math.abs(qtyVariancePct) <= 0.5 && Math.abs(unitVariance) <= 0.005;
    this.version += 1;
    const acceptance = {
      acceptanceId: `A-${String(this.orderSeq).padStart(3, "0")}`,
      orderId: order.orderId,
      receiptId: order.receiptId,
      quoteId: order.quoteId,
      supplier: order.supplier,
      orderedKg,
      receivedKg,
      quotedUnit,
      invoiceUnit,
      quotedTotal,
      invoiceTotal,
      unitVariance,
      totalVariance,
      qtyVariancePct,
      tempOk,
      certificateNo: args.certificateNo ? String(args.certificateNo) : null,
      tolerance: { kgPct: 0.5, unit: 0.005 },
      verdict: clean ? "ACCEPTED" : "DISCREPANCY",
      note: clean
        ? "Quantity, unit price and cold chain reconcile against the locked quote."
        : "Recorded as delivered, with the gap stated rather than smoothed.",
      deskVersion: this.version,
      acceptedAt: this.clock(),
    };
    this.acceptance = acceptance;
    this.persist();
    return { ok: true, acceptance, version: this.version };
  }
}

// The page object the actions and the dialog read. Receipts survive a reload because a buyer
// who refreshes the tab should not lose the evidence they were about to lock.
//
// One desk per page. The second corridor is the same class, the same judge and the same UI, with
// a different band and a different quote set; the page says which one it is with
// <html data-corridor="mys">, so no second copy of any rule exists. In Node (tests, bundle
// checks) there is no document, so the Philippine desk is the default.
function activeDesk() {
  try {
    if (typeof document !== "undefined" && document.documentElement.dataset.corridor === "mys") {
      return CORRIDOR2;
    }
  } catch {
    /* no document: the Philippine desk */
  }
  return DESK;
}

export const App = { page: new QuoteDeskPage(activeDesk(), undefined, (() => {
  try { return window.localStorage; } catch { return null; }
})()) };
