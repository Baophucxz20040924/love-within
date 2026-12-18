import { MATH_V3 } from './mathV3.js';
import { withHash } from './table.js';

/**
 * Ember Slot math, version `ember-slot-v4` (18/12/2026). v3 (no win cap) plus a feature buy: the stake is
 * `buyCostMultiplier` × bet and the first grid of a bought spin gets 3, 4 or 5 Trăng on distinct columns by
 * `buyScatterWeights`, so it always opens free spins. Free-spin fire frames go back to v2's 2700 per 10 000 (owner's
 * choice, 18/12/2026): without a cap that measures 99.32% RTP on 10^9 base spins. Frozen.
 */
export const MATH_VERSION_V4 = 'ember-slot-v4';

const { hash: _hash, stats: _stats, ...rules } = MATH_V3;

export const MATH_V4 = withHash({
  ...rules,
  version: MATH_VERSION_V4,
  frameChanceFree: 2700,
  // A bought feature pays 124.4x the bet on average (3e5 buys, ± 1.4x), so 127x keeps the buy near 98% RTP.
  buyCostMultiplier: 127,
  buyScatterWeights: [900, 85, 15],
  /** Base game: the uncapped 2700 run of 10^9 spins (plan/EMBER_SLOT_MATH_v3.md). The buy is measured on 3e5 buys. */
  stats: {
    spins: 1_000_000_000, rtp: 0.99324, rtpConfidence: 0.00153, rtpBase: 0.60199, rtpFree: 0.39125, hitRate: 0.3196, freeSpinOneIn: 305,
    // Feature average derived from rtpFree × freeSpinOneIn; tail frequency not measured for this table.
    averageFeatureWin: 119.3, maxWinOneIn: 0, volatility: 'high' as const,
  },
});
