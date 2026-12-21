// The supplier page's own state. No rules from the buyer's desk live here.
import { SUPPLIER, QUOTES } from "./data/quote.js";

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
}

export const App = { page: new SupplierPage() };
