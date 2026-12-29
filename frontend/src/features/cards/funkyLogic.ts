import type { FunkyBet, FunkyBonus, FunkyLetter, FunkyRound, FunkySpot, FunkyStakes, FunkyState, FunkyTiming, Light } from './funkyTypes';

/**
 * Funky Ember on the client: the 17 spots, their names and colours, the round's stages on the server's marks, sums,
 * and the stop and stage lights recomputed from the seed (a copy of backend/src/services/funky/logic.ts).
 */
export const LETTER_ROWS: readonly (readonly FunkyLetter[])[] = [['F', 'U', 'N', 'K'], ['B', 'E', 'A', 'T'], ['G', 'L', 'O', 'W']];
export const LETTERS: readonly FunkyLetter[] = LETTER_ROWS.flat();
export const BONUS_SPOTS: readonly FunkyBonus[] = ['bar', 'disco', 'ladder', 'vip'];
export const SPOTS: readonly FunkySpot[] = ['1', ...LETTERS, ...BONUS_SPOTS];
export const isBonus = (spot: FunkySpot): spot is FunkyBonus => (BONUS_SPOTS as readonly string[]).includes(spot);
export const isLetter = (spot: FunkySpot): spot is FunkyLetter => (LETTERS as readonly string[]).includes(spot);

export const BONUS_NAME: Record<FunkyBonus, string> = { bar: 'Quầy Lửa', disco: 'Vũ Trường', ladder: 'Leo Thang', vip: 'Vũ Trường VIP' };
export const spotName = (spot: FunkySpot) => (spot === '1' ? 'Số 1' : isBonus(spot) ? BONUS_NAME[spot] : `Chữ ${spot}`);
/** Short words on the wheel's segments. */
export const WHEEL_LABEL: Record<FunkyBonus, string> = { bar: 'QUẦY', disco: 'VŨ', ladder: 'THANG', vip: 'VIP' };
export const SPOT_COLOR: Record<FunkySpot, string> = {
  1: '#f3e7cf',
  F: '#ff6b6b', U: '#ff9f43', N: '#ffd93d', K: '#a3e635', B: '#34d399', E: '#22d3ee', A: '#60a5fa', T: '#818cf8', G: '#c084fc', L: '#f472b6', O: '#fb7185', W: '#f0abfc',
  bar: '#ff4fa3', disco: '#8b5cf6', ladder: '#14b8a6', vip: '#ffcf33',
};
/** The three glasses and ladders. */
export const COLOR_NAME = ['Xanh', 'Vàng', 'Tím'] as const;
export const COLOR_HEX = ['#4d9dff', '#ffc93d', '#b07bff'] as const;

export type FunkySnapshot = FunkyState & { clockOffset: number };
export type FunkyStage = 'betting' | 'locked' | 'lights' | 'spin' | 'stopped' | 'intro' | 'bonus' | 'result' | 'next';

export interface FunkyFrame {
  stage: FunkyStage;
  /** Server time (ms). */
  now: number;
  msToLock: number;
  /** Share of the betting time left, 1 → 0. */
  left: number;
  /** The result is final and on screen (payouts may show). */
  resultShown: boolean;
}

const at = (iso: string | null) => (iso ? Date.parse(iso) : Number.NaN);

export function funkyFrame(round: FunkyRound, clockOffset: number, clientNow = Date.now()): FunkyFrame {
  const now = clientNow + clockOffset;
  const lockAt = at(round.lockAt);
  const base = { now, msToLock: 0, left: 0, resultShown: false };
  if (now < lockAt) {
    const span = Math.max(1, lockAt - at(round.openAt));
    return { ...base, stage: 'betting', msToLock: lockAt - now, left: Math.min(1, (lockAt - now) / span) };
  }
  // A stage that needs data the screen does not have yet waits for it (the watch brings it on the mark).
  if (now < at(round.revealAt) || !round.lights) return { ...base, stage: 'locked' };
  if (now < at(round.spinAt) || !round.spin) return { ...base, stage: 'lights' };
  const resultAt = at(round.resultAt);
  if (Number.isFinite(resultAt) && now >= resultAt) return { ...base, stage: now >= at(round.endsAt) ? 'next' : 'result', resultShown: true };
  if (now < at(round.stopAt)) return { ...base, stage: 'spin' };
  if (!round.bonusAt) return { ...base, stage: 'stopped' };
  return { ...base, stage: now < at(round.bonusAt) ? 'intro' : 'bonus' };
}

/** How far the round has moved past a mark, in ms (negative before it). */
export const since = (frame: FunkyFrame, iso: string | null) => frame.now - at(iso);

/** The light on the segment the wheel stopped on (1 when there is none). */
export const landedLight = (round: FunkyRound) => (round.spin ? round.lights?.find(light => light.segment === round.spin!.segment)?.multiplier ?? 1 : 1);
/** The biggest light on any segment of a spot this spin (a letter has two segments). */
export function spotLight(spot: FunkySpot, lights: readonly Light[], wheel: readonly FunkySpot[]): number | null {
  const values = lights.filter(light => wheel[light.segment] === spot).map(light => light.multiplier);
  return values.length ? Math.max(...values) : null;
}

/** A snapshot that knows less about the same round (a poll sent before a mark) must not hide what is already shown. */
export function revealLevel(round: FunkyRound): number {
  const bonus = round.bonus;
  return (round.lights ? 1 : 0) + (round.spin ? 1 : 0) + (round.resultAt ? 1 : 0) + (bonus?.bar || bonus?.ladder || bonus?.disco ? 1 : 0) + (round.fairness.serverSeed ? 1 : 0);
}

export function addStakes(a: FunkyStakes, b: FunkyStakes): FunkyStakes {
  const sum: FunkyStakes = { ...a };
  for (const spot of SPOTS) if (b[spot]) sum[spot] = (sum[spot] ?? 0) + b[spot]!;
  return sum;
}
export const total = (stakes: FunkyStakes) => SPOTS.reduce((sum, spot) => sum + (stakes[spot] ?? 0), 0);
export function placedStakes(bets: readonly FunkyBet[]): FunkyStakes {
  return bets.filter(bet => bet.status !== 'cancelled').reduce<FunkyStakes>((sum, bet) => addStakes(sum, bet.stakes), {});
}
/** Only the spots with a stake (what the server takes). */
export const compact = (stakes: FunkyStakes): FunkyStakes => Object.fromEntries(SPOTS.filter(spot => (stakes[spot] ?? 0) > 0).map(spot => [spot, stakes[spot]!]));

const EMBER_FORMAT = new Intl.NumberFormat('vi-VN');
export const formatEmber = (value: number) => EMBER_FORMAT.format(value);
export const signedEmber = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatEmber(Math.abs(value))}`;
export const times = (value: number) => `×${EMBER_FORMAT.format(value)}`;

/** How long the ladder game has run and which balls are out, from the end of the picks. */
export function ladderProgress(t: number, timing: FunkyTiming, balls: number): number {
  if (t < timing.ladderIntro) return 0;
  return Math.min(balls, Math.floor((t - timing.ladderIntro) / timing.ladderBall) + 1);
}

// ---- fairness: recompute the stop and the stage lights in the browser --------------------------------------------

/** An operator moved this round's stop after betting closed (backend/src/services/funky/logic.ts): the seed does not give it. */
export const isSteered = (round: FunkyRound) => round.fairness.algorithm === 'funky-steered-v1';

const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
const LIGHT_COUNTS: readonly (readonly [number, number])[] = [[1, 30], [2, 35], [3, 25], [4, 10]];
const LIGHT_TABLE: readonly (readonly [number, number])[] = [[2, 30], [3, 22], [5, 18], [7, 10], [10, 8], [15, 5], [20, 3], [25, 2], [50, 2]];

/**
 * The server's recipe: HMAC-SHA256 keyed by the seed over "roundId:label:n", first 32 bits, rejection-sampled.
 * "segment" picks the stop, "lights" how many lights, then "light-segment" and "light-mult" for each. Null without
 * Web Crypto (an insecure origin).
 */
export async function verifyRound(round: FunkyRound, wheelSize: number): Promise<{ commitOk: boolean; segment: number; lights: Light[] } | null> {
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
  const weighted = async (label: string, table: readonly (readonly [number, number])[]) => {
    let roll = await below(label, table.reduce((sum, [, weight]) => sum + weight, 0));
    for (const [value, weight] of table) { if (roll < weight) return value; roll -= weight; }
    return table[table.length - 1]![0];
  };
  const segment = await below('segment', wheelSize);
  const count = await weighted('lights', LIGHT_COUNTS);
  const left = Array.from({ length: wheelSize }, (_, index) => index);
  const lights: Light[] = [];
  for (let i = 0; i < count; i++) {
    const lit = left.splice(await below('light-segment', left.length), 1)[0]!;
    lights.push({ segment: lit, multiplier: await weighted('light-mult', LIGHT_TABLE) });
  }
  const commit = hex(await subtle.digest('SHA-256', encoder.encode(seed)));
  return { commitOk: commit === round.fairness.seedCommit.toLowerCase(), segment, lights };
}
