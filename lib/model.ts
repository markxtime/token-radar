// Launch Radar's model: one sealed snapshot in, one ranked board out.
//
// The board ranks protocols that record no token yet. It covers every slug on the snapshot's
// watchlist (the floor, never the ceiling) and adds the early rows the radar exists to find:
// pre-token protocols below the $50M floor that pass the same screen the watchlist uses — no
// token recorded, not a wrapped, staked or bridged product of a token that already trades, not a
// bridge or liquid-staking category, no version marker in the name, no exchange's name at the
// front. A protocol that fails that screen is not a launch candidate, whatever its TVL.
//
// Implied value is the entry's own claim about what a token would be worth if the protocol's
// record stayed as it is. It is built from the snapshot's own figures only, the same function
// for every row, no name ever special-cased:
//
//   size       = log10(tvl) mapped from $5M -> 0 to $2B -> 1
//   momentum   = 7-day TVL change clamped to [-50, +100]%, mapped to 0..1
//   endurance  = days listed with no token, capped at 1095 (unknown age: 365)
//   breadth    = chains counted, 1 -> 0 and 6 or more -> 1
//   score      = 0.40*size + 0.25*momentum + 0.20*endurance + 0.15*breadth
//   multiple   = 0.08 + 0.90*score        (the token's value as a share of TVL)
//   implied    = round(tvl * multiple)
//
// A token's plausible value scales with the value already locked in the protocol, and the
// multiple rewards what the snapshot shows: growth, survival without a token, and distribution
// across chains. Live-token protocols are kept apart and shown with the market's own market cap,
// never mixed into the ranked board.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, stated in the dashboard and recomputed by the page per row. */
export interface ModelConstants {
  base_multiple: number;
  multiple_range: number;
  weight_size: number;
  weight_momentum: number;
  weight_endurance: number;
  weight_breadth: number;
  growth_floor: number;
  growth_cap: number;
  size_log_low: number;
  size_log_high: number;
  endurance_days: number;
  unknown_age_days: number;
  breadth_max_chains: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.08,
  multiple_range: 0.9,
  weight_size: 0.4,
  weight_momentum: 0.25,
  weight_endurance: 0.2,
  weight_breadth: 0.15,
  growth_floor: -50,
  growth_cap: 100,
  size_log_low: 6.7,
  size_log_high: 9.3,
  endurance_days: 1095,
  unknown_age_days: 365,
  breadth_max_chains: 6,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    size: number;
    momentum: number;
    endurance: number;
    breadth: number;
    score: number;
    multiple: number;
    readiness: string;
  };
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: BoardRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Clamp `n` into [lo, hi]. */
function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Round to 4 decimal places for the stored breakdown. */
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The four components, the score, the multiple and the implied value for one protocol. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
): { implied: number; size: number; momentum: number; endurance: number; breadth: number; score: number; multiple: number; readiness: string; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const size = clamp((Math.log10(Math.max(1, protocol.tvl_usd)) - model.size_log_low) / (model.size_log_high - model.size_log_low), 0, 1);
  const growth = clamp(finite(protocol.change_7d, 0), model.growth_floor, model.growth_cap);
  const momentum = (growth - model.growth_floor) / (model.growth_cap - model.growth_floor);
  const ageForModel = age ?? model.unknown_age_days;
  const endurance = clamp(ageForModel, 0, model.endurance_days) / model.endurance_days;
  const breadth = clamp((Math.min(protocol.chains.length, model.breadth_max_chains) - 1) / (model.breadth_max_chains - 1), 0, 1);
  const score =
    model.weight_size * size + model.weight_momentum * momentum + model.weight_endurance * endurance + model.weight_breadth * breadth;
  const multiple = model.base_multiple + model.multiple_range * score;
  const implied = Math.max(1, Math.round(protocol.tvl_usd * multiple));
  const readiness = score >= 0.6 ? 'Prime' : score >= 0.42 ? 'Watch' : 'Early';
  return { implied, size, momentum, endurance, breadth, score, multiple, readiness, age };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories the watchlist rule keeps out: wrapped, staked or bridged products of traded tokens. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** A whole word that marks a wrapped or staked product. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** An exchange's name at the front of a protocol's name. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is a launch candidate under the watchlist's own screen: pre-token, not a
 * wrapped/staked/bridged product, not a bridge or staking category, no version marker, no
 * exchange prefix. The watchlist rows pass it by construction; the early rows must pass it too.
 */
export function isLaunchCandidate(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug on it, in full.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: launch candidates below the watchlist floor, every one of them. A chosen
  // protocol stays chosen; nothing here replaces a watchlist row.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isLaunchCandidate(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, model);
    return { p, v };
  });
  scored.sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.v.age,
    implied_value_usd: s.v.implied,
    model: {
      size: round4(s.v.size),
      momentum: round4(s.v.momentum),
      endurance: round4(s.v.endurance),
      breadth: round4(s.v.breadth),
      score: round4(s.v.score),
      multiple: round4(s.v.multiple),
      readiness: s.v.readiness,
    },
    farm_steps: farmSteps(s.p, s.v.age).map(stepText),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** What one transaction costs on a chain, and the gas token it spends. */
function gasFor(chain: string): { token: string; tx: string } {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return { token: 'ETH', tx: '$6 to $18 a transaction' };
  if (c === 'solana') return { token: 'SOL', tx: 'under $0.05 a transaction' };
  if (c === 'binance' || c === 'bnb chain') return { token: 'BNB', tx: '$0.20 to $0.60 a transaction' };
  if (c === 'avalanche') return { token: 'AVAX', tx: '$0.30 to $1 a transaction' };
  if (c === 'polygon') return { token: 'POL', tx: 'under $0.10 a transaction' };
  if (c === 'bitcoin') return { token: 'BTC', tx: '$2 to $8 a transaction' };
  if (c === 'berachain') return { token: 'BERA', tx: 'under $0.10 a transaction' };
  if (c === 'sonic') return { token: 'S', tx: 'under $0.05 a transaction' };
  if (c === 'hyperliquid l1') return { token: 'HYPE', tx: 'under $0.05 a transaction' };
  if (c === 'monad') return { token: 'MON', tx: 'under $0.05 a transaction' };
  if (c === 'plasma') return { token: 'XPL', tx: 'under $0.10 a transaction' };
  if (
    c === 'arbitrum' || c === 'optimism' || c === 'base' || c === 'unichain' || c === 'blast' ||
    c === 'mode' || c === 'scroll' || c === 'linea' || c === 'zora' || c === 'ink' || c === 'soneium'
  ) {
    return { token: 'ETH', tx: '$0.10 to $0.80 a transaction' };
  }
  return { token: 'the chain’s native token', tx: 'about $1 a transaction' };
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 300;
  if (p.tvl_usd >= 250_000_000) return 200;
  if (p.tvl_usd >= 50_000_000) return 120;
  return 75;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 60;
  if (age < 180) return 90;
  if (age < 365) return 60;
  return 45;
}

/** The category's core position: what to do with the capital, on this chain. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply $${capital} of USDC to ${name} on ${chain}, then borrow $20 against it and repay the borrow within the week.`;
  }
  if (c.includes('dex') || c.includes('amm')) {
    return `Provide $${capital} of liquidity to ${name}’s largest pool on ${chain} and keep the position in range.`;
  }
  if (c.includes('leveraged farm')) {
    return `Open a $${capital} leveraged farming position on ${name} on ${chain} at no more than 2x, and set a stop on the debt.`;
  }
  if (c.includes('yield aggregator') || c.includes('yield')) {
    return `Deposit $${capital} of USDC into ${name}’s highest-TVL vault on ${chain} and leave the yield compounding.`;
  }
  if (c.includes('perpetual') || c.includes('deriv')) {
    return `Deposit $${capital} of USDC as margin on ${name} on ${chain} and open one small hedged position.`;
  }
  if (c.includes('prediction')) {
    return `Fund $${capital} on ${name} and take one position in a market that settles within the month.`;
  }
  if (c.includes('curator') || c.includes('allocator') || c.includes('liquidity manager')) {
    return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares for the full hold.`;
  }
  if (c.includes('stable') || c.includes('dual-token')) {
    return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it.`;
  }
  if (c.includes('rwa')) {
    return `Mint $${capital} of ${name}’s yield-bearing asset on ${chain} and hold it through one distribution.`;
  }
  if (c.includes('insurance')) {
    return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy for the full hold.`;
  }
  if (c.includes('basis')) {
    return `Deposit $${capital} into ${name}’s basis vault on ${chain} and keep the position through one funding cycle.`;
  }
  if (c.includes('restak')) {
    return `Restake $${capital} of the chain’s staking asset through ${name} on ${chain} and keep the receipt.`;
  }
  if (c.includes('staking')) {
    return `Stake $${capital} of the chain’s staking asset through ${name} on ${chain} and keep the receipt.`;
  }
  if (c.includes('bridge')) {
    return `Bridge $${capital} of USDC to ${chain} through ${name} and put the bridged funds to work in its app.`;
  }
  if (c.includes('index')) {
    return `Buy $${capital} of ${name}’s index token on ${chain} and hold it for the full window.`;
  }
  if (c.includes('payment') || c.includes('card')) {
    return `Top up $${capital} through ${name} on ${chain} and spend a small amount from it each week.`;
  }
  if (c.includes('governance')) {
    return `Lock $${capital} of voting power through ${name} on ${chain} and vote on one live proposal.`;
  }
  if (c.includes('chain')) {
    return `Bridge $${capital} of USDC to ${name}’s chain and use one of its native apps each week.`;
  }
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The category's recurring action: what counts as activity, week after week. */
function weeklyFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Adjust the position once a week: add or remove a little supply, or borrow and repay a small amount.`;
  }
  if (c.includes('dex') || c.includes('amm')) {
    return `Swap a small amount through the pool once a week and rebalance the range if it drifts out.`;
  }
  if (c.includes('perpetual') || c.includes('deriv')) {
    return `Close and reopen a small hedged position once a week, keeping the margin untouched.`;
  }
  if (c.includes('yield aggregator') || c.includes('yield') || c.includes('leveraged farm')) {
    return `Harvest once a week and put the harvest straight back into the same vault.`;
  }
  if (c.includes('prediction')) {
    return `Take one new market position a week, in markets that settle within the month.`;
  }
  if (c.includes('governance')) {
    return `Vote on every live proposal that week, and comment on one discussion thread.`;
  }
  if (c.includes('bridge')) {
    return `Bridge a small amount in one direction each week, alternating the direction.`;
  }
  if (c.includes('insurance')) {
    return `Check the policy once a week and renew or top up the cover before it lapses.`;
  }
  return `Make one qualifying action each week, such as a deposit, a swap, a vote or a claim.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time. Every step is
 * derived from the protocol's own record (category, chains, TVL, age), never from a hand-written
 * list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const gas = gasFor(chain);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const ageLine = age === null ? 'for an unrecorded length of time' : `for ${age} days`;
  return [
    {
      text: `Open a fresh wallet for this farm only, fund it with $${capital} in USDC plus ${gas.token} for gas on ${chain}, and keep its seed phrase offline.`,
      cost: `gas on ${chain}: ${gas.tx}`,
      time: '10 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and about ${gas.tx.replace(' a transaction', '')} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: weeklyFor(p),
      cost: `about ${gas.tx.replace(' a transaction', '')} of gas a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days: ${p.name} has run ${ageLine} with no token, so activity across more than one snapshot window is what counts.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you claim anything, open the protocol’s own points or rewards page from its official site and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log, and unwind if the TVL halves or a token is announced.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board,
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
