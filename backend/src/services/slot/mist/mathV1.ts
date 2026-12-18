import { createHash } from 'node:crypto';
import { MIST_ANTE_STRIPS, MIST_BASE_STRIPS, MIST_FREE_STRIPS } from './stripsV1.js';

/**
 * Sương Đen math, version `ember-mist-v1`. Rules follow Gates of Olympus (plan/EMBER_GATES.md §2–3): 6×5 grid, pays
 * anywhere from 8 of a kind, tumbles, Cầu Sương multipliers 2×–500× summed at the end of a winning sequence, 15 free
 * spins with a running total multiplier, Ante ×1.25, buy ×100, 5 000× cap. Frozen: changing any rule changes the hash
 * every spin records; changes go in a v2. Figures: plan/EMBER_MIST_MATH_v1.md.
 */
export const MIST_MATH_VERSION = 'ember-mist-v1';

export interface MistSymbolMeta { id: number; key: string; name: string; group: 'high' | 'low' | 'scatter' | 'orb' }

export interface MistMathTable {
  version: string;
  columns: number;
  rows: number;
  symbols: readonly MistSymbolMeta[];
  /** Percent of the bet for 8–9, 10–11 and 12–30 of a kind, by paying symbol id (0..8). */
  paytable: readonly (readonly [number, number, number])[];
  minCount: number;
  /** Count thresholds of the three pay tiers. */
  tiers: readonly [number, number, number];
  baseStrips: readonly (readonly number[])[];
  anteStrips: readonly (readonly number[])[];
  freeStrips: readonly (readonly number[])[];
  /** Cầu Sương values and their weights, in the base game (also Ante and the buy trigger) and in free spins. */
  orbValues: readonly number[];
  orbWeightsBase: readonly number[];
  orbWeightsFree: readonly number[];
  /** Percent of the bet paid for 4, 5 and 6+ scatters on the base or buy spin. */
  scatterPays: readonly [number, number, number];
  scatterTrigger: number;
  freeSpins: number;
  retriggerScatters: number;
  retriggerSpins: number;
  freeSpinsMax: number;
  /** Buy: weights of placing 4, 5 or 6 scatters on the first grid. */
  buyScatterWeights: readonly [number, number, number];
  /** Stake as percent of the bet. */
  anteCostPercent: number;
  buyCostPercent: number;
  maxWinMultiplier: number;
  stats: {
    spins: number; rtp: number; rtpConfidence: number; rtpAnte: number; rtpBuy: number; hitRate: number;
    freeSpinOneIn: number; freeSpinOneInAnte: number; averageFeatureWin: number; maxWinOneIn: number; volatility: 'very high';
  };
  hash: string;
}

const SYMBOLS: readonly MistSymbolMeta[] = [
  { id: 0, key: 'crown', name: 'Vương miện Sương', group: 'high' },
  { id: 1, key: 'hourglass', name: 'Đồng hồ cát Đêm', group: 'high' },
  { id: 2, key: 'ring', name: 'Nhẫn Ấn Tím', group: 'high' },
  { id: 3, key: 'chalice', name: 'Chén Sương', group: 'high' },
  { id: 4, key: 'ruby', name: 'Hồng ngọc Sương', group: 'low' },
  { id: 5, key: 'amethyst', name: 'Thạch anh tím', group: 'low' },
  { id: 6, key: 'topaz', name: 'Hoàng ngọc', group: 'low' },
  { id: 7, key: 'emerald', name: 'Lục bảo', group: 'low' },
  { id: 8, key: 'sapphire', name: 'Lam ngọc', group: 'low' },
  { id: 9, key: 'eye', name: 'Mắt Sương', group: 'scatter' },
  { id: 10, key: 'orb', name: 'Cầu Sương', group: 'orb' },
];

/** Same ratios as the original paytable (plan/EMBER_GATES.md §2), in percent of the bet. */
const PAYTABLE: readonly (readonly [number, number, number])[] = [
  [1000, 2500, 5000],  // Vương miện Sương   10× 25× 50×
  [250, 1000, 2500],   // Đồng hồ cát Đêm    2.5× 10× 25×
  [200, 500, 1500],    // Nhẫn Ấn Tím        2× 5× 15×
  [150, 200, 1200],    // Chén Sương         1.5× 2× 12×
  [100, 150, 1000],    // Hồng ngọc          1× 1.5× 10×
  [80, 120, 800],      // Thạch anh tím      0.8× 1.2× 8×
  [50, 100, 500],      // Hoàng ngọc         0.5× 1× 5×
  [40, 90, 400],       // Lục bảo            0.4× 0.9× 4×
  [25, 75, 200],       // Lam ngọc           0.25× 0.75× 2×
];

const ORB_VALUES = [2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 50, 100, 250, 500] as const;

const TABLE_WITHOUT_HASH = {
  version: MIST_MATH_VERSION,
  columns: 6,
  rows: 5,
  symbols: SYMBOLS,
  paytable: PAYTABLE,
  minCount: 8,
  tiers: [8, 10, 12] as const,
  baseStrips: MIST_BASE_STRIPS,
  anteStrips: MIST_ANTE_STRIPS,
  freeStrips: MIST_FREE_STRIPS,
  orbValues: ORB_VALUES,
  //              2     3     4     5     6    8    10   12   15   20   25   50  100 250 500   (mean 5.69)
  orbWeightsBase: [2500, 2150, 1500, 1100, 820, 620, 470, 320, 210, 130, 75, 38, 18, 8, 4],
  orbWeightsFree: [2500, 2150, 1500, 1100, 820, 620, 470, 320, 210, 130, 75, 38, 18, 8, 4],
  scatterPays: [300, 500, 10000] as const,
  scatterTrigger: 4,
  freeSpins: 15,
  retriggerScatters: 3,
  retriggerSpins: 5,
  freeSpinsMax: 100,
  buyScatterWeights: [880, 95, 25] as const,
  anteCostPercent: 125,
  buyCostPercent: 10000,
  maxWinMultiplier: 5000,
  /** Measured by scripts/mist-sim.ts: 10^9 base spins, 10^9 Ante spins, 10^8 bought features (plan/EMBER_MIST_MATH_v1.md). */
  stats: {
    spins: 1_000_000_000, rtp: 0.96365, rtpConfidence: 0.00073, rtpAnte: 0.96628, rtpBuy: 0.96421, hitRate: 0.2689, freeSpinOneIn: 358, freeSpinOneInAnte: 167,
    averageFeatureWin: 87.3, maxWinOneIn: 2_262_443, volatility: 'very high' as const,
  },
};

/** SHA-256 of every rule (stats excluded). Shared by later versions. */
export function hashOf(table: Omit<MistMathTable, 'hash'>): string {
  const { stats: _stats, ...rules } = table;
  return createHash('sha256').update(JSON.stringify(rules)).digest('hex');
}

export const MIST_V1: MistMathTable = { ...TABLE_WITHOUT_HASH, hash: hashOf(TABLE_WITHOUT_HASH) };

/** Public description for the paytable dialog and the browser engine (strips included so spins can be replayed). */
export function describeMist(table: MistMathTable = MIST_V1) {
  return {
    version: table.version, hash: table.hash, columns: table.columns, rows: table.rows, symbols: table.symbols,
    paytable: table.paytable, minCount: table.minCount, tiers: table.tiers,
    orbValues: table.orbValues, orbWeights: { base: table.orbWeightsBase, free: table.orbWeightsFree },
    scatterPays: table.scatterPays, scatterTrigger: table.scatterTrigger, freeSpins: table.freeSpins,
    retriggerScatters: table.retriggerScatters, retriggerSpins: table.retriggerSpins, freeSpinsMax: table.freeSpinsMax,
    buyScatterWeights: table.buyScatterWeights, anteCostPercent: table.anteCostPercent, buyCostPercent: table.buyCostPercent,
    maxWinMultiplier: table.maxWinMultiplier, stats: table.stats,
    strips: { base: table.baseStrips, ante: table.anteStrips, free: table.freeStrips },
  };
}
