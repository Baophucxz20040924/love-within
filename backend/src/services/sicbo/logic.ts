import { SeedStream } from '../shared/seedStream.js';

/**
 * Sicbo Ember (plan/EMBER_SICBO.md): three dice, 52 betting spots, and lightning that raises the odds of a few spots
 * each round. Everything about a round (the dice and the strikes) is drawn from its own server seed when the round
 * opens, so the round can be replayed from the seed published after it. The draws are plain random for fun: nothing
 * here is tuned towards a return.
 */
export const SICBO_ALGORITHM = 'hmac-sha256-sicbo-v1';

const FACES = [1, 2, 3, 4, 5, 6] as const;
const TOTALS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17] as const;
/** The 15 pairs of different faces as two-digit numbers: 12, 13 … 56. */
const PAIRS = FACES.flatMap(a => FACES.filter(b => b > a).map(b => a * 10 + b));

export type SicboSpot =
  | 'small' | 'big' | 'odd' | 'even' | 'anyTriple'
  | `total${number}` | `single${number}` | `double${number}` | `triple${number}` | `combo${number}`;

/** The 52 spots: Xỉu, Tài, Lẻ, Chẵn; totals 4–17; singles, doubles and triples 1–6; any triple; the 15 pairs. */
export const SICBO_SPOTS: readonly SicboSpot[] = [
  'small', 'big', 'odd', 'even',
  ...TOTALS.map(total => `total${total}` as const),
  ...FACES.map(face => `single${face}` as const),
  ...FACES.map(face => `double${face}` as const),
  ...FACES.map(face => `triple${face}` as const),
  'anyTriple',
  ...PAIRS.map(pair => `combo${pair}` as const),
];
const SPOT_SET = new Set<string>(SICBO_SPOTS);
export const isSicboSpot = (value: string): value is SicboSpot => SPOT_SET.has(value);

/** Xỉu, Tài, Lẻ and Chẵn always pay 1 to 1; every other spot can be struck. */
export const EVEN_MONEY: readonly SicboSpot[] = ['small', 'big', 'odd', 'even'];
export const STRIKABLE: readonly SicboSpot[] = SICBO_SPOTS.filter(spot => !EVEN_MONEY.includes(spot));

export type SicboStakes = Partial<Record<SicboSpot, number>>;
export type Dice = [number, number, number];

/** Odds "N to 1" before lightning (a winning stake comes back with N times itself). Singles pay by dice matched. */
const TOTAL_ODDS: Record<number, number> = { 4: 50, 5: 20, 6: 15, 7: 12, 8: 8, 9: 6, 10: 6, 11: 6, 12: 6, 13: 8, 14: 12, 15: 15, 16: 20, 17: 50 };
export const SINGLE_ODDS = [1, 2, 3] as const;
export const DOUBLE_ODDS = 8;
export const TRIPLE_ODDS = 150;
export const ANY_TRIPLE_ODDS = 30;
export const COMBO_ODDS = 5;

/** What a strike can raise a spot to: one level is drawn, the low ones more often. For show, not tuned. */
type Ladder = readonly number[];
const TOTAL_LADDERS: Record<number, Ladder> = {
  4: [100, 150, 250, 499], 17: [100, 150, 250, 499],
  5: [50, 100, 150, 249], 16: [50, 100, 150, 249],
  6: [25, 50, 87], 15: [25, 50, 87],
  7: [18, 22, 29], 14: [18, 22, 29],
  8: [12, 18, 24], 13: [12, 18, 24],
  9: [10, 20, 49], 12: [10, 20, 49],
  10: [10, 15, 24], 11: [10, 15, 24],
};
/** A struck single: two dice matched and three dice matched, raised together by the same level. */
export const SINGLE_LADDER_TWO: Ladder = [5, 10, 19];
export const SINGLE_LADDER_THREE: Ladder = [30, 60, 87];
const DOUBLE_LADDER: Ladder = [15, 25, 50, 87];
const TRIPLE_LADDER: Ladder = [250, 500, 999, 1999];
const ANY_TRIPLE_LADDER: Ladder = [50, 87];
const COMBO_LADDER: Ladder = [8, 12, 24];
const LEVEL_WEIGHTS: Record<number, readonly number[]> = { 2: [75, 25], 3: [60, 30, 10], 4: [50, 30, 15, 5] };
/** How many spots lightning strikes each round (count, weight). */
const STRIKE_COUNTS: readonly [number, number][] = [[2, 30], [3, 35], [4, 25], [5, 10]];

const faceOf = (spot: string, prefix: string) => Number(spot.slice(prefix.length));

export function ladderOf(spot: SicboSpot): Ladder {
  if (spot.startsWith('total')) return TOTAL_LADDERS[faceOf(spot, 'total')]!;
  if (spot.startsWith('single')) return SINGLE_LADDER_TWO;
  if (spot.startsWith('double')) return DOUBLE_LADDER;
  if (spot.startsWith('triple')) return TRIPLE_LADDER;
  if (spot === 'anyTriple') return ANY_TRIPLE_LADDER;
  if (spot.startsWith('combo')) return COMBO_LADDER;
  return [];
}

/** One struck spot: its new odds (for a single, `odds` with two dice matched and `odds3` with three). */
export interface Strike { spot: SicboSpot; level: number; odds: number; odds3?: number }

export interface SicboScript { dice: Dice; strikes: Strike[] }

/** Test runs only: the dice to roll, and a spot lightning must strike at its top level. */
export interface SicboForce { dice?: Dice; strike?: SicboSpot }

function strikeAt(spot: SicboSpot, level: number): Strike {
  const ladder = ladderOf(spot);
  const strike: Strike = { spot, level, odds: ladder[level]! };
  if (spot.startsWith('single')) strike.odds3 = SINGLE_LADDER_THREE[level]!;
  return strike;
}

/** The whole round from its seed: labels "die", "bolts", "bolt-spot" and "bolt-level" are the published recipe. */
export function buildScript(serverSeed: string, roundId: string, force?: SicboForce): SicboScript {
  const stream = new SeedStream(serverSeed, roundId);
  const rolled = [0, 0, 0].map(() => stream.below('die', 6) + 1) as Dice;
  const count = stream.weighted('bolts', STRIKE_COUNTS);
  const left = [...STRIKABLE];
  const strikes: Strike[] = [];
  for (let i = 0; i < count; i++) {
    const spot = left.splice(stream.below('bolt-spot', left.length), 1)[0]!;
    const weights = LEVEL_WEIGHTS[ladderOf(spot).length]!;
    const level = stream.weighted('bolt-level', weights.map((weight, index) => [index, weight] as const));
    strikes.push(strikeAt(spot, level));
  }
  if (force?.strike && !EVEN_MONEY.includes(force.strike)) {
    const top = strikeAt(force.strike, ladderOf(force.strike).length - 1);
    const index = strikes.findIndex(strike => strike.spot === force.strike);
    strikes[index >= 0 ? index : 0] = top;
  }
  return { dice: force?.dice ?? rolled, strikes };
}

export const diceTotal = (dice: Dice) => dice[0] + dice[1] + dice[2];
export const isTriple = (dice: Dice) => dice[0] === dice[1] && dice[1] === dice[2];
const matches = (dice: Dice, face: number) => dice.filter(value => value === face).length;

/** The odds a spot pays this round ("N to 1"), or 0 when it lost. Lightning raises a struck spot's odds. */
export function winOdds(spot: SicboSpot, dice: Dice, strikes: readonly Strike[]): number {
  const total = diceTotal(dice);
  const triple = isTriple(dice);
  const strike = strikes.find(item => item.spot === spot);
  if (spot === 'small') return !triple && total <= 10 ? 1 : 0;
  if (spot === 'big') return !triple && total >= 11 ? 1 : 0;
  if (spot === 'odd') return !triple && total % 2 === 1 ? 1 : 0;
  if (spot === 'even') return !triple && total % 2 === 0 ? 1 : 0;
  if (spot === 'anyTriple') return triple ? strike?.odds ?? ANY_TRIPLE_ODDS : 0;
  if (spot.startsWith('total')) return total === faceOf(spot, 'total') ? strike?.odds ?? TOTAL_ODDS[total] ?? 0 : 0;
  if (spot.startsWith('single')) {
    const hits = matches(dice, faceOf(spot, 'single'));
    if (hits === 0) return 0;
    if (hits === 1) return SINGLE_ODDS[0];
    if (hits === 2) return strike?.odds ?? SINGLE_ODDS[1];
    return strike?.odds3 ?? SINGLE_ODDS[2];
  }
  if (spot.startsWith('double')) return matches(dice, faceOf(spot, 'double')) >= 2 ? strike?.odds ?? DOUBLE_ODDS : 0;
  if (spot.startsWith('triple')) return matches(dice, faceOf(spot, 'triple')) === 3 ? strike?.odds ?? TRIPLE_ODDS : 0;
  if (spot.startsWith('combo')) {
    const pair = spot.slice('combo'.length);
    return dice.includes(Number(pair[0])) && dice.includes(Number(pair[1])) ? strike?.odds ?? COMBO_ODDS : 0;
  }
  return 0;
}

/** The base odds table, for the board: a spot's odds before lightning (a single shows its one-die odds). */
export function baseOdds(spot: SicboSpot): number {
  if (EVEN_MONEY.includes(spot)) return 1;
  if (spot === 'anyTriple') return ANY_TRIPLE_ODDS;
  if (spot.startsWith('total')) return TOTAL_ODDS[faceOf(spot, 'total')]!;
  if (spot.startsWith('single')) return SINGLE_ODDS[0];
  if (spot.startsWith('double')) return DOUBLE_ODDS;
  if (spot.startsWith('triple')) return TRIPLE_ODDS;
  return COMBO_ODDS;
}

/** What a slip pays back, stakes included. No cap. */
export function payoutFor(stakes: SicboStakes, script: SicboScript): number {
  let total = 0;
  for (const spot of SICBO_SPOTS) {
    const stake = stakes[spot] ?? 0;
    if (stake <= 0) continue;
    const odds = winOdds(spot, script.dice, script.strikes);
    if (odds > 0) total += stake * (odds + 1);
  }
  return total;
}

export const stakeTotal = (stakes: SicboStakes) => SICBO_SPOTS.reduce((sum, spot) => sum + (stakes[spot] ?? 0), 0);

/** How long each part runs (ms); the client plays its animation on the same marks. */
export const TIMING = {
  /** Betting closes; a moment later lightning strikes. */
  lockDelay: 500,
  lightning: 3_000,
  /** The bowl comes down over the plate and the dice are shaken under it. */
  shake: 4_000,
  /** After the bowl opens by itself, the result stays on screen this long before the next round opens. */
  show: 5_000,
} as const;

/**
 * `landAt`: the shaking stops with the dice under the bowl; from here each player may lift it themselves. `resultAt`:
 * the bowl opens by itself for anyone who has not (`peekMs` after `landAt`).
 */
export interface SicboTimeline { revealAt: number; rollAt: number; landAt: number; resultAt: number; endsAt: number }

/** Every round has the same length, so its marks give nothing away and can be shown from the start. */
export function timeline(lockAt: number, peekMs: number): SicboTimeline {
  const revealAt = lockAt + TIMING.lockDelay;
  const rollAt = revealAt + TIMING.lightning;
  const landAt = rollAt + TIMING.shake;
  const resultAt = landAt + peekMs;
  return { revealAt, rollAt, landAt, resultAt, endsAt: resultAt + TIMING.show };
}

/** Parses SICBO_TEST_FORCE items: "1-1-1", "triple1", or both "1-1-1/triple1". */
export function parseForce(item: string): SicboForce | null {
  const force: SicboForce = {};
  for (const part of item.split('/').map(value => value.trim()).filter(Boolean)) {
    if (/^[1-6]-[1-6]-[1-6]$/.test(part)) force.dice = part.split('-').map(Number) as Dice;
    else if (isSicboSpot(part)) force.strike = part;
    else return null;
  }
  return force.dice || force.strike ? force : null;
}
