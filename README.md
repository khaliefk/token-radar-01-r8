# Token Launch Radar · radar-8

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/khaliefk/token-radar-01-r8/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/khaliefk/token-radar-01-r8/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

Entry for make.fun's [token-radar-01](https://make.fun/c/token-radar-01) bounty: a dashboard that finds DeFi protocols which record no token yet, ranks them by the value a token would plausibly carry today, and gives a concrete farm plan for each one.

## The board

The snapshot holds 758 protocols. The radar accounts for every one of them:

- **198 ranked** — every pre-token protocol that is not a wrapped, staked or versioned product of a token that already trades. All 40 watchlist protocols are on the board, plus 20 adjacent (above the $50M floor, off the house watchlist) and 138 early protocols below the floor.
- **416 live** — protocols that already record a token. 128 of them record a market cap; those 128 are the model's fit set.
- **144 set aside** — wrapped/staked products, versioned pools, exchange products and category classes whose token would belong to someone else.

Each ranked row carries an implied value, a p8–p92 uncertainty band, a verdict (Farm now / Marginal / Skip), a token-record odds diagnostic, a costed farm outlay, and eight concrete farm steps with costs and times.

## The model

A log-linear fit on the 128 priced protocols:

```
ln(value) = intercept + 0.55·ln(TVL) + category + macro-family + chain-band offsets
          + 0.64·(ethereumFirst − ethMean) − 0.8·(g − categoryMedianG)
          + w(age)·(bandAge + categoryAgeSlope) + youngCoef·wy(age)
          − 1.7·w(age)·(ln(TVL) − 18.3) − 2.6·w(age)·(g − categoryMedianG)
```

`w(age)` is a trapezoid window on log(age + 30) over 90/180/300/480 days; `wy(age)` a young-age window over 30/60/120/210. Offsets are shrunk group means of partial residuals (shrinkage n/(n+30), capped). Age slopes are through-origin regressions on `w`, clamped to ±1 and gated on age-known rows. Bands are per-category p8–p92 leave-one-out residual quantiles blended toward the global band with weight n/(n+6).

Validation is computed, not asserted: leave-one-out refits (Spearman **0.5924**, TVL-only 0.4385), an eight-term ablation, seeded placebos (shuffled categories 0.523, shuffled ages 0.406), an expanding-window walk-forward by listing date, and a 5-fold token-record odds diagnostic (Brier 0.221, AUC 0.70). The limits are shown on the dashboard too: band coverage is 81% against an 84% target, and the walk-forward rank score is weaker than the LOO score.

Verdict = 55% rank percentile + 25% band tightness + 20% momentum percentile; Farm now ≥ 0.70, Marginal ≥ 0.45. Current board: 32 farm, 80 marginal, 86 skip.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

Two runs on the same snapshot write byte-identical outputs. The program writes `board.json`, `data.js`, the dashboard, the screenshots and `dossier.json` to the output directory.

## Layout

- `main.ts` — entry point: reads the snapshot, builds the radar, writes the outputs.
- `lib/engine.ts` — features, the value-model fit, leave-one-out, bands, rank statistics.
- `lib/radar.ts` — classification, board scoring, verdicts, validation studies, odds.
- `lib/plans.ts` — farm outlays and the eight-step plans.
- `dashboard/` — the page: evidence strip, board with filters, detail drawer, Live / Set aside / Model tabs with a constants sandbox.
- `screenshots/` — board, detail, filtered and model views at 1440×900.
- `vendor/makefun-board.ts` — the kit's dossier builder, unchanged.

## License

MIT. See [LICENSE](LICENSE).
