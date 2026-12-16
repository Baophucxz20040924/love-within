import {
  COLUMN_HEIGHTS, FRAME_COLUMNS, FREE_SPINS_BASE, FREE_SPINS_MAX, FREE_SPINS_PER_EXTRA_SCATTER, FREE_SPINS_RETRIGGER, FREE_START_STEP,
  MAX_WIN_MULTIPLIER, MIN_MATCH_COLUMNS, MULTIPLIER_STEPS, SCATTER_TRIGGER,
} from './mathV1.js';
import { BASE_STRIPS, FREE_STRIPS } from './stripsV1.js';
import { withHash, type SymbolMeta } from './table.js';

/**
 * Ember Slot math, version `ember-slot-v2` (16/12/2026). Same grid, strips, ladder and scatter rules as v1; the four
 * high symbols pay more and the fire frame odds were re-tuned so RTP lands at 98%. Frozen like v1: changes go in a
 * v3. Figures: plan/EMBER_SLOT_MATH_v2.md.
 */
export const MATH_VERSION_V2 = 'ember-slot-v2';

/** Names follow the redrawn artwork (frontend/src/features/cards/slotSymbols.tsx). */
const SYMBOLS_V2: readonly SymbolMeta[] = [
  { id: 0, key: 'fireBowl', name: 'Lò rèn Than hồng', group: 'high' },
  { id: 1, key: 'lantern', name: 'Đèn lồng Phố đêm', group: 'high' },
  { id: 2, key: 'anchor', name: 'Bánh lái Bến tàu', group: 'high' },
  { id: 3, key: 'rat', name: 'Chuột Hẻm tối', group: 'high' },
  { id: 4, key: 'gemRed', name: 'Ngọc than đỏ', group: 'low' },
  { id: 5, key: 'gemOrange', name: 'Ngọc than cam', group: 'low' },
  { id: 6, key: 'gemPurple', name: 'Ngọc than tím', group: 'low' },
  { id: 7, key: 'gemBlue', name: 'Ngọc than lam', group: 'low' },
  { id: 8, key: 'wild', name: 'Ấn Ember', group: 'wild' },
  { id: 9, key: 'scatter', name: 'Trăng Dark Within', group: 'scatter' },
];

/** Tenths of the bet per way for 3, 4, 5, 6 columns. High symbols pay more on 5 and 6 columns than in v1; gems are unchanged. */
const PAYTABLE_V2: readonly (readonly [number, number, number, number])[] = [
  [2, 4, 10, 25],    // Lò rèn Than hồng   (v1: 2 4 8 20)
  [2, 3, 8, 20],     // Đèn lồng Phố đêm   (v1: 2 3 6 15)
  [1, 3, 6, 15],     // Bánh lái Bến tàu   (v1: 1 3 5 12)
  [1, 2, 5, 12],     // Chuột Hẻm tối      (v1: 1 2 4 10)
  [1, 2, 3, 5],      // Ngọc than đỏ
  [1, 1, 3, 4],      // Ngọc than cam
  [1, 1, 2, 3],      // Ngọc than tím
  [1, 1, 2, 3],      // Ngọc than lam
];

export const MATH_V2 = withHash({
  version: MATH_VERSION_V2,
  columnHeights: COLUMN_HEIGHTS,
  symbols: SYMBOLS_V2,
  paytable: PAYTABLE_V2,
  minMatchColumns: MIN_MATCH_COLUMNS,
  baseStrips: BASE_STRIPS,
  freeStrips: FREE_STRIPS,
  frameColumns: FRAME_COLUMNS,
  frameDenominator: 10_000,
  frameChanceBase: 226,
  frameChanceFree: 2700,
  multiplierSteps: MULTIPLIER_STEPS,
  freeStartStep: FREE_START_STEP,
  scatterTrigger: SCATTER_TRIGGER,
  freeSpinsBase: FREE_SPINS_BASE,
  freeSpinsPerExtraScatter: FREE_SPINS_PER_EXTRA_SCATTER,
  freeSpinsRetrigger: FREE_SPINS_RETRIGGER,
  freeSpinsMax: FREE_SPINS_MAX,
  maxWinMultiplier: MAX_WIN_MULTIPLIER,
  /** Measured over 10^9 simulated spins (plan/EMBER_SLOT_MATH_v2.md). */
  stats: {
    spins: 1_000_000_000, rtp: 0.9807, rtpConfidence: 0.00111, rtpBase: 0.60195, rtpFree: 0.37875, hitRate: 0.3196, freeSpinOneIn: 305,
    averageFeatureWin: 115.4, maxWinOneIn: 344_234, volatility: 'high' as const,
  },
});
