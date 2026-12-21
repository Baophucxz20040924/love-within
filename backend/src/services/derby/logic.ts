import { createHmac } from 'node:crypto';

/**
 * Derby Lửa (plan/EMBER_DERBY.md): one card for Nhà (home), one for Khách (away), the higher rank wins, equal ranks
 * are Hòa (draw). Every round draws both cards at random from the round's own server seed, whose SHA-256 is shown
 * before betting and the seed itself after the reveal, so anyone can recompute the cards. No odds are tuned.
 */
export const DERBY_ALGORITHM = 'hmac-sha256-rank13-v1';

export type DerbySide = 'home' | 'draw' | 'away';
export const DERBY_SIDES: readonly DerbySide[] = ['home', 'draw', 'away'];
export type DerbyStakes = Record<DerbySide, number>;

/** Ranks 0..12 stand for 2, 3, …, 10, J, Q, K, A. Suits do not count. */
export const RANK_COUNT = 13;
export const RANK_LABELS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;

/** Returned per staked Ember, stake included: Nhà/Khách pay 1:1, Hòa pays 11:1. */
export const SIDE_RETURN = 2;
export const DRAW_RETURN = 12;

/** Largest multiple of 13 a 32-bit value can take; anything at or above it is drawn again, so every rank is equally likely. */
const LIMIT = Math.floor(2 ** 32 / RANK_COUNT) * RANK_COUNT;

/** One card: HMAC-SHA256 keyed by the server seed over "roundId:side:attempt", first 32 bits, rejection-sampled to 0..12. */
export function drawRank(serverSeed: string, roundId: string, side: 'home' | 'away'): number {
  for (let attempt = 0; ; attempt++) {
    const value = createHmac('sha256', serverSeed).update(`${roundId}:${side}:${attempt}`).digest().readUInt32BE(0);
    if (value < LIMIT) return value % RANK_COUNT;
  }
}

export function winnerOf(home: number, away: number): DerbySide {
  return home > away ? 'home' : away > home ? 'away' : 'draw';
}

export function dealRound(serverSeed: string, roundId: string): { home: number; away: number; winner: DerbySide } {
  const home = drawRank(serverSeed, roundId, 'home');
  const away = drawRank(serverSeed, roundId, 'away');
  return { home, away, winner: winnerOf(home, away) };
}

/**
 * What a slip pays back, stake included. The winning side returns twice its stake, Hòa twelve times. On a Hòa, stakes
 * on Nhà and Khách lose half (half comes back, rounded down).
 */
export function payoutFor(stakes: DerbyStakes, winner: DerbySide): number {
  if (winner === 'draw') return stakes.draw * DRAW_RETURN + Math.floor(stakes.home / 2) + Math.floor(stakes.away / 2);
  return stakes[winner] * SIDE_RETURN;
}

export const stakeTotal = (stakes: DerbyStakes) => stakes.home + stakes.draw + stakes.away;
