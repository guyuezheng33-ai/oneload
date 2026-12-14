// The supplier page's own state. No rules from the buyer's desk live here.
import { QUOTE } from "./data/quote.js";

export class SupplierPage {
  constructor(quote = QUOTE) {
    this.quote = quote;
    this.version = 0;
  }

  getState() {
    return {
      supplier: this.quote.supplier,
      quoteId: this.quote.quoteId,
      reference: this.quote.id,
      crop: this.quote.crop,
      origin: this.quote.origin,
      month: this.quote.month,
      currency: this.quote.currency,
      unitPrice: this.quote.unitPrice,
      freight: this.quote.freight,
      coldChain: this.quote.coldChain,
      certificate: this.quote.certificate,
      leadDays: this.quote.leadDays,
      claims: this.quote.claims,
      limits: this.quote.limits,
      version: this.version,
    };
  }
}

export const App = { page: new SupplierPage() };
