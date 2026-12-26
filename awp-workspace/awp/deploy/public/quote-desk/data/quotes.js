// The desk's board. Every quote here is published by a supplier site of its own and is
// reproducible at runtime from that supplier's cost model — ask its agent for `requote(asOf)`
// and the number either matches this file or shows why it moved. The band behind it is built
// from real observations by tools/build_bands.mjs and imported, so no number in this file
// pretends to be a measurement it is not.
import { BANDS, BAND_SOURCE } from "./bands.js";

// The week the board is shaped like: three complete quotes clear the November band (Q-114,
// Q-117, Q-118), the cheapest one cannot be compared because two cost lines are missing
// (Q-115), and one supplier asks 5.4% over the top of the range (Q-116).
export const DESK = {
  // The desk's own date. The band carries its own window, so the two dates can differ and
  // the receipt prints both instead of pretending the observations are from today.
  asOf: "2026-11-20",
  item: "Tomato",
  month: 11,
  currency: "USD",
  unit: "per kg",
  market: {
    country: "PHL",
    label: "Philippines",
    note:
      "The band pools Philippine retail observations because no single region carries enough "
      + "month-11 prices for its own band. The receipt prints that choice and its sample size.",
  },
  sources: [BAND_SOURCE],
  bands: BANDS,
  quotes: [
    {
      id: "Q-114",
      supplier: "GreenBank Supply",
      origin: "PHL-CAR",
      band: "band-phl-11",
      unitPrice: 1.45,
      freight: 0.35,
      coldChain: 0.15,
      certificate: true,
      leadDays: 12,
    },
    {
      id: "Q-115",
      supplier: "SouthBay Fresh",
      origin: "PHL-R3",
      band: "band-phl-11",
      unitPrice: 1.38,
      freight: 0.3,
      coldChain: null,
      certificate: false,
      leadDays: 9,
    },
    {
      id: "Q-116",
      supplier: "EastPort Produce",
      origin: "PHL-CAR",
      band: "band-phl-11",
      unitPrice: 1.95,
      freight: 0.22,
      coldChain: 0.18,
      certificate: true,
      leadDays: 7,
    },
    {
      id: "Q-117",
      supplier: "SouthBay Fresh",
      origin: "PHL-R3",
      band: "band-phl-11",
      unitPrice: 1.62,
      freight: 0.3,
      coldChain: 0.15,
      certificate: true,
      leadDays: 9,
    },
    {
      id: "Q-118",
      supplier: "EastPort Produce",
      origin: "PHL-CAR",
      band: "band-phl-11",
      unitPrice: 1.58,
      freight: 0.4,
      coldChain: 0.2,
      certificate: true,
      leadDays: 7,
    },
  ],
};
