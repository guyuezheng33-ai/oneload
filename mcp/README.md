# On One Load

A Model Context Protocol server over the public desk. Five tools, no API key, no account, and no
copy of the desk's numbers: every answer is computed from `data/bands.js`, `data/quotes.js` and
`judge.js` fetched from the desk at call time.

That property is the point. An agent and a browser reach the same verdict on the same quote because
they run the same published bytes — not because a server told them both the same thing.

## Run it

```bash
node mcp/oneload-mcp.mjs
```

It speaks MCP 2024-11-05 over stdio. To point it at another origin (a mirror, a local build):

```bash
ONELOAD_DESK=http://127.0.0.1:9201 node mcp/oneload-mcp.mjs
```

Claude Desktop, `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "oneload": {
      "command": "node",
      "args": ["C:/path/to/OneLoad-public/mcp/oneload-mcp.mjs"]
    }
  }
}
```

## Tools

| tool | answers | source |
| --- | --- | --- |
| `list_quotes` | the five quotes on the board, with the cost lines each states | `data/quotes.js` |
| `settle_quote` | PASS / FAIL / INCOMPLETE, landed cost, band, distance to the nearest edge | `judge.js` + `data/bands.js` |
| `get_band` | the published band: range, median, sample size, coverage, source and licence | `data/bands.js` |
| `verify_receipt` | signature and hash of a receipt or witness file, offline | `node:crypto`, canonical JSON |
| `get_almanac_head` | how many UTC days are sealed, the head hash, each day's previous link | `/almanac/index.json` |

## What it will not do

- **Sign.** The desk key is private. `settle_quote` returns `signed: false` and says why; signed
  receipts are issued by the desk. A client that could sign would be a client that could forge.
- **Fill a blank.** A quote with no cold-chain line or no origin certificate comes back
  `INCOMPLETE`, and its price is never compared. That is the same refusal the page makes.
- **Invent a band.** The numbers come from the desk's published band, which comes from WFP/HDX
  observations. Nothing is estimated at query time.

## Self-test

```bash
node mcp/selftest.mjs
```

Drives the server over stdio the way a client does and asserts the answers against the numbers the
page prints: Q-114 `PASS` landed 1.95, Q-115 `INCOMPLETE` missing two lines, Q-116 `FAIL` at +3.2%,
both shipped samples verifying, the chain head reported. It is also check 7 of
`awp-workspace/awp/tools/judge_path.mjs`.