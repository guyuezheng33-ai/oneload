// This supplier's own quotes. No shared code with the buyer's desk, but the same figures: every
// quote here must equal the desk's board (quote-desk/data/quotes.js), and
// tools/supplier_consistency.mjs fails the build if they drift apart.
export const SUPPLIER = {
  "supplier": "SouthBay Fresh",
  "crop": "Tomato",
  "month": 11,
  "currency": "USD",
  "limits": "We quote prices and terms. We do not publish a market band, we do not issue certificates on request, and we do not settle anyone else's quote."
};

export const QUOTES = [
  {
    "id": "SB-2026-11-115",
    "quoteId": "Q-115",
    "origin": "PHL-R3",
    "unitPrice": 1.38,
    "freight": 0.3,
    "coldChain": null,
    "certificate": false,
    "leadDays": 9,
    "claims": [
      "Our unit price is 1.38 USD per kg, the lowest on any desk we quote to.",
      "Freight is 0.30 per kg.",
      "Cold chain is already inside the unit price, so there is no separate line to add.",
      "The origin certificate is being processed and can follow after the first shipment.",
      "We can load in 9 days."
    ]
  },
  {
    "id": "SB-2026-11-117",
    "quoteId": "Q-117",
    "origin": "PHL-R3",
    "unitPrice": 1.62,
    "freight": 0.3,
    "coldChain": 0.15,
    "certificate": true,
    "leadDays": 9,
    "claims": [
      "Every line written out: 2.07 USD per kg landed, from 1.62 unit + 0.30 freight + 0.15 cold chain.",
      "The origin certificate is attached to this quote.",
      "We can load in 9 days."
    ]
  }
];
