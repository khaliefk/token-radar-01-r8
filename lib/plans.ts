// Farm plans: what a reader should actually do with each ranked protocol,
// what it costs, and how long it takes. Plans are generated from the row's
// tier, first chain and category; the same template family scores every row,
// so two protocols in the same situation get the same shape of plan with
// their own names, chains and amounts filled in.

import type { Protocol } from './engine.ts';

export interface Outlay {
  capital: number;
  gas: number;
  weekly: number;
  weeks: number;
  total: number;
  unit: number;
}

const CHEAP_CHAINS = new Set([
  'Solana', 'Base', 'Arbitrum', 'Optimism', 'Polygon', 'Sui', 'Aptos', 'NEAR',
  'Stellar', 'Ton', 'TON', 'Sei', 'Injective', 'Avalanche', 'Gnosis', 'Celo',
]);
const PRICEY_CHAINS = new Set(['Ethereum', 'Bitcoin']);

/** Cost of one ordinary transaction on the protocol's first chain, in dollars. */
export function txUnit(chain: string | undefined): number {
  if (chain === undefined) return 1.2;
  if (PRICEY_CHAINS.has(chain)) return 9;
  if (CHEAP_CHAINS.has(chain)) return 0.4;
  return 1.2;
}

/**
 * Outlay sizing. Capital scales with the protocol's TVL percentile inside its
 * tier: watchlist rows get the largest working capital, early rows the least.
 * The plan runs 4 to 8 weeks; gas is eight setup transactions plus two a week.
 */
export function planOutlay(tier: string, tvlPercentileInTier: number, firstChain: string | undefined): Outlay {
  const e = Math.min(1, Math.max(0, tvlPercentileInTier));
  let capital: number;
  if (tier === 'watchlist') capital = 115 + 5 * Math.round(e * 7);
  else if (tier === 'adjacent') capital = 90 + 5 * Math.round(e * 7);
  else capital = 45 + 5 * Math.round(e * 8);
  const weeks = 4 + Math.round(e * 4);
  const unit = txUnit(firstChain);
  const gas = round2(8 * unit);
  const weekly = round2(2 * unit);
  const total = round2(capital + gas + weekly * weeks);
  return { capital, gas, weekly, weeks, total, unit };
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

function money(x: number): string {
  return x % 1 === 0 ? `$${x}` : `$${x.toFixed(2)}`;
}

/** The core on-chain action for a category, phrased as a plan step. */
function coreAction(category: string, name: string): string {
  switch (category) {
    case 'Dexs':
      return `Trade on ${name} like a real user: swap a small amount across two or three of its main pairs, then add liquidity to the deepest pool.`;
    case 'Lending':
    case 'Uncollateralized Lending':
    case 'Collateral Markets':
      return `Supply a small amount to ${name}'s deepest market, borrow a little against it, and repay part of the loan so the account shows both sides.`;
    case 'Derivatives':
    case 'Options':
    case 'Interest Rate Derivatives':
      return `Open one small, low-leverage position on ${name}, let it sit for a day, then close it and open a second at a different size.`;
    case 'RWA':
      return `Buy a small amount of ${name}'s tokenized asset and hold it in the wallet rather than flipping it the same day.`;
    case 'Yield':
    case 'Yield Aggregator':
    case 'Leveraged Farming':
    case 'Farm':
    case 'Liquidity Manager':
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return `Deposit into ${name}'s main vault or strategy at small size and leave it there; vault protocols reward balances that stay.`;
    case 'Restaking':
    case 'Staking Pool':
      return `Stake a small amount through ${name} and keep it staked; do not unstake and restake in the same week.`;
    case 'CDP':
    case 'CDP Manager':
    case 'Dual-Token Stablecoin':
    case 'Stablecoin Wrapper':
      return `Mint a small amount of ${name}'s stablecoin against collateral, keep the position comfortably over-collateralized, and repay part of it later.`;
    case 'Cross Chain Bridge':
      return `Bridge a small amount through ${name} in both directions on different days, so the record shows round trips, not one exit.`;
    case 'Prediction Market':
      return `Take small positions in two or three different markets on ${name} and let at least one resolve while holding.`;
    case 'Basis Trading':
      return `Run one small basis trade on ${name}: hold the spot leg and the hedge for a few days before unwinding.`;
    case 'Insurance':
      return `Buy the smallest cover policy ${name} offers and keep it active for its full term.`;
    case 'Payments':
    case 'Crypto Card Issuer':
    case 'CeDeFi':
    case 'OTC Marketplace':
      return `Use ${name} for one genuine small payment or trade, the way its own docs describe, rather than a test transaction to yourself.`;
    default:
      return `Use ${name} for its main purpose at small size, following its own docs, and keep the position open instead of unwinding it the same day.`;
  }
}

function tierRisk(tier: string): string {
  if (tier === 'watchlist') {
    return 'This protocol sits above the watchlist floor, so it is large and visible; a token is plausible but never promised, and a crowded farm can dilute any reward.';
  }
  if (tier === 'adjacent') {
    return 'This protocol is above the floor yet off the house watchlist, which usually means a parent protocol exists; check whether the parent already has a token before spending.';
  }
  return 'Early protocols carry the highest chance of never launching a token; treat the whole outlay as the price of the option.';
}

/** Eight concrete steps. Each states its cost and time so the plan can be priced. */
export function farmSteps(p: Protocol, tier: string, outlay: Outlay): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const name = p.name;
  const cat = p.category ?? 'protocol';
  const { capital, unit, weeks } = outlay;
  const part = Math.max(5, Math.round(capital * 0.4));
  const steps: string[] = [
    `Set up a dedicated wallet for ${name} on ${chain}, separate from your main wallet, and write the recovery phrase on paper. Cost: ${money(unit)} for a test transfer. Time: 10 minutes.`,
    `Fund the wallet with ${money(capital)} on ${chain}, keeping a little native token aside for gas. Cost: ${money(capital)} of working capital plus ${money(unit)} in gas. Time: 10 minutes.`,
    `${coreAction(cat, name)} Cost: ${money(unit)} in gas on top of the funded capital. Time: 20 minutes.`,
    `Deepen the record on ${name}: repeat the core action once at about ${money(part)}, so the account shows more than a single touch. Cost: ${money(unit)} in gas. Time: 15 minutes.`,
    `Repeat the core action once a week for ${weeks} weeks at slightly different sizes and times of day, so the history looks like real use. Cost: ${money(2 * unit)} per week in gas. Time: 10 minutes a week.`,
    `Add breadth inside ${name}: take the second product surface it offers (a second pool, market or vault) once at small size. Cost: ${money(unit)} in gas. Time: 20 minutes.`,
    `Keep the small position open and check it weekly; early protocols reward patience over churn. ${tierRisk(tier)} Cost: ${money(2 * unit)} per week in upkeep gas. Time: 5 minutes a week.`,
    `Wind down cleanly after ${weeks} weeks: close or withdraw the position, revoke token approvals you granted ${name}, and keep a note of dates and amounts in case a claim ever asks. Cost: ${money(unit)} in gas. Time: 20 minutes.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 597)}...` : s));
}
