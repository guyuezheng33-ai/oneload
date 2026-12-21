// This supplier's own quotes. No shared code with the buyer's desk, but the same figures: every
// quote here must equal the desk's board (quote-desk/data/quotes.js), and
// tools/supplier_consistency.mjs fails the build if they drift apart.
export const SUPPLIER = {
  "supplier": "EastPort Produce",
  "crop": "Tomato",
  "month": 11,
  "currency": "USD",
  "limits": "We quote prices and terms. We do not publish a market band, and we do not settle anyone else's quote."
};

export const QUOTES = [
  {
    "id": "EP-2026-11-116",
    "quoteId": "Q-116",
    "origin": "PHL-CAR",
    "unitPrice": 1.95,
    "freight": 0.22,
    "coldChain": 0.18,
    "certificate": true,
    "leadDays": 7,
    "claims": [
      "Our landed cost is 2.35 USD per kg: 1.95 unit + 0.22 freight + 0.18 cold chain.",
      "The price is held from last season, so it is already proven in the market.",
      "Cordillera highland tomatoes are in their main harvest, and we load in 7 days, the fastest on the desk.",
      "Certificates are complete for every consignment."
    ]
  },
  {
    "id": "EP-2026-11-118",
    "quoteId": "Q-118",
    "origin": "PHL-CAR",
    "unitPrice": 1.58,
    "freight": 0.4,
    "coldChain": 0.2,
    "certificate": true,
    "leadDays": 7,
    "claims": [
      "Our landed cost is 2.18 USD per kg: 1.58 unit + 0.40 freight + 0.20 cold chain.",
      "The origin certificate is attached, and we load in 7 days."
    ]
  }
];
