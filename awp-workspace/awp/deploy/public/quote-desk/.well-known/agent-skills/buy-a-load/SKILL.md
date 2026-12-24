---
name: buy-a-load
description: Buy a produce load on the One Load desk: settle the five supplier quotes against the published band, read the age of the price behind it, lock the landed price with the buyer, and keep the receipt.
---
Five tomato quotes from three suppliers on three other origins sit on one board. Every quote is judged on one number, the landed price per kg, against a published band for the quote's month.

## Read the board

- In the page: open the desk and read the five cards.
- From an agent in the page: `get_desk_state()` returns `{quotes, order, summary, bands, baseline, version}`.
- Without a browser: `data/quotes.js` and `data/bands.js` on this origin carry the same numbers.

## Settle a quote

`settle_quote({quoteId: "Q-114"})` returns `{ok, receipt: {receiptId, verdict, landed, ...}, version}`.

- `PASS`: the landed price is inside the band for the quote's month.
- `FAIL`: the landed price is outside it.
- `INCOMPLETE`: the quote leaves a cost line out, and the receipt names the line. An incomplete landed price is never topped up from a guess.

The receipt also carries the distance to the nearest band edge and every source the verdict used.

## Read the age of the price

`get_evidence_age({quoteDate: "2026-11-22"})` returns `{band, evidence: {ageDays, tier}, sentence, boardQuoteDate}`. Tiers run fresh, aging, stale, expired, and the band widens as the evidence ages.

## Price-check a quote that is not on the board

`check_quote({unitPrice: 1.45, freight: 0.35, certificate: true})` applies the same rule to any quote: the verdict and the band, no receipt, nothing recorded.

## Lock

Locking is the one step a person does: press `Lock Q-114 - irreversible` on the card and confirm in the page dialog. The desk answers with `Bought: O-001 - locked purchase intent - 1.95 USD/kg` and the receipt id.

## Take the rule with you

- `judge.js` on this origin is the rule itself.
- `component/README.md` is the receipt format, the witness format and a zero-dependency verifier.
- `mcp/oneload-mcp.mjs` in the repository serves the same five reads over stdio.
