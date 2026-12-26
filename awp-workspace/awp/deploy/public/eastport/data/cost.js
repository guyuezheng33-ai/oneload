// What this supplier pays, and what it adds on top, so a re-quote is arithmetic a buyer can redo.
//
// The purchase line is this supplier's own cost of the crop at the origin, anchored to what the
// WFP Philippine retail series published for the month named in `purchaseAsOf`, at the origin
// discount this supplier buys on (Cordillera farms, bought through a consolidator this supplier
// does not own, which is why its purchase line sits above the growers' own). The monthly drift
// is this supplier's own input-cost movement, stated as a rate rather than hidden inside a new
// number each time someone asks.
//
// Why it lives here and not on the buyer's desk: a supplier's cost is the supplier's, and the
// desk must not be able to invent it. A re-quote read from this file is reproducible by anyone
// who has this file.

export const COST = {
  supplier: "EastPort Produce",
  crop: "Tomato",
  origin: "PHL-CAR",
  currency: "USD",
  unit: "per kg",

  purchase: {
    perKg: 1.06,
    asOf: "2026-11-15",
    // Bought through a consolidator rather than direct from the farms: 1.06 against the WFP PHL
    // median of 1.67 for the same month, a 63% origin share, above the growers' own 55%.
    anchor: "WFP PHL retail tomato median 1.67 for 2026-11, at a 0.63 origin share",
    monthlyDrift: 0.012,
    driftNote:
      "This supplier's input costs have moved about 1.2% a month through 2026, slower than the "
      + "growers because its consolidator contract fixes part of the buy. Stated as a rate so a "
      + "re-quote for any date is arithmetic, not a fresh opinion.",
  },

  marginPerKg: 0.52,

  terms: {
    freightPerKg: 0.22,
    coldChainPerKg: 0.18,
    certificate: true,
    leadDays: 7,
    note:
      "Freight and cold chain are published per-kg terms. This supplier loads in 7 days, which is "
      + "the shortest lead on the board and the reason its unit price carries a batch premium on "
      + "the urgent grade.",
  },
};
