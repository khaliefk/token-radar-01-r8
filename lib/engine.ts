// Token radar engine: turns the sealed DefiLlama snapshot into a ranked board of
// pre-token protocols, each with an implied token value, an uncertainty band, a
// farm verdict and a costed plan. Everything is derived from the snapshot alone.
//
// The value model is a log-linear fit on the 128 protocols that already record a
// market cap ("priced" rows). For a protocol with TVL t, age a and 7-day change g:
//
//   ln(value) = intercept + ALPHA * ln(t)
//             + category offset + macro-family offset + chain-band offset
//             + ETH_C * (ethereumFirst - ethMean)
//             + G_C * (g - categoryMedianG)
//             + w(a) * (bandAge[band] + categoryAgeSlope)
//             + youngCoef * wy(a)
//             + SIZE_C * w(a) * (ln(t) - 18.3)
//             + MOM_C * w(a) * (g - categoryMedianG)
//
// w(a) is a trapezoid window on log(age + 30) over [90, 180, 300, 480] days and
// wy(a) a young-age window over [30, 60, 120, 210]. Offsets are shrunk group
// means of partial residuals (shrinkage n / (n + K), capped). The age slopes are
// through-origin regressions on w within each chain band and category. Every
// fitted quantity is re-estimated inside each leave-one-out fold, so the LOO
// Spearman printed by the program is an honest out-of-sample rank score.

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

// Design constants of the model. The dashboard states them and the Model tab
// lets a reader move three of them in a sandbox; the fit itself treats them
// as fixed and estimates everything else from the priced rows.
export const CFG = {
  alpha: 0.55,
  ethC: 0.64,
  gC: -0.8,
  sizeC: -1.7,
  momC: -2.6,
  sizeRef: 18.3,
  shrinkK: 30,
  catCap: 0.08,
  macroCap: 0.15,
  slopeGateAged: 3,
  bandGateAged: 6,
  ageWin: [90, 180, 300, 480],
  youngWin: [30, 60, 120, 210],
  gLo: -60,
  gHi: 120,
  bandLabels: ['1 chain', '2 chains', '3-5 chains', '6-15 chains', '16+ chains'],
};

// Category -> macro family. Families are coarse economic groupings; the model
// fits one shrunk offset per family on top of the per-category offset.
export const MACRO_OF: Record<string, string> = {
  Bridge: 'bridge', 'Canonical Bridge': 'bridge', 'Cross Chain Bridge': 'bridge',
  CEX: 'cex', Payments: 'cex', CeDeFi: 'cex', 'Crypto Card Issuer': 'cex',
  RWA: 'rwa', 'Basis Trading': 'rwa', Indexes: 'rwa', Chain: 'rwa',
  'Prediction Market': 'rwa', Privacy: 'rwa',
  Dexs: 'trade', Derivatives: 'trade', Options: 'trade', 'NFT Marketplace': 'trade',
  Launchpad: 'trade', 'Decentralized AI': 'trade', 'AI Agents': 'trade',
  'Token Locker': 'trade', DOR: 'trade', 'Governance Incentives': 'trade',
  Insurance: 'trade', 'OTC Marketplace': 'trade', 'Interest Rate Derivatives': 'trade',
  Lending: 'credit', CDP: 'credit', 'Collateral Management': 'credit',
  'Uncollateralized Lending': 'credit', 'Collateral Markets': 'credit', 'CDP Manager': 'credit',
  'Dual-Token Stablecoin': 'stable', 'Stablecoin Wrapper': 'stable',
  'Liquid Staking': 'stake', 'Liquid Restaking': 'stake', Restaking: 'stake',
  'Staking Pool': 'stake', 'Anchor BTC': 'stake', 'Decentralized BTC': 'stake',
  Yield: 'yield', 'Yield Aggregator': 'yield', 'Leveraged Farming': 'yield',
  'Liquidity Manager': 'yield', 'Onchain Capital Allocator': 'yield',
  'Risk Curators': 'yield', Farm: 'yield',
};

const DAY_MS = 86_400_000;
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const CATEGORY_CLASS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!raw || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot does not carry protocols and watchlist arrays');
  }
  return raw;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** Why a pre-token protocol is set aside instead of ranked, or null when rankable. */
export function setAsideReason(p: Protocol): string | null {
  if (EXCHANGES.some((e) => p.name.startsWith(e))) return 'exchange name';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped/staked name';
  if (VERSIONED.test(p.name)) return 'version marker';
  if (p.category !== null && CATEGORY_CLASS.has(p.category)) return 'category class';
  return null;
}

export function bandIndex(chainCount: number): number {
  if (chainCount <= 1) return 0;
  if (chainCount === 2) return 1;
  if (chainCount <= 5) return 2;
  if (chainCount <= 15) return 3;
  return 4;
}

function rampLog(age: number, lo: number, hi: number): number {
  if (age <= lo) return 0;
  if (age >= hi) return 1;
  return (Math.log(age + 30) - Math.log(lo + 30)) / (Math.log(hi + 30) - Math.log(lo + 30));
}

/** Age-premium window: rises 90->180 days, full to 300, fades out by 480. */
export function ageWindow(age: number | null): number {
  if (age === null) return 0;
  const [a, b, c, d] = CFG.ageWin as [number, number, number, number];
  if (age < b) return rampLog(age, a, b);
  if (age <= c) return 1;
  return 1 - rampLog(age, c, d);
}

/** Young-age window: rises 30->60 days, full to 120, gone by 210. */
export function youngWindow(age: number | null): number {
  if (age === null) return 0;
  const [a, b, c, d] = CFG.youngWin as [number, number, number, number];
  if (age <= a) return 0;
  if (age < b) return rampLog(age, a, b);
  if (age <= c) return 1;
  if (age >= d) return 0;
  return 1 - rampLog(age, c, d);
}

export interface Feat {
  lt: number;
  age: number | null;
  w: number;
  wy: number;
  g: number;
  gRel: number;
  eth: number;
  band: number;
  cat: string;
  macro: string | null;
}

export function features(p: Protocol, asOf: string, ageOverride?: number | null): Feat {
  const age = ageOverride !== undefined ? ageOverride : ageDays(asOf, p.listed_at);
  const rawG = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0;
  const cat = p.category ?? '';
  return {
    lt: Math.log(Math.max(1, p.tvl_usd)),
    age,
    w: ageWindow(age),
    wy: youngWindow(age),
    g: Math.min(CFG.gHi, Math.max(CFG.gLo, rawG)) / 100,
    gRel: 0,
    eth: p.chains.length > 0 && p.chains[0] === 'Ethereum' ? 1 : 0,
    band: bandIndex(p.chains.length),
    cat,
    macro: MACRO_OF[cat] ?? null,
  };
}

function median(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  return n % 2 === 1 ? sorted[(n - 1) / 2]! : (sorted[n / 2 - 1]! + sorted[n / 2]!) / 2;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export type DropSet = ReadonlySet<string>;

export interface Model {
  intercept: number;
  ethMean: number;
  ethN: number;
  young: number;
  catOff: Map<string, number>;
  catSlope: Map<string, number>;
  catN: Map<string, number>;
  medG: Map<string, number>;
  macroOff: Map<string, number>;
  macroN: Map<string, number>;
  bandOff: number[];
  bandAge: number[];
  predict: (f: Feat) => number;
  parts: (f: Feat) => { scale: number; category: number; macro: number; band: number; eth: number; growth: number; age: number };
}

/**
 * Fit the value model on priced rows (protocols recording a market cap).
 * `drop` removes whole term groups; the ablation study uses it.
 * `ageOf` lets the placebo study shuffle ages without touching protocols.
 */
export function fitModel(
  priced: Protocol[],
  asOf: string,
  drop: DropSet = new Set(),
  catOf?: (p: Protocol) => string,
  ageOf?: (p: Protocol) => number | null,
): Model {
  const n = priced.length;
  const F: Feat[] = priced.map((p) => {
    const f = features(p, asOf, ageOf ? ageOf(p) : undefined);
    if (catOf) {
      f.cat = catOf(p);
      f.macro = MACRO_OF[f.cat] ?? null;
    }
    return f;
  });
  const y = priced.map((p) => Math.log(p.mcap_usd!));

  const ethMean = F.reduce((s, f) => s + f.eth, 0) / n;
  const ethN = F.reduce((s, f) => s + f.eth, 0);

  const gByCat = new Map<string, number[]>();
  for (const f of F) {
    const arr = gByCat.get(f.cat) ?? [];
    arr.push(f.g);
    gByCat.set(f.cat, arr);
  }
  const medG = new Map<string, number>();
  for (const [c, vals] of gByCat) medG.set(c, median([...vals].sort((a, b) => a - b)));
  for (const f of F) f.gRel = f.g - (medG.get(f.cat) ?? 0);

  const cats = [...new Set(F.map((f) => f.cat))].sort();
  const macros = [...new Set(F.map((f) => f.macro).filter((m): m is string => m !== null))].sort();
  const catOff = new Map(cats.map((c) => [c, 0]));
  const catSlope = new Map(cats.map((c) => [c, 0]));
  const catN = new Map(cats.map((c) => [c, F.filter((f) => f.cat === c).length]));
  const macroOff = new Map(macros.map((m) => [m, 0]));
  const macroN = new Map(macros.map((m) => [m, F.filter((f) => f.macro === m).length]));
  const bandOff = [0, 0, 0, 0, 0];
  const bandAge = [0, 0, 0, 0, 0];
  let young = 0;
  let intercept = 0;

  const inter = (f: Feat): number => {
    if (drop.has('inter')) return 0;
    const mom = drop.has('growth') ? 0 : CFG.momC * f.w * f.gRel;
    return CFG.sizeC * f.w * (f.lt - CFG.sizeRef) + mom;
  };
  const base = (f: Feat): number => {
    let s = CFG.alpha * f.lt;
    if (!drop.has('eth')) s += CFG.ethC * (f.eth - ethMean);
    if (!drop.has('growth')) s += CFG.gC * f.gRel;
    return s + inter(f);
  };
  const parts = (f: Feat) => ({
    scale: intercept + CFG.alpha * f.lt,
    category: drop.has('cat') ? 0 : (catOff.get(f.cat) ?? 0),
    macro: drop.has('macro') || f.macro === null ? 0 : (macroOff.get(f.macro) ?? 0),
    band: drop.has('band') ? 0 : bandOff[f.band]!,
    eth: drop.has('eth') ? 0 : CFG.ethC * (f.eth - ethMean),
    growth: drop.has('growth') ? 0 : CFG.gC * f.gRel,
    age:
      (drop.has('ageprem') ? 0 : f.w * (bandAge[f.band]! + (catSlope.get(f.cat) ?? 0))) +
      (drop.has('young') ? 0 : young * f.wy) +
      inter(f),
  });
  const predict = (f: Feat): number => {
    const p = parts(f);
    return p.scale + p.category + p.macro + p.band + p.eth + p.growth + p.age;
  };
  const resid = (skip?: string): number[] =>
    F.map((f, i) => {
      const p = parts(f);
      let pred = p.scale + p.category + p.macro + p.band + p.eth + p.growth + p.age;
      if (skip === 'cat') pred -= p.category;
      if (skip === 'macro') pred -= p.macro;
      if (skip === 'band') pred -= p.band;
      if (skip === 'ageprem') pred -= drop.has('ageprem') ? 0 : f.w * (bandAge[f.band]! + (catSlope.get(f.cat) ?? 0));
      if (skip === 'young') pred -= drop.has('young') ? 0 : young * f.wy;
      return y[i]! - pred;
    });
  const refitIntercept = (): void => {
    intercept = F.reduce((s, f, i) => s + (y[i]! - (predict(f) - intercept)), 0) / n;
  };
  const shrink = (mean: number, count: number, cap: number): number =>
    Math.max(-cap, Math.min(cap, (mean * count) / (count + CFG.shrinkK)));

  intercept = F.reduce((s, f, i) => s + (y[i]! - base(f)), 0) / n;

  // Age premium: per-band slopes on w first, then per-category slopes on the
  // remainder. Both are through-origin regressions, clamped to [-1, 1], and
  // gated on enough age-known rows so a single young protocol cannot set one.
  if (!drop.has('ageprem')) {
    const agedInBand = [0, 1, 2, 3, 4].map((b) => F.filter((f) => f.band === b && f.age !== null).length);
    let r = resid('ageprem');
    for (let b = 0; b < 5; b++) {
      const idx = F.map((f, i) => (f.band === b && f.w > 0 ? i : -1)).filter((i) => i >= 0);
      if (agedInBand[b]! >= CFG.bandGateAged && idx.length > 0) {
        const den = idx.reduce((s, i) => s + F[i]!.w ** 2, 0);
        bandAge[b] = Math.max(-1, Math.min(1, idx.reduce((s, i) => s + F[i]!.w * r[i]!, 0) / den));
      }
    }
    r = resid('ageprem');
    for (const c of cats) {
      const aged = F.filter((f) => f.cat === c && f.age !== null).length;
      const idx = F.map((f, i) => (f.cat === c && f.w > 0 ? i : -1)).filter((i) => i >= 0);
      if (aged >= CFG.slopeGateAged && idx.length > 0) {
        const den = idx.reduce((s, i) => s + F[i]!.w ** 2, 0);
        const num = idx.reduce((s, i) => s + F[i]!.w * (r[i]! - F[i]!.w * bandAge[F[i]!.band]!), 0);
        catSlope.set(c, Math.max(-1, Math.min(1, num / den)));
      }
    }
  }

  // Young-age coefficient: through-origin slope on wy.
  if (!drop.has('young')) {
    const r = resid('young');
    const idx = F.map((f, i) => (f.wy > 0 ? i : -1)).filter((i) => i >= 0);
    if (idx.length > 0) {
      young = idx.reduce((s, i) => s + F[i]!.wy * r[i]!, 0) / idx.reduce((s, i) => s + F[i]!.wy ** 2, 0);
    }
  }

  // Offsets: one shrunk-mean pass per grouping, finest last is not assumed;
  // category, then macro family, then chain band, with the intercept refit
  // around them so the offsets stay centred on the priced set.
  refitIntercept();
  if (!drop.has('cat')) {
    const r = resid('cat');
    for (const c of cats) {
      const idx = F.map((f, i) => (f.cat === c ? i : -1)).filter((i) => i >= 0);
      catOff.set(c, shrink(idx.reduce((s, i) => s + r[i]!, 0) / idx.length, idx.length, CFG.catCap));
    }
  }
  if (!drop.has('macro')) {
    const r = resid('macro');
    for (const m of macros) {
      const idx = F.map((f, i) => (f.macro === m ? i : -1)).filter((i) => i >= 0);
      macroOff.set(m, shrink(idx.reduce((s, i) => s + r[i]!, 0) / idx.length, idx.length, CFG.macroCap));
    }
  }
  if (!drop.has('band')) {
    const r = resid('band');
    for (let b = 0; b < 5; b++) {
      const idx = F.map((f, i) => (f.band === b ? i : -1)).filter((i) => i >= 0);
      if (idx.length > 0) bandOff[b] = shrink(idx.reduce((s, i) => s + r[i]!, 0) / idx.length, idx.length, 10);
    }
  }
  refitIntercept();

  return { intercept, ethMean, ethN, young, catOff, catSlope, catN, medG, macroOff, macroN, bandOff, bandAge, predict, parts };
}

export function featFor(model: Model, p: Protocol, asOf: string): Feat {
  const f = features(p, asOf);
  f.gRel = f.g - (model.medG.get(f.cat) ?? 0);
  return f;
}

// --- rank statistics -------------------------------------------------------

function ranksOf(values: number[]): number[] {
  const order = values.map((v, i) => [v, i] as [number, number]).sort((a, b) => a[0] - b[0]);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[order[k]![1]] = avg;
    i = j + 1;
  }
  return ranks;
}

export function spearman(a: number[], b: number[]): number {
  const ra = ranksOf(a);
  const rb = ranksOf(b);
  const n = a.length;
  const ma = ra.reduce((s, x) => s + x, 0) / n;
  const mb = rb.reduce((s, x) => s + x, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (ra[i]! - ma) * (rb[i]! - mb);
    da += (ra[i]! - ma) ** 2;
    db += (rb[i]! - mb) ** 2;
  }
  return da === 0 || db === 0 ? 0 : num / Math.sqrt(da * db);
}

export function kendall(a: number[], b: number[]): number {
  let conc = 0;
  let disc = 0;
  let tieA = 0;
  let tieB = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = i + 1; j < a.length; j++) {
      const da = Math.sign(a[i]! - a[j]!);
      const db = Math.sign(b[i]! - b[j]!);
      if (da === 0 && db === 0) continue;
      if (da === 0) tieA++;
      else if (db === 0) tieB++;
      else if (da === db) conc++;
      else disc++;
    }
  }
  const den = Math.sqrt((conc + disc + tieA) * (conc + disc + tieB));
  return den === 0 ? 0 : (conc - disc) / den;
}

// --- leave-one-out ---------------------------------------------------------

export interface LooResult {
  preds: number[];
  residuals: number[];
  spearman: number;
}

export function leaveOneOut(
  priced: Protocol[],
  asOf: string,
  drop: DropSet = new Set(),
  catOf?: (p: Protocol) => string,
  ageOf?: (p: Protocol) => number | null,
): LooResult {
  const preds: number[] = [];
  for (let i = 0; i < priced.length; i++) {
    const train = priced.filter((_, j) => j !== i);
    const model = fitModel(train, asOf, drop, catOf, ageOf);
    const held = priced[i]!;
    const f = features(held, asOf, ageOf ? ageOf(held) : undefined);
    if (catOf) {
      f.cat = catOf(held);
      f.macro = MACRO_OF[f.cat] ?? null;
    }
    f.gRel = f.g - (model.medG.get(f.cat) ?? 0);
    preds.push(model.predict(f));
  }
  const y = priced.map((p) => Math.log(p.mcap_usd!));
  return { preds, residuals: y.map((v, i) => v - preds[i]!), spearman: spearman(preds, y) };
}

// --- uncertainty bands -----------------------------------------------------

/**
 * Band edges in log space per category: the 8th and 92nd percentiles of LOO
 * residuals inside the category, blended toward the global percentiles with
 * weight n / (n + 6). A category with no priced rows takes the global band.
 */
export function bandQuantiles(priced: Protocol[], residuals: number[]): Map<string, [number, number]> {
  const sortedAll = [...residuals].sort((a, b) => a - b);
  const gLo = quantile(sortedAll, 0.08);
  const gHi = quantile(sortedAll, 0.92);
  const byCat = new Map<string, number[]>();
  priced.forEach((p, i) => {
    const c = p.category ?? '';
    const arr = byCat.get(c) ?? [];
    arr.push(residuals[i]!);
    byCat.set(c, arr);
  });
  const out = new Map<string, [number, number]>();
  out.set('', [gLo, gHi]);
  for (const [c, vals] of byCat) {
    const s = [...vals].sort((a, b) => a - b);
    const w = vals.length / (vals.length + 6);
    out.set(c, [gLo + w * (quantile(s, 0.08) - gLo), gHi + w * (quantile(s, 0.92) - gHi)]);
  }
  return out;
}

// --- deterministic PRNG (mulberry32) ---------------------------------------

export function rng(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled<T>(items: T[], rand: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}
