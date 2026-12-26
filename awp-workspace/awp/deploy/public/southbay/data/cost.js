// What this supplier pays, and what it adds on top, so a re-quote is arithmetic a buyer can redo.
//
// The purchase line is this supplier's own cost of the crop at the origin, anchored to what the
// WFP Philippine retail series published for the month named in `purchaseAsOf`, at the origin
// discount this supplier buys on (Central Luzon farms sell into Manila wholesale at a discount
// to the national retail median). The monthly drift is this supplier's own input-cost movement,
// stated as a rate rather than hidden inside a new number each time someone asks.
//
// Why it lives here and not on the buyer's desk: a supplier's cost is the supplier's, and the
// desk must not be able to invent it. A re-quote read from this file is reproducible by anyone
// who has this file.

export const COST = {
  supplier: "SouthBay Fresh",
  crop: "Tomato",
  origin: "PHL-R3",
  currency: "USD",
  unit: "per kg",

  purchase: {
    perKg: 0.88,
    asOf: "2026-11-15",
    // Central Luzon tomatoes reach Manila wholesale below the national retail median:
    // 0.88 against the WFP PHL median of 1.67 for the same month, a 53% origin share.
    anchor: "WFP PHL retail tomato median 1.67 for 2026-11, at a 0.53 origin share",
    monthlyDrift: 0.018,
    driftNote:
      "This supplier's input costs have moved about 1.8% a month through 2026, a little faster "
      + "than the highland growers because Central Luzon freight has risen. Stated as a rate so a "
      + "re-quote for any date is arithmetic, not a fresh opinion.",
  },

  marginPerKg: 0.5,

  terms: {
    freightPerKg: 0.3,
    coldChainPerKg: 0.15,
    certificate: true,
    leadDays: 9,
    note:
      "Freight and cold chain are published per-kg terms. Q-115 does not carry the cold-chain line "
      + "or the certificate, and a re-quote keeps both missing: a line this supplier does not offer "
      + "is not invented by asking again.",
  },
};
