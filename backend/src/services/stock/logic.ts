import { SeedStream } from '../shared/seedStream.js';

/**
 * Sàn Ember (plan/EMBER_STOCK.md): a pretend stock that opens every round at 1 000 and trades for one session. A slip
 * on Lên (up) or Xuống (down) pays back its stake moved by the session's change, between nothing and twice the stake.
 * The whole price path is drawn from the round's server seed when the round opens, so it can be replayed from the
 * seed published at the close. The path is a plain random walk for fun: every step is as likely to go up as down
 * (each step's expected change is zero), nothing is tuned towards a return.
 */
export const STOCK_ALGORITHM = 'hmac-sha256-stock-v1';

export const STOCK_SIDES = ['up', 'down'] as const;
export type StockSide = (typeof STOCK_SIDES)[number];
export type StockStakes = Partial<Record<StockSide, number>>;
export const isStockSide = (value: string): value is StockSide => (STOCK_SIDES as readonly string[]).includes(value);

/** Prices are whole hundredths of a point, so every step and every payout is exact: the session opens at 1 000,00. */
export const OPEN_PRICE = 100_000;
/** Points after the open; the session's close is the last one. */
export const STEPS = 200;

/** How restless the market is this round (drawn once, shown when the session opens). */
export type StockTier = 'calm' | 'lively' | 'storm';
export const TIERS: readonly (readonly [StockTier, number])[] = [['calm', 40], ['lively', 40], ['storm', 20]];
/** The spread of one step (a step's shock has a spread of 1). Over 200 steps: about ±3 %, ±10 % and ±28 %. */
export const TIER_SIGMA: Record<StockTier, number> = { calm: 0.002, lively: 0.007, storm: 0.02 };
/** One round in this many has breaking news: one jump of 10–40 % up or down, somewhere in the session. */
export const NEWS_ONE_IN = 6;
const NEWS_FIRST_STEP = 20;
const NEWS_LAST_STEP = 190;

/** Breaking news: the point it lands on (1–200) and its jump in whole percent, signed. */
export interface StockNews { step: number; pct: number }
export interface StockScript { tier: StockTier; path: number[]; news: StockNews | null }

/** Test runs only: the session closes this many percent away from the open (−100 or more). */
export interface StockForce { pct: number }

const TWO_32 = 2 ** 32;
const ROOT_3 = Math.sqrt(3);

/** A shock with mean 0 and spread 1: four uniform draws ("step") summed, centred and scaled. Bounded by ±3.47. */
function shock(stream: SeedStream): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) sum += stream.word('step') / TWO_32;
  return (sum - 2) * ROOT_3;
}

/** Bends a path so it closes on `target`, spreading the gap evenly over the session (test runs only). */
function steer(path: number[], target: number): number[] {
  const gap = target - path[STEPS]!;
  return path.map((price, index) => (index === STEPS ? target : Math.max(1, price + Math.round((gap * index) / STEPS))));
}

/**
 * The whole session from its seed. Labels "vol", "news", "news-at", "news-sign", "news-size" and "step" (four per
 * point) are the published recipe; each label keeps its own count, so their order does not matter. Every step
 * multiplies the price by 1 + σ·shock and rounds it to a hundredth; the news, on its point, by 1 ± its percent.
 */
export function buildScript(serverSeed: string, roundId: string, force?: StockForce): StockScript {
  const stream = new SeedStream(serverSeed, roundId);
  const tier = stream.weighted('vol', TIERS);
  const sigma = TIER_SIGMA[tier];
  const news: StockNews | null = stream.below('news', NEWS_ONE_IN) === 0
    ? {
      step: NEWS_FIRST_STEP + stream.below('news-at', NEWS_LAST_STEP - NEWS_FIRST_STEP + 1),
      pct: (stream.below('news-sign', 2) === 1 ? 1 : -1) * (10 + stream.below('news-size', 31)),
    }
    : null;
  const path = [OPEN_PRICE];
  let price = OPEN_PRICE;
  for (let step = 1; step <= STEPS; step++) {
    price = Math.max(1, Math.round(price * (1 + sigma * shock(stream))));
    if (news && step === news.step) price = Math.max(1, Math.round((price * (100 + news.pct)) / 100));
    path.push(price);
  }
  return { tier, path: force ? steer(path, Math.max(0, Math.round((OPEN_PRICE * (100 + force.pct)) / 100))) : path, news };
}

export const closeOf = (script: StockScript) => script.path[STEPS]!;

/** The session's change in percent (two decimals is how it is shown). */
export const changePct = (close: number) => ((close - OPEN_PRICE) / OPEN_PRICE) * 100;

/**
 * What one side pays back, stake included: Lên pays stake × close / open, Xuống pays stake × (2 − close / open), each
 * kept between 0 and twice the stake, rounded down to a whole Ember. Exact for any stake (BigInt).
 */
export function sidePayout(side: StockSide, stake: number, close: number): number {
  if (stake <= 0) return 0;
  const capped = Math.min(Math.max(close, 0), 2 * OPEN_PRICE);
  const share = side === 'up' ? capped : 2 * OPEN_PRICE - capped;
  return Number((BigInt(stake) * BigInt(share)) / BigInt(OPEN_PRICE));
}

/** What a slip pays back at this close. No cap beyond the 2× of each side. */
export function payoutFor(stakes: StockStakes, close: number): number {
  return STOCK_SIDES.reduce((sum, side) => sum + sidePayout(side, stakes[side] ?? 0, close), 0);
}

export const stakeTotal = (stakes: StockStakes) => STOCK_SIDES.reduce((sum, side) => sum + (stakes[side] ?? 0), 0);

/** How long the parts around the session run (ms); betting and the session itself come from the config. */
export const TIMING = {
  /** Betting closed: the opening bell rings, then trading starts. */
  bell: 1_000,
  /** The close stays on screen this long before the next round opens. */
  show: 4_000,
} as const;

/** `startAt`: the session opens (point 0, the open price); `closeAt`: its last point is the close. */
export interface StockTimeline { startAt: number; closeAt: number; endsAt: number }

/** Every round has the same length, so its marks give nothing away and can be shown from the start. */
export function timeline(lockAt: number, sessionMs: number): StockTimeline {
  const startAt = lockAt + TIMING.bell;
  const closeAt = startAt + sessionMs;
  return { startAt, closeAt, endsAt: closeAt + TIMING.show };
}

/** How many points of the path are public at `now`: none before the session, all 201 from its close. */
export function pointsAt(startAt: number, sessionMs: number, now: number): number {
  if (now < startAt) return 0;
  return Math.min(STEPS + 1, Math.floor(((now - startAt) * STEPS) / sessionMs) + 1);
}

/** The lowest and highest point of a path (or of its public part). */
export function range(path: readonly number[]): { low: number; high: number } {
  let low = Infinity;
  let high = -Infinity;
  for (const price of path) { low = Math.min(low, price); high = Math.max(high, price); }
  return { low, high };
}

/** Parses STOCK_TEST_FORCE items: the close in percent from the open, "+25", "-100", "0", "-12.5". */
export function parseForce(item: string): StockForce | null {
  if (!/^[+-]?\d+(\.\d+)?$/.test(item)) return null;
  const pct = Number(item);
  return Number.isFinite(pct) && pct >= -100 && pct <= 1_000 ? { pct } : null;
}
