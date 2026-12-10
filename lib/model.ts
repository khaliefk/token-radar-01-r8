// radar-8: the value model behind this token launch radar.
//
// The sealed snapshot holds 758 protocols. 416 record a token (128 of them
// carry a market cap: the priced set the model learns from), 198 record no
// token and pass the house's clean-subject screens (the ranked board: 40
// watchlist, 20 adjacent above the $50M floor, 138 early below it), and 144
// record no token but fail a screen (set aside, reason kept).
//
// The model prices a pre-token protocol as if its token traded today:
//
//   log value = intercept + 0.51 * ln(TVL)
//             + category offset (empirical Bayes, cap +-0.14)
//             + macro-family offset (empirical Bayes, cap +-0.15)
//             + chain-breadth band offset (empirical Bayes, cap +-0.12)
//             + Ethereum-first offset (median difference, shrunk)
//             + growth coef * relative growth
//             + age premium * trapezoid(age)              (90-480 days)
//             + young term * trapezoid(age)               (30-210 days)
//             + age-size * trapezoid(age) * (ln TVL - ref)
//             + age-momentum * relative growth * trapezoid(age)
//             + category age slope * trapezoid(age)       (per category)
//             + band age slope * trapezoid(age)           (per chain band)
//
// Relative growth is the protocol's clamped 7-day TVL change minus the
// median change of its category among priced protocols, so a market-wide
// week does not count as protocol momentum. The macro families group the
// 34 priced categories into eight families (credit, trade, stake, bridge,
// yield, cex, rwa, stable); the family offset is fitted beside the category
// offset, so a thin category borrows strength from its family.
//
// radar-7 (the previous entry, kept here as the measured comparator) had
// none of the macro, young, band-age or relative-growth terms, a category
// cap of 0.20 and an interaction cap of 0.9. radar-8 adds the four terms
// and retunes the two caps to 0.14 and 1.0. Every coefficient is fitted by
// median backfitting on the 128 priced protocols, refit inside every
// leave-one-out fold for the metrics the dashboard shows.

import { farmPlan } from './farm.ts';

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols and watchlist must be arrays');
  }
  return raw;
}

// ------------------------------------------------------------------ screens

const FORBIDDEN_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_MARKER = /\s(V\d+|v\d+|\d+\.0)\b/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

export function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** Why a no-token protocol is set aside, or null when it is a clean subject. */
export function setAsideReason(p: Protocol): string | null {
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return 'exchange name';
  if (VERSION_MARKER.test(p.name)) return 'version marker';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped/staked name';
  if (p.category !== null && FORBIDDEN_CATEGORIES.has(p.category)) return 'category class';
  return null;
}

export function isCleanSubject(p: Protocol): boolean {
  return setAsideReason(p) === null;
}

// ------------------------------------------------------------------ helpers

const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));
const mean = (v: number[]): number => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0);
const median = (v: number[]): number => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const popVar = (v: number[]): number => {
  if (!v.length) return 0;
  const m = mean(v);
  return mean(v.map((x) => (x - m) ** 2));
};
const sampleVar = (v: number[]): number => {
  if (v.length < 2) return 0;
  const m = mean(v);
  return v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1);
};
function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}
function ranks(v: number[]): number[] {
  const order = v.map((_, i) => i).sort((a, b) => v[a]! - v[b]!);
  const r = new Array<number>(v.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && v[order[j + 1]!] === v[order[i]!]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[order[k]!] = avg;
    i = j + 1;
  }
  return r;
}
function pearson(x: number[], y: number[]): number {
  const mx = mean(x);
  const my = mean(y);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < x.length; i++) {
    num += (x[i]! - mx) * (y[i]! - my);
    dx += (x[i]! - mx) ** 2;
    dy += (y[i]! - my) ** 2;
  }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
}
export const spearman = (x: number[], y: number[]): number => pearson(ranks(x), ranks(y));
function kendall(x: number[], y: number[]): number {
  let conc = 0;
  let disc = 0;
  for (let i = 0; i < x.length; i++) {
    for (let j = i + 1; j < x.length; j++) {
      const s = Math.sign(x[i]! - x[j]!) * Math.sign(y[i]! - y[j]!);
      if (s > 0) conc++;
      else if (s < 0) disc++;
    }
  }
  return conc + disc > 0 ? (conc - disc) / (conc + disc) : 0;
}
/** mulberry32: a tiny seeded PRNG so the bootstrap is byte-stable. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ features

const TVL_REF = 32_600_000;
const LOG_REF = Math.log(TVL_REF);

/** Macro families: every snapshot category belongs to one of eight. */
const MACRO_OF: Record<string, string> = {
  Lending: 'credit', CDP: 'credit', 'CDP Manager': 'credit', 'Uncollateralized Lending': 'credit',
  'Collateral Management': 'credit', 'Collateral Markets': 'credit',
  Dexs: 'trade', Derivatives: 'trade', Options: 'trade', 'Options Vault': 'trade', Synthetics: 'trade',
  'Basis Trading': 'trade', 'Prediction Market': 'trade', 'OTC Marketplace': 'trade',
  'Interest Rate Derivatives': 'trade',
  'Liquid Staking': 'stake', 'Liquid Restaking': 'stake', Restaking: 'stake', 'Staking Pool': 'stake',
  'Restaked BTC': 'stake', 'Anchor BTC': 'stake', 'Decentralized BTC': 'stake',
  Bridge: 'bridge', 'Canonical Bridge': 'bridge', 'Cross Chain Bridge': 'bridge',
  Yield: 'yield', 'Yield Aggregator': 'yield', Farm: 'yield', 'Leveraged Farming': 'yield',
  'Liquidity Manager': 'yield', 'Risk Curators': 'yield', 'Onchain Capital Allocator': 'yield',
  CEX: 'cex', CeDeFi: 'cex', 'Crypto Card Issuer': 'cex', Payments: 'cex',
  RWA: 'rwa', Indexes: 'rwa', Privacy: 'rwa', Chain: 'rwa', 'NFT Marketplace': 'rwa',
  'Token Locker': 'rwa', Launchpad: 'rwa', 'Governance Incentives': 'rwa', Insurance: 'rwa',
  'AI Agents': 'rwa', 'Decentralized AI': 'rwa', DOR: 'rwa',
  'Dual-Token Stablecoin': 'stable', 'Algo-Stables': 'stable', 'Stablecoin Wrapper': 'stable',
  'Stablecoin Issuer': 'stable', 'Reserve Currency': 'stable',
};
export function macroOf(category: string): string {
  return MACRO_OF[category] ?? 'other';
}

export interface Features {
  lnT: number;
  g: number;
  w: number;
  wy: number;
  ageDays: number | null;
  band: number;
  ethFirst: number;
  category: string;
  macro: string;
}

function ageDaysOf(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  const a = Date.parse(`${p.listed_at}T00:00:00Z`);
  const b = Date.parse(`${asOf}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

function trapezoid(age: number | null, win: [number, number, number, number]): number {
  if (age === null) return 0;
  const x = Math.log(age + 30);
  const [a0, a1, b1, b0] = win.map((d) => Math.log(d + 30)) as [number, number, number, number];
  if (x <= a0 || x >= b0) return 0;
  if (x < a1) return (x - a0) / (a1 - a0);
  if (x <= b1) return 1;
  return (b0 - x) / (b0 - b1);
}

function chainBand(n: number): number {
  return n <= 1 ? 0 : n === 2 ? 1 : n <= 5 ? 2 : n <= 15 ? 3 : 4;
}
export const BAND_LABELS = ['1 chain', '2 chains', '3-5 chains', '6-15 chains', '16+ chains'];

interface ModelConfig {
  name: string;
  alpha: number;
  passes: number;
  catCap: number;
  catWins: number;
  catShrink: 'resid' | 'within';
  tauFloor: number;
  bandCap: number;
  ethCap: number;
  ethK: number;
  gLo: number;
  gHi: number;
  gShrink: number;
  gCap: number;
  ageWin: [number, number, number, number];
  ageCap: number;
  ageK: number;
  ageSize: boolean;
  ageMomentum: boolean;
  catAge: boolean;
  interShrink: number;
  interCap: number;
  useMacro: boolean;
  macroCap: number;
  useYoung: boolean;
  youngWin: [number, number, number, number];
  youngCap: number;
  youngK: number;
  useBandAge: boolean;
  useGrel: boolean;
}

/** radar-7, the previous entry, kept as the measured comparator. */
const RADAR7: ModelConfig = {
  name: 'radar-7', alpha: 0.51, passes: 10, catCap: 0.2, catWins: 1.7, catShrink: 'within',
  tauFloor: 0.02, bandCap: 0.12, ethCap: 0.32, ethK: 5, gLo: -60, gHi: 120, gShrink: 0.7,
  gCap: 0.4, ageWin: [90, 180, 300, 480], ageCap: 1.0, ageK: 0,
  ageSize: true, ageMomentum: true, catAge: true, interShrink: 1, interCap: 0.9,
  useMacro: false, macroCap: 0.15, useYoung: false, youngWin: [30, 60, 120, 210], youngCap: 0.6, youngK: 2,
  useBandAge: false, useGrel: false,
};

/** radar-8, this entry. */
const RADAR8: ModelConfig = {
  name: 'radar-8', alpha: 0.51, passes: 10, catCap: 0.14, catWins: 1.7, catShrink: 'within',
  tauFloor: 0.02, bandCap: 0.12, ethCap: 0.32, ethK: 5, gLo: -60, gHi: 120, gShrink: 0.7,
  gCap: 0.4, ageWin: [90, 180, 300, 480], ageCap: 1.0, ageK: 0,
  ageSize: true, ageMomentum: true, catAge: true, interShrink: 1, interCap: 1.0,
  useMacro: true, macroCap: 0.15, useYoung: true, youngWin: [30, 60, 120, 210], youngCap: 0.6, youngK: 2,
  useBandAge: true, useGrel: true,
};

export interface Fitted {
  cfg: ModelConfig;
  intercept: number;
  catOff: Map<string, number>;
  catN: Map<string, number>;
  macroOff: Map<string, number>;
  macroN: Map<string, number>;
  bandOff: number[];
  ethCoef: number;
  ethMean: number;
  ethN: number;
  gCoef: number;
  catMedianG: Map<string, number>;
  ageCoef: number;
  youngCoef: number;
  ageSizeCoef: number;
  ageMomCoef: number;
  catAge: Map<string, number>;
  bandAge: number[];
  tau2: number;
  catAtCap: number;
}

function featuresOf(p: Protocol, asOf: string, cfg: ModelConfig): Features {
  const age = ageDaysOf(p, asOf);
  const category = p.category ?? '(none)';
  return {
    lnT: Math.log(p.tvl_usd),
    g: p.change_7d === null ? 0 : clamp(p.change_7d, cfg.gLo, cfg.gHi) / 100,
    w: trapezoid(age, cfg.ageWin),
    wy: trapezoid(age, cfg.youngWin),
    ageDays: age,
    band: chainBand(p.chains.length),
    ethFirst: p.chains[0] === 'Ethereum' ? 1 : 0,
    category,
    macro: macroOf(category),
  };
}

function gRelOf(fit: Fitted, f: Features): number {
  if (!fit.cfg.useGrel) return f.g;
  return f.g - (fit.catMedianG.get(f.category) ?? 0);
}

/** Empirical-Bayes group offsets from winsorized partial residuals. */
function groupOffsets(
  resid: number[], gid: number[], nGroups: number, cap: number, wins: number,
  shrinkMode: 'resid' | 'within', tauFloor: number,
): { off: number[]; tau2: number } {
  const r = resid.map((x) => clamp(x, -wins, wins));
  const sums = new Array<number>(nGroups).fill(0);
  const cnt = new Array<number>(nGroups).fill(0);
  for (let i = 0; i < r.length; i++) {
    sums[gid[i]!]! += r[i]!;
    cnt[gid[i]!]! += 1;
  }
  const means = sums.map((s, i) => (cnt[i]! > 0 ? s / cnt[i]! : 0));
  let num = 0;
  let den = 0;
  for (let i = 0; i < r.length; i++) num += (r[i]! - means[gid[i]!]!) ** 2;
  for (let gIdx = 0; gIdx < nGroups; gIdx++) den += Math.max(0, cnt[gIdx]! - 1);
  const s2w = den > 0 ? num / den : 1;
  const present = cnt.map((c, i) => (c > 0 ? i : -1)).filter((i) => i >= 0);
  const varMeans = sampleVar(present.map((i) => means[i]!));
  const tau2 = Math.max(tauFloor, varMeans - s2w * mean(present.map((i) => 1 / cnt[i]!)));
  const s2r = popVar(r);
  const off = means.map((m, i) => {
    if (cnt[i]! === 0) return 0;
    const shrink = tau2 / (tau2 + (shrinkMode === 'resid' ? s2r : s2w) / cnt[i]!);
    return clamp(m * shrink, -cap, cap);
  });
  return { off, tau2 };
}

function scalarCoef(resid: number[], x: number[], shrink: number, cap: number): number {
  const mx = mean(x);
  const mr = mean(resid);
  let den = 0;
  let num = 0;
  for (let i = 0; i < x.length; i++) {
    den += (x[i]! - mx) ** 2;
    num += (x[i]! - mx) * (resid[i]! - mr);
  }
  if (den === 0) return 0;
  return clamp((num / den) * shrink, -cap, cap);
}

function binaryCoef(resid: number[], x: number[], k: number, cap: number, wins: number): number {
  const r = resid.map((v) => clamp(v, -wins, wins));
  const a = r.filter((_, i) => x[i]! > 0.5);
  const b = r.filter((_, i) => x[i]! <= 0.5);
  if (!a.length || !b.length) return 0;
  const diff = median(a) - median(b);
  return clamp(diff * (a.length / (a.length + k)), -cap, cap);
}

interface TrainRow { f: Features; y: number }

function fitModel(rows: TrainRow[], cfg: ModelConfig): Fitted {
  const cats = [...new Set(rows.map((r) => r.f.category))].sort();
  const catIndex = new Map(cats.map((c, i) => [c, i]));
  const gid = rows.map((r) => catIndex.get(r.f.category)!);
  const macros = [...new Set(rows.map((r) => r.f.macro))].sort();
  const macroIndex = new Map(macros.map((c, i) => [c, i]));
  const mgid = rows.map((r) => macroIndex.get(r.f.macro)!);
  const ethMean = mean(rows.map((r) => r.f.ethFirst));
  const catMedianG = new Map<string, number>();
  for (const c of cats) {
    catMedianG.set(c, median(rows.filter((r) => r.f.category === c).map((r) => r.f.g)));
  }
  const fit: Fitted = {
    cfg,
    intercept: median(rows.map((r) => r.y - cfg.alpha * r.f.lnT)),
    catOff: new Map(cats.map((c) => [c, 0])),
    catN: new Map(cats.map((c) => [c, rows.filter((r) => r.f.category === c).length])),
    macroOff: new Map(macros.map((c) => [c, 0])),
    macroN: new Map(macros.map((c) => [c, rows.filter((r) => r.f.macro === c).length])),
    bandOff: [0, 0, 0, 0, 0],
    ethCoef: 0, ethMean, ethN: rows.filter((r) => r.f.ethFirst > 0.5).length,
    gCoef: 0, catMedianG, ageCoef: 0, youngCoef: 0, ageSizeCoef: 0, ageMomCoef: 0,
    catAge: new Map(cats.map((c) => [c, 0])),
    bandAge: [0, 0, 0, 0, 0],
    tau2: 0, catAtCap: 0,
  };
  const predictRow = (f: Features): number => predictWith(fit, f);
  const partial = (drop: (f: Features) => number): number[] =>
    rows.map((r) => r.y - (predictRow(r.f) - drop(r.f)));

  for (let pass = 0; pass < cfg.passes; pass++) {
    fit.intercept += median(rows.map((r) => r.y - predictRow(r.f)));
    // category offsets
    {
      const resid = partial((f) => fit.catOff.get(f.category) ?? 0);
      const { off, tau2 } = groupOffsets(resid, gid, cats.length, cfg.catCap, cfg.catWins, cfg.catShrink, cfg.tauFloor);
      cats.forEach((c, i) => fit.catOff.set(c, off[i]!));
      fit.tau2 = tau2;
      fit.catAtCap = off.filter((o) => Math.abs(o) >= cfg.catCap - 1e-12).length;
    }
    // macro-family offsets
    if (cfg.useMacro) {
      const resid = partial((f) => fit.macroOff.get(f.macro) ?? 0);
      const { off } = groupOffsets(resid, mgid, macros.length, cfg.macroCap, cfg.catWins, 'within', cfg.tauFloor);
      macros.forEach((c, i) => fit.macroOff.set(c, off[i]!));
    }
    // chain-breadth band offsets
    {
      const resid = partial((f) => fit.bandOff[f.band]!);
      const { off } = groupOffsets(resid, rows.map((r) => r.f.band), 5, cfg.bandCap, cfg.catWins, 'within', cfg.tauFloor);
      fit.bandOff = off;
    }
    // Ethereum-first
    {
      const resid = partial((f) => fit.ethCoef * (f.ethFirst - ethMean));
      fit.ethCoef = binaryCoef(resid, rows.map((r) => r.f.ethFirst), cfg.ethK, cfg.ethCap, cfg.catWins);
    }
    // growth (relative to the category median when the config asks)
    {
      const resid = partial((f) => fit.gCoef * gRelOf(fit, f));
      fit.gCoef = scalarCoef(resid, rows.map((r) => gRelOf(fit, r.f)), cfg.gShrink, cfg.gCap);
    }
    // age premium: median partial residual inside the full window
    {
      const resid = partial((f) => fit.ageCoef * f.w);
      const inside = resid.filter((_, i) => rows[i]!.f.w >= 0.999);
      if (inside.length) {
        fit.ageCoef = clamp(median(inside) * (inside.length / (inside.length + cfg.ageK)), -cfg.ageCap, cfg.ageCap);
      }
    }
    if (cfg.ageSize) {
      const resid = partial((f) => fit.ageSizeCoef * f.w * (f.lnT - LOG_REF));
      fit.ageSizeCoef = scalarCoef(resid, rows.map((r) => r.f.w * (r.f.lnT - LOG_REF)), cfg.interShrink, cfg.interCap);
    }
    if (cfg.ageMomentum) {
      const resid = partial((f) => fit.ageMomCoef * gRelOf(fit, f) * f.w);
      fit.ageMomCoef = scalarCoef(resid, rows.map((r) => gRelOf(fit, r.f) * r.f.w), cfg.interShrink, cfg.interCap);
    }
    if (cfg.catAge) {
      const resid = partial((f) => (fit.catAge.get(f.category) ?? 0) * f.w);
      for (const c of cats) {
        const sel = rows.map((r, i) => (r.f.category === c ? i : -1)).filter((i) => i >= 0);
        if (sel.length >= 4) {
          fit.catAge.set(c, scalarCoef(sel.map((i) => resid[i]!), sel.map((i) => rows[i]!.f.w), cfg.interShrink, cfg.interCap));
        } else {
          fit.catAge.set(c, 0);
        }
      }
    }
    // young premium: median partial residual inside the young full window
    if (cfg.useYoung) {
      const resid = partial((f) => fit.youngCoef * f.wy);
      const inside = resid.filter((_, i) => rows[i]!.f.wy >= 0.999);
      if (inside.length) {
        fit.youngCoef = clamp(median(inside) * (inside.length / (inside.length + cfg.youngK)), -cfg.youngCap, cfg.youngCap);
      } else {
        fit.youngCoef = scalarCoef(resid, rows.map((r) => r.f.wy), cfg.interShrink, cfg.youngCap);
      }
    }
    // band age slope: how the age premium differs by chain breadth
    if (cfg.useBandAge) {
      const resid = partial((f) => fit.bandAge[f.band]! * f.w);
      for (let b = 0; b < 5; b++) {
        const sel = rows.map((r, i) => (r.f.band === b ? i : -1)).filter((i) => i >= 0);
        if (sel.length >= 4) {
          fit.bandAge[b] = scalarCoef(sel.map((i) => resid[i]!), sel.map((i) => rows[i]!.f.w), cfg.interShrink, cfg.interCap);
        } else {
          fit.bandAge[b] = 0;
        }
      }
    }
  }
  return fit;
}

export interface Components {
  scale: number; category: number; macro: number; band: number; eth: number; growth: number; age: number;
}

export function componentsOf(fit: Fitted, f: Features): Components {
  const gr = gRelOf(fit, f);
  return {
    scale: fit.intercept + fit.cfg.alpha * f.lnT,
    category: fit.catOff.get(f.category) ?? 0,
    macro: fit.cfg.useMacro ? (fit.macroOff.get(f.macro) ?? 0) : 0,
    band: fit.bandOff[f.band]!,
    eth: fit.ethCoef * (f.ethFirst - fit.ethMean),
    growth: fit.gCoef * gr,
    age: fit.ageCoef * f.w + fit.youngCoef * f.wy + fit.ageSizeCoef * f.w * (f.lnT - LOG_REF)
      + (fit.catAge.get(f.category) ?? 0) * f.w + fit.bandAge[f.band]! * f.w + fit.ageMomCoef * gr * f.w,
  };
}

function predictWith(fit: Fitted, f: Features): number {
  const c = componentsOf(fit, f);
  return c.scale + c.category + c.macro + c.band + c.eth + c.growth + c.age;
}

// ------------------------------------------------------------------ metrics

export interface Metrics {
  spearman: number; kendall: number; medianApe: number; meanAbsLog: number;
  coverage: number; medianWidth: number;
}

function bandQuantiles(trainResid: number[], trainCats: string[]): { lo: number; hi: number; perCat: Map<string, { lo: number; hi: number; n: number }> } {
  const sorted = [...trainResid].sort((a, b) => a - b);
  const lo = quantile(sorted, 0.08);
  const hi = quantile(sorted, 0.92);
  const perCat = new Map<string, { lo: number; hi: number; n: number }>();
  const byCat = new Map<string, number[]>();
  trainResid.forEach((r, i) => {
    const c = trainCats[i]!;
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c)!.push(r);
  });
  for (const [c, v] of byCat) {
    const s = [...v].sort((a, b) => a - b);
    const w = v.length / (v.length + 6);
    perCat.set(c, {
      lo: w * quantile(s, 0.08) + (1 - w) * lo,
      hi: w * quantile(s, 0.92) + (1 - w) * hi,
      n: v.length,
    });
  }
  return { lo, hi, perCat };
}

function looRun(rows: TrainRow[], cfg: ModelConfig): { preds: number[]; metrics: Metrics } {
  const n = rows.length;
  const preds = new Array<number>(n).fill(0);
  let covered = 0;
  const widths: number[] = [];
  for (let k = 0; k < n; k++) {
    const train = rows.filter((_, i) => i !== k);
    const fit = fitModel(train, cfg);
    preds[k] = predictWith(fit, rows[k]!.f);
    const trainResid = train.map((r) => r.y - predictWith(fit, r.f));
    const bq = bandQuantiles(trainResid, train.map((r) => r.f.category));
    const cat = bq.perCat.get(rows[k]!.f.category);
    const lo = cat ? cat.lo : bq.lo;
    const hi = cat ? cat.hi : bq.hi;
    if (rows[k]!.y >= preds[k]! + lo && rows[k]!.y <= preds[k]! + hi) covered++;
    widths.push(Math.exp(hi - lo));
  }
  const y = rows.map((r) => r.y);
  return {
    preds,
    metrics: {
      spearman: spearman(preds, y),
      kendall: kendall(preds, y),
      medianApe: median(preds.map((p, i) => Math.abs(Math.exp(p) - Math.exp(y[i]!)) / Math.exp(y[i]!))),
      meanAbsLog: mean(preds.map((p, i) => Math.abs(p - y[i]!))),
      coverage: covered / n,
      medianWidth: median(widths),
    },
  };
}

function pairedBootstrap(a: number[], b: number[], y: number[], iters = 2000, seed = 20261208): { pWin: number; medianDiff: number; lo90: number; hi90: number } {
  const rand = rng(seed);
  const n = y.length;
  const diffs: number[] = [];
  let wins = 0;
  for (let t = 0; t < iters; t++) {
    const idx = Array.from({ length: n }, () => Math.floor(rand() * n));
    const ys = idx.map((i) => y[i]!);
    const d = spearman(idx.map((i) => a[i]!), ys) - spearman(idx.map((i) => b[i]!), ys);
    diffs.push(d);
    if (d > 0) wins++;
  }
  diffs.sort((x, z) => x - z);
  return {
    pWin: wins / iters,
    medianDiff: median(diffs),
    lo90: quantile(diffs, 0.05),
    hi90: quantile(diffs, 0.95),
  };
}

// ------------------------------------------------------------------ validation
//
// Honest validation of radar-8 itself, computed from the same priced set:
// out-of-sample miss factors from the leave-one-out predictions, an ablation
// that drops one term group at a time and refits every fold, placebo refits
// on shuffled category and age labels, an expanding-window walk-forward by
// listing date, and a separation check (does a small logistic model tell
// protocols that already record a token from those that do not?). Every
// number the dashboard prints in its evidence strip comes from here.

export interface Ablation { term: string; spearman: number; delta: number; kept: boolean }

/** LOO Spearman only (no band bookkeeping): the ablation/placebo workhorse. */
function looSpearman(rows: TrainRow[], cfg: ModelConfig): number {
  const preds = rows.map((row, k) => predictWith(fitModel(rows.filter((_, i) => i !== k), cfg), row.f));
  return spearman(preds, rows.map((r) => r.y));
}

function ablationRun(rows: TrainRow[], full: number): Ablation[] {
  const drops: [string, Partial<ModelConfig>][] = [
    ['category offsets', { catCap: 0 }],
    ['macro-family offsets', { useMacro: false }],
    ['chain-band offsets', { bandCap: 0 }],
    ['Ethereum-first', { ethCap: 0 }],
    ['growth + momentum', { gCap: 0, ageMomentum: false }],
    ['age premium', { ageCap: 0 }],
    ['young term', { useYoung: false }],
    ['age interactions', { ageSize: false, ageMomentum: false, catAge: false, useBandAge: false }],
  ];
  return drops.map(([term, over]) => {
    const s = looSpearman(rows, { ...RADAR8, ...over });
    return { term, spearman: s, delta: full - s, kept: full - s > 0.002 };
  });
}

function shuffled<T>(v: T[], seed: number): T[] {
  const rand = rng(seed);
  const out = [...v];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function placeboRun(rows: TrainRow[]): { name: string; spearman: number }[] {
  const cats = shuffled(rows.map((r) => r.f.category), 20261210);
  const catRows: TrainRow[] = rows.map((r, i) => ({ f: { ...r.f, category: cats[i]!, macro: macroOf(cats[i]!) }, y: r.y }));
  const ages = shuffled(rows.map((r) => [r.f.w, r.f.wy, r.f.ageDays] as [number, number, number | null]), 20261211);
  const ageRows: TrainRow[] = rows.map((r, i) => ({ f: { ...r.f, w: ages[i]![0], wy: ages[i]![1], ageDays: ages[i]![2] }, y: r.y }));
  return [
    { name: 'category labels shuffled', spearman: looSpearman(catRows, RADAR8) },
    { name: 'age windows shuffled', spearman: looSpearman(ageRows, RADAR8) },
  ];
}

/** Expanding-window walk-forward: priced protocols ordered by listing date,
 *  five chronological blocks; each later block is predicted by a model fit
 *  only on earlier blocks. Band coverage uses the training residuals. */
function walkForward(priced: Protocol[], asOf: string): { coverage: number; spearman: number; n: number; folds: number } {
  const dated = priced.filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1));
  const blocks = 5;
  const preds: number[] = [];
  const ys: number[] = [];
  let covered = 0;
  let folds = 0;
  for (let k = 1; k < blocks; k++) {
    const cut = Math.floor((dated.length * k) / blocks);
    const next = Math.floor((dated.length * (k + 1)) / blocks);
    const trainP = dated.slice(0, cut);
    const testP = dated.slice(cut, next);
    if (trainP.length < 20 || !testP.length) continue;
    folds++;
    const train: TrainRow[] = trainP.map((p) => ({ f: featuresOf(p, asOf, RADAR8), y: Math.log(p.mcap_usd!) }));
    const fit = fitModel(train, RADAR8);
    const resid = train.map((r) => r.y - predictWith(fit, r.f));
    const bq = bandQuantiles(resid, train.map((r) => r.f.category));
    for (const p of testP) {
      const f = featuresOf(p, asOf, RADAR8);
      const pred = predictWith(fit, f);
      const y = Math.log(p.mcap_usd!);
      const cat = bq.perCat.get(f.category);
      const lo = cat ? cat.lo : bq.lo;
      const hi = cat ? cat.hi : bq.hi;
      if (y >= pred + lo && y <= pred + hi) covered++;
      preds.push(pred);
      ys.push(y);
    }
  }
  return { coverage: ys.length ? covered / ys.length : 0, spearman: spearman(preds, ys), n: ys.length, folds };
}

/** Separation check: a small logistic model for "records a token" from
 *  ln TVL, chain band, log age (+missing flag) and clamped 7d change.
 *  5-fold out-of-fold Brier and AUC over all 758 protocols. This is a
 *  separation diagnostic, never a launch forecast. */
function tokenOdds(snapshot: Snapshot): { brier: number; auc: number; baseRate: number; perSlug: Map<string, number> } {
  const asOf = snapshot.as_of;
  const X = snapshot.protocols.map((p) => {
    const age = ageDaysOf(p, asOf);
    return [
      Math.log(p.tvl_usd),
      chainBand(p.chains.length),
      age === null ? 0 : Math.log(age + 30),
      age === null ? 1 : 0,
      p.change_7d === null ? 0 : clamp(p.change_7d, -60, 120) / 100,
    ];
  });
  const Y = snapshot.protocols.map((p) => (recordsToken(p) ? 1 : 0));
  const mu = X[0]!.map((_, j) => mean(X.map((r) => r[j]!)));
  const sd = X[0]!.map((_, j) => Math.sqrt(popVar(X.map((r) => r[j]!))) || 1);
  const Z = X.map((r) => [1, ...r.map((v, j) => (v - mu[j]!) / sd[j]!)]);
  const fitLog = (idx: number[]): number[] => {
    const w = new Array<number>(Z[0]!.length).fill(0);
    for (let it = 0; it < 400; it++) {
      const grad = new Array<number>(w.length).fill(0);
      for (const i of idx) {
        const z = Z[i]!;
        const s = z.reduce((a, v, j) => a + v * w[j]!, 0);
        const p = 1 / (1 + Math.exp(-s));
        z.forEach((v, j) => { grad[j]! += (p - Y[i]!) * v; });
      }
      w.forEach((_, j) => { w[j]! -= (0.5 / idx.length) * grad[j]! + (j === 0 ? 0 : 0.001 * w[j]!); });
    }
    return w;
  };
  const prob = (w: number[], i: number): number => 1 / (1 + Math.exp(-Z[i]!.reduce((a, v, j) => a + v * w[j]!, 0)));
  const oof = new Array<number>(Y.length).fill(0);
  for (let fold = 0; fold < 5; fold++) {
    const trainIdx = Y.map((_, i) => i).filter((i) => i % 5 !== fold);
    const w = fitLog(trainIdx);
    Y.forEach((_, i) => { if (i % 5 === fold) oof[i] = prob(w, i); });
  }
  const brier = mean(oof.map((p, i) => (p - Y[i]!) ** 2));
  // AUC by rank sum
  const order = oof.map((p, i) => [p, Y[i]!] as [number, number]).sort((a, b) => a[0] - b[0]);
  const n1 = Y.filter((y) => y === 1).length;
  const n0 = Y.length - n1;
  let rankSum = 0;
  order.forEach(([, y], i) => { if (y === 1) rankSum += i + 1; });
  const auc = (rankSum - (n1 * (n1 + 1)) / 2) / (n1 * n0);
  const wFull = fitLog(Y.map((_, i) => i));
  const perSlug = new Map(snapshot.protocols.map((p, i) => [p.slug, prob(wFull, i)]));
  return { brier, auc, baseRate: n1 / Y.length, perSlug };
}

// ------------------------------------------------------------------ board

export interface BoardRow {
  slug: string; name: string; rank: number; implied_value_usd: number; farm_steps: string[];
  tier: string; category: string | null; tvl_usd: number; band_low_usd: number; band_high_usd: number;
}

export interface Radar {
  board: BoardRow[];
  data: Record<string, unknown>;
  earlySize: number; liveSize: number;
  summary: string;
}

export function buildRadar(snapshot: Snapshot): Radar {
  const asOf = snapshot.as_of;
  const watch = new Set(snapshot.watchlist);
  const priced = snapshot.protocols.filter((p) => (p.mcap_usd ?? 0) > 0);
  const rankedP = snapshot.protocols.filter((p) => !recordsToken(p) && isCleanSubject(p));
  const liveP = snapshot.protocols.filter((p) => recordsToken(p));
  const asideP = snapshot.protocols.filter((p) => !recordsToken(p) && !isCleanSubject(p));

  const tierOf = (p: Protocol): 'watchlist' | 'adjacent' | 'early' =>
    watch.has(p.slug) ? 'watchlist' : p.tvl_usd >= snapshot.floor_usd ? 'adjacent' : 'early';

  const rows8: TrainRow[] = priced.map((p) => ({ f: featuresOf(p, asOf, RADAR8), y: Math.log(p.mcap_usd!) }));
  const rows7: TrainRow[] = priced.map((p) => ({ f: featuresOf(p, asOf, RADAR7), y: Math.log(p.mcap_usd!) }));
  const fit8 = fitModel(rows8, RADAR8);
  const loo8 = looRun(rows8, RADAR8);
  const loo7 = looRun(rows7, RADAR7);
  const yAll = rows8.map((r) => r.y);
  const boot = pairedBootstrap(loo8.preds, loo7.preds, yAll);
  const tvlOnly = spearman(rows8.map((r) => r.f.lnT), yAll);

  const trainResid = rows8.map((r) => r.y - predictWith(fit8, r.f));
  const bq = bandQuantiles(trainResid, rows8.map((r) => r.f.category));

  const scored = rankedP.map((p) => {
    const f = featuresOf(p, asOf, RADAR8);
    const pred = predictWith(fit8, f);
    const comp = componentsOf(fit8, f);
    const cat = bq.perCat.get(f.category);
    const lo = cat ? cat.lo : bq.lo;
    const hi = cat ? cat.hi : bq.hi;
    const value = Math.max(1, Math.round(Math.exp(pred)));
    const plan = farmPlan({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, tier: tierOf(p) });
    return { p, f, pred, comp, value, lo, hi, plan, tier: tierOf(p) };
  });
  scored.sort((a, b) => b.value - a.value || (a.p.slug < b.p.slug ? -1 : 1));

  // Validation evidence, all from this entry's own fits (see above).
  const ablation = ablationRun(rows8, loo8.metrics.spearman);
  const placebo = placeboRun(rows8);
  const wf = walkForward(priced, asOf);
  const odds = tokenOdds(snapshot);
  const looErr = loo8.preds.map((p, i) => Math.abs(p - yAll[i]!));
  const oos = {
    medianMiss: median(looErr.map((e) => Math.exp(e))),
    rmseLog: Math.sqrt(mean(looErr.map((e) => e * e))),
    within2x: looErr.filter((e) => e <= Math.log(2)).length / looErr.length,
    within3x: looErr.filter((e) => e <= Math.log(3)).length / looErr.length,
  };

  // Verdict: a transparent composite of the row's own numbers — value rank
  // (55%), band tightness (25%), relative momentum (20%), each as a
  // percentile over the board. Farm now >= 0.70, Marginal >= 0.45.
  const pctOf = (vals: number[], v: number, invert: boolean): number => {
    const below = vals.filter((x) => (invert ? x > v : x < v)).length;
    return vals.length > 1 ? below / (vals.length - 1) : 0.5;
  };
  const widthsAll = scored.map((s) => s.hi - s.lo);
  const grelsAll = scored.map((s) => gRelOf(fit8, s.f));
  const verdictOf = scored.map((s, i) => {
    const rankPct = scored.length > 1 ? 1 - i / (scored.length - 1) : 1;
    const score = 0.55 * rankPct + 0.25 * pctOf(widthsAll, s.hi - s.lo, true) + 0.2 * pctOf(grelsAll, gRelOf(fit8, s.f), false);
    return { score, verdict: score >= 0.7 ? 'farm' : score >= 0.45 ? 'marginal' : 'skip' };
  });

  const board: BoardRow[] = scored.map((s, i) => ({
    slug: s.p.slug,
    name: s.p.name,
    rank: i + 1,
    implied_value_usd: s.value,
    farm_steps: s.plan.steps,
    tier: s.tier,
    category: s.p.category,
    tvl_usd: s.p.tvl_usd,
    band_low_usd: Math.max(1, Math.round(Math.exp(s.pred + Math.min(s.lo, -0.01)))),
    band_high_usd: Math.round(Math.exp(s.pred + Math.max(s.hi, 0.01))),
  }));

  const r4 = (x: number): number => Math.round(x * 10000) / 10000;
  const data: Record<string, unknown> = {
    asOf,
    floorUsd: snapshot.floor_usd,
    modelName: 'radar-8',
    accounting: {
      total: snapshot.protocols.length,
      ranked: rankedP.length,
      watchlist: rankedP.filter((p) => tierOf(p) === 'watchlist').length,
      adjacent: rankedP.filter((p) => tierOf(p) === 'adjacent').length,
      early: rankedP.filter((p) => tierOf(p) === 'early').length,
      live: liveP.length,
      priced: priced.length,
      setAside: asideP.length,
    },
    metrics: {
      r8: { spearman: r4(loo8.metrics.spearman), kendall: r4(loo8.metrics.kendall), medianApe: r4(loo8.metrics.medianApe), meanAbsLog: r4(loo8.metrics.meanAbsLog), coverage: r4(loo8.metrics.coverage), medianWidth: r4(loo8.metrics.medianWidth) },
      r7: { spearman: r4(loo7.metrics.spearman), kendall: r4(loo7.metrics.kendall), medianApe: r4(loo7.metrics.medianApe), meanAbsLog: r4(loo7.metrics.meanAbsLog), coverage: r4(loo7.metrics.coverage), medianWidth: r4(loo7.metrics.medianWidth) },
      tvlOnly: r4(tvlOnly),
      boot: { pWin: r4(boot.pWin), medianDiff: r4(boot.medianDiff), lo90: r4(boot.lo90), hi90: r4(boot.hi90) },
    },
    params: {
      alpha: RADAR8.alpha,
      intercept: r4(fit8.intercept),
      baseMultiple: r4(Math.exp(fit8.intercept + RADAR8.alpha * LOG_REF) / TVL_REF),
      ethCoef: r4(fit8.ethCoef), ethMean: r4(fit8.ethMean), ethN: fit8.ethN,
      gCoef: r4(fit8.gCoef), ageCoef: r4(fit8.ageCoef), youngCoef: r4(fit8.youngCoef),
      ageSizeCoef: r4(fit8.ageSizeCoef), ageMomCoef: r4(fit8.ageMomCoef),
      tau2: r4(fit8.tau2), catAtCap: fit8.catAtCap, catCount: fit8.catOff.size,
      bandOff: fit8.bandOff.map(r4), bandAge: fit8.bandAge.map(r4), bandLabels: BAND_LABELS,
      ageWin: RADAR8.ageWin, youngWin: RADAR8.youngWin, gLo: RADAR8.gLo, gHi: RADAR8.gHi,
      catCap: RADAR8.catCap, macroCap: RADAR8.macroCap,
      fullWindowN: rows8.filter((r) => r.f.w >= 0.999).length,
      youngFullN: rows8.filter((r) => r.f.wy >= 0.999).length,
    },
    catOffsets: [...fit8.catOff.entries()].map(([c, o]) => ({ category: c, offset: r4(o), n: fit8.catN.get(c) ?? 0, ageSlope: r4(fit8.catAge.get(c) ?? 0), medianG: r4(fit8.catMedianG.get(c) ?? 0) })).sort((a, b) => b.offset - a.offset),
    macroOffsets: [...fit8.macroOff.entries()].map(([c, o]) => ({ macro: c, offset: r4(o), n: fit8.macroN.get(c) ?? 0 })).sort((a, b) => b.offset - a.offset),
    validation: {
      oos: { medianMiss: r4(oos.medianMiss), rmseLog: r4(oos.rmseLog), within2x: r4(oos.within2x), within3x: r4(oos.within3x) },
      ablation: ablation.map((a) => ({ term: a.term, spearman: r4(a.spearman), delta: r4(a.delta), kept: a.kept })),
      keptCount: ablation.filter((a) => a.kept).length,
      placebo: placebo.map((p) => ({ name: p.name, spearman: r4(p.spearman) })),
      walkForward: { coverage: r4(wf.coverage), spearman: r4(wf.spearman), n: wf.n, folds: wf.folds },
      odds: {
        brier: r4(odds.brier), auc: r4(odds.auc), baseRate: r4(odds.baseRate),
        meanLive: r4(mean(liveP.map((p) => odds.perSlug.get(p.slug) ?? 0))),
        meanRanked: r4(mean(rankedP.map((p) => odds.perSlug.get(p.slug) ?? 0))),
      },
      verdictCounts: {
        farm: verdictOf.filter((v) => v.verdict === 'farm').length,
        marginal: verdictOf.filter((v) => v.verdict === 'marginal').length,
        skip: verdictOf.filter((v) => v.verdict === 'skip').length,
      },
      setAsideReasons: [...new Set(asideP.map((p) => setAsideReason(p)))].map((reason) => ({
        reason, n: asideP.filter((p) => setAsideReason(p) === reason).length,
      })).sort((a, b) => b.n - a.n),
    },
    rows: scored.map((s, i) => ({
      rank: i + 1, slug: s.p.slug, name: s.p.name, tier: s.tier, category: s.p.category,
      verdict: verdictOf[i]!.verdict, verdictScore: r4(verdictOf[i]!.score),
      tokenOdds: r4(odds.perSlug.get(s.p.slug) ?? 0),
      chains: s.p.chains, tvl: s.p.tvl_usd, change7d: s.p.change_7d, listedAt: s.p.listed_at,
      ageDays: s.f.ageDays, value: s.value,
      bandLow: Math.max(1, Math.round(Math.exp(s.pred + Math.min(s.lo, -0.01)))),
      bandHigh: Math.round(Math.exp(s.pred + Math.max(s.hi, 0.01))),
      comp: { scale: r4(s.comp.scale), category: r4(s.comp.category), macro: r4(s.comp.macro), band: r4(s.comp.band), eth: r4(s.comp.eth), growth: r4(s.comp.growth), age: r4(s.comp.age) },
      w: r4(s.f.w), wy: r4(s.f.wy), ethFirst: s.f.ethFirst, g: r4(s.f.g), gRel: r4(gRelOf(fit8, s.f)),
      outlay: s.plan.outlay, steps: s.plan.steps,
    })),
    live: liveP.map((p) => ({
      slug: p.slug, name: p.name, category: p.category, tvl: p.tvl_usd, mcap: p.mcap_usd,
      priced: (p.mcap_usd ?? 0) > 0,
    })).sort((a, b) => b.tvl - a.tvl),
    setAside: asideP.map((p) => ({
      slug: p.slug, name: p.name, category: p.category, tvl: p.tvl_usd, reason: setAsideReason(p),
    })).sort((a, b) => b.tvl - a.tvl),
    pricedSet: priced.map((p) => ({
      slug: p.slug, category: p.category ?? '(none)', chains: p.chains, tvl: p.tvl_usd,
      change7d: p.change_7d, listedAt: p.listed_at, mcap: p.mcap_usd,
    })),
  };

  return {
    board,
    data,
    earlySize: rankedP.filter((p) => tierOf(p) === 'early').length,
    liveSize: liveP.length,
    summary: `radar-8 LOO Spearman ${loo8.metrics.spearman.toFixed(4)} vs radar-7 ${loo7.metrics.spearman.toFixed(4)}; paired bootstrap P(r8>r7) ${(boot.pWin * 100).toFixed(1)}%; OOS median miss x${oos.medianMiss.toFixed(2)}; walk-forward coverage ${(wf.coverage * 100).toFixed(1)}% (n=${wf.n}); token-record odds Brier ${odds.brier.toFixed(3)} AUC ${odds.auc.toFixed(3)}; terms kept ${ablation.filter((a) => a.kept).length}/${ablation.length}`,
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const row of board) {
    if (!slugs.has(row.slug)) return `invented slug ${row.slug}`;
    if (seen.has(row.slug)) return `duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (!row.name) return `empty name at ${row.slug}`;
    if (!(row.implied_value_usd > 0)) return `non-positive value at ${row.slug}`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `farm steps count at ${row.slug}`;
    for (const s of row.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `farm step length ${t.length} at ${row.slug}`;
    }
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug missing: ${slug}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    if (byRank[i]!.rank !== i + 1) return `rank gap at ${i + 1}`;
    if (i > 0 && byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `values rise at rank ${i + 1}`;
  }
  return null;
}

export function dataScript(data: Record<string, unknown>): string {
  return `window.RADAR = ${JSON.stringify(data).replace(/</g, '\\u003c')};\n`;
}
