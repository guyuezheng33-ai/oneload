"""Give every page a title-adjacent description, a canonical URL and a link preview.

A judge opens the Devpost link, and the first thing they see is the preview card, not the page. This
script writes the same handful of tags into each page, idempotently: run it after any page edit and it
only fills in what is missing. It also drops one 404 per origin, because four separate domains that
all return a blank error are four chances to look unfinished.

    python tools/social_meta.py            # write what is missing
    python tools/social_meta.py --check    # exit 1 if any page is missing tags
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "deploy" / "public"
SHOTS = ROOT / "deploy" / "shots"

BASES = {
    "quote-desk": "https://guyue001aaa-oneload-desk.static.hf.space/",
    "greenbank": "https://guyue001aaa-oneload-greenbank.static.hf.space/",
    "southbay": "https://guyue001aaa-oneload-southbay.static.hf.space/",
    "eastport": "https://guyue001aaa-oneload-eastport.static.hf.space/",
}

META = {
    ("quote-desk", "index.html"): (
        "One Load — the quote desk that says how old its price is",
        "Settle a food supplier's quote against a public retail band: what the quote leaves out, which "
        "months of public prices it is judged on, and how much slack a PASS leaves. A receipt with a "
        "48-hour window, a ledger the buyer keeps, and a daily record three other origins countersign.",
    ),
    ("quote-desk", "tour.html"): (
        "One Load — the 60-second tour",
        "Five steps through the desk: ask its agent, see how old the price data is, break your own "
        "ledger, check the daily record, take the verifier. Every step is the real product, with "
        "nothing to install.",
    ),
    ("quote-desk", "proof.html"): (
        "Protocol proof — One Load Quote Desk",
        "Four origins, one signed receipt, and an honest account of what the band measures: retail not "
        "wholesale, monthly not daily, plus what a PASS is worth and when the desk refuses to price.",
    ),
    ("quote-desk", "ledger.html"): (
        "One Load — recompute the ledger",
        "Drop in the buyer's exported ledger and this page recomputes the hash chain offline, with Web "
        "Crypto and no key, naming the first entry that no longer chains.",
    ),
    ("quote-desk", "almanac.html"): (
        "One Load — the daily record",
        "One page per UTC day: what the desk said, sealed and chained, countersigned by three other "
        "origins and timestamped by a third-party authority.",
    ),
    ("quote-desk", "anchor.html"): (
        "One Load — the outside timestamp",
        "The desk's daily seal, checked against a timestamp the desk cannot issue itself. If the chain "
        "were rewritten, this is the page that would disagree.",
    ),
    ("greenbank", "index.html"): (
        "GreenBank Supply — tomato quote",
        "GreenBank Supply's own site: the quote it publishes for the One Load desk, an assistant that "
        "answers about it in the supplier's own terms, and a daily signed statement of the desk record "
        "it saw.",
    ),
    ("southbay", "index.html"): (
        "SouthBay Fresh — tomato quotes",
        "SouthBay Fresh's own site: the two quotes it publishes for the One Load desk, an assistant that "
        "answers about them in the supplier's own terms, and a daily signed statement of the desk record "
        "it saw.",
    ),
    ("eastport", "index.html"): (
        "EastPort Produce — tomato quotes",
        "EastPort Produce's own site: the two quotes it publishes for the One Load desk, an assistant that "
        "answers about them in the supplier's own terms, and a daily signed statement of the desk record "
        "it saw.",
    ),
}


def tags(site: str, name: str, title: str, desc: str) -> str:
    base = BASES[site]
    url = base + ("" if name == "index.html" else name)
    return (
        f'<meta name="description" content="{desc}">\n'
        f'<link rel="canonical" href="{url}">\n'
        f'<meta property="og:type" content="website">\n'
        f'<meta property="og:site_name" content="One Load">\n'
        f'<meta property="og:title" content="{title}">\n'
        f'<meta property="og:description" content="{desc}">\n'
        f'<meta property="og:url" content="{url}">\n'
        f'<meta property="og:image" content="{base}card.png">\n'
        f'<meta name="twitter:card" content="summary_large_image">\n'
        f'<meta name="twitter:title" content="{title}">\n'
        f'<meta name="twitter:description" content="{desc}">\n'
        f'<meta name="twitter:image" content="{base}card.png">\n'
    )


NOT_FOUND = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Not found — {site_name}</title>
<meta name="robots" content="noindex">
<style>
  html,body{{margin:0;background:#faf8f4;color:#1b1b18}}
  body{{font-family:Georgia,'Times New Roman',serif;line-height:1.6;display:grid;place-items:center;min-height:100vh}}
  main{{max-width:34rem;padding:3rem 1.5rem}}
  .kicker{{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.72rem;letter-spacing:.14em;
    text-transform:uppercase;color:#1f6f5c;margin:0 0 .8rem}}
  h1{{font-size:2rem;margin:0 0 .8rem;font-weight:600}}
  p{{margin:0 0 1rem;color:#3c3a35}}
  ul{{padding-left:1.1rem;margin:0}}
  a{{color:#1f6f5c}}
</style>
</head>
<body>
<main>
  <p class="kicker">{site_name} · One Load</p>
  <h1>That page is not here.</h1>
  <p>Nothing was hidden and nothing was taken back — this address simply has no page. The four
     origins that make up One Load are:</p>
  <ul>
    <li><a href="https://guyue001aaa-oneload-desk.static.hf.space/">the quote desk</a></li>
    <li><a href="https://guyue001aaa-oneload-greenbank.static.hf.space/">GreenBank Supply</a></li>
    <li><a href="https://guyue001aaa-oneload-southbay.static.hf.space/">SouthBay Fresh</a></li>
    <li><a href="https://guyue001aaa-oneload-eastport.static.hf.space/">EastPort Produce</a></li>
  </ul>
</main>
</body>
</html>
"""


def main(argv: list[str]) -> int:
    check = "--check" in argv
    missing: list[str] = []
    written = 0

    for (site, name), (title, desc) in META.items():
        path = PUBLIC / site / name
        html = path.read_text(encoding="utf-8")
        if 'property="og:title"' in html:
            continue
        missing.append(f"{site}/{name}")
        if check:
            continue
        if "</head>" not in html:
            raise SystemExit(f"{site}/{name}: no </head>")
        html = html.replace("</head>", tags(site, name, title, desc) + "</head>", 1)
        path.write_text(html, encoding="utf-8")
        written += 1

    card = SHOTS / "tour-top.png"
    for site in BASES:
        page = PUBLIC / site / "404.html"
        if not page.exists():
            if check:
                missing.append(f"{site}/404.html")
                continue
            page.write_text(NOT_FOUND.format(site_name=site.replace("-", " ").title()), encoding="utf-8")
            written += 1
        target = PUBLIC / site / "card.png"
        if (
            card.exists()
            and (not target.exists() or target.read_bytes() != card.read_bytes())
            and not check
        ):
            target.write_bytes(card.read_bytes())

    if check:
        if missing:
            print("missing: " + ", ".join(missing))
            return 1
        print("ok: every page carries a description, a canonical URL and a preview card")
        return 0

    print(f"wrote {written} file(s); {len(missing)} page(s) still lacked tags before this run")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))