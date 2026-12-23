import type { BonusSpot, CrazyBet, CrazyRound, CrazySpot, CrazyStakes, CrazyState, CrazyTiming, Flapper } from './crazyTypes';

/** Crazy Ember on the client: labels and colours, the round's stages on the server's marks, sums, the seed check. */
export const SPOTS: readonly CrazySpot[] = ['1', '2', '5', '10', 'coin', 'chests', 'pachinko', 'crazy'];
export const NUMBER_SPOTS: readonly CrazySpot[] = ['1', '2', '5', '10'];
export const BONUS_SPOTS: readonly BonusSpot[] = ['coin', 'chests', 'pachinko', 'crazy'];
export const ZERO: CrazyStakes = { 1: 0, 2: 0, 5: 0, 10: 0, coin: 0, chests: 0, pachinko: 0, crazy: 0 };
export const isBonus = (spot: CrazySpot): spot is BonusSpot => (BONUS_SPOTS as readonly string[]).includes(spot);

export const SPOT_NAME: Record<CrazySpot, string> = {
  1: '1', 2: '2', 5: '5', 10: '10', coin: 'Lật Xu Lửa', chests: 'Săn Rương', pachinko: 'Thác Than', crazy: 'Lò Lửa Lớn',
};
export const SPOT_SHORT: Record<CrazySpot, string> = { 1: '1', 2: '2', 5: '5', 10: '10', coin: 'Xu', chests: 'Rương', pachinko: 'Than', crazy: 'Lò' };
export const SPOT_COLOR: Record<CrazySpot, string> = {
  1: '#4d9dff', 2: '#ffc93d', 5: '#ff6fae', 10: '#9a6bff', coin: '#ff8a3d', chests: '#22c3a0', pachinko: '#e357c9', crazy: '#ff4d5e',
};
export const FLAP_NAME: Record<Flapper, string> = { blue: 'Xanh', gold: 'Vàng', purple: 'Tím' };
export const FLAP_COLOR: Record<Flapper, string> = { blue: '#4d9dff', gold: '#ffc93d', purple: '#a46bff' };

export type CrazySnapshot = CrazyState & { clockOffset: number };
export type CrazyStage = 'betting' | 'locked' | 'slot' | 'spin' | 'stopped' | 'intro' | 'bonus' | 'result' | 'next';

export interface CrazyFrame {
  stage: CrazyStage;
  /** Server time (ms). */
  now: number;
  msToLock: number;
  /** Share of the betting time left, 1 → 0. */
  left: number;
  /** The result is final and on screen (payouts may show). */
  resultShown: boolean;
}

const at = (iso: string | null) => (iso ? Date.parse(iso) : Number.NaN);

export function crazyFrame(round: CrazyRound, timing: CrazyTiming, clockOffset: number, clientNow = Date.now()): CrazyFrame {
  const now = clientNow + clockOffset;
  const lockAt = at(round.lockAt);
  const base = { now, msToLock: 0, left: 0, resultShown: false };
  if (now < lockAt) {
    const total = Math.max(1, lockAt - at(round.openAt));
    return { ...base, stage: 'betting', msToLock: lockAt - now, left: Math.min(1, (lockAt - now) / total) };
  }
  const revealAt = at(round.revealAt);
  if (now < revealAt || !round.spin) return { ...base, stage: 'locked' };
  const resultAt = at(round.resultAt);
  const endsAt = at(round.endsAt);
  const resultShown = Number.isFinite(resultAt) && now >= resultAt;
  if (resultShown && now >= endsAt) return { ...base, stage: 'next', resultShown };
  if (resultShown) return { ...base, stage: 'result', resultShown };
  if (now < revealAt + timing.topSlot) return { ...base, stage: 'slot' };
  if (now < at(round.stopAt)) return { ...base, stage: 'spin' };
  if (!round.bonusAt) return { ...base, stage: 'stopped' };
  return { ...base, stage: now < at(round.bonusAt) ? 'intro' : 'bonus' };
}

/** How far the round has moved past a mark, in ms (negative before it). */
export const since = (frame: CrazyFrame, iso: string | null) => frame.now - at(iso);

export const segmentDeg = (count: number) => 360 / count;

/** The wheel's clockwise rotation that puts `position` (in segments, clockwise from the top) under the pointer. */
export const restAngle = (position: number, count: number) => ((360 - position * segmentDeg(count)) % 360 + 360) % 360;

/** A spin of `turns` full turns from `from` (degrees), ending with `position` under the pointer; eased out. */
export function spinAngle(from: number, position: number, count: number, progress: number, turns = 5): number {
  const target = restAngle(position, count);
  const delta = ((target - (from % 360)) % 360 + 360) % 360 + turns * 360;
  const eased = 1 - Math.pow(1 - Math.min(1, Math.max(0, progress)), 3);
  return from + delta * eased;
}

export function addStakes(a: CrazyStakes, b: Partial<CrazyStakes>): CrazyStakes {
  const sum = { ...a };
  for (const spot of SPOTS) sum[spot] += b[spot] ?? 0;
  return sum;
}
export const total = (stakes: CrazyStakes) => SPOTS.reduce((sum, spot) => sum + stakes[spot], 0);
export function placedStakes(bets: readonly CrazyBet[]): CrazyStakes {
  return bets.filter(bet => bet.status !== 'cancelled').reduce((sum, bet) => addStakes(sum, bet.stakes), ZERO);
}

const EMBER_FORMAT = new Intl.NumberFormat('vi-VN');
export const formatEmber = (value: number) => EMBER_FORMAT.format(value);
export const chipLabel = (value: number) => (value >= 1000 && value % 1000 === 0 ? `${value / 1000}K` : String(value));
export const signedEmber = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatEmber(Math.abs(value))}`;
export const times = (value: number) => `×${EMBER_FORMAT.format(value)}`;

/** A snapshot that knows less about the same round (a poll sent before a mark) must not hide what is already shown. */
export function revealLevel(round: CrazyRound): number {
  return (round.spin ? 1 : 0) + (round.resultAt ? 1 : 0) + (round.bonus?.chests?.grid || round.bonus?.bigWheel ? 1 : 0) + (round.fairness.serverSeed ? 1 : 0);
}

// ---- fairness: recompute the stop and the multiplier slot in the browser ----------------------------------------

const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');

/**
 * The server's recipe (backend/src/services/crazy/logic.ts): HMAC-SHA256 keyed by the seed over "roundId:label:n",
 * first 32 bits, rejection-sampled. Null without Web Crypto (an insecure origin).
 */
export async function verifyRound(round: CrazyRound, wheelSize: number, spots: readonly CrazySpot[], multipliers: readonly number[]):
  Promise<{ commitOk: boolean; segment: number; top: { hit: boolean; spot: CrazySpot; multiplier: number } } | null> {
  const seed = round.fairness.serverSeed;
  const subtle = globalThis.crypto?.subtle;
  if (!seed || !subtle) return null;
  const key = await subtle.importKey('raw', encoder.encode(seed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const counters = new Map<string, number>();
  const below = async (label: string, n: number) => {
    const limit = Math.floor(2 ** 32 / n) * n;
    for (let guard = 0; guard < 64; guard++) {
      const index = counters.get(label) ?? 0;
      counters.set(label, index + 1);
      const value = new DataView(await subtle.sign('HMAC', key, encoder.encode(`${round.id}:${label}:${index}`))).getUint32(0);
      if (value < limit) return value % n;
    }
    return -1;
  };
  const segment = await below('segment', wheelSize);
  const hit = (await below('top-hit', 3)) === 0;
  const spot = spots[await below('top-spot', spots.length)]!;
  const multiplier = multipliers[await below('top-mult', multipliers.length)]!;
  const commit = hex(await subtle.digest('SHA-256', encoder.encode(seed)));
  return { commitOk: commit === round.fairness.seedCommit.toLowerCase(), segment, top: { hit, spot, multiplier } };
}
