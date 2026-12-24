---
name: answer-a-buyer
description: Answer a buyer from this supplier's published quote: the lines it states, the lines it does not carry, and the date the price was taken.
---
This origin publishes one tomato quote. `data/quote.js` and `agent-manifest.json` on this origin carry it.

## Answer

1. Read the quote: on the page, or `get_supplier_quote()` from an agent in the page.
2. Answer with the lines the quote states: unit price per kg, freight, cold-chain surcharge, origin certificate, and the load window in days.
3. Name the lines the quote does not carry. A cost line the quote leaves out stays out of the landed price, and the buyer's desk answers INCOMPLETE rather than filling the gap.
4. Quote the date. The desk prices against a band for the quote's month, so the same numbers price differently in a later month.
