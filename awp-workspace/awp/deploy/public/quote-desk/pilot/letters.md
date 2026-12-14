# The two messages

Send the first to a buyer. Send the second, unchanged except for the bracketed line, to three
suppliers. Both are written to be answered by someone who has never heard of this project, and both
make refusal a legitimate answer.

---

## 1. To the buyer — one page

**Subject: one week of quotes, written down**

I built a small tool for the part of produce buying that leaves no record: the quote you get on
Viber at 9pm, the price you accept, and the argument two weeks later about what was actually agreed.

For one week I would like to write down five of your real quote requests. Not change how you buy —
just record them. For each quote I need the four numbers the supplier states anyway:

- unit price per kilo
- freight
- cold-chain surcharge
- whether they included an origin certificate

From those four numbers the tool decides one of three things, and it decides the same way every
time: the price is **inside** the recorded market range for that commodity in that region, it is
**outside** it, or the quote is **incomplete** and it says which of the four facts is missing. When
a price is inside the range, the tool stamps a receipt: a signed file that says what was quoted,
against which market band, on which day, and when the offer stops being valid. You keep the file.
Anyone can check it later without asking me or trusting me.

What it will not do: it will not negotiate, it will not tell you what to pay, and it will not guess
a number a supplier left out. If a quote is missing freight, the answer is "missing freight".

What I would publish afterwards is counts and a median, with no supplier names: five quotes, how
many passed, how many were refused and why. Nothing else leaves your desk. If the week goes badly —
five refusals, or three suppliers who will not state freight — that is a result too, and I would
rather publish it than a nice story.

Cost to you: about ten minutes a day for five days. If it is useful we can keep going; if it is not,
you have lost ten minutes a day and I have learned something.

[Your name, phone, and the link to the desk]

---

## 2. To each supplier — short

**Subject: one week, five quotes, four numbers**

Good morning. I am testing a small quoting tool with a buyer in [city]. It does not negotiate and it
does not compare you to other suppliers — it only checks whether a quote is complete and whether the
price sits inside the published market range for the day.

For one week I would like to receive five quotes from you in a fixed shape:

```
unit price per kg
freight
cold-chain surcharge
origin certificate: yes / no
how many days the price holds
```

That is all. No cost breakdown, no margin, no volume commitment, no exclusivity. If you would rather
not state freight, send the quote without it — it will come back marked "incomplete: freight", and
that is a normal answer, not a rejection.

What you get back, within a minute of sending: either a stamped receipt with the market band it was
checked against, or the specific fact that was missing. The stamp is a signature, not an approval of
your business — it only says what was quoted and when, which is useful to both of us if there is ever
a disagreement about the price.

Nothing about you is published. The week is reported as counts.

[Your name and phone]

---

## Why these are worded this way

The buyer message leads with the argument two weeks later, because that is the cost a buyer already
feels; it does not lead with cryptography, because a buyer does not have that problem yet. The
supplier message leads with "does not compare you to other suppliers" and "no cost breakdown",
because those are the two reasons a supplier says no. Both say what refusal looks like, so a refusal
arrives as data instead of as silence.

Neither message promises a saving, because the pilot is not designed to measure one. If the week
produces "three passed, one incomparable, one 3% over and refused", that sentence is worth more to a
judge than any projected number, because it is the only kind of sentence that could turn out false.