# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/YYMY034/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/YYMY034/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar built from a single dated snapshot of 758 DeFi protocols (TVL, 7-day TVL change, chains, category, listing date, and token/market-cap records where they exist). Of those, 342 protocols record no token yet — and all 342 are on the board, ranked by an implied launch value derived only from the snapshot's own figures:

**implied value = TVL × category multiple × growth factor × age factor × breadth factor**

- The **category multiple** is the median market-cap/TVL ratio of the snapshot's already-tokenized protocols in the same category, shrunk toward the global median when a category has few tokenized peers: a protocol is priced the way the market already prices its launched competitors, never from a hardcoded list of names.
- The **growth factor** adjusts for the 7-day TVL change (clamped), the **age factor** for time tracked without a token (log-scaled), and the **breadth factor** for the number of chains served.
- The 40-protocol watchlist — TVL at or above the snapshot's $50,000,000 floor, no token recorded, and not a wrapped, staked or bridged product — is flagged on the board and covered in full.

Every row carries a concrete farming plan for that protocol: what to do, on which chain, for how long, and what each step costs in fees, gas, time and risk. The dashboard (`dashboard/`) renders the whole board with no network — sortable and filterable, with a detail page per protocol showing the value model's working (TVL, the category multiple and its peer count, each adjustment factor) next to the plan.

`main.ts` is a pure function of the snapshot bytes: run it twice and every output, `dossier.json` included, is byte-identical.

## Run it

```sh
node main.ts --input /path/to/snapshot.json
# writes board.json, data.js, dashboard/, screenshots/ and dossier.json
# to $MAKEFUN_OUTPUT_DIR (default /output)
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=ta6e997k&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
