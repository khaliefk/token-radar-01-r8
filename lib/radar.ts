// Radar assembly: classify the snapshot, fit the model, score the board,
// run the validation studies (leave-one-out, ablation, placebo, walk-forward,
// token-record odds, paired bootstrap) and shape everything the dashboard
// and board.json need. Deterministic throughout: every shuffle and resample
// runs off a fixed seed, so two runs write identical bytes.

import {
  CFG, MACRO_OF, ageDays, bandQuantiles, featFor, features, fitModel, kendall,
  leaveOneOut, recordsToken, rng, setAsideReason, shuffled, spearman,
  type Model, type Protocol, type Snapshot,
} from './engine.ts';
import { farmSteps, planOutlay, type Outlay } from './plans.ts';

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  tier: string;
  category: string;
  tvl_usd: number;
  band_low_usd: number;
  band_high_usd: number;
}

interface ScoredRow {
  p: Protocol;
  tier: string;
  value: number;
  logValue: number;
  bandLow: number;
  bandHigh: number;
  bandWidth: number;
  gRel: number;
  odds: number;
  outlay: Outlay;
  steps: string[];
  comp: { scale: number; category: number; macro: number; band: number; eth: number; growth: number; age: number };
  w: number;
  wy: number;
  ethFirst: number;
  g: number;
  verdict: string;
  verdictScore: number;
  rank: number;
}

const r4 = (x: number): number => Math.round(x * 10000) / 10000;
const clampInt = (x: number): number => Math.min(100_000_000_000_000, Math.max(1, Math.round(x)));

function quantileOf(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

function medianOf(values: number[]): number {
  return quantileOf([...values].sort((a, b) => a - b), 0.5);
}

// --- token-record odds: logistic regression on snapshot fields only --------

interface OddsModel {
  w: number[];
  mu: number[];
  sd: number[];
  zMissing: number;
}

function oddsFeatures(p: Protocol, asOf: string, zMissing: number): number[] {
  const age = ageDays(asOf, p.listed_at);
  const f = features(p, asOf);
  return [
    f.lt,
    age === null ? zMissing : Math.log(age + 30),
    age === null ? 0 : 1,
    f.g,
    p.chains.length,
    f.eth,
  ];
}

function fitOdds(protocols: Protocol[], asOf: string): OddsModel {
  const knownZ = protocols
    .map((p) => ageDays(asOf, p.listed_at))
    .filter((a): a is number => a !== null)
    .map((a) => Math.log(a + 30));
  const zMissing = knownZ.reduce((s, x) => s + x, 0) / Math.max(1, knownZ.length);
  const X = protocols.map((p) => oddsFeatures(p, asOf, zMissing));
  const y = protocols.map((p) => (recordsToken(p) ? 1 : 0));
  const d = X[0]!.length;
  const mu = Array.from({ length: d }, (_, j) => X.reduce((s, x) => s + x[j]!, 0) / X.length);
  const sd = Array.from({ length: d }, (_, j) => {
    const v = X.reduce((s, x) => s + (x[j]! - mu[j]!) ** 2, 0) / X.length;
    return v > 0 ? Math.sqrt(v) : 1;
  });
  const Z = X.map((x) => [1, ...x.map((v, j) => (v - mu[j]!) / sd[j]!)]);
  const w = new Array<number>(d + 1).fill(0);
  const l2 = 1;
  for (let iter = 0; iter < 100; iter++) {
    const grad = new Array<number>(d + 1).fill(0);
    const H: number[][] = Array.from({ length: d + 1 }, () => new Array<number>(d + 1).fill(0));
    for (let i = 0; i < Z.length; i++) {
      const z = Z[i]!;
      const eta = z.reduce((s, v, j) => s + v * w[j]!, 0);
      const p = 1 / (1 + Math.exp(-eta));
      const wgt = p * (1 - p);
      for (let a = 0; a <= d; a++) {
        grad[a] = grad[a]! + z[a]! * (y[i]! - p);
        for (let b = 0; b <= d; b++) H[a]![b] = H[a]![b]! + z[a]! * z[b]! * wgt;
      }
    }
    for (let a = 1; a <= d; a++) {
      grad[a] = grad[a]! - l2 * w[a]!;
      H[a]![a] = H[a]![a]! + l2;
    }
    const step = solveLinear(H, grad);
    let maxStep = 0;
    for (let a = 0; a <= d; a++) {
      w[a] = w[a]! + step[a]!;
      maxStep = Math.max(maxStep, Math.abs(step[a]!));
    }
    if (maxStep < 1e-8) break;
  }
  return { w, mu, sd, zMissing };
}

function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    [M[col], M[piv]] = [M[piv]!, M[col]!];
    const div = M[col]![col]!;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r]![col]! / div;
      for (let c = col; c <= n; c++) M[r]![c] = M[r]![c]! - factor * M[col]![c]!;
    }
  }
  return M.map((row, i) => row[n]! / row[i]!);
}

function oddsPredict(model: OddsModel, p: Protocol, asOf: string): number {
  const x = oddsFeatures(p, asOf, model.zMissing);
  const eta = model.w[0]! + x.reduce((s, v, j) => s + ((v - model.mu[j]!) / model.sd[j]!) * model.w[j + 1]!, 0);
  return 1 / (1 + Math.exp(-eta));
}

function aucOf(scores: number[], labels: number[]): number {
  const order = scores.map((s, i) => [s, i] as [number, number]).sort((a, b) => a[0] - b[0]);
  const ranks = new Array<number>(scores.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[order[k]![1]] = avg;
    i = j + 1;
  }
  const n1 = labels.reduce((s, v) => s + v, 0);
  const n0 = labels.length - n1;
  const sum1 = ranks.reduce((s, r, idx) => s + (labels[idx] === 1 ? r : 0), 0);
  return (sum1 - (n1 * (n1 + 1)) / 2) / (n1 * n0);
}

// --- main assembly ----------------------------------------------------------

export interface RadarResult {
  board: BoardRow[];
  data: Record<string, unknown>;
  summary: { protocols: number; watchlist: number; rows: number; spearman: number };
}

export function buildRadar(snap: Snapshot): RadarResult {
  const asOf = snap.as_of;
  const protocols = snap.protocols;
  const watchSet = new Set(snap.watchlist);

  const live = protocols.filter(recordsToken);
  const priced = protocols.filter((p) => (p.mcap_usd ?? 0) > 0);
  const preToken = protocols.filter((p) => !recordsToken(p));
  const setAside = preToken
    .map((p) => ({ p, reason: setAsideReason(p) }))
    .filter((x): x is { p: Protocol; reason: string } => x.reason !== null);
  const asideSlugs = new Set(setAside.map((x) => x.p.slug));
  const rankedProtos = preToken.filter((p) => !asideSlugs.has(p.slug));
  const tierOf = (p: Protocol): string =>
    watchSet.has(p.slug) ? 'watchlist' : p.tvl_usd >= snap.floor_usd ? 'adjacent' : 'early';

  // Full fit and leave-one-out.
  const model = fitModel(priced, asOf);
  const loo = leaveOneOut(priced, asOf);
  const y = priced.map((p) => Math.log(p.mcap_usd!));
  const absResid = loo.residuals.map(Math.abs);
  const bands = bandQuantiles(priced, loo.residuals);
  const bandFor = (cat: string): [number, number] => bands.get(cat) ?? bands.get('')!;

  let covered = 0;
  const widths: number[] = [];
  priced.forEach((p, i) => {
    const [lo, hi] = bandFor(p.category ?? '');
    if (y[i]! >= loo.preds[i]! + lo && y[i]! <= loo.preds[i]! + hi) covered++;
    widths.push(Math.exp(hi - lo));
  });

  // Scale-only baseline LOO (intercept refit per fold, alpha fixed): its
  // ranking is the TVL ranking, but the bootstrap needs paired predictions.
  const basePreds = priced.map((p, i) => {
    const train = priced.filter((_, j) => j !== i);
    const a = train.reduce((s, q) => s + (Math.log(q.mcap_usd!) - CFG.alpha * Math.log(Math.max(1, q.tvl_usd))), 0) / train.length;
    return a + CFG.alpha * Math.log(Math.max(1, p.tvl_usd));
  });
  const tvlOnly = spearman(priced.map((p) => Math.log(Math.max(1, p.tvl_usd))), y);

  // Paired bootstrap of the LOO Spearman gap over the scale-only baseline.
  const bootRand = rng(20261114);
  const diffs: number[] = [];
  for (let rep = 0; rep < 2000; rep++) {
    const idx = Array.from({ length: priced.length }, () => Math.floor(bootRand() * priced.length));
    const dFull = spearman(idx.map((i) => loo.preds[i]!), idx.map((i) => y[i]!));
    const dBase = spearman(idx.map((i) => basePreds[i]!), idx.map((i) => y[i]!));
    diffs.push(dFull - dBase);
  }
  diffs.sort((a, b) => a - b);

  // Ablation: drop one term group at a time and refit the whole LOO.
  const ablationTerms: Array<[string, string[]]> = [
    ['category offsets', ['cat']],
    ['macro-family offsets', ['macro']],
    ['chain-band offsets', ['band']],
    ['Ethereum-first', ['eth']],
    ['growth + momentum', ['growth']],
    ['age premium', ['ageprem']],
    ['young term', ['young']],
    ['age interactions', ['inter']],
  ];
  const ablation = ablationTerms.map(([term, drop]) => {
    const sp = leaveOneOut(priced, asOf, new Set(drop)).spearman;
    return { term, spearman: r4(sp), delta: r4(loo.spearman - sp), kept: loo.spearman - sp > 0 };
  });

  // Placebos: shuffled category labels and shuffled ages should both score
  // clearly below the real model if the terms carry signal.
  const catRand = rng(20261115);
  const shuffledCats = shuffled(priced.map((p) => p.category ?? ''), catRand);
  const catBySlug = new Map(priced.map((p, i) => [p.slug, shuffledCats[i]!]));
  const placeboCat = leaveOneOut(priced, asOf, new Set(), (p) => catBySlug.get(p.slug)!).spearman;
  const ageRand = rng(20261116);
  const shuffledAges = shuffled(priced.map((p) => ageDays(asOf, p.listed_at)), ageRand);
  const ageBySlug = new Map(priced.map((p, i) => [p.slug, shuffledAges[i]!]));
  const placeboAge = leaveOneOut(priced, asOf, new Set(), undefined, (p) => ageBySlug.get(p.slug)!).spearman;

  // Walk-forward: aged priced rows in listing order, five contiguous blocks,
  // train on earlier blocks and score the next one (three usable folds).
  const agedPriced = priced
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1));
  const blockSize = Math.floor(agedPriced.length / 5);
  const wfPreds: number[] = [];
  const wfActual: number[] = [];
  let wfCovered = 0;
  for (let fold = 2; fold <= 4; fold++) {
    const train = agedPriced.slice(0, blockSize * fold);
    const test = agedPriced.slice(blockSize * fold, fold === 4 ? agedPriced.length : blockSize * (fold + 1));
    const m = fitModel(train, asOf);
    const trainLoo = leaveOneOut(train, asOf);
    const trainBands = bandQuantiles(train, trainLoo.residuals);
    for (const p of test) {
      const f = featFor(m, p, asOf);
      const pred = m.predict(f);
      const actual = Math.log(p.mcap_usd!);
      wfPreds.push(pred);
      wfActual.push(actual);
      const [lo, hi] = trainBands.get(p.category ?? '') ?? trainBands.get('')!;
      if (actual >= pred + lo && actual <= pred + hi) wfCovered++;
    }
  }

  // Token-record odds (diagnostic separation of live vs pre-token records).
  const labels = protocols.map((p) => (recordsToken(p) ? 1 : 0));
  const oof = new Array<number>(protocols.length).fill(0);
  for (let fold = 0; fold < 5; fold++) {
    const train = protocols.filter((_, i) => i % 5 !== fold);
    const m = fitOdds(train, asOf);
    protocols.forEach((p, i) => {
      if (i % 5 === fold) oof[i] = oddsPredict(m, p, asOf);
    });
  }
  const oddsModel = fitOdds(protocols, asOf);
  const oddsOf = new Map(protocols.map((p) => [p.slug, oddsPredict(oddsModel, p, asOf)]));
  const brier = oof.reduce((s, v, i) => s + (v - labels[i]!) ** 2, 0) / oof.length;

  // Score the board.
  const tierGroups = new Map<string, Protocol[]>();
  for (const p of rankedProtos) {
    const t = tierOf(p);
    const arr = tierGroups.get(t) ?? [];
    arr.push(p);
    tierGroups.set(t, arr);
  }
  const tvlPctInTier = new Map<string, number>();
  for (const [, arr] of tierGroups) {
    const sorted = [...arr].sort((a, b) => a.tvl_usd - b.tvl_usd);
    sorted.forEach((p, i) => tvlPctInTier.set(p.slug, arr.length <= 1 ? 1 : i / (arr.length - 1)));
  }

  const scored: ScoredRow[] = rankedProtos.map((p) => {
    const f = featFor(model, p, asOf);
    const logValue = model.predict(f);
    const value = clampInt(Math.exp(logValue));
    const [lo, hi] = bandFor(f.cat);
    const tier = tierOf(p);
    const outlay = planOutlay(tier, tvlPctInTier.get(p.slug) ?? 0, p.chains[0]);
    return {
      p,
      tier,
      value,
      logValue,
      bandLow: clampInt(value * Math.exp(lo)),
      bandHigh: clampInt(value * Math.exp(hi)),
      bandWidth: hi - lo,
      gRel: f.gRel,
      odds: oddsOf.get(p.slug) ?? 0,
      outlay,
      steps: farmSteps(p, tier, outlay),
      comp: model.parts(f),
      w: f.w,
      wy: f.wy,
      ethFirst: f.eth,
      g: f.g,
      verdict: 'skip',
      verdictScore: 0,
      rank: 0,
    };
  });
  scored.sort((a, b) => b.value - a.value || (a.p.slug < b.p.slug ? -1 : 1));
  const N = scored.length;
  scored.forEach((r, i) => {
    r.rank = i + 1;
    const rankPct = (N - r.rank) / (N - 1);
    const tight = scored.filter((x) => x.bandWidth > r.bandWidth).length / (N - 1);
    const mom = scored.filter((x) => x.gRel < r.gRel).length / (N - 1);
    r.verdictScore = 0.55 * rankPct + 0.25 * tight + 0.2 * mom;
    r.verdict = r.verdictScore >= 0.7 ? 'farm' : r.verdictScore >= 0.45 ? 'marginal' : 'skip';
  });

  const board: BoardRow[] = scored.map((r) => ({
    slug: r.p.slug,
    name: r.p.name,
    rank: r.rank,
    implied_value_usd: r.value,
    farm_steps: r.steps,
    tier: r.tier,
    category: r.p.category ?? '',
    tvl_usd: r.p.tvl_usd,
    band_low_usd: r.bandLow,
    band_high_usd: r.bandHigh,
  }));

  const verdictCounts = {
    farm: scored.filter((r) => r.verdict === 'farm').length,
    marginal: scored.filter((r) => r.verdict === 'marginal').length,
    skip: scored.filter((r) => r.verdict === 'skip').length,
  };
  const reasonCounts = new Map<string, number>();
  for (const x of setAside) reasonCounts.set(x.reason, (reasonCounts.get(x.reason) ?? 0) + 1);

  const catTable = [...model.catOff.keys()].sort().map((c) => ({
    category: c,
    offset: r4(model.catOff.get(c)!),
    n: model.catN.get(c)!,
    ageSlope: r4(model.catSlope.get(c) ?? 0),
    medianG: r4(model.medG.get(c) ?? 0),
  }));
  const macroTable = [...model.macroOff.keys()].sort().map((m) => ({
    macro: m,
    offset: r4(model.macroOff.get(m)!),
    n: model.macroN.get(m)!,
  }));

  const data: Record<string, unknown> = {
    asOf,
    floorUsd: snap.floor_usd,
    modelName: 'radar-8',
    accounting: {
      total: protocols.length,
      ranked: scored.length,
      watchlist: scored.filter((r) => r.tier === 'watchlist').length,
      adjacent: scored.filter((r) => r.tier === 'adjacent').length,
      early: scored.filter((r) => r.tier === 'early').length,
      live: live.length,
      priced: priced.length,
      setAside: setAside.length,
    },
    metrics: {
      loo: {
        spearman: r4(loo.spearman),
        kendall: r4(kendall(loo.preds, y)),
        medianMiss: r4(Math.exp(medianOf(absResid))),
        rmseLog: r4(Math.sqrt(loo.residuals.reduce((s, v) => s + v * v, 0) / loo.residuals.length)),
        within2x: r4(absResid.filter((v) => v <= Math.log(2)).length / absResid.length),
        within3x: r4(absResid.filter((v) => v <= Math.log(3)).length / absResid.length),
        meanAbsLog: r4(absResid.reduce((s, v) => s + v, 0) / absResid.length),
        medianApe: r4(medianOf(loo.preds.map((v, i) => Math.abs(Math.exp(v - y[i]!) - 1)))),
        coverage: r4(covered / priced.length),
        medianWidth: r4(medianOf(widths)),
      },
      tvlOnly: r4(tvlOnly),
      boot: {
        pWin: r4(diffs.filter((v) => v > 0).length / diffs.length),
        medianDiff: r4(quantileOf(diffs, 0.5)),
        lo90: r4(quantileOf(diffs, 0.05)),
        hi90: r4(quantileOf(diffs, 0.95)),
      },
    },
    params: {
      alpha: CFG.alpha,
      intercept: r4(model.intercept),
      ethC: CFG.ethC,
      ethMean: r4(model.ethMean),
      ethN: model.ethN,
      gC: CFG.gC,
      sizeC: CFG.sizeC,
      momC: CFG.momC,
      sizeRef: CFG.sizeRef,
      youngCoef: r4(model.young),
      shrinkK: CFG.shrinkK,
      catCap: CFG.catCap,
      macroCap: CFG.macroCap,
      bandOff: model.bandOff.map(r4),
      bandAge: model.bandAge.map(r4),
      bandLabels: CFG.bandLabels,
      ageWin: CFG.ageWin,
      youngWin: CFG.youngWin,
      gLo: CFG.gLo,
      gHi: CFG.gHi,
    },
    catTable,
    macroTable,
    validation: {
      ablation,
      keptCount: ablation.filter((a) => a.kept).length,
      placebo: [
        { name: 'category labels shuffled', spearman: r4(placeboCat) },
        { name: 'age windows shuffled', spearman: r4(placeboAge) },
      ],
      walkForward: {
        coverage: r4(wfActual.length ? wfCovered / wfActual.length : 0),
        spearman: r4(spearman(wfPreds, wfActual)),
        n: wfActual.length,
        folds: 3,
      },
      odds: {
        brier: r4(brier),
        auc: r4(aucOf(oof, labels)),
        baseRate: r4(labels.reduce((s, v) => s + v, 0) / labels.length),
        meanLive: r4(live.reduce((s, p) => s + (oddsOf.get(p.slug) ?? 0), 0) / live.length),
        meanRanked: r4(scored.reduce((s, r) => s + r.odds, 0) / scored.length),
      },
      verdictCounts,
      setAsideReasons: [...reasonCounts.entries()].map(([reason, n]) => ({ reason, n })),
    },
    rows: scored.map((r) => ({
      rank: r.rank,
      slug: r.p.slug,
      name: r.p.name,
      tier: r.tier,
      category: r.p.category ?? '',
      verdict: r.verdict,
      verdictScore: r4(r.verdictScore),
      tokenOdds: r4(r.odds),
      chains: r.p.chains,
      tvl: r.p.tvl_usd,
      change7d: r.p.change_7d,
      listedAt: r.p.listed_at,
      ageDays: ageDays(asOf, r.p.listed_at),
      value: r.value,
      bandLow: r.bandLow,
      bandHigh: r.bandHigh,
      comp: {
        scale: r4(r.comp.scale),
        category: r4(r.comp.category),
        macro: r4(r.comp.macro),
        band: r4(r.comp.band),
        eth: r4(r.comp.eth),
        growth: r4(r.comp.growth),
        age: r4(r.comp.age),
      },
      w: r4(r.w),
      wy: r4(r.wy),
      ethFirst: r.ethFirst,
      g: r4(r.g),
      gRel: r4(r.gRel),
      outlay: {
        capital: r.outlay.capital,
        gas: r.outlay.gas,
        weekly: r.outlay.weekly,
        weeks: r.outlay.weeks,
        total: r.outlay.total,
      },
      steps: r.steps,
    })),
    live: live.map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category ?? '',
      tvl: p.tvl_usd,
      mcap: p.mcap_usd,
      priced: (p.mcap_usd ?? 0) > 0,
    })),
    setAside: setAside.map((x) => ({
      slug: x.p.slug,
      name: x.p.name,
      category: x.p.category ?? '',
      tvl: x.p.tvl_usd,
      reason: x.reason,
    })),
    pricedSet: priced.map((p, i) => ({
      slug: p.slug,
      category: p.category ?? '',
      chains: p.chains,
      tvl: p.tvl_usd,
      change7d: p.change_7d,
      listedAt: p.listed_at,
      mcap: p.mcap_usd,
      looPred: Math.round(Math.exp(loo.preds[i]!)),
    })),
  };

  return {
    board,
    data,
    summary: { protocols: protocols.length, watchlist: snap.watchlist.length, rows: scored.length, spearman: loo.spearman },
  };
}

/** Gate-shaped self check on the board before anything is written. */
export function boardProblem(board: BoardRow[], snap: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows`;
  const slugs = new Set(snap.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  const ranks = new Set<number>();
  let prevValue = Number.POSITIVE_INFINITY;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (const row of byRank) {
    if (!slugs.has(row.slug)) return `unknown slug ${row.slug}`;
    if (seen.has(row.slug)) return `duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (ranks.has(row.rank)) return `duplicate rank ${row.rank}`;
    ranks.add(row.rank);
    if (!(row.implied_value_usd > 0)) return `non-positive value for ${row.slug}`;
    if (row.implied_value_usd > prevValue) return `values rise at rank ${row.rank}`;
    prevValue = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `farm steps count for ${row.slug}`;
    for (const s of row.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `farm step length for ${row.slug}`;
    }
  }
  for (const slug of snap.watchlist) if (!seen.has(slug)) return `watchlist slug missing: ${slug}`;
  if (new Set(board.map((r) => r.implied_value_usd)).size < 2) return 'all implied values are equal';
  return null;
}

export function dataScript(data: Record<string, unknown>): string {
  return `window.RADAR = ${JSON.stringify(data)};\n`;
}
