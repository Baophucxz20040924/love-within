import type { Dice, SicboBet, SicboRound, SicboSpot, SicboStakes, SicboState, Strike } from './sicboTypes';

/**
 * Sicbo Ember on the client: the 52 spots and their names, the rules (a copy of backend/src/services/sicbo/logic.ts,
 * to light the winning spots and recompute a round from its seed), the round's stages on the server's marks, sums.
 */
const FACES = [1, 2, 3, 4, 5, 6] as const;
export const TOTALS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17] as const;
export const PAIRS = FACES.flatMap(a => FACES.filter(b => b > a).map(b => [a, b] as const));

export const EVEN_MONEY: readonly SicboSpot[] = ['small', 'big', 'odd', 'even'];
export const SPOTS: readonly SicboSpot[] = [
  ...EVEN_MONEY,
  ...TOTALS.map(total => `total${total}`),
  ...FACES.map(face => `single${face}`),
  ...FACES.map(face => `double${face}`),
  ...FACES.map(face => `triple${face}`),
  'anyTriple',
  ...PAIRS.map(([a, b]) => `combo${a}${b}`),
];
export const STRIKABLE: readonly SicboSpot[] = SPOTS.filter(spot => !EVEN_MONEY.includes(spot));

const TOTAL_ODDS: Record<number, number> = { 4: 50, 5: 20, 6: 15, 7: 12, 8: 8, 9: 6, 10: 6, 11: 6, 12: 6, 13: 8, 14: 12, 15: 15, 16: 20, 17: 50 };
const TOTAL_LADDERS: Record<number, readonly number[]> = {
  4: [100, 150, 250, 499], 17: [100, 150, 250, 499], 5: [50, 100, 150, 249], 16: [50, 100, 150, 249], 6: [25, 50, 87], 15: [25, 50, 87],
  7: [18, 22, 29], 14: [18, 22, 29], 8: [12, 18, 24], 13: [12, 18, 24], 9: [10, 20, 49], 12: [10, 20, 49], 10: [10, 15, 24], 11: [10, 15, 24],
};
export const SINGLE_LADDER_TWO = [5, 10, 19] as const;
export const SINGLE_LADDER_THREE = [30, 60, 87] as const;
const LEVEL_WEIGHTS: Record<number, readonly number[]> = { 2: [75, 25], 3: [60, 30, 10], 4: [50, 30, 15, 5] };
const STRIKE_COUNTS: readonly [number, number][] = [[2, 30], [3, 35], [4, 25], [5, 10]];

const faceOf = (spot: SicboSpot, prefix: string) => Number(spot.slice(prefix.length));
export const kindOf = (spot: SicboSpot) => (EVEN_MONEY.includes(spot) ? 'basic' : spot === 'anyTriple' ? 'anyTriple' : spot.replace(/\d+$/, '')) as
  'basic' | 'anyTriple' | 'total' | 'single' | 'double' | 'triple' | 'combo';

export function ladderOf(spot: SicboSpot): readonly number[] {
  switch (kindOf(spot)) {
    case 'total': return TOTAL_LADDERS[faceOf(spot, 'total')] ?? [];
    case 'single': return SINGLE_LADDER_TWO;
    case 'double': return [15, 25, 50, 87];
    case 'triple': return [250, 500, 999, 1999];
    case 'anyTriple': return [50, 87];
    case 'combo': return [8, 12, 24];
    default: return [];
  }
}

/** Odds before lightning (a single: with one die matched). */
export function baseOdds(spot: SicboSpot): number {
  switch (kindOf(spot)) {
    case 'total': return TOTAL_ODDS[faceOf(spot, 'total')] ?? 0;
    case 'double': return 8;
    case 'triple': return 150;
    case 'anyTriple': return 30;
    case 'combo': return 5;
    default: return 1;
  }
}

export const SPOT_NAME: Record<string, string> = { small: 'Xỉu', big: 'Tài', odd: 'Lẻ', even: 'Chẵn', anyTriple: 'Bộ ba bất kỳ' };
export function spotName(spot: SicboSpot): string {
  if (SPOT_NAME[spot]) return SPOT_NAME[spot]!;
  const digits = spot.replace(/^\D+/, '');
  switch (kindOf(spot)) {
    case 'total': return `Tổng ${digits}`;
    case 'single': return `Số ${digits}`;
    case 'double': return `Đôi ${digits}`;
    case 'triple': return `Bộ ba ${digits}`;
    case 'combo': return `Cặp ${digits[0]}-${digits[1]}`;
    default: return spot;
  }
}
/** The faces a spot shows on the board (dice glyphs), if any. */
export function spotFaces(spot: SicboSpot): number[] {
  const digits = spot.replace(/^\D+/, '');
  switch (kindOf(spot)) {
    case 'single': return [Number(digits)];
    case 'double': return [Number(digits), Number(digits)];
    case 'triple': return [Number(digits), Number(digits), Number(digits)];
    case 'combo': return [Number(digits[0]), Number(digits[1])];
    default: return [];
  }
}

export const diceTotal = (dice: Dice) => dice[0] + dice[1] + dice[2];
export const isTriple = (dice: Dice) => dice[0] === dice[1] && dice[1] === dice[2];
const matches = (dice: Dice, face: number) => dice.filter(value => value === face).length;

/** The odds a spot pays this round ("N to 1"), or 0 when it lost. */
export function winOdds(spot: SicboSpot, dice: Dice, strikes: readonly Strike[] = []): number {
  const total = diceTotal(dice);
  const triple = isTriple(dice);
  const strike = strikes.find(item => item.spot === spot);
  switch (kindOf(spot)) {
    case 'basic':
      if (triple) return 0;
      if (spot === 'small') return total <= 10 ? 1 : 0;
      if (spot === 'big') return total >= 11 ? 1 : 0;
      return (spot === 'odd') === (total % 2 === 1) ? 1 : 0;
    case 'anyTriple': return triple ? strike?.odds ?? 30 : 0;
    case 'total': return total === faceOf(spot, 'total') ? strike?.odds ?? TOTAL_ODDS[total] ?? 0 : 0;
    case 'single': {
      const hits = matches(dice, faceOf(spot, 'single'));
      if (hits === 0) return 0;
      if (hits === 1) return 1;
      return hits === 2 ? strike?.odds ?? 2 : strike?.odds3 ?? 3;
    }
    case 'double': return matches(dice, faceOf(spot, 'double')) >= 2 ? strike?.odds ?? 8 : 0;
    case 'triple': return matches(dice, faceOf(spot, 'triple')) === 3 ? strike?.odds ?? 150 : 0;
    case 'combo': {
      const digits = spot.slice('combo'.length);
      return dice.includes(Number(digits[0])) && dice.includes(Number(digits[1])) ? strike?.odds ?? 5 : 0;
    }
  }
}

/** What a set of stakes pays back on these dice, stakes included. */
export function payoutFor(stakes: SicboStakes, dice: Dice, strikes: readonly Strike[]): number {
  let sum = 0;
  for (const spot of SPOTS) {
    const stake = stakes[spot] ?? 0;
    const odds = stake > 0 ? winOdds(spot, dice, strikes) : 0;
    if (odds > 0) sum += stake * (odds + 1);
  }
  return sum;
}

export function addStakes(a: SicboStakes, b: SicboStakes): SicboStakes {
  const sum: SicboStakes = { ...a };
  for (const spot of SPOTS) if (b[spot]) sum[spot] = (sum[spot] ?? 0) + b[spot]!;
  return sum;
}
export const total = (stakes: SicboStakes) => SPOTS.reduce((sum, spot) => sum + (stakes[spot] ?? 0), 0);
export function placedStakes(bets: readonly SicboBet[]): SicboStakes {
  return bets.filter(bet => bet.status !== 'cancelled').reduce<SicboStakes>((sum, bet) => addStakes(sum, bet.stakes), {});
}
/** Only the spots with a stake (what the server takes). */
export const compact = (stakes: SicboStakes): SicboStakes => Object.fromEntries(SPOTS.filter(spot => (stakes[spot] ?? 0) > 0).map(spot => [spot, stakes[spot]!]));

const EMBER_FORMAT = new Intl.NumberFormat('vi-VN');
export const formatEmber = (value: number) => EMBER_FORMAT.format(value);
export const signedEmber = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatEmber(Math.abs(value))}`;
/** Tài / Xỉu / Bão (a triple) for a result. */
export const verdict = (dice: Dice) => (isTriple(dice) ? 'Bão' : diceTotal(dice) >= 11 ? 'Tài' : 'Xỉu');

export type SicboSnapshot = SicboState & { clockOffset: number };
export type SicboStage = 'betting' | 'locked' | 'lightning' | 'rolling' | 'covered' | 'result' | 'next';

export interface SicboFrame {
  stage: SicboStage;
  /** Server time (ms). */
  now: number;
  msToLock: number;
  /** Under the bowl: time before it opens by itself. */
  msToOpen: number;
  /** Share of the betting time (or, under the bowl, of the time to lift it) left, 1 → 0. */
  left: number;
  /** The bowl has opened by itself (the player may have lifted it sooner: the page knows that). */
  resultShown: boolean;
}

const at = (iso: string) => Date.parse(iso);

export function sicboFrame(round: SicboRound, clockOffset: number, clientNow = Date.now()): SicboFrame {
  const now = clientNow + clockOffset;
  const base = { now, msToLock: 0, msToOpen: 0, left: 0, resultShown: false };
  const lockAt = at(round.lockAt);
  if (now < lockAt) {
    const span = Math.max(1, lockAt - at(round.openAt));
    return { ...base, stage: 'betting', msToLock: lockAt - now, left: Math.min(1, (lockAt - now) / span) };
  }
  // A stage that needs data the screen does not have yet waits for it (the watch brings it on the mark).
  if (now < at(round.revealAt) || !round.strikes) return { ...base, stage: 'locked' };
  if (now < at(round.rollAt)) return { ...base, stage: 'lightning' };
  if (now < at(round.landAt) || !round.dice) return { ...base, stage: 'rolling' };
  const resultAt = at(round.resultAt);
  if (now < resultAt) {
    const span = Math.max(1, resultAt - at(round.landAt));
    return { ...base, stage: 'covered', msToOpen: resultAt - now, left: Math.min(1, (resultAt - now) / span) };
  }
  return { ...base, stage: now < at(round.endsAt) ? 'result' : 'next', resultShown: true };
}

/** How far the round has moved past a mark, in ms (negative before it). */
export const since = (frame: SicboFrame, iso: string) => frame.now - at(iso);

/** A snapshot that knows less about the same round (a poll sent before a mark) must not hide what is already shown. */
export function revealLevel(round: SicboRound): number {
  return (round.strikes ? 1 : 0) + (round.dice ? 1 : 0) + (round.fairness.serverSeed ? 1 : 0);
}

// ---- fairness: recompute the dice and the lightning in the browser -------------------------------------------------

const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');

/**
 * The server's recipe (backend/src/services/sicbo/logic.ts): HMAC-SHA256 keyed by the seed over "roundId:label:n",
 * first 32 bits, rejection-sampled; labels "die" ×3, "bolts", then "bolt-spot" and "bolt-level" per strike. Null
 * without Web Crypto (an insecure origin).
 */
export async function verifyRound(round: SicboRound): Promise<{ commitOk: boolean; dice: Dice; strikes: Strike[] } | null> {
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
  const weighted = async <T,>(label: string, table: readonly (readonly [T, number])[]): Promise<T> => {
    let roll = await below(label, table.reduce((sum, [, weight]) => sum + weight, 0));
    for (const [value, weight] of table) {
      if (roll < weight) return value;
      roll -= weight;
    }
    return table[table.length - 1]![0];
  };
  const dice = [await below('die', 6) + 1, await below('die', 6) + 1, await below('die', 6) + 1] as Dice;
  const count = await weighted('bolts', STRIKE_COUNTS);
  const left = [...STRIKABLE];
  const strikes: Strike[] = [];
  for (let i = 0; i < count; i++) {
    const spot = left.splice(await below('bolt-spot', left.length), 1)[0]!;
    const ladder = ladderOf(spot);
    const level = await weighted('bolt-level', LEVEL_WEIGHTS[ladder.length]!.map((weight, index) => [index, weight] as const));
    const strike: Strike = { spot, level, odds: ladder[level]! };
    if (kindOf(spot) === 'single') strike.odds3 = SINGLE_LADDER_THREE[level];
    strikes.push(strike);
  }
  const commit = hex(await subtle.digest('SHA-256', encoder.encode(seed)));
  return { commitOk: commit === round.fairness.seedCommit.toLowerCase(), dice, strikes };
}

export const sameStrikes = (a: readonly Strike[], b: readonly Strike[]) =>
  a.length === b.length && a.every((strike, index) => strike.spot === b[index]!.spot && strike.odds === b[index]!.odds && strike.odds3 === b[index]!.odds3);

/** The strikes in the help dialog: each kind of spot and how high lightning can raise it. */
export const LADDER_ROWS: { name: string; base: string; ladder: string }[] = [
  { name: 'Tổng 4, 17', base: '50', ladder: TOTAL_LADDERS[4]!.join(' · ') },
  { name: 'Tổng 5, 16', base: '20', ladder: TOTAL_LADDERS[5]!.join(' · ') },
  { name: 'Tổng 6, 15', base: '15', ladder: TOTAL_LADDERS[6]!.join(' · ') },
  { name: 'Tổng 7, 14', base: '12', ladder: TOTAL_LADDERS[7]!.join(' · ') },
  { name: 'Tổng 8, 13', base: '8', ladder: TOTAL_LADDERS[8]!.join(' · ') },
  { name: 'Tổng 9, 12', base: '6', ladder: TOTAL_LADDERS[9]!.join(' · ') },
  { name: 'Tổng 10, 11', base: '6', ladder: TOTAL_LADDERS[10]!.join(' · ') },
  { name: 'Số đơn (2 / 3 viên)', base: '2 / 3', ladder: SINGLE_LADDER_TWO.map((two, index) => `${two}/${SINGLE_LADDER_THREE[index]}`).join(' · ') },
  { name: 'Đôi', base: '8', ladder: '15 · 25 · 50 · 87' },
  { name: 'Bộ ba', base: '150', ladder: '250 · 500 · 999 · 1999' },
  { name: 'Bộ ba bất kỳ', base: '30', ladder: '50 · 87' },
  { name: 'Cặp', base: '5', ladder: '8 · 12 · 24' },
];
