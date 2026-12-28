import { createHash } from 'node:crypto';

/**
 * Aviator Ember 2 math, version `ember-avia-v1` (28/12/2026). Rules follow Aviamasters 2 (plan/EMBER_AVIA.md); the
 * object frequencies are ours because BGaming does not publish them. Target RTP 110% in both modes, no win cap.
 * Frozen: changes go in a v2. Figures: plan/EMBER_AVIA_MATH_v1.md (scripts/avia-sim.ts).
 */
export const AVIA_MATH_VERSION_V1 = 'ember-avia-v1';

export type AviaMode = 'base' | 'buy';
export type AviaKind = 'rocket' | 'add' | 'mul' | 'laser' | 'nitro' | 'magnet' | 'buoy';
/** Order of `kindWeights`. */
export const AVIA_KINDS: readonly AviaKind[] = ['rocket', 'add', 'mul', 'laser', 'nitro', 'magnet', 'buoy'];

export interface AviaModeTable {
  /** Ember debited per flight, as a multiple of the bet (Safe Landing: 50). */
  stakeMultiplier: number;
  /** Safe Landing: the plane always lands (on an island or on the water). */
  alwaysLand: boolean;
  /** Objects on the first leg and on each Life Buoy leg, inclusive ranges. */
  leg: [number, number];
  extraLeg: [number, number];
  /** Weights in AVIA_KINDS order. */
  kindWeights: number[];
  addValues: number[];
  addWeights: number[];
  mulValues: number[];
  mulWeights: number[];
  /** Chances out of `chanceDenominator`. */
  nearWeight: number;
  nearMulWeight: number;
  landWeight: number;
  magnetSaveWeight: number;
  /** First leg included. */
  maxLegs: number;
}

export interface AviaStats {
  flights: number;
  rtp: number;
  rtpConfidence: number;
  hitRate: number;
  landRate: number;
  profitableLandRate: number;
  averageLandedMultiplier: number;
  over100OneIn: number;
  largestMultiplier: number;
}

export interface AviaMathTable {
  version: string;
  hash: string;
  chanceDenominator: number;
  /** Rockets a Laser shoots down. */
  laserShots: number;
  /** Objects a Nitro burst covers, and objects a Magnet pulls from. */
  nitroEvents: number;
  magnetEvents: number;
  /** Technical ceiling (x1 000 000 000) so payouts stay safe integers; not a win cap. */
  techMaxM100: number;
  /** 0: no win cap. */
  maxWinMultiplier: number;
  /** Win banner thresholds, multiples of the Ember staked. */
  winTiers: { big: number; mega: number; superMega: number };
  modes: Record<AviaMode, AviaModeTable>;
  stats: Record<AviaMode, AviaStats>;
}

/** SHA-256 of the rules (stats excluded), the fingerprint shown in the fairness panel. */
export function hashOf(table: Omit<AviaMathTable, 'hash'>): string {
  const { stats: _stats, ...rules } = table;
  return createHash('sha256').update(JSON.stringify(rules)).digest('hex');
}

const TABLE_WITHOUT_HASH: Omit<AviaMathTable, 'hash'> = {
  version: AVIA_MATH_VERSION_V1,
  chanceDenominator: 10_000,
  laserShots: 2,
  nitroEvents: 3,
  magnetEvents: 3,
  techMaxM100: 100_000_000_000,
  maxWinMultiplier: 0,
  winTiers: { big: 20, mega: 40, superMega: 80 },
  modes: {
    base: {
      stakeMultiplier: 1, alwaysLand: false, leg: [4, 10], extraLeg: [3, 6],
      kindWeights: [550, 330, 65, 12, 12, 13, 13],
      addValues: [1, 2, 5, 10], addWeights: [70, 22, 6, 2],
      mulValues: [2, 3, 4, 5], mulWeights: [76, 16, 5, 3],
      nearWeight: 4_000, nearMulWeight: 2_500, landWeight: 3_444, magnetSaveWeight: 5_000, maxLegs: 4,
    },
    buy: {
      stakeMultiplier: 50, alwaysLand: true, leg: [8, 14], extraLeg: [3, 6],
      kindWeights: [276, 459, 205, 30, 30, 0, 0],
      addValues: [1, 2, 5, 10], addWeights: [45, 28, 19, 8],
      mulValues: [2, 3, 4, 5], mulWeights: [62, 25, 9, 4],
      nearWeight: 4_000, nearMulWeight: 2_500, landWeight: 6_000, magnetSaveWeight: 0, maxLegs: 1,
    },
  },
  /** Measured by scripts/avia-sim.ts, 2 x 10^8 flights at bet 10 (plan/EMBER_AVIA_MATH_v1.md). */
  stats: {
    base: { flights: 200_000_000, rtp: 1.09906, rtpConfidence: 0.00045, hitRate: 2.535, landRate: 0.3945, profitableLandRate: 0.6729, averageLandedMultiplier: 2.82, over100OneIn: 16_466, largestMultiplier: 3_610 },
    buy: { flights: 200_000_000, rtp: 1.1002, rtpConfidence: 0.00091, hitRate: 1, landRate: 1, profitableLandRate: 0.9862, averageLandedMultiplier: 55.026, over100OneIn: 10, largestMultiplier: 950_850 },
  },
};

export const AVIA_V1: AviaMathTable = { ...TABLE_WITHOUT_HASH, hash: hashOf(TABLE_WITHOUT_HASH) };

/** Public description for the rules dialog and the browser engine: the whole table, which is small. */
export function describeAvia(table: AviaMathTable = AVIA_V1) {
  return structuredClone(table);
}
