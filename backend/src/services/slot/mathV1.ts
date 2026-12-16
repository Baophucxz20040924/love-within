import { createHash } from 'node:crypto';
import { BASE_STRIPS, FREE_STRIPS } from './stripsV1.js';

/**
 * Ember Slot math, version `ember-slot-v1`. Frozen: changing any number here changes `MATH_HASH`, which every spin
 * script records. Tune a copy as v2 instead (plan/EMBER_SLOT.md §3.5). Figures: plan/EMBER_SLOT_MATH_v1.md.
 */
export const MATH_VERSION = 'ember-slot-v1';

/** Rows per column (left to right). The forge grid is a diamond: 3-4-5-5-4-3 = 24 cells, 3 600 ways. */
export const COLUMN_HEIGHTS: readonly number[] = [3, 4, 5, 5, 4, 3];
export const COLUMN_OFFSETS: readonly number[] = [0, 3, 7, 12, 17, 21];
export const CELL_COUNT = 24;
export const COLUMNS = 6;
export const WAYS = 3600;

/** Symbol ids. 0..3 pay high, 4..7 pay low, 8 is the Wild (Ấn Ember), 9 the Scatter (Trăng Dark Within). */
export const SYMBOL_IDS = {
  fireBowl: 0, lantern: 1, anchor: 2, rat: 3,
  gemRed: 4, gemOrange: 5, gemPurple: 6, gemBlue: 7,
  wild: 8, scatter: 9,
} as const;
export const WILD = 8;
export const SCATTER = 9;
export const PAYING_SYMBOLS = 8;
/** A cell value `>= FRAME` is a fire-framed symbol: `cell - FRAME` is the symbol underneath. */
export const FRAME = 10;

export interface SymbolMeta { id: number; key: string; name: string; group: 'high' | 'low' | 'wild' | 'scatter' }
export const SYMBOLS: readonly SymbolMeta[] = [
  { id: 0, key: 'fireBowl', name: 'Bát lửa Than hồng', group: 'high' },
  { id: 1, key: 'lantern', name: 'Đèn lồng', group: 'high' },
  { id: 2, key: 'anchor', name: 'Mỏ neo Bến tàu', group: 'high' },
  { id: 3, key: 'rat', name: 'Chuột Hẻm tối', group: 'high' },
  { id: 4, key: 'gemRed', name: 'Ngọc than đỏ', group: 'low' },
  { id: 5, key: 'gemOrange', name: 'Ngọc than cam', group: 'low' },
  { id: 6, key: 'gemPurple', name: 'Ngọc than tím', group: 'low' },
  { id: 7, key: 'gemBlue', name: 'Ngọc than lam', group: 'low' },
  { id: 8, key: 'wild', name: 'Ấn Ember', group: 'wild' },
  { id: 9, key: 'scatter', name: 'Trăng Dark Within', group: 'scatter' },
];

/**
 * Pay per way for 3, 4, 5 and 6 matching columns, in tenths of the bet. Bets are multiples of 10 Ember, so every
 * payout is an integer. Lowest symbol on 3 columns pays 0.1x, the fire bowl on 6 columns pays 3x.
 */
export const PAYTABLE: readonly (readonly [number, number, number, number])[] = [
  [2, 4, 8, 20],     // Bát lửa Than hồng
  [2, 3, 6, 15],     // Đèn lồng
  [1, 3, 5, 12],     // Mỏ neo Bến tàu
  [1, 2, 4, 10],     // Chuột Hẻm tối
  [1, 2, 3, 5],      // Ngọc than đỏ
  [1, 1, 3, 4],      // Ngọc than cam
  [1, 1, 2, 3],      // Ngọc than tím
  [1, 1, 2, 3],      // Ngọc than lam
];
export const MIN_MATCH_COLUMNS = 3;

export { BASE_STRIPS, FREE_STRIPS };

/** Fire frames appear only on these columns (0-based), on non-scatter symbols, when they land. */
export const FRAME_COLUMNS: readonly number[] = [2, 3];
/** Probability of a frame on a landing cell, as `numerator / FRAME_DENOMINATOR`. */
export const FRAME_DENOMINATOR = 10000;
export const FRAME_CHANCE_BASE = 275;
export const FRAME_CHANCE_FREE = 2780;

/** Multiplier ladder. Base spins start at index 0 (x1), free spins at index 3 (x8). Doubles per cascade. */
export const MULTIPLIER_STEPS: readonly number[] = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024];
export const MAX_MULTIPLIER = 1024;
export const FREE_START_STEP = 3;

/** Scatter rules. */
export const SCATTER_TRIGGER = 3;
export const FREE_SPINS_BASE = 10;
export const FREE_SPINS_PER_EXTRA_SCATTER = 2;
export const FREE_SPINS_RETRIGGER = 5;
export const FREE_SPINS_MAX = 50;

/** Hard cap on one spin's total win (base plus the whole free spin feature), as a multiple of the bet. */
export const MAX_WIN_MULTIPLIER = 5000;

/** Safety bound on cascades within a spin. Real chains end long before this; it only guards the loop. */
export const MAX_CASCADES = 64;

/** Measured over 10^9 simulated spins (plan/EMBER_SLOT_MATH_v1.md). Shown in the paytable; not used by the engine. */
export const PUBLISHED_STATS = {
  spins: 1_000_000_000,
  rtp: 0.96055,
  rtpConfidence: 0.00108,
  rtpBase: 0.59031,
  rtpFree: 0.37024,
  hitRate: 0.3196,
  freeSpinOneIn: 304,
  averageFeatureWin: 112.7,
  maxWinOneIn: 372_439,
  volatility: 'high' as const,
};

function hashContent(): string {
  const content = JSON.stringify({
    MATH_VERSION, COLUMN_HEIGHTS, PAYTABLE, MIN_MATCH_COLUMNS, BASE_STRIPS, FREE_STRIPS, FRAME_COLUMNS, FRAME_DENOMINATOR,
    FRAME_CHANCE_BASE, FRAME_CHANCE_FREE, MULTIPLIER_STEPS, FREE_START_STEP, SCATTER_TRIGGER, FREE_SPINS_BASE,
    FREE_SPINS_PER_EXTRA_SCATTER, FREE_SPINS_RETRIGGER, FREE_SPINS_MAX, MAX_WIN_MULTIPLIER,
  });
  return createHash('sha256').update(content).digest('hex');
}
/** SHA-256 of every tunable above. Stored on each spin so a script can always be replayed against the right math. */
export const MATH_HASH = hashContent();

/** Public description of the math for the paytable dialog. Strips are included so players can replay a spin. */
export function describeMath() {
  return {
    version: MATH_VERSION,
    hash: MATH_HASH,
    columnHeights: COLUMN_HEIGHTS,
    ways: WAYS,
    symbols: SYMBOLS,
    paytable: PAYTABLE,
    minMatchColumns: MIN_MATCH_COLUMNS,
    frameColumns: FRAME_COLUMNS,
    frameDenominator: FRAME_DENOMINATOR,
    frameWeights: { base: FRAME_CHANCE_BASE, free: FRAME_CHANCE_FREE },
    frameChance: { base: FRAME_CHANCE_BASE / FRAME_DENOMINATOR, free: FRAME_CHANCE_FREE / FRAME_DENOMINATOR },
    multiplierSteps: MULTIPLIER_STEPS,
    freeStartMultiplier: MULTIPLIER_STEPS[FREE_START_STEP],
    scatter: { trigger: SCATTER_TRIGGER, spins: FREE_SPINS_BASE, perExtra: FREE_SPINS_PER_EXTRA_SCATTER, retrigger: FREE_SPINS_RETRIGGER, max: FREE_SPINS_MAX },
    maxWinMultiplier: MAX_WIN_MULTIPLIER,
    stats: PUBLISHED_STATS,
    strips: { base: BASE_STRIPS, free: FREE_STRIPS },
  };
}
