import { env } from '../../config/env.js';
import { spin as spinForge } from './engine.js';
import { CURRENT_MATH, describeTable, mathTable } from './math.js';
import { spinMist, stakeFor as mistStakeFor, type MistMode } from './mist/engine.js';
import { MIST_V1, describeMist, type MistMathTable } from './mist/mathV1.js';
import type { SeedStream } from './rng.js';

/**
 * Catalog of the Ember Slot games (plan/EMBER_GATES.md §6.1). The service owns seeds, nonces and the Ember write;
 * each game only turns a seed stream, a bet and a mode into an outcome. Spins of both games share one nonce line.
 */

export type SlotGameId = 'forge' | 'mist';
export type SlotMode = 'base' | 'ante' | 'buy';
export const SLOT_GAME_IDS: readonly SlotGameId[] = ['forge', 'mist'];
export const SLOT_MODES: readonly SlotMode[] = ['base', 'ante', 'buy'];

export interface SlotOutcome {
  totalWin: number;
  maxMultiplier: number;
  freeSpinsTotal: number;
  capped: boolean;
  mathVersion: string;
  mathHash: string;
  /** The full engine result, stored as the spin's script. */
  script: unknown;
}

export interface SlotGameCard {
  rtp: number;
  rtpAnte?: number;
  rtpBuy?: number;
  hitRate: number;
  freeSpinOneIn: number;
  maxWinMultiplier: number;
  volatility: string;
  isNew?: boolean;
}

export interface SlotGame {
  id: SlotGameId;
  name: string;
  /** One sentence for the lobby card. */
  tagline: string;
  modes: readonly SlotMode[];
  enabled(): boolean;
  betLevels(): readonly number[];
  /** Ember debited for a bet in a mode. */
  stakeFor(bet: number, mode: SlotMode): number;
  current: { version: string; hash: string; maxWinMultiplier: number };
  /** Public description of the current math table (paytable dialog, browser engine). */
  describeMath(): unknown;
  /** Public description of a stored spin's table, or null when the version is unknown. */
  describeVersion(version: string): unknown | null;
  run(stream: SeedStream, bet: number, mode: SlotMode): SlotOutcome;
  card: SlotGameCard;
}

const MIST_TABLES: Readonly<Record<string, MistMathTable>> = { [MIST_V1.version]: MIST_V1 };

const forge: SlotGame = {
  id: 'forge',
  name: 'Lò Rèn',
  tagline: 'Năm cuộn, dải ngang, Mặt Trăng rực lửa mở vòng miễn phí.',
  modes: ['base'],
  enabled: () => env.slot.enabled,
  betLevels: () => env.slot.betLevels,
  stakeFor: bet => bet,
  current: { version: CURRENT_MATH.version, hash: CURRENT_MATH.hash, maxWinMultiplier: CURRENT_MATH.maxWinMultiplier },
  describeMath: () => describeTable(CURRENT_MATH),
  describeVersion: version => { const table = mathTable(version); return table ? describeTable(table) : null; },
  run(stream, bet) {
    const result = spinForge(stream, bet);
    return { totalWin: result.totalWin, maxMultiplier: result.maxMultiplier, freeSpinsTotal: result.freeSpinsTotal, capped: result.capped, mathVersion: result.mathVersion, mathHash: result.mathHash, script: result };
  },
  card: {
    rtp: CURRENT_MATH.stats.rtp, hitRate: CURRENT_MATH.stats.hitRate, freeSpinOneIn: CURRENT_MATH.stats.freeSpinOneIn,
    maxWinMultiplier: CURRENT_MATH.maxWinMultiplier, volatility: CURRENT_MATH.stats.volatility,
  },
};

const mist: SlotGame = {
  id: 'mist',
  name: 'Sương Đen',
  tagline: 'Lưới 6×5 rơi tầng, Cầu Sương nhân tới 500×, Mắt Sương mở vòng cộng dồn hệ số.',
  modes: ['base', 'ante', 'buy'],
  enabled: () => env.slot.enabled && env.slot.mist.enabled,
  betLevels: () => env.slot.mist.betLevels,
  stakeFor: (bet, mode) => mistStakeFor(MIST_V1, bet, mode as MistMode),
  current: { version: MIST_V1.version, hash: MIST_V1.hash, maxWinMultiplier: MIST_V1.maxWinMultiplier },
  describeMath: () => describeMist(MIST_V1),
  describeVersion: version => { const table = MIST_TABLES[version]; return table ? describeMist(table) : null; },
  run(stream, bet, mode) {
    const result = spinMist(stream, bet, mode as MistMode, MIST_V1);
    return { totalWin: result.totalWin, maxMultiplier: result.maxMultiplier, freeSpinsTotal: result.freeSpinsTotal, capped: result.capped, mathVersion: result.mathVersion, mathHash: result.mathHash, script: result };
  },
  card: {
    rtp: MIST_V1.stats.rtp, rtpAnte: MIST_V1.stats.rtpAnte, rtpBuy: MIST_V1.stats.rtpBuy, hitRate: MIST_V1.stats.hitRate,
    freeSpinOneIn: MIST_V1.stats.freeSpinOneIn, maxWinMultiplier: MIST_V1.maxWinMultiplier, volatility: MIST_V1.stats.volatility, isNew: true,
  },
};

export const SLOT_GAMES: Readonly<Record<SlotGameId, SlotGame>> = { forge, mist };

export function isSlotGameId(value: unknown): value is SlotGameId {
  return typeof value === 'string' && (SLOT_GAME_IDS as readonly string[]).includes(value);
}

export function isSlotMode(value: unknown): value is SlotMode {
  return typeof value === 'string' && (SLOT_MODES as readonly string[]).includes(value);
}

/** Game of a stored spin; rows from before the lobby have no `game` and are Lò Rèn. */
export function gameOf(id: string | undefined | null): SlotGame {
  return isSlotGameId(id) ? SLOT_GAMES[id] : forge;
}
