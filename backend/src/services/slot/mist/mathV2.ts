import { MIST_V1, hashOf, type MistMathTable } from './mathV1.js';

/**
 * Sương Đen math, version `ember-mist-v2` (18/12/2026). Same grid, paytable, strips, orb values and feature rules as
 * v1, without the win cap: `maxWinMultiplier: 0` means a spin, free spins included, pays whatever it wins.
 * Frozen: changes go in a v3. Figures: plan/EMBER_MIST_MATH_v2.md.
 */
export const MIST_MATH_VERSION_V2 = 'ember-mist-v2';

const { hash: _hash, stats: _stats, ...rules } = MIST_V1;

const TABLE_WITHOUT_HASH: Omit<MistMathTable, 'hash'> = {
  ...rules,
  version: MIST_MATH_VERSION_V2,
  maxWinMultiplier: 0,
  /** Measured by scripts/mist-sim.ts (plan/EMBER_MIST_MATH_v2.md). */
  stats: {
    spins: 1_000_000_000, rtp: 0.96414, rtpConfidence: 0.00075, rtpAnte: 0.96696, rtpBuy: 0.96531, hitRate: 0.2689, freeSpinOneIn: 358, freeSpinOneInAnte: 167,
    // No cap: maxWinOneIn counts base spins winning more than 5 000x the bet (largest seen 14 411x).
    averageFeatureWin: 87.4, maxWinOneIn: 2_680_965, volatility: 'very high',
  },
};

export const MIST_V2: MistMathTable = { ...TABLE_WITHOUT_HASH, hash: hashOf(TABLE_WITHOUT_HASH) };
