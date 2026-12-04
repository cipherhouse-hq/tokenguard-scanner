# TokenGuard

Live DEX market data and contract honeypot/tax risk scanner for Ethereum, Base, Arbitrum One, BNB Chain, and Polygon — [Open live scanner](https://cipherhouse-hq.github.io/tokenguard-scanner/).

By [CipherHouse](https://cipherhouse-hq.github.io/) · [@cipher__house](https://x.com/cipher__house) · Contact: `cipherhouse@ratingplay.cc`

![TokenGuard live Base USDC scan](.github/screenshots/tokenguard-scan.png)

TokenGuard retrieves live DEX market data and contract security signals for Ethereum, Base, Arbitrum One, BNB Chain and Polygon. Ticker matches can refer to different contracts. Match the network and full address before using the result. The browser calls [DEX Screener](https://docs.dexscreener.com/api/reference) and [GoPlus Security](https://docs.gopluslabs.io/reference/response-details) directly with no keys.

The score adds the risk weights in `docs/core.mjs` and caps at 100. A detected honeypot or full-balance sell restriction yields 100. Otherwise the score requires a honeypot result and both taxes. Missing secondary fields remain unknown and lower reported coverage. The score is a heuristic snapshot. Provider coverage, token state and market conditions can change.

Run `node --test tests/*.test.mjs` from this directory with Node.js 22+. Deploy the `docs/` directory to GitHub Pages.

The separate Pre-Trade Bot Guard Kit is available through the live site's checkout. Audit and partnership inquiries are available by email.
