import type {
  BoardRoll, BoardScript, BoardSquare, ChanceCard, TycoonBet, TycoonBonus, TycoonNumber, TycoonRound, TycoonSegment, TycoonSpot, TycoonStakes, TycoonState, TycoonTiming,
} from './tycoonTypes';

/**
 * Tỷ Phú Ember on the client: the 6 spots and the wheel's segments, names and colours, the board's 40 squares, the
 * round's stages on the server's marks, sums, where a board game is at a moment, and the stops, cards and dice
 * recomputed from the seed (a copy of backend/src/services/tycoon/logic.ts).
 */
export const NUMBERS: readonly TycoonNumber[] = ['1', '2', '5', '10'];
export const BONUSES: readonly TycoonBonus[] = ['roll2', 'roll4'];
export const SPOTS: readonly TycoonSpot[] = [...NUMBERS, ...BONUSES];
export const isNumber = (value: string): value is TycoonNumber => (NUMBERS as readonly string[]).includes(value);
export const isBonus = (value: string): value is TycoonBonus => (BONUSES as readonly string[]).includes(value);

export const SEGMENT_NAME: Record<TycoonSegment, string> = { 1: 'Số 1', 2: 'Số 2', 5: 'Số 5', 10: 'Số 10', chance: 'Cơ Hội', roll2: '2 Lượt', roll4: '4 Lượt' };
export const SEGMENT_COLOR: Record<TycoonSegment, string> = { 1: '#ece6d6', 2: '#33b864', 5: '#e8434a', 10: '#3577e0', chance: '#ff9f1c', roll2: '#9b4dca', roll4: '#e0b02a' };
/** The tone used on dark panels (1 is too pale there). */
export const SPOT_TONE: Record<TycoonSegment, string> = { ...SEGMENT_COLOR, 1: '#d9d2c0' };
export const BONUS_ROLLS: Record<TycoonBonus, number> = { roll2: 2, roll4: 4 };

/** The board's squares by index (clockwise from Xuất Phát), our own places and names. */
export const SQUARE_NAMES = [
  'Xuất Phát', 'Cà Mau', 'Khí Vận', 'Bạc Liêu', 'Thuế Thu Nhập', 'Ga Sài Gòn', 'Cần Thơ', 'Cơ Hội', 'Mỹ Tho', 'Châu Đốc',
  'Tạm Giam', 'Vũng Tàu', 'Điện Lực', 'Phan Thiết', 'Đà Lạt', 'Ga Nha Trang', 'Quy Nhơn', 'Khí Vận', 'Hội An', 'Đà Nẵng',
  'Nghỉ Chân', 'Quảng Bình', 'Cơ Hội', 'Ninh Bình', 'Hạ Long', 'Ga Huế', 'Sa Pa', 'Mộc Châu', 'Cấp Nước', 'Hà Giang',
  'Vào Tù', 'Phú Quốc', 'Côn Đảo', 'Khí Vận', 'Lý Sơn', 'Ga Hà Nội', 'Cơ Hội', 'Hồ Gươm', 'Thuế Đặc Biệt', 'Bến Thành',
] as const;
/** The eight groups' colours (Ember's palette, not the classic board's). */
export const GROUP_COLORS = ['#2dd4bf', '#a3e635', '#38bdf8', '#818cf8', '#e879f9', '#fb923c', '#f43f5e', '#facc15'] as const;

/** Where square `index` sits on an 11 × 11 grid: Xuất Phát bottom right, then left along the bottom, up, right, down. */
export function squareCell(index: number): { row: number; col: number } {
  if (index <= 10) return { row: 10, col: 10 - index };
  if (index <= 20) return { row: 20 - index, col: 0 };
  if (index <= 30) return { row: 0, col: index - 20 };
  return { row: index - 30, col: 10 };
}

export type TycoonSnapshot = TycoonState & { clockOffset: number };
export type TycoonStage = 'betting' | 'locked' | 'spin' | 'stopped' | 'card' | 'respin' | 'restopped' | 'card2' | 'intro' | 'bonus' | 'result' | 'next';

export interface TycoonFrame {
  stage: TycoonStage;
  /** Server time (ms). */
  now: number;
  msToLock: number;
  /** Share of the betting time left, 1 → 0. */
  left: number;
  /** The result is final and on screen (payouts may show). */
  resultShown: boolean;
}

const at = (iso: string | null) => (iso ? Date.parse(iso) : Number.NaN);
const passed = (now: number, iso: string | null) => Boolean(iso) && now >= at(iso);

export function tycoonFrame(round: TycoonRound, clockOffset: number, clientNow = Date.now()): TycoonFrame {
  const now = clientNow + clockOffset;
  const lockAt = at(round.lockAt);
  const base = { now, msToLock: 0, left: 0, resultShown: false };
  if (now < lockAt) {
    const span = Math.max(1, lockAt - at(round.openAt));
    return { ...base, stage: 'betting', msToLock: lockAt - now, left: Math.min(1, (lockAt - now) / span) };
  }
  // A stage that needs data the screen does not have yet waits for it (the watch brings it on the mark).
  if (now < at(round.spinAt) || !round.spins[0]) return { ...base, stage: 'locked' };
  const needsBoard = Boolean(round.bonusAt);
  if (passed(now, round.resultAt) && (!needsBoard || round.board)) return { ...base, stage: now >= at(round.endsAt) ? 'next' : 'result', resultShown: true };
  if (passed(now, round.bonusAt) && round.board) return { ...base, stage: 'bonus' };
  if (passed(now, round.chance2At) && round.cards.length > 1) return { ...base, stage: 'card2' };
  if (passed(now, round.restopAt) && round.spins[1]) return { ...base, stage: isBonus(round.spins[1].outcome) ? 'intro' : 'restopped' };
  if (passed(now, round.respinAt) && round.spins[1]) return { ...base, stage: 'respin' };
  if (passed(now, round.chanceAt) && round.cards[0]) return { ...base, stage: 'card' };
  if (now < at(round.stopAt)) return { ...base, stage: 'spin' };
  return { ...base, stage: isBonus(round.spins[0].outcome) ? 'intro' : 'stopped' };
}

/** How far the round has moved past a mark, in ms (negative before it). */
export const since = (frame: TycoonFrame, iso: string | null) => frame.now - at(iso);

/** A snapshot that knows less about the same round (a poll sent before a mark) must not hide what is already shown. */
export function revealLevel(round: TycoonRound): number {
  return round.spins.length + round.cards.length + (round.board ? 1 : 0) + (round.resultAt ? 1 : 0) + (round.fairness.serverSeed ? 1 : 0);
}

/** The multiplier card's value once it has turned over (1 without one). */
export const multiplierOf = (round: TycoonRound) => (round.cards[0]?.kind === 'multiplier' ? round.cards[0].value : 1);
/** The cash card that ends the round, once it has turned over. */
export function cashOf(round: TycoonRound): number | null {
  const card = round.cards[round.cards.length - 1];
  return card?.kind === 'cash' ? card.value : null;
}
/** The round's last stop, as far as it shows. */
export const lastStop = (round: TycoonRound) => round.spins[round.spins.length - 1]?.outcome ?? null;

export function addStakes(a: TycoonStakes, b: TycoonStakes): TycoonStakes {
  const sum: TycoonStakes = { ...a };
  for (const spot of SPOTS) if (b[spot]) sum[spot] = (sum[spot] ?? 0) + b[spot]!;
  return sum;
}
export const total = (stakes: TycoonStakes) => SPOTS.reduce((sum, spot) => sum + (stakes[spot] ?? 0), 0);
export function placedStakes(bets: readonly TycoonBet[]): TycoonStakes {
  return bets.filter(bet => bet.status !== 'cancelled').reduce<TycoonStakes>((sum, bet) => addStakes(sum, bet.stakes), {});
}
/** Only the spots with a stake (what the server takes). */
export const compact = (stakes: TycoonStakes): TycoonStakes => Object.fromEntries(SPOTS.filter(spot => (stakes[spot] ?? 0) > 0).map(spot => [spot, stakes[spot]!]));

const EMBER_FORMAT = new Intl.NumberFormat('vi-VN');
export const formatEmber = (value: number) => EMBER_FORMAT.format(value);
export const signedEmber = (value: number) => `${value > 0 ? '+' : value < 0 ? '-' : ''}${formatEmber(Math.abs(value))}`;
export const times = (value: number) => `×${EMBER_FORMAT.format(value)}`;

// ---- the board game at a moment ------------------------------------------------------------------------------------

export const rollMs = (roll: BoardRoll, timing: TycoonTiming) => timing.roll + roll.steps * timing.step + timing.land + (roll.jailed ? timing.jail : 0);

export interface BoardMoment {
  phase: 'build' | 'dice' | 'walk' | 'land' | 'jail' | 'outro';
  /** 0..1 through the current phase. */
  progress: number;
  /** The roll being played (-1 while the houses go up). */
  roll: number;
  /** The token's square, and while hopping the next one with how far the hop is. */
  square: number;
  next: number | null;
  hop: number;
  /** The Xuất Phát doubling in force for the prizes on screen. */
  factor: number;
  /** What the rolls have collected so far (this roll's prize once it lands). */
  collected: number;
  /** Rolls known so far: the base plus every extra a double has shown. */
  known: number;
  /** The dice on the tray (tumbling while `null`). */
  dice: [number, number] | null;
  inJail: boolean;
}

/** Where a board game is `t` ms after it started. */
export function boardAt(board: BoardScript, timing: TycoonTiming, base: number, t: number): BoardMoment {
  const idle = { next: null, hop: 0, dice: null };
  if (t < timing.build) return { ...idle, phase: 'build', progress: Math.max(0, t / timing.build), roll: -1, square: 0, factor: 1, collected: 0, known: base, inJail: false };
  let start = timing.build;
  let collected = 0;
  let known = base;
  let factor = 1;
  let square = 0;
  let inJail = false;
  for (let index = 0; index < board.rolls.length; index++) {
    const roll = board.rolls[index]!;
    const length = rollMs(roll, timing);
    if (t < start + length) {
      const into = t - start;
      const common = { roll: index, inJail };
      if (into < timing.roll) return { ...common, ...idle, phase: 'dice', progress: into / timing.roll, square, factor, collected, known };
      const seen = known + (roll.extra ? 1 : 0);
      const walkEnd = timing.roll + roll.steps * timing.step;
      if (into < walkEnd) {
        const walked = (into - timing.roll) / timing.step;
        const done = Math.floor(walked);
        const here = (roll.from + done) % 40;
        let passes = 0;
        for (let step = 1; step <= done; step++) if ((roll.from + step) % 40 === 0) passes += 1;
        return { ...common, phase: 'walk', progress: walked / Math.max(1, roll.steps), square: here, next: (here + 1) % 40, hop: walked - done, factor: factor * 2 ** passes, collected, known: seen, dice: roll.dice, inJail: false };
      }
      const landed = roll.steps ? (roll.from + roll.steps) % 40 : roll.from;
      const landEnd = walkEnd + timing.land;
      if (into < landEnd) return { ...common, ...idle, phase: 'land', progress: (into - walkEnd) / timing.land, square: landed, factor: roll.factor, collected: collected + roll.prize, known: seen, dice: roll.dice, inJail: roll.jail === 'stay' };
      return { ...common, ...idle, phase: 'jail', progress: (into - landEnd) / timing.jail, square: landed, factor: roll.factor, collected: collected + roll.prize, known: seen, dice: roll.dice, inJail: true };
    }
    start += length;
    collected += roll.prize;
    factor = roll.factor;
    square = roll.to;
    inJail = roll.jailed || roll.jail === 'stay';
    known += roll.extra ? 1 : 0;
  }
  const lastRoll = board.rolls[board.rolls.length - 1];
  return { ...idle, phase: 'outro', progress: Math.min(1, (t - start) / timing.bonusOutro), roll: board.rolls.length, square, factor, collected: board.total, known: board.rolls.length, dice: lastRoll?.dice ?? null, inJail };
}

/** A square's prize as the board shows it now: its start prize times the doubling (Cơ Hội and Khí Vận: drawn on landing). */
export function squarePrize(board: BoardScript, layout: readonly BoardSquare[], index: number, factor: number): number | null {
  const kind = layout[index]?.kind;
  if (kind === 'chance' || kind === 'chest') return null;
  const prize = board.prizes[index] ?? 0;
  return prize > 0 ? prize * factor : 0;
}

// ---- fairness: recompute the stops, the cards and the board's dice in the browser ------------------------------------

const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
const CHANCE_TABLE: readonly (readonly [string, number])[] = [['cash:1', 10], ['cash:2', 15], ['cash:3', 12], ['cash:4', 8], ['multiplier:2', 30], ['multiplier:5', 18], ['multiplier:10', 7]];
const CASH_TABLE: readonly (readonly [number, number])[] = [[1, 10], [2, 15], [3, 12], [4, 8]];
const HOUSES_TABLE: readonly (readonly [number, number])[] = [[0, 30], [1, 25], [2, 18], [3, 12], [4, 9], [5, 6]];

export interface TycoonCheck { commitOk: boolean; segments: number[]; cards: ChanceCard[]; houses: number[] | null; dice: number[] | null }

/**
 * The server's recipe: HMAC-SHA256 keyed by the seed over "roundId:label:n", first 32 bits, rejection-sampled; every
 * label keeps its own count. "segment" is the first stop, "chance-card" a Cơ Hội card, "respin" the second stop,
 * "chance-cash" a second card; a board game draws "board-houses" per place, "board-parking", then "board-die" twice a
 * roll and "board-card" on a Cơ Hội or Khí Vận square. Null without Web Crypto (an insecure origin).
 */
export async function verifyRound(round: TycoonRound, wheel: readonly TycoonSegment[], layout: readonly BoardSquare[]): Promise<TycoonCheck | null> {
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
  const weighted = async <T,>(label: string, table: readonly (readonly [T, number])[]) => {
    let roll = await below(label, table.reduce((sum, [, weight]) => sum + weight, 0));
    for (const [value, weight] of table) { if (roll < weight) return value; roll -= weight; }
    return table[table.length - 1]![0];
  };
  const segments = [await below('segment', wheel.length)];
  const cards: ChanceCard[] = [];
  if (wheel[segments[0]!] === 'chance') {
    const [kind, value] = (await weighted('chance-card', CHANCE_TABLE)).split(':');
    cards.push({ kind: kind as ChanceCard['kind'], value: Number(value) });
    if (kind === 'multiplier') {
      segments.push(await below('respin', wheel.length));
      if (wheel[segments[1]!] === 'chance') cards.push({ kind: 'cash', value: await weighted('chance-cash', CASH_TABLE) });
    }
  }
  let houses: number[] | null = null;
  let dice: number[] | null = null;
  if (round.board) {
    houses = [];
    for (const square of layout) houses.push(square.kind === 'prop' ? await weighted('board-houses', HOUSES_TABLE) : -1);
    dice = [];
    for (let i = 0; i < round.board.rolls.length * 2; i++) dice.push(1 + await below('board-die', 6));
  }
  const commit = hex(await subtle.digest('SHA-256', encoder.encode(seed)));
  return { commitOk: commit === round.fairness.seedCommit.toLowerCase(), segments, cards, houses, dice };
}
