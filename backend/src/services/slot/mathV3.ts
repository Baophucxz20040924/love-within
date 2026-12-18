import { MATH_V2 } from './mathV2.js';
import { withHash } from './table.js';

/**
 * Ember Slot math, version `ember-slot-v3` (18/12/2026). v2 without the win cap: `maxWinMultiplier: 0` means a spin,
 * free spins included, pays whatever it wins. The cap used to take about 1.25 points of RTP off the far tail
 * (uncapped v2 measures 99.32%), so the fire frame odds in free spins drop from 2700 to 2575 per 10 000 to keep RTP
 * at 98%. Everything else is v2. Frozen like v1 and v2. Figures: plan/EMBER_SLOT_MATH_v3.md.
 */
export const MATH_VERSION_V3 = 'ember-slot-v3';

const { hash: _hash, stats: _stats, ...rules } = MATH_V2;

export const MATH_V3 = withHash({
  ...rules,
  version: MATH_VERSION_V3,
  maxWinMultiplier: 0,
  frameChanceFree: 2575,
  /** Measured over 10^9 simulated spins (plan/EMBER_SLOT_MATH_v3.md). */
  stats: {
    spins: 1_000_000_000, rtp: 0.97924, rtpConfidence: 0.00146, rtpBase: 0.60201, rtpFree: 0.37723, hitRate: 0.3196, freeSpinOneIn: 305,
    // No cap: maxWinOneIn counts spins winning 5 000x the bet or more (largest seen 69 170x).
    averageFeatureWin: 114.9, maxWinOneIn: 376_932, volatility: 'high' as const,
  },
});
