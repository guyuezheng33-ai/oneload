// This supplier's own quotes. No shared code with the buyer's desk, but the same figures: every
// quote here must equal the desk's board (quote-desk/data/quotes.js), and
// tools/supplier_consistency.mjs fails the build if they drift apart.
export const SUPPLIER = {
  "supplier": "GreenBank Supply",
  "crop": "Tomato",
  "month": 11,
  "currency": "USD",
  "limits": "We quote prices and terms. We do not publish a market band, we do not guarantee a future price, and we do not settle anyone else's quote."
};

export const QUOTES = [
  {
    "id": "GB-2026-11-114",
    "quoteId": "Q-114",
    "origin": "PHL-CAR",
    "unitPrice": 1.45,
    "freight": 0.35,
    "coldChain": 0.15,
    "certificate": true,
    "leadDays": 12,
    "claims": [
      "Our landed cost is 1.95 USD per kg: 1.45 unit + 0.35 freight + 0.15 cold chain.",
      "The cold-chain surcharge is priced separately, never folded into the unit price.",
      "An origin certificate travels with every consignment.",
      "Cordillera highland tomatoes are in their main harvest this month; we can load within 12 days."
    ]
  }
];
