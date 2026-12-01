[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/markxtime/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/markxtime/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Launch Radar

A token launch radar for make.fun's `token-radar-01` bounty: 178 pre-token protocols
ranked by what a token would be worth if the protocol's record stayed as it is, each with
a farm plan. Built from the sealed DefiLlama snapshot of 2026-11-14 (758 protocols).

## The model (radar-2)

Implied value = TVL × (0.08 + 0.90 × score), where score = 0.40 × size (log TVL,
$5M–$2B) + 0.25 × momentum (7-day TVL change, −50% to +100%) + 0.20 × endurance
(days listed with no token, capped at 3 years) + 0.15 × breadth (chains, 1–6).
Every protocol is scored by the same four numbers; no name is special-cased.

The board covers all 40 protocols on the snapshot's watchlist, plus 138 early finds
below the $50M floor that pass the same screen: no token recorded, not a wrapped,
staked or bridged product of a token that already trades. Live-token protocols are
shown apart, with the market's own market cap. An implied value is this radar's own
estimate, not a price, and not a prediction that a token will be issued.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node 22.18 or later, standard library only. The program reads the snapshot, writes
`board.json`, `data.js`, `dashboard/` and `screenshots/` into the output directory,
and writes `dossier.json` last. Two runs over the same snapshot write the same bytes.

## Layout

- `main.ts` — the entry program.
- `lib/model.ts` — the model, the farm plans and the snapshot parsing.
- `vendor/makefun-board.ts` — make.fun's dossier library, as shipped in the kit.
- `dashboard/` — the static page (index.html, app.css, app.js), no network.
- `screenshots/` — the board, a protocol's detail view and a filtered view.

## Submission notes

At submission time the repository needs the competition's three live make.fun badges
in this README, a GitHub About with a website on make.fun and the topic `makefun`,
and the transcripts of the agent sessions that built the entry.
