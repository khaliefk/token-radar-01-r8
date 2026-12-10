# Token Launch Radar · radar-8

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/khaliefk/token-radar-01-r8/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/khaliefk/token-radar-01-r8/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

Entry for make.fun's [token-radar-01](https://make.fun/c/token-radar-01) bounty: a dashboard that finds DeFi protocols which record no token yet, ranks them by the value a token would plausibly carry today, and gives a concrete farm plan for each one.

## The board

The sealed snapshot holds 758 protocols. The entry sorts them into three groups and shows its work for each:

- **198 ranked** — no token recorded and clean under the house screens: the 40 watchlist protocols, 20 adjacent ones above the $50M floor that the watchlist's parent rule leaves out, and 138 early ones below the floor. This is the board, ranked by implied value.
- **416 live** — a token is already recorded, so there is nothing to launch. The 128 with a market cap are the priced training set.
- **144 set aside** — no token recorded, but each fails a clean-subject screen (category class 103, wrapped/staked name 16, exchange name 14, version marker 11), so ranking it would double-count a token that trades.

Every ranked row carries an implied value, a p8-p92 value band drawn on a log scale, a verdict (Farm now / Marginal / Skip), the farm plan's full outlay, and an 8-step farm plan where every step states its cost and its time.

The board's first screen leads with the model's own validation evidence, all computed in `lib/model.ts` from the priced set: leave-one-out Spearman 0.5869 (TVL alone 0.4385), an out-of-sample median miss of ×3.24, LOO band coverage 76.6% against the p8-p92 target of 84%, a listing-date walk-forward (coverage 68.4%, Spearman 0.355, n=57), a token-record separation check (5-fold Brier 0.224, AUC 0.684 — a diagnostic that live and pre-token protocols separate, never a launch forecast), and a term ablation with placebos: 7 of 8 term groups earn their place, category offsets alone do not (dropping them costs −0.0037 Spearman; the macro families carry that signal), and shuffled category/age labels score 0.565/0.518 against the real 0.587. Verdicts combine value rank (55%), band tightness (25%) and relative momentum (20%) as board percentiles: Farm now 35, Marginal 76, Skip 87.

## The model (radar-8)

```
log value = intercept + 0.51·ln(TVL)
  + category offset (empirical Bayes, cap ±0.14)
  + macro-family offset (empirical Bayes, cap ±0.15)
  + chain-breadth band offset (empirical Bayes, cap ±0.12)
  + Ethereum-first offset (median difference, shrunk, cap ±0.32)
  + growth coef · (g − category median g)
  + age premium · trapezoid(age; 90,180,300,480)
  + young term · trapezoid(age; 30,60,120,210)
  + age-size · w·(ln TVL − ln $32.6M)
  + age-momentum · g_rel·w
  + category age slope · w        (per category)
  + band age slope · w            (per chain band)
```

Coefficients are fitted by median backfitting on the 128 priced protocols. Relative growth subtracts the category's median 7-day change among priced protocols, so a market-wide week is not counted as momentum. The macro families group the 34 priced categories into eight families (credit, trade, stake, bridge, yield, cex, rwa, stable), so a thin category borrows strength from its family.

radar-7 (the previous entry) had none of the macro, young, band-age or relative-growth terms, a category cap of 0.20 and an interaction cap of 0.9. radar-8 adds the four terms and retunes the two caps to 0.14 and 1.0. The young term fits as a discount (×0.55): priced protocols listed 60-120 days ago trade lower, on the evidence of the 2 priced protocols in that window.

Leave-one-out, refit per fold (n=128):

| Metric | radar-8 | radar-7 |
| --- | ---: | ---: |
| Spearman | 0.5869 | 0.5574 |
| Kendall tau | 0.4181 | 0.3984 |
| Median APE | 0.8090 | 0.8056 |
| Mean \|log error\| | 1.4324 | 1.4693 |
| Band coverage | 0.7656 | 0.7891 |
| Band median width | 68.5× | 81.1× |

Paired bootstrap against radar-7 (2,000 resamples): P(radar-8 better) 97.9%, median Spearman difference +0.0293, 90% interval [+0.0039, +0.0554]. Ranking by TVL alone scores 0.4385. Median APE is slightly worse than radar-7 while Spearman, Kendall and mean log error improve, and the band is narrower with slightly lower coverage; both trades are stated on the Model tab rather than hidden.

The dashboard's Model tab refits both models in the browser from the priced set shipped in `data.js`, re-derives every board value (largest deviation 0.000% against a 0.05% tolerance), and offers a sandbox that refits radar-8 under different caps.

The current board leader is Stellar AMM at $126,025,199 implied (band $12.3M-$752.0M), followed by Defa By InvoiceMate and Anthias Labs. The top of the board is dominated by small protocols inside the 180-300 day age window, where the fitted age terms stack; the bands are wide and the Model tab says why.

## Farm plans

Each plan is built from the protocol's own facts: its cheapest usable chain, its category's core action (supply and borrow for lending, swap and LP for a DEX, a basis trade for basis trading, and so on), and working capital scaled by tier ($45-$150). All eight steps state a cost and a time. The detail drawer prints the outlay arithmetic: capital plus gas plus weekly upkeep multiplied by the number of weeks the plan runs. Rank #1's outlay is $84 over 6 weeks.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../kit-fresh/token-radar-01-kit/input/snapshot.json
```

Node 22, standard library only. The run writes `board.json`, `data.js`, the dashboard, the screenshots and `dossier.json` to the output directory. Two runs on the same snapshot produce byte-identical output.

## Layout

- `main.ts` — entry point: reads the snapshot, builds the radar, writes the outputs.
- `lib/model.ts` — screens, features, the radar-8 and radar-7 fits, leave-one-out metrics, the paired bootstrap, board and dossier data.
- `lib/farm.ts` — the 8-step farm plans and outlay arithmetic.
- `dashboard/` — the page: board with filters, detail drawer, Live and Set aside tabs, Model tab with the in-browser refit and sandbox.
- `screenshots/` — board, detail, filtered and model views at 1440×900.
- `vendor/makefun-board.ts` — the kit's dossier builder, unchanged.

## Reading the dashboard

The Board tab is the ranking itself: 198 pre-token protocols ordered by
implied value, each with its p8-p92 band drawn on a log scale. The filters
narrow by category, tier, Ethereum-first chains and active age premium, and
the summary strip above the table restates the filtered set's median value
and how many rows carry each model term. Any row can be pinned; up to three
pinned protocols are compared side by side with their value build-ups drawn
as bars on a shared scale, and the filtered board downloads as CSV.

The detail drawer (click a row) shows where a value comes from: seven
build-up components in log points, the snapshot facts behind them, and an
eight-step farm plan whose costs and times add up to the printed outlay.

The Model tab is the audit trail. It refits both radar-8 and the previous
radar-7 in the browser from the priced set shipped with the entry, re-derives
every board value, and prints the largest deviation (0.000% at the time of
writing). Below the metrics it shows the age premium curve with the priced
ages as a rug, the ten largest leave-one-out misses, the raw
market-cap-to-TVL multiples the offsets are fitted from, a plain-words
reading of the band worked through the current leader, and a scenario table
that refits the model with one cap changed at a time so a reader can see
which choices the ranking rests on. The sandbox at the bottom refits under
reader-chosen caps and re-ranks live.

## Reproduce

Run the entrypoint against the kit snapshot:

    mkdir -p out
    MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json

Two runs write byte-identical board.json, data.js and dossier.json. The
console prints the headline comparison: radar-8 LOO Spearman 0.5869 against
radar-7 0.5574, paired bootstrap P(radar-8 better) 97.9%.
