// The second corridor: the same desk, the same rule, a different market and a different crop.
//
// Nothing here re-implements a rule. `judge.js` is the identical file the Philippine board uses,
// and the band is produced by the same estimator (quote_desk_v2/qd/band.py) on a different
// provider. The point of this page is the one question a reader asks of any demo: does it only
// work on the example it was built on.
import { BAND_MYS, BAND_SOURCE_MYS } from "./band-mys-onion.js";

// The week these quotes are shaped like, on the Johor–Singapore run: three complete quotes clear
// the band (Q-201, Q-204, Q-205), one leaves out two cost lines (Q-202), and one asks 6% over the
// top of the range (Q-203). Each price is published by that supplier's own site and recomputed
// there on request; the band behind it is generated from 217,353 published premise prices and says
// so on every receipt.
export const CORRIDOR2 = {
  asOf: "2026-11-30",
  item: "Red onion",
  month: 11,
  currency: "USD",
  unit: "per kg",
  corridor: {
    id: "C4/MYS",
    label: "Malaysia → Singapore",
    note:
      "Red onion is the one bulb Singapore does not grow and Malaysia moves across the causeway "
      + "daily. The band prices the onion inside Malaysia; freight and the cold-chain line carry it "
      + "to the buyer.",
  },
  market: {
    country: "MYS",
    label: "Malaysia",
    note:
      "The band pools 1,610 retail premises nationwide because PriceCatcher publishes no wholesale "
      + "series and no single state carries the whole window on its own. The receipt prints the "
      + "premise count, the window and the item code it was built from.",
  },
  sources: [BAND_SOURCE_MYS],
  bands: {
    "band-mys-onion": BAND_MYS,
  },
  quotes: [
    {
      id: "Q-201",
      supplier: "Kulai Farm Supply",
      origin: "MYS-JHR",
      band: "band-mys-onion",
      unitPrice: 1.02,
      freight: 0.12,
      coldChain: 0.05,
      certificate: true,
      leadDays: 3,
    },
    {
      id: "Q-202",
      supplier: "Segamat Coolchain",
      origin: "MYS-JHR",
      band: "band-mys-onion",
      unitPrice: 0.92,
      freight: 0.1,
      coldChain: null,
      certificate: false,
      leadDays: 4,
    },
    {
      id: "Q-203",
      supplier: "Port Klang Import Co",
      origin: "MYS-SGR",
      band: "band-mys-onion",
      unitPrice: 1.78,
      freight: 0.11,
      coldChain: 0.06,
      certificate: true,
      leadDays: 6,
    },
    {
      id: "Q-204",
      supplier: "Pasir Gudang Fresh",
      origin: "MYS-JHR",
      band: "band-mys-onion",
      unitPrice: 1.21,
      freight: 0.14,
      coldChain: 0.05,
      certificate: true,
      leadDays: 2,
    },
    {
      id: "Q-205",
      supplier: "Air Hitam Wholesale",
      origin: "MYS-JHR",
      band: "band-mys-onion",
      unitPrice: 0.88,
      freight: 0.16,
      coldChain: 0.06,
      certificate: true,
      leadDays: 3,
    },
  ],
};