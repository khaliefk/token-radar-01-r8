// Farm plans for radar-8.
//
// Every ranked protocol gets eight concrete steps: what to do, what it
// costs, and how long it takes. The plan is built from the protocol's own
// snapshot facts (its chains, its category, its TVL tier) and a small
// deterministic hash of its slug, so the same snapshot always writes the
// same plan. The outlay arithmetic is returned beside the steps and the
// dashboard prints it in the detail drawer, so the numbers a reader sees
// are the numbers the steps state.

export interface FarmSubject {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  tier: 'watchlist' | 'adjacent' | 'early';
}

export interface FarmOutlay {
  capital: number;
  gas: number;
  weekly: number;
  weeks: number;
  total: number;
}

export interface FarmPlan {
  steps: string[];
  outlay: FarmOutlay;
}

/** FNV-1a over the slug: a stable per-protocol seed for plan variation. */
function slugSeed(slug: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 4294967296;
}

/** Chains ordered by how cheap a small position is to run there. */
const CHEAP_FIRST = [
  'Base', 'Arbitrum', 'Optimism', 'Polygon', 'Avalanche', 'Binance', 'Solana',
  'Linea', 'Scroll', 'zkSync Era', 'Mantle', 'Blast', 'Sei', 'Sonic', 'Berachain',
  'Ethereum',
];

function farmChain(chains: string[]): string {
  for (const c of CHEAP_FIRST) if (chains.includes(c)) return c;
  return chains[0] ?? 'its main chain';
}

function gasDollars(chain: string): number {
  if (chain === 'Ethereum') return 9;
  if (chain === 'Solana' || chain === 'Base' || chain === 'Polygon') return 0.4;
  return 1.2;
}

/** The core action a farmer takes, by category family. */
function coreAction(category: string | null): { verb: string; object: string; second: string } {
  switch (category) {
    case 'Lending':
    case 'Uncollateralized Lending':
    case 'Collateral Management':
    case 'Collateral Markets':
      return { verb: 'supply', object: 'a stablecoin or ETH as collateral, then borrow a small amount against it and repay within the same week', second: 'open a second supply position in a different asset so the account shows two-sided activity' };
    case 'Dexs':
      return { verb: 'swap', object: 'a small amount across two or three of its main pairs, then add liquidity to the deepest pool', second: 'remove and re-add the liquidity once, so the account shows both sides of the pool' };
    case 'Yield':
    case 'Yield Aggregator':
    case 'Farm':
      return { verb: 'deposit', object: 'into its main vault and let the yield position sit untouched for at least two weeks', second: 'move part of the position into a second vault with a different strategy' };
    case 'Derivatives':
    case 'Options':
    case 'Options Vault':
    case 'Synthetics':
      return { verb: 'open', object: 'a small leveraged position, keep it open for several days, then close it in full', second: 'trade a second market once so the account is not tied to a single pair' };
    case 'CDP':
    case 'CDP Manager':
    case 'Dual-Token Stablecoin':
    case 'Algo-Stables':
    case 'Stablecoin Issuer':
    case 'Stablecoin Wrapper':
      return { verb: 'lock', object: 'collateral, mint a small amount of its stablecoin, hold it for a week, then repay and unlock', second: 'mint once more at a smaller size so the vault history shows repeat use' };
    case 'RWA':
      return { verb: 'buy', object: 'a small amount of its tokenized real-world asset and hold it rather than flipping it', second: 'redeem a fraction and buy again, so both entry and exit are on record' };
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return { verb: 'deposit', object: 'into one of its curated vaults and leave the allocation running', second: 'split a smaller amount into a second curator vault to show breadth' };
    case 'Basis Trading':
      return { verb: 'open', object: 'a delta-neutral basis position (spot long, perp short) at small size and hold it for a week', second: 'close and reopen the basis trade once at a different funding rate' };
    case 'Liquidity Manager':
      return { verb: 'provide', object: 'liquidity in a managed range on its main pair and let the manager rebalance it', second: 'widen the range once after a price move instead of withdrawing' };
    case 'Indexes':
      return { verb: 'buy', object: 'its index token and hold it through at least one rebalance', second: 'add a second, smaller purchase a week later' };
    case 'Launchpad':
      return { verb: 'join', object: 'a small launch allocation or stake into its launch pool when one is open', second: 'take part in a second launch so the wallet shows repeat participation' };
    case 'Payments':
    case 'Crypto Card Issuer':
      return { verb: 'make', object: 'a few small real payments through it instead of one test transaction', second: 'receive a payment back into the same wallet to show two-way flow' };
    case 'Privacy':
      return { verb: 'route', object: 'a small deposit through its privacy pool and withdraw to a fresh address after a delay', second: 'repeat with a different denomination so the pattern is not a single round trip' };
    case 'Staking Pool':
    case 'Restaking':
    case 'Liquid Restaking':
      return { verb: 'stake', object: 'a small amount into its pool and keep it staked for at least three weeks', second: 'stake a second tranche later rather than one lump sum' };
    case 'Prediction Market':
      return { verb: 'take', object: 'small positions in two different markets and hold them to resolution', second: 'provide a little liquidity to a market with thin depth' };
    case 'Leveraged Farming':
      return { verb: 'open', object: 'a small leveraged farm position, watch the liquidation level, and close it after a week', second: 'reopen at lower leverage so the account shows risk-managed use' };
    case 'Token Locker':
      return { verb: 'lock', object: 'a small amount for the shortest lock period it offers', second: 'extend the lock once instead of withdrawing at the first unlock' };
    case 'Governance Incentives':
      return { verb: 'vote', object: 'in its current governance round with a small delegated position', second: 'join the next round as well so the wallet shows repeat participation' };
    case 'Insurance':
      return { verb: 'buy', object: 'a small cover policy on a position you already hold and let it run to expiry', second: 'renew once at a different cover amount' };
    default:
      return { verb: 'use', object: 'its core product with a small real position and leave that position in place', second: 'repeat the core action once more a week later at a different size' };
  }
}

function dollars(x: number): string {
  return x < 10 ? `$${x.toFixed(2)}` : `$${Math.round(x)}`;
}

/**
 * Eight steps for one protocol. `capital` is the working amount the plan
 * assumes, scaled by tier so a watchlist giant and a $6M early protocol do
 * not get the same wallet advice. The weekly upkeep cost is charged for
 * every week the plan runs, and the outlay total is capital plus gas plus
 * weekly upkeep times the number of weeks.
 */
export function farmPlan(p: FarmSubject): FarmPlan {
  const seed = slugSeed(p.slug);
  const chain = farmChain(p.chains);
  const gas = gasDollars(chain);
  const act = coreAction(p.category);
  const base = p.tier === 'watchlist' ? 110 : p.tier === 'adjacent' ? 85 : 45;
  const capital = Math.round((base + seed * 40) / 5) * 5;
  const secondCapital = Math.max(10, Math.round(capital * 0.4));
  const weeks = 4 + Math.floor(seed * 5);
  const name = p.name;
  const bucket = Math.floor(seed * 3);
  const weekly = Math.round(gas * 2 * 100) / 100;
  const gasTotal = Math.round(gas * 8 * 100) / 100;
  const total = Math.round((capital + gasTotal + weekly * weeks) * 100) / 100;

  const setup = [
    `Create a fresh wallet for ${name} and keep its seed phrase offline; use this wallet for nothing else. Cost: ${dollars(gas)} in gas to make a first small transfer. Time: 15 minutes.`,
    `Set up a dedicated wallet for ${name} on ${chain}, separate from your main wallet, and write the recovery phrase on paper. Cost: ${dollars(gas)} for a test transfer. Time: 10 minutes.`,
    `Prepare a clean ${chain} wallet for ${name} and bookmark the official app address from its own site, not a search result. Cost: ${dollars(gas)} to verify the wallet works. Time: 10 minutes.`,
  ][bucket]!;

  const broaden = [
    `Broaden the footprint: use a second chain ${name} supports for one small repeat of the core action, if it lists one. Cost: ${dollars(gas)} in gas. Time: 20 minutes.`,
    `Add breadth inside ${name}: take the second product surface it offers (a second pool, market or vault) once at small size. Cost: ${dollars(gas)} in gas. Time: 20 minutes.`,
    `Show up in ${name}'s community channel once with a real question about using the product, tied to the wallet's activity. Cost: ${dollars(0)} beyond gas already spent. Time: 15 minutes.`,
  ][bucket]!;

  const caution = p.tier === 'watchlist'
    ? 'Even at this size, keep the position small enough that a total loss would not change your week.'
    : p.tier === 'adjacent'
      ? 'Mid-size protocols can still change their points rules mid-season, so re-read the announcement channel before each top-up.'
      : 'Early protocols carry the highest chance of never launching a token; treat the whole outlay as the price of the option.';

  const hold = p.tier === 'watchlist'
    ? `Hold the position and check it once a week; ${name} is large enough that steady size matters more than frequent trades. ${caution} Cost: ${dollars(weekly)} per week in upkeep gas. Time: 5 minutes a week.`
    : p.tier === 'adjacent'
      ? `Leave the position in place and review it weekly; top it up once if TVL keeps growing. ${caution} Cost: ${dollars(weekly)} per week in upkeep gas. Time: 5 minutes a week.`
      : `Keep the small position open and check it weekly; early protocols reward patience over churn. ${caution} Cost: ${dollars(weekly)} per week in upkeep gas. Time: 5 minutes a week.`;

  const steps = [
    setup,
    `Fund the wallet with ${dollars(capital)} on ${chain}, keeping a little native token aside for gas. Cost: ${dollars(capital)} of working capital plus ${dollars(gas)} in gas. Time: 10 minutes.`,
    `Use ${name} properly: ${act.verb} ${act.object}. Cost: ${dollars(gas)} in gas on top of the funded capital. Time: 20 minutes.`,
    `Deepen the record: ${act.second}, using about ${dollars(secondCapital)} of the funded amount. Cost: ${dollars(gas)} in gas. Time: 15 minutes.`,
    `Repeat the core action once a week for ${weeks} weeks at slightly different sizes and times of day, so the history looks like real use. Cost: ${dollars(weekly)} per week in gas. Time: 10 minutes a week.`,
    broaden,
    hold,
    `Wind down cleanly after ${weeks} weeks: close or withdraw the position, revoke token approvals you granted ${name}, and keep a note of dates and amounts in case a claim ever asks. Cost: ${dollars(gas)} in gas. Time: 20 minutes.`,
  ];

  return { steps, outlay: { capital, gas: gasTotal, weekly, weeks, total } };
}
