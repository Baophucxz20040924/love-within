import { env } from '../../config/env.js';
import { spin as spinForge, stakeFor as forgeStakeFor } from './engine.js';
import { CURRENT_MATH, describeTable, mathTable } from './math.js';
import { spinMist, stakeFor as mistStakeFor, type MistMode } from './mist/engine.js';
import { describeMist } from './mist/mathV1.js';
import { CURRENT_MIST, mistTable } from './mist/math.js';
import { flyAvia, stakeFor as aviaStakeFor } from './avia/engine.js';
import { describeAvia } from './avia/mathV1.js';
import { CURRENT_AVIA, aviaTable } from './avia/math.js';
import type { SeedStream } from './rng.js';

/**
 * Catalog of the Ember Slot games (plan/EMBER_GATES.md §6.1). The service owns seeds, nonces and the Ember write;
 * each game only turns a seed stream, a bet and a mode into an outcome. Spins of every game share one nonce line.
 * Aviator Ember 2 (plan/EMBER_AVIA.md) runs on this engine but is listed in the Casino lobby, not the slot lobby.
 */

export type SlotGameId = 'forge' | 'mist' | 'avia';
export type SlotMode = 'base' | 'ante' | 'buy';
export const SLOT_GAME_IDS: readonly SlotGameId[] = ['forge', 'mist', 'avia'];
/** Games shown in the Ember Slot lobby. */
export const SLOT_LOBBY_IDS: readonly SlotGameId[] = ['forge', 'mist'];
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

/** What the lobby shows about a game. Rates (RTP, hit rate, feature odds) are deliberately not part of it. */
export interface SlotGameCard {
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
  /** maxWinMultiplier 0 means the current table has no win cap. */
  current: { version: string; hash: string; maxWinMultiplier: number };
  /** Public description of the current math table (paytable dialog, browser engine). */
  describeMath(): unknown;
  /** Public description of a stored spin's table, or null when the version is unknown. */
  describeVersion(version: string): unknown | null;
  run(stream: SeedStream, bet: number, mode: SlotMode): SlotOutcome;
  card: SlotGameCard;
}

const forge: SlotGame = {
  id: 'forge',
  name: 'Lò Rèn',
  tagline: 'Năm cuộn, dải ngang, Mặt Trăng rực lửa mở vòng miễn phí.',
  modes: CURRENT_MATH.buyCostMultiplier ? ['base', 'buy'] : ['base'],
  enabled: () => env.slot.enabled,
  betLevels: () => env.slot.betLevels,
  stakeFor: (bet, mode) => forgeStakeFor(CURRENT_MATH, bet, mode === 'buy' ? 'buy' : 'base'),
  current: { version: CURRENT_MATH.version, hash: CURRENT_MATH.hash, maxWinMultiplier: CURRENT_MATH.maxWinMultiplier },
  describeMath: () => describeTable(CURRENT_MATH),
  describeVersion: version => { const table = mathTable(version); return table ? describeTable(table) : null; },
  run(stream, bet, mode) {
    const result = spinForge(stream, bet, CURRENT_MATH, mode === 'buy' ? 'buy' : 'base');
    return { totalWin: result.totalWin, maxMultiplier: result.maxMultiplier, freeSpinsTotal: result.freeSpinsTotal, capped: result.capped, mathVersion: result.mathVersion, mathHash: result.mathHash, script: result };
  },
  card: { volatility: CURRENT_MATH.stats.volatility },

};

const mist: SlotGame = {
  id: 'mist',
  name: 'Sương Đen',
  tagline: 'Lưới 6×5 rơi tầng, Cầu Sương nhân tới 500×, Mắt Sương mở vòng cộng dồn hệ số.',
  modes: ['base', 'ante', 'buy'],
  enabled: () => env.slot.enabled && env.slot.mist.enabled,
  betLevels: () => env.slot.mist.betLevels,
  stakeFor: (bet, mode) => mistStakeFor(CURRENT_MIST, bet, mode as MistMode),
  current: { version: CURRENT_MIST.version, hash: CURRENT_MIST.hash, maxWinMultiplier: CURRENT_MIST.maxWinMultiplier },
  describeMath: () => describeMist(CURRENT_MIST),
  describeVersion: version => { const table = mistTable(version); return table ? describeMist(table) : null; },
  run(stream, bet, mode) {
    const result = spinMist(stream, bet, mode as MistMode, CURRENT_MIST);
    return { totalWin: result.totalWin, maxMultiplier: result.maxMultiplier, freeSpinsTotal: result.freeSpinsTotal, capped: result.capped, mathVersion: result.mathVersion, mathHash: result.mathHash, script: result };
  },
  card: { volatility: CURRENT_MIST.stats.volatility, isNew: true },

};

/** Safe Landing is the `buy` mode: every flight costs 50x the bet and always lands. */
const avia: SlotGame = {
  id: 'avia',
  name: 'Aviator Ember 2',
  tagline: 'Máy bay tự bay qua biển, nhặt số và hệ số, né tên lửa, đáp đảo thì ăn.',
  modes: ['base', 'buy'],
  enabled: () => env.slot.enabled && env.slot.avia.enabled,
  betLevels: () => env.slot.avia.betLevels,
  stakeFor: (bet, mode) => aviaStakeFor(CURRENT_AVIA, bet, mode === 'buy' ? 'buy' : 'base'),
  current: { version: CURRENT_AVIA.version, hash: CURRENT_AVIA.hash, maxWinMultiplier: CURRENT_AVIA.maxWinMultiplier },
  describeMath: () => describeAvia(CURRENT_AVIA),
  describeVersion: version => { const table = aviaTable(version); return table ? describeAvia(table) : null; },
  run(stream, bet, mode) {
    const result = flyAvia(stream, bet, mode === 'buy' ? 'buy' : 'base', CURRENT_AVIA);
    return { totalWin: result.totalWin, maxMultiplier: result.maxMultiplier, freeSpinsTotal: 0, capped: false, mathVersion: result.mathVersion, mathHash: result.mathHash, script: result };
  },
  card: { volatility: 'medium', isNew: true },
};

export const SLOT_GAMES: Readonly<Record<SlotGameId, SlotGame>> = { forge, mist, avia };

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
