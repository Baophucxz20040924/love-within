import type { StockBet, StockNews, StockRound, StockSide, StockStakes, StockState, StockTier } from './stockTypes';

/**
 * Sàn Ember on the client: the two sides, the payout formula (a copy of backend/src/services/stock/logic.ts, to show
 * a slip's value as the price moves and to recompute a session from its seed), the round's stages on the server's
 * marks, formatting.
 */
export const SIDES: readonly StockSide[] = ['up', 'down'];
export const SIDE_LABEL: Record<StockSide, string> = { up: 'Lên', down: 'Xuống' };
export const TIER_LABEL: Record<StockTier, string> = { calm: 'Yên ả', lively: 'Sôi động', storm: 'Bão giá' };
const TIERS: readonly (readonly [StockTier, number])[] = [['calm', 40], ['lively', 40], ['storm', 20]];
const TIER_SIGMA: Record<StockTier, number> = { calm: 0.002, lively: 0.007, storm: 0.02 };

/**
 * The chart runs this far behind the server's clock, so the points (streamed about twice a second) are on hand
 * before the chart reaches them and the line moves smoothly.
 */
export const DISPLAY_LAG_MS = 900;

/** What one side pays back, stake included: between 0 and 2× the stake, rounded down. */
export function sidePayout(side: StockSide, stake: number, price: number, open: number): number {
  if (stake <= 0) return 0;
  const capped = Math.min(Math.max(Math.round(price), 0), 2 * open);
  const share = side === 'up' ? capped : 2 * open - capped;
  return Number((BigInt(stake) * BigInt(share)) / BigInt(open));
}
export const payoutFor = (stakes: StockStakes, price: number, open: number) => SIDES.reduce((sum, side) => sum + sidePayout(side, stakes[side] ?? 0, price, open), 0);

export function addStakes(a: StockStakes, b: StockStakes): StockStakes {
  const sum: StockStakes = { ...a };
  for (const side of SIDES) if (b[side]) sum[side] = (sum[side] ?? 0) + b[side]!;
  return sum;
}
export const total = (stakes: StockStakes) => SIDES.reduce((sum, side) => sum + (stakes[side] ?? 0), 0);
export function placedStakes(bets: readonly StockBet[]): StockStakes {
  return bets.filter(bet => bet.status !== 'cancelled').reduce<StockStakes>((sum, bet) => addStakes(sum, bet.stakes), {});
}
export const compact = (stakes: StockStakes): StockStakes => Object.fromEntries(SIDES.filter(side => (stakes[side] ?? 0) > 0).map(side => [side, stakes[side]!]));

const EMBER_FORMAT = new Intl.NumberFormat('vi-VN');
export const formatEmber = (value: number) => EMBER_FORMAT.format(value);
export const signedEmber = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatEmber(Math.abs(value))}`;
/** A price in hundredths as points: 102345 → "1.023,45". */
export const formatPrice = (value: number) => (value / 100).toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const changePct = (price: number, open: number) => ((price - open) / open) * 100;
export const formatPct = (pct: number) => `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct).toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
export const toneOf = (price: number, open: number) => (price > open ? 'up' : price < open ? 'down' : 'flat');

export type StockSnapshot = StockState & { clockOffset: number };
export type StockStage = 'betting' | 'bell' | 'trading' | 'result' | 'next';

export interface StockFrame {
  stage: StockStage;
  /** Server time (ms). */
  now: number;
  /** Where the chart is: `now` less the display lag. */
  view: number;
  msToLock: number;
  /** Share of the betting time (or of the session) left, 1 → 0. */
  left: number;
  /** The chart's position along the path, in points (fractional between two points). */
  at: number;
  /** Time left in the session as the chart shows it. */
  msToClose: number;
  /** The close is on screen: the payouts may show. */
  resultShown: boolean;
}

const at = (iso: string) => Date.parse(iso);

export function stockFrame(round: StockRound, clockOffset: number, clientNow = Date.now()): StockFrame {
  const now = clientNow + clockOffset;
  const view = now - DISPLAY_LAG_MS;
  const base = { now, view, msToLock: 0, left: 0, at: 0, msToClose: 0, resultShown: false };
  const lockAt = at(round.lockAt);
  if (now < lockAt) {
    const span = Math.max(1, lockAt - at(round.openAt));
    return { ...base, stage: 'betting', msToLock: lockAt - now, left: Math.min(1, (lockAt - now) / span) };
  }
  const startAt = at(round.startAt);
  const closeAt = at(round.closeAt);
  if (view < startAt || !round.points.length) return { ...base, stage: 'bell', left: 1 };
  const progress = Math.min(1, (view - startAt) / round.sessionMs);
  const position = Math.min(progress * round.steps, round.points.length - 1);
  // The chart waits for the close itself before it shows the result.
  if (view < closeAt || round.close === null) {
    return { ...base, stage: 'trading', at: position, left: 1 - progress, msToClose: Math.max(0, closeAt - view) };
  }
  return { ...base, stage: view < at(round.endsAt) ? 'result' : 'next', at: round.steps, resultShown: true };
}

/** The price where the chart is, between two points. */
export function priceAt(points: readonly number[], position: number): number {
  if (!points.length) return 0;
  const low = Math.max(0, Math.min(points.length - 1, Math.floor(position)));
  const high = Math.min(points.length - 1, low + 1);
  return points[low]! + (points[high]! - points[low]!) * (position - low);
}

/** A snapshot that knows less about the same round (a poll sent earlier) must not take points off the chart. */
export const revealLevel = (round: StockRound) => round.points.length + (round.close !== null ? 1_000 : 0) + (round.fairness.serverSeed ? 1 : 0);

// ---- fairness: recompute the session in the browser ----------------------------------------------------------------

const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');

/**
 * The server's recipe (backend/src/services/stock/logic.ts): HMAC-SHA256 keyed by the seed over "roundId:label:n",
 * first 32 bits. "vol" picks the mood (40/40/20), "news" (1 in 6), "news-at", "news-sign", "news-size" the news;
 * every point takes four "step" words u₁…u₄ and multiplies the price by 1 + σ·(u₁+u₂+u₃+u₄ − 2)·√3, rounded to a
 * hundredth. Null without Web Crypto (an insecure origin).
 */
export async function verifySession(round: StockRound): Promise<{ commitOk: boolean; tier: StockTier; path: number[]; news: StockNews | null } | null> {
  const seed = round.fairness.serverSeed;
  const subtle = globalThis.crypto?.subtle;
  if (!seed || !subtle) return null;
  const key = await subtle.importKey('raw', encoder.encode(seed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const counters = new Map<string, number>();
  const word = async (label: string) => {
    const index = counters.get(label) ?? 0;
    counters.set(label, index + 1);
    return new DataView(await subtle.sign('HMAC', key, encoder.encode(`${round.id}:${label}:${index}`))).getUint32(0);
  };
  const below = async (label: string, n: number) => {
    const limit = Math.floor(2 ** 32 / n) * n;
    for (let guard = 0; guard < 64; guard++) {
      const value = await word(label);
      if (value < limit) return value % n;
    }
    return -1;
  };
  let roll = await below('vol', 100);
  let tier: StockTier = 'storm';
  for (const [name, weight] of TIERS) { if (roll < weight) { tier = name; break; } roll -= weight; }
  const sigma = TIER_SIGMA[tier];
  const news: StockNews | null = await below('news', 6) === 0
    ? { step: 20 + await below('news-at', 171), pct: (await below('news-sign', 2) === 1 ? 1 : -1) * (10 + await below('news-size', 31)) }
    : null;
  // The step words are independent of each other: ask for them all at once.
  const words = await Promise.all(Array.from({ length: round.steps * 4 }, (_, index) =>
    subtle.sign('HMAC', key, encoder.encode(`${round.id}:step:${index}`)).then(buffer => new DataView(buffer).getUint32(0))));
  const path = [round.open];
  let price = round.open;
  for (let step = 1; step <= round.steps; step++) {
    let sum = 0;
    for (let i = 0; i < 4; i++) sum += words[(step - 1) * 4 + i]! / 2 ** 32;
    price = Math.max(1, Math.round(price * (1 + sigma * ((sum - 2) * Math.sqrt(3)))));
    if (news && step === news.step) price = Math.max(1, Math.round((price * (100 + news.pct)) / 100));
    path.push(price);
  }
  const commit = hex(await subtle.digest('SHA-256', encoder.encode(seed)));
  return { commitOk: commit === round.fairness.seedCommit.toLowerCase(), tier, path, news };
}
