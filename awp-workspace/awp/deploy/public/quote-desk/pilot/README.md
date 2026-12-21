# Pilot kit — one real week, five real quotes

Everything in this folder exists so that one week of actual quoting can be recorded without
inventing a single number. It is the difference between "a desk that would work" and "a desk that
worked in Parañaque on the week of 12 January".

Nothing here requires an account, a credit card, or our permission. It requires a buyer and three
suppliers who are willing to have one week written down.

## What to collect

Five quote requests, one week, the same buyer. For each: who sent it, when it arrived, the four
numbers the supplier states — **unit price, freight, cold-chain surcharge, origin certificate
(yes/no)** — and, once decided, the verdict, the receipt id and the moment the price was locked.
That is `quotes.csv`, one row per quote; `example-week.csv` is a filled row set showing the shapes.

The rule does not need anything else. It does not want the supplier's cost sheet, their margin, or
their opinion of the market. If a supplier will not state a freight number, that quote is recorded
with an empty freight cell and it becomes an `INCOMPLETE` — which is itself a finding, not a gap in
the data.

## What to run

```
node pilot/rollup.mjs pilot/quotes.csv
```

`rollup.mjs` refuses to trust the `verdict` column. It re-decides every complete row with the same
`judge.js` the public desk serves, and it fails loudly if the sheet and the desk disagree, if a
complete quote has no verdict, or if a refusal carries a landed cost or a percentage. What it
prints at the end is the week: rows, decided, the PASS/INCOMPLETE/FAIL split, the median accepted
unit price against the band median, how many refusals printed a price judgement, and the median
minutes from arrival to a locked price.

## What the result may be cited as

A completed pilot supports exactly four claims, and no others:

- *n* quotes received over *k* days, of which *p* passed, *i* were refused for missing facts, *f*
  were refused for price.
- The median accepted price sat *x*% from the band median, on the day it was accepted.
- Refusals carried no price judgement: the buyer was told what was missing, not what it was worth.
- A locked price was reproducible from the receipt alone, by someone who was not in the room.

It does **not** support "cheaper", "faster than the incumbent", "trusted by suppliers", or any
percentage saved over a baseline nobody measured. A five-quote pilot is five quotes. Say five.

## What to send

`letters.md` holds the two messages: one page for the buyer, one short request for each supplier.
Both state plainly that this is a pilot, that nothing is published, and that a refusal is a valid
outcome. Send them as they are; they are written to be answerable by someone who has never heard of
this project.

## The honest sample

If no buyer is available before the deadline, `example-week.csv` is labelled an example everywhere
it appears, and it is not evidence. The desk's public quotes Q-114…Q-118 are illustrative supplier
quotes judged by the real desk against a band built from real public prices; the pilot is the step
after that, and it is the one step this repository cannot take on its own.