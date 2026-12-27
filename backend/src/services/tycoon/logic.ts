import { SeedStream } from '../shared/seedStream.js';

/**
 * Tỷ Phú Ember (plan/EMBER_TYCOON.md): a 54-segment wheel of 1, 2, 5, 10, Cơ Hội and two board games (2 Lượt,
 * 4 Lượt). Cơ Hội draws a card: a cash prize on the round's total stake, or a multiplier and one more spin. The board
 * games walk a flame token round a 40-square board on two dice, collecting each square's prize. Everything about a
 * round is drawn from its own server seed when the round opens, so the whole round can be replayed from the seed
 * published after it. The draws are plain random for fun: nothing here is tuned towards a return.
 */
export const TYCOON_ALGORITHM = 'hmac-sha256-tycoon-v1';

export type TycoonNumber = '1' | '2' | '5' | '10';
export type TycoonBonus = 'roll2' | 'roll4';
export type TycoonSpot = TycoonNumber | TycoonBonus;
export type TycoonSegment = TycoonSpot | 'chance';
export const NUMBERS: readonly TycoonNumber[] = ['1', '2', '5', '10'];
export const BONUSES: readonly TycoonBonus[] = ['roll2', 'roll4'];
/** The six betting spots, in the board's order (Cơ Hội takes no bets). */
export const TYCOON_SPOTS: readonly TycoonSpot[] = [...NUMBERS, ...BONUSES];
export type TycoonStakes = Partial<Record<TycoonSpot, number>>;
export const isTycoonSpot = (value: string): value is TycoonSpot => (TYCOON_SPOTS as readonly string[]).includes(value);
export const isNumber = (value: string): value is TycoonNumber => (NUMBERS as readonly string[]).includes(value);
export const isBonus = (value: string): value is TycoonBonus => (BONUSES as readonly string[]).includes(value);
/** A number N pays N to 1. */
export const NUMBER_PAYS: Record<TycoonNumber, number> = { 1: 1, 2: 2, 5: 5, 10: 10 };

/**
 * The wheel clockwise from the top: 4 Lượt at the top, then every ninth segment 2 Lượt, Cơ Hội, 2 Lượt, Cơ Hội,
 * 2 Lượt, with eight numbers between each two (1 ×22, 2 ×15, 5 ×7, 10 ×4).
 */
export const WHEEL: readonly TycoonSegment[] = [
  'roll4', '1', '2', '1', '5', '1', '2', '1', '10',
  'roll2', '1', '2', '1', '5', '1', '2', '1', '2',
  'chance', '1', '2', '5', '1', '10', '1', '2', '1',
  'roll2', '2', '1', '5', '1', '2', '1', '2', '1',
  'chance', '1', '2', '1', '10', '2', '5', '2', '1',
  'roll2', '2', '1', '5', '1', '2', '10', '5', '1',
];

// ---- Cơ Hội ----------------------------------------------------------------------------------------------------------

export type ChanceCard = { kind: 'cash'; value: number } | { kind: 'multiplier'; value: number };
/** A cash prize is the round's total stake times 1–4 (the whole return); a multiplier ×2/×5/×10 means one more spin. */
const CHANCE_TABLE: readonly (readonly [string, number])[] = [['cash:1', 10], ['cash:2', 15], ['cash:3', 12], ['cash:4', 8], ['multiplier:2', 30], ['multiplier:5', 18], ['multiplier:10', 7]];
/** The respin stopped on Cơ Hội again: a cash card, times the multiplier. */
const CASH_TABLE: readonly (readonly [number, number])[] = [[1, 10], [2, 15], [3, 12], [4, 8]];
export const CASH_VALUES = CASH_TABLE.map(([value]) => value);
export const MULTIPLIER_VALUES = [2, 5, 10];
const card = (entry: string): ChanceCard => {
  const [kind, value] = entry.split(':');
  return { kind: kind as ChanceCard['kind'], value: Number(value) };
};

// ---- the board -------------------------------------------------------------------------------------------------------

export type SquareKind = 'go' | 'prop' | 'chest' | 'chance' | 'tax' | 'station' | 'utility' | 'jail' | 'parking' | 'gotojail';
export interface BoardSquare { kind: SquareKind; group?: number }
const P = (group: number): BoardSquare => ({ kind: 'prop', group });
const K = (kind: SquareKind): BoardSquare => ({ kind });
/** 40 squares clockwise from Xuất Phát: 22 places in 8 groups, 4 stations, 2 utilities, 3 Cơ Hội, 3 Khí Vận, 2 taxes, 4 corners. */
export const BOARD: readonly BoardSquare[] = [
  K('go'), P(0), K('chest'), P(0), K('tax'), K('station'), P(1), K('chance'), P(1), P(1),
  K('jail'), P(2), K('utility'), P(2), P(2), K('station'), P(3), K('chest'), P(3), P(3),
  K('parking'), P(4), K('chance'), P(4), P(4), K('station'), P(5), P(5), K('utility'), P(5),
  K('gotojail'), P(6), P(6), K('chest'), P(6), K('station'), K('chance'), P(7), K('tax'), P(7),
];
export const JAIL = 10;
export const GO_TO_JAIL = 30;
/** A place's prize by its group and buildings: no house, 1–4 houses, a hotel. */
export const GROUP_PRIZES: readonly (readonly number[])[] = [
  [2, 3, 4, 6, 10, 15], [2, 4, 6, 8, 12, 20], [3, 5, 8, 12, 16, 25], [4, 6, 10, 15, 22, 30],
  [5, 8, 12, 18, 25, 40], [8, 12, 18, 25, 40, 60], [10, 15, 25, 40, 60, 80], [15, 25, 40, 60, 100, 150],
];
export const HOTEL = 5;
const HOUSES_TABLE: readonly (readonly [number, number])[] = [[0, 30], [1, 25], [2, 18], [3, 12], [4, 9], [5, 6]];
export const STATION_PRIZE = 5;
export const UTILITY_PRIZE = 4;
const PARKING_TABLE: readonly (readonly [number, number])[] = [[10, 30], [15, 30], [20, 20], [25, 12], [50, 8]];
/** Cơ Hội and Khí Vận squares draw their prize when the token stops there. */
const CARD_SQUARE_TABLE: readonly (readonly [number, number])[] = [[3, 40], [5, 30], [10, 20], [15, 10]];
export const CARD_SQUARE_VALUES = CARD_SQUARE_TABLE.map(([value]) => value);
/** Rolls a board game starts with, and the most it can reach with doubles. */
export const ROLLS: Record<TycoonBonus, { base: number; max: number }> = { roll2: { base: 2, max: 6 }, roll4: { base: 4, max: 10 } };

/** One roll of the two dice and the token's move. */
export interface BoardRoll {
  dice: [number, number];
  from: number;
  /** Where the token ends (after Vào Tù: in Tạm Giam). */
  to: number;
  /** Squares walked (0 when the roll did not free it from jail). */
  steps: number;
  /** Times the walk passed or stopped on Xuất Phát; each doubles every prize from then on. */
  passedGo: number;
  /** In jail before the roll: "out" a double freed it (no extra roll), "stay" it stays. */
  jail: 'out' | 'stay' | null;
  /** Stopped on Vào Tù and went to jail. */
  jailed: boolean;
  /** A double that gives one more roll. */
  extra: boolean;
  /** What this roll collected (with the Xuất Phát doubling); for a Cơ Hội / Khí Vận square, `card` is its drawn value. */
  prize: number;
  card: number | null;
  /** The Xuất Phát doubling in force after the roll. */
  factor: number;
}

export interface BoardScript {
  kind: TycoonBonus;
  /** Per square: 0–4 houses or 5 (a hotel) on a place, -1 elsewhere. */
  houses: number[];
  /** Per square: its prize at the start (0 where there is none; Cơ Hội and Khí Vận draw theirs on landing). */
  prizes: number[];
  rolls: BoardRoll[];
  /** What the rolls collected, at least 1 so a board game always pays; the Cơ Hội multiplier comes on top. */
  total: number;
}

// ---- the round ---------------------------------------------------------------------------------------------------------

export interface TycoonSpin { segment: number; offset: number; outcome: TycoonSegment }

export interface TycoonScript {
  /** One spin, or two when Cơ Hội drew a multiplier. */
  spins: TycoonSpin[];
  /** A card for each stop on Cơ Hội. */
  cards: ChanceCard[];
  /** The multiplier card's value (1 without one); it applies to the second spin's result. */
  multiplier: number;
  /** The last spin's stop. */
  outcome: TycoonSegment;
  /** The round ends on a cash card: its value (the multiplier comes on top). */
  cash: number | null;
  board?: BoardScript;
}

/** Test runs only: the first stop, a Cơ Hội card, and the respin's stop ("number": any number). */
export interface TycoonForce { outcome: TycoonSegment | 'number'; card?: ChanceCard; respin?: TycoonSegment | 'number' }

function board(stream: SeedStream, kind: TycoonBonus): BoardScript {
  const houses = BOARD.map(square => (square.kind === 'prop' ? stream.weighted('board-houses', HOUSES_TABLE) : -1));
  const parking = stream.weighted('board-parking', PARKING_TABLE);
  const prizes = BOARD.map((square, index) => (square.kind === 'prop' ? GROUP_PRIZES[square.group!]![houses[index]!]!
    : square.kind === 'station' ? STATION_PRIZE : square.kind === 'utility' ? UTILITY_PRIZE : square.kind === 'parking' ? parking : 0));
  const { base, max } = ROLLS[kind];
  const rolls: BoardRoll[] = [];
  let at = 0;
  let factor = 1;
  let sum = 0;
  let left = base;
  let inJail = false;
  while (left > 0 && rolls.length < max) {
    left -= 1;
    const dice: [number, number] = [1 + stream.below('board-die', 6), 1 + stream.below('board-die', 6)];
    const double = dice[0] === dice[1];
    const from = at;
    if (inJail && !double) {
      rolls.push({ dice, from, to: at, steps: 0, passedGo: 0, jail: 'stay', jailed: false, extra: false, prize: 0, card: null, factor });
      continue;
    }
    const jail = inJail ? 'out' : null;
    inJail = false;
    // A double gives one more roll, except the one that frees the token from jail, and never past the most rolls.
    const extra = double && jail === null && rolls.length + 1 + left < max;
    if (extra) left += 1;
    const steps = dice[0] + dice[1];
    let passedGo = 0;
    for (let step = 0; step < steps; step++) {
      at = (at + 1) % BOARD.length;
      if (at === 0) { passedGo += 1; factor *= 2; }
    }
    const square = BOARD[at]!;
    let prize = 0;
    let drawn: number | null = null;
    let jailed = false;
    if (square.kind === 'gotojail') { jailed = true; at = JAIL; inJail = true; }
    else if (square.kind === 'chance' || square.kind === 'chest') { drawn = stream.weighted('board-card', CARD_SQUARE_TABLE); prize = drawn * factor; }
    else prize = prizes[at]! * factor;
    sum += prize;
    rolls.push({ dice, from, to: at, steps, passedGo, jail, jailed, extra, prize, card: drawn, factor });
  }
  return { kind, houses, prizes, rolls, total: Math.max(1, sum) };
}

const matches = (segment: TycoonSegment, want: TycoonSegment | 'number') => (want === 'number' ? isNumber(segment) : segment === want);

/** The whole round from its seed. Labels are the published recipe; each keeps its own count. */
export function buildScript(serverSeed: string, roundId: string, force?: TycoonForce): TycoonScript {
  const stream = new SeedStream(serverSeed, roundId);
  const spin = (label: string, want?: TycoonSegment | 'number'): TycoonSpin => {
    const candidates = want ? WHEEL.map((segment, index) => (matches(segment, want) ? index : -1)).filter(index => index >= 0) : null;
    const segment = candidates?.length ? candidates[stream.below(label, candidates.length)]! : stream.below(label, WHEEL.length);
    const offset = 0.15 + stream.below(`${label}-offset`, 1000) * 0.0007;
    return { segment, offset: Math.round(offset * 1000) / 1000, outcome: WHEEL[segment]! };
  };
  const spins = [spin('segment', force?.outcome)];
  const cards: ChanceCard[] = [];
  let multiplier = 1;
  let cash: number | null = null;
  if (spins[0]!.outcome === 'chance') {
    const drawn = force?.card ?? card(stream.weighted('chance-card', CHANCE_TABLE));
    cards.push(drawn);
    if (drawn.kind === 'cash') cash = drawn.value;
    else {
      multiplier = drawn.value;
      const again = spin('respin', force?.respin);
      spins.push(again);
      if (again.outcome === 'chance') {
        const value = stream.weighted('chance-cash', CASH_TABLE);
        cards.push({ kind: 'cash', value });
        cash = value;
      }
    }
  }
  const outcome = spins[spins.length - 1]!.outcome;
  const script: TycoonScript = { spins, cards, multiplier, outcome, cash };
  if (isBonus(outcome)) script.board = board(stream, outcome);
  return script;
}

/** What one Ember on `spot` wins on top of being returned (0 when it lost; a cash card pays the whole stake instead). */
export function winMultiple(script: TycoonScript, spot: TycoonSpot): number {
  if (script.cash !== null || spot !== script.outcome) return 0;
  if (isNumber(spot)) return NUMBER_PAYS[spot] * script.multiplier;
  return script.board!.total * script.multiplier;
}

/** What a slip pays back. A cash card: its total stake × the card × the multiplier. Otherwise stakes on the winner come back with their win. No cap. */
export function payoutFor(stakes: TycoonStakes, script: TycoonScript): number {
  if (script.cash !== null) return stakeTotal(stakes) * script.cash * script.multiplier;
  let total = 0;
  for (const spot of TYCOON_SPOTS) {
    const stake = stakes[spot] ?? 0;
    const multiple = stake > 0 ? winMultiple(script, spot) : 0;
    if (multiple > 0) total += stake * (multiple + 1);
  }
  return total;
}

export const stakeTotal = (stakes: TycoonStakes) => TYCOON_SPOTS.reduce((sum, spot) => sum + (stakes[spot] ?? 0), 0);

/** How long each part runs (ms); the client plays its animation on the same marks. */
export const TIMING = {
  /** Betting closes, then the wheel starts. */
  spinDelay: 600,
  spin: 6_000,
  /** A number: the result right after the wheel stops. */
  numberResult: 800,
  /** Cơ Hội: the card flies out, then turns over. */
  chanceIntro: 1_200,
  chanceReveal: 2_600,
  respinDelay: 1_000,
  /** A board game: the banner, then the houses and hotels go up. */
  bonusIntro: 3_000,
  build: 2_500,
  /** Each roll: the dice tumble, the token hops square by square, the prize pops up (and maybe a trip to jail). */
  roll: 1_600,
  step: 230,
  land: 1_000,
  jail: 900,
  bonusOutro: 2_000,
  /** The result stays on screen this long before the next round opens. */
  show: 5_000,
} as const;

/** How long one roll plays. */
export const rollMs = (roll: BoardRoll) => TIMING.roll + roll.steps * TIMING.step + TIMING.land + (roll.jailed ? TIMING.jail : 0);
export const boardMs = (script: BoardScript) => TIMING.build + script.rolls.reduce((sum, roll) => sum + rollMs(roll), 0) + TIMING.bonusOutro;

export interface TycoonTimeline {
  spinAt: number; stopAt: number; chanceAt: number | null; respinAt: number | null; restopAt: number | null; chance2At: number | null;
  bonusAt: number | null; resultAt: number; endsAt: number;
}

export function timeline(script: TycoonScript, lockAt: number): TycoonTimeline {
  const spinAt = lockAt + TIMING.spinDelay;
  const stopAt = spinAt + TIMING.spin;
  const marks: TycoonTimeline = { spinAt, stopAt, chanceAt: null, respinAt: null, restopAt: null, chance2At: null, bonusAt: null, resultAt: 0, endsAt: 0 };
  let stop = stopAt;
  if (script.spins[0]!.outcome === 'chance') {
    marks.chanceAt = stopAt + TIMING.chanceIntro;
    stop = marks.chanceAt + TIMING.chanceReveal;
    if (script.spins.length > 1) {
      marks.respinAt = stop + TIMING.respinDelay;
      marks.restopAt = marks.respinAt + TIMING.spin;
      stop = marks.restopAt;
      if (script.outcome === 'chance') {
        marks.chance2At = stop + TIMING.chanceIntro;
        stop = marks.chance2At + TIMING.chanceReveal;
      }
    }
  }
  if (script.cash !== null) marks.resultAt = stop;
  else if (isNumber(script.outcome)) marks.resultAt = stop + TIMING.numberResult;
  else {
    marks.bonusAt = stop + TIMING.bonusIntro;
    marks.resultAt = marks.bonusAt + boardMs(script.board!);
  }
  marks.endsAt = marks.resultAt + TIMING.show;
  return marks;
}

/**
 * Parses TYCOON_TEST_FORCE items: the first stop ("1", "10", "roll2", "number", "chance"); for "chance" a card
 * ("cash3", "x5") and after a multiplier the respin's stop: "chance/x5/roll4", "chance/x2/number", "chance/x10/chance".
 */
export function parseForce(item: string): TycoonForce | null {
  const [first, cardPart, respin] = item.split('/').map(part => part.trim());
  const isStop = (value: string | undefined): value is TycoonSegment | 'number' => value === 'number' || value === 'chance' || (value !== undefined && isTycoonSpot(value));
  if (!isStop(first)) return null;
  if (cardPart === undefined) return { outcome: first };
  if (first !== 'chance') return null;
  const cash = /^cash(\d)$/.exec(cardPart);
  const times = /^x(\d+)$/.exec(cardPart);
  if (cash && CASH_VALUES.includes(Number(cash[1])) && respin === undefined) return { outcome: 'chance', card: { kind: 'cash', value: Number(cash[1]) } };
  if (!times || !MULTIPLIER_VALUES.includes(Number(times[1]))) return null;
  if (respin !== undefined && !isStop(respin)) return null;
  return { outcome: 'chance', card: { kind: 'multiplier', value: Number(times[1]) }, ...(respin ? { respin } : {}) };
}
