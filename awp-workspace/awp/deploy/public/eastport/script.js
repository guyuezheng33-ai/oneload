// The supplier page's own state. No rules from the buyer's desk live here.
import { SUPPLIER, QUOTES } from "./data/quote.js";
import { COST } from "./data/cost.js";

const DAY_MS = 86400000;
const r6 = (value) => (Number.isFinite(value) ? Number(value.toFixed(6)) : null);
const isIsoDate = (text) =>
  /^\d{4}-\d{2}-\d{2}$/.test(String(text ?? "")) && Number.isFinite(Date.parse(`${text}T00:00:00Z`));
const daysBetween = (fromIso, toIso) =>
  Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS);

// When this copy of the supplier's data started serving, and the address it serves from.
// Both travel with every read, so a caller can see the answer was produced now on this
// site's own origin, rather than quoted back from the page's published text.
const SERVING_SINCE = new Date().toISOString();
const SERVING_ORIGIN =
  typeof location !== "undefined" && location && location.origin ? location.origin : "unknown-origin";

export class SupplierPage {
  constructor(supplier = SUPPLIER, quotes = QUOTES) {
    this.supplier = supplier;
    this.quotes = quotes;
    this.version = 0;
  }

  getState() {
    return {
      supplier: this.supplier.supplier,
      crop: this.supplier.crop,
      month: this.supplier.month,
      currency: this.supplier.currency,
      quotes: this.quotes.map((quote) => ({
        quoteId: quote.quoteId,
        reference: quote.id,
        origin: quote.origin,
        unitPrice: quote.unitPrice,
        freight: quote.freight,
        coldChain: quote.coldChain,
        certificate: quote.certificate,
        leadDays: quote.leadDays,
        claims: quote.claims,
      })),
      limits: this.supplier.limits,
      readStamp: { servingOrigin: SERVING_ORIGIN, servingSince: SERVING_SINCE },
      version: this.version,
    };
  }

  /**
   * Re-quote this supplier's quotes for a date: its own purchase cost drifted from the anchor it
   * publishes, plus its stated margin, plus the batch factor that separates its grades.
   *
   * A read. Nothing here is stored and nothing is written: the answer is arithmetic over
   * data/cost.js and the terms in data/quote.js, so any buyer can redo it with the same two
   * files and get the same number. That is the point of a re-quote — the desk asks a supplier
   * what it can hold today, and gets a figure it can check instead of a figure it must trust.
   *
   * :param asOf: YYYY-MM-DD. Defaults to the day the question was asked.
   * :return: The re-quote, with the basis that produced every number in it.
   */
  requote(asOf) {
    const date = isIsoDate(asOf) ? asOf : new Date().toISOString().slice(0, 10);
    const daysSinceAnchor = daysBetween(COST.purchase.asOf, date);
    const driftFactor = Math.pow(1 + COST.purchase.monthlyDrift, daysSinceAnchor / 30);
    const purchasePerKg = r6(COST.purchase.perKg * driftFactor);
    const unitToday = r6(purchasePerKg + COST.marginPerKg);
    const unitAtAnchor = r6(COST.purchase.perKg + COST.marginPerKg);

    const quotes = this.quotes.map((quote) => {
      const batchFactor = unitAtAnchor > 0 ? quote.unitPrice / unitAtAnchor : 1;
      const unitPrice = r6(unitToday * batchFactor);
      const landed = quote.coldChain == null ? null : r6(unitPrice + quote.freight + quote.coldChain);
      return {
        quoteId: quote.quoteId,
        reference: quote.id,
        origin: quote.origin,
        unitPrice,
        freight: quote.freight,
        coldChain: quote.coldChain,
        certificate: quote.certificate,
        leadDays: quote.leadDays,
        landed,
        batchFactor: r6(batchFactor),
        complete: quote.coldChain != null && quote.certificate === true,
      };
    });

    return {
      supplier: this.supplier.supplier,
      crop: this.supplier.crop,
      asOf: date,
      version: this.version + 1,
      quotes,
      basis: {
        purchasePerKg,
        purchaseAtAnchor: COST.purchase.perKg,
        anchorAsOf: COST.purchase.asOf,
        anchor: COST.purchase.anchor,
        monthlyDrift: COST.purchase.monthlyDrift,
        daysSinceAnchor,
        driftFactor: r6(driftFactor),
        marginPerKg: COST.marginPerKg,
      },
      note:
        `Unit prices are this supplier's own purchase cost drifted ${COST.purchase.monthlyDrift * 100}% a month `
        + `from its ${COST.purchase.asOf} anchor, plus a stated margin. Freight, the cold-chain line, `
        + "the certificate and the loading time are this supplier's published terms, unchanged by the "
        + "re-quote. A line this supplier does not offer stays null, so a missing cost line is still "
        + "missing after a re-quote.",
      readStamp: { servingOrigin: SERVING_ORIGIN, servingSince: SERVING_SINCE },
    };
  }
}

export const App = { page: new SupplierPage() };
