import { createHmac } from 'node:crypto';

/**
 * Crazy Ember (plan/EMBER_WHEEL.md): a 54-segment wheel (1, 2, 5, 10 and four bonus games), a multiplier slot before
 * every spin, and the bonus games' scripts. Everything about a round is drawn from its own server seed when the round
 * opens (players' bonus picks aside), so the whole round can be replayed from the seed published after it. The draws
 * are plain random for fun: nothing here is tuned towards a return.
 */
export const CRAZY_ALGORITHM = 'hmac-sha256-crazy-v1';

export type NumberSpot = '1' | '2' | '5' | '10';
export type BonusSpot = 'coin' | 'chests' | 'pachinko' | 'crazy';
export type CrazySpot = NumberSpot | BonusSpot;
export const CRAZY_SPOTS: readonly CrazySpot[] = ['1', '2', '5', '10', 'coin', 'chests', 'pachinko', 'crazy'];
export const BONUS_SPOTS: readonly BonusSpot[] = ['coin', 'chests', 'pachinko', 'crazy'];
export type CrazyStakes = Record<CrazySpot, number>;
export const isBonus = (spot: CrazySpot): spot is BonusSpot => (BONUS_SPOTS as readonly string[]).includes(spot);

/** The main wheel clockwise from the top: 1 ×21, 2 ×13, 5 ×7, 10 ×4, Lật Xu Lửa ×4, Săn Rương ×2, Thác Than ×2, Lò Lửa Lớn ×1. */
export const WHEEL: readonly CrazySpot[] = [
  '1', '2', 'coin', '1', '5', '1', '2', '10', '1', '2', '1', 'chests', '5', '1', '2', '1', 'pachinko', '2', '1', '5', 'coin', '1', '2', '1', '10', '2', '1',
  'crazy', '1', '5', '2', '1', 'coin', '1', '2', '10', '1', '5', 'chests', '1', '2', '1', '5', '2', '1', 'coin', '1', '10', '2', '1', 'pachinko', '1', '5', '2',
];

/** Lò Lửa Lớn's wheel clockwise from the top: 60 multipliers, three ×2 and one ×3 (each multiplies the flapper and spins again). */
export type BigSegment = number | 'double' | 'triple';
export const BIG_WHEEL: readonly BigSegment[] = [
  'triple', 1000, 15, 25, 40, 100, 10, 20, 25, 50, 200, 15, 20, 30, 75, 10, 'double', 15, 25, 40, 150, 10, 20, 30, 50, 500, 15, 20, 40, 100, 10, 15,
  'double', 25, 50, 200, 10, 20, 30, 75, 10, 15, 25, 40, 100, 10, 20, 30, 'double', 50, 250, 15, 20, 40, 100, 10, 15, 25, 50, 150, 10, 20, 30, 75,
];
export type Flapper = 'blue' | 'gold' | 'purple';
export const FLAPPERS: readonly Flapper[] = ['blue', 'gold', 'purple'];
/** Where each flapper sits, in segments clockwise from the top: Xanh on the left, Vàng on top, Tím on the right. */
export const FLAP_OFFSET: Record<Flapper, number> = { blue: -16, gold: 0, purple: 16 };

/** The multiplier slot: a spot and a multiplier each spin; about one spin in three they line up and apply. */
export const TOP_MULTIPLIERS = [2, 3, 5, 7, 10, 15, 20, 25, 50] as const;

export const CHEST_COUNT = 108;
export const PACHINKO_SLOTS = 16;
export const PACHINKO_ROWS = 12;
/** Drops shown at most (the last one never lands on ×2), and Lò Lửa Lớn spins at most (the last one never stops on ×2/×3). */
export const MAX_DROPS = 6;
export const MAX_BIG_SPINS = 6;

/** Value tables (value, weight) for the random multipliers. Small values come up most; for show, not tuned. */
const COIN_TABLE: readonly [number, number][] = [[2, 200], [3, 180], [4, 140], [5, 140], [6, 80], [7, 60], [8, 60], [10, 60], [12, 30], [15, 20], [20, 15], [25, 8], [50, 5], [100, 2]];
const CHEST_TABLE: readonly [number, number][] = [[5, 300], [7, 200], [10, 200], [15, 120], [20, 90], [25, 60], [50, 40], [75, 15], [100, 12], [200, 6], [500, 2]];
const PACHINKO_TABLE: readonly [number, number][] = [[5, 200], [7, 150], [10, 150], [15, 120], [20, 100], [25, 80], [50, 60], [75, 30], [100, 25], [150, 10], [200, 8], [500, 3]];

/**
 * Every draw of a round: HMAC-SHA256 keyed by the server seed over "roundId:label:n" (n counts per label), first 32
 * bits, rejection-sampled so each outcome is equally likely. The labels are part of the published recipe.
 */
export class SeedStream {
  private readonly counters = new Map<string, number>();
  constructor(private readonly seed: string, private readonly roundId: string) {}

  word(label: string): number {
    const n = this.counters.get(label) ?? 0;
    this.counters.set(label, n + 1);
    return createHmac('sha256', this.seed).update(`${this.roundId}:${label}:${n}`).digest().readUInt32BE(0);
  }

  /** Uniform in 0..n-1. */
  below(label: string, n: number): number {
    const limit = Math.floor(2 ** 32 / n) * n;
    for (;;) {
      const value = this.word(label);
      if (value < limit) return value % n;
    }
  }

  weighted<T>(label: string, table: readonly (readonly [T, number])[]): T {
    const total = table.reduce((sum, [, weight]) => sum + weight, 0);
    let roll = this.below(label, total);
    for (const [value, weight] of table) {
      if (roll < weight) return value;
      roll -= weight;
    }
    return table[table.length - 1]![0];
  }
}

export interface TopSlot { spot: CrazySpot; multiplier: number; hit: boolean }
export interface CoinScript { red: number; blue: number; side: 'red' | 'blue' }
/** One coal: `start` is the half-column it falls from (0..30, even), each step moves half a column left or right. */
export interface PachinkoDrop { start: number; steps: (1 | -1)[]; slot: number }
export interface PachinkoScript { slots: (number | 'double')[]; drops: PachinkoDrop[]; factor: number; slot: number; multiplier: number }
export interface ChestScript { grid: number[] }
/** One spin of the big wheel: the segment under Vàng (top), and what each flapper still in play landed on. */
export interface BigSpin { offset: number; landed: Partial<Record<Flapper, BigSegment>> }
export interface BigWheelScript { spins: BigSpin[]; results: Record<Flapper, number> }

export interface CrazyScript {
  segment: number;
  /** Where in its segment the pointer stops, 0..1 (for the look only). */
  offset: number;
  outcome: CrazySpot;
  top: TopSlot;
  coin?: CoinScript;
  pachinko?: PachinkoScript;
  chests?: ChestScript;
  bigWheel?: BigWheelScript;
}

function pachinko(stream: SeedStream): PachinkoScript {
  const slots: (number | 'double')[] = Array.from({ length: PACHINKO_SLOTS }, () => stream.weighted('pach-slot', PACHINKO_TABLE));
  const first = stream.below('pach-double', PACHINKO_SLOTS);
  let second = stream.below('pach-double', PACHINKO_SLOTS);
  while (second === first) second = stream.below('pach-double', PACHINKO_SLOTS);
  slots[first] = 'double';
  slots[second] = 'double';
  const drop = (): PachinkoDrop => {
    const start = stream.below('pach-start', PACHINKO_SLOTS) * 2;
    let x = start;
    const steps: (1 | -1)[] = [];
    for (let row = 0; row < PACHINKO_ROWS; row++) {
      let step: 1 | -1 = stream.below('pach-step', 2) === 1 ? 1 : -1;
      // The side walls send the coal back in.
      if (x + step < 0 || x + step > (PACHINKO_SLOTS - 1) * 2) step = step === 1 ? -1 : 1;
      x += step;
      steps.push(step);
    }
    return { start, steps, slot: x / 2 };
  };
  const drops: PachinkoDrop[] = [];
  let factor = 1;
  for (;;) {
    const next = drop();
    const landed = slots[next.slot]!;
    if (landed === 'double') {
      // Past the last allowed ×2 the drop is drawn again and not shown.
      if (drops.length < MAX_DROPS - 1) { drops.push(next); factor *= 2; }
      continue;
    }
    drops.push(next);
    return { slots, drops, factor, slot: next.slot, multiplier: landed * factor };
  }
}

function bigWheel(stream: SeedStream): BigWheelScript {
  const active = new Set<Flapper>(FLAPPERS);
  const factor: Record<Flapper, number> = { blue: 1, gold: 1, purple: 1 };
  const results: Partial<Record<Flapper, number>> = {};
  const spins: BigSpin[] = [];
  while (active.size) {
    const offset = stream.below('big-stop', BIG_WHEEL.length);
    const landed: Partial<Record<Flapper, BigSegment>> = {};
    for (const flapper of active) landed[flapper] = BIG_WHEEL[(offset + FLAP_OFFSET[flapper] + BIG_WHEEL.length) % BIG_WHEEL.length]!;
    // The last allowed spin must settle every flapper still in play; otherwise it is drawn again and not shown.
    if (spins.length === MAX_BIG_SPINS - 1 && [...active].some(flapper => typeof landed[flapper] !== 'number')) continue;
    spins.push({ offset, landed });
    for (const flapper of [...active]) {
      const segment = landed[flapper]!;
      if (typeof segment === 'number') {
        results[flapper] = segment * factor[flapper];
        active.delete(flapper);
      } else {
        factor[flapper] *= segment === 'double' ? 2 : 3;
      }
    }
  }
  return { spins, results: results as Record<Flapper, number> };
}

/** The whole round from its seed. `force` (test runs only) makes the wheel stop on a given kind of segment. */
export function buildScript(serverSeed: string, roundId: string, force?: CrazySpot): CrazyScript {
  const stream = new SeedStream(serverSeed, roundId);
  const candidates = force ? WHEEL.map((spot, index) => (spot === force ? index : -1)).filter(index => index >= 0) : null;
  const segment = candidates?.length ? candidates[stream.below('segment', candidates.length)]! : stream.below('segment', WHEEL.length);
  const offset = 0.15 + stream.below('segment-offset', 1000) * 0.0007;
  const top: TopSlot = {
    hit: stream.below('top-hit', 3) === 0,
    spot: CRAZY_SPOTS[stream.below('top-spot', CRAZY_SPOTS.length)]!,
    multiplier: TOP_MULTIPLIERS[stream.below('top-mult', TOP_MULTIPLIERS.length)]!,
  };
  const outcome = WHEEL[segment]!;
  const script: CrazyScript = { segment, offset: Math.round(offset * 1000) / 1000, outcome, top };
  if (outcome === 'coin') script.coin = { red: stream.weighted('coin-red', COIN_TABLE), blue: stream.weighted('coin-blue', COIN_TABLE), side: stream.below('coin-side', 2) === 1 ? 'blue' : 'red' };
  if (outcome === 'pachinko') script.pachinko = pachinko(stream);
  if (outcome === 'chests') script.chests = { grid: Array.from({ length: CHEST_COUNT }, () => stream.weighted('chest', CHEST_TABLE)) };
  if (outcome === 'crazy') script.bigWheel = bigWheel(stream);
  return script;
}

/** A player's pick when they made none: drawn from the seed and their id, so it is fixed before anyone sees the board. */
export function defaultPick(serverSeed: string, roundId: string, kind: 'chest' | 'flap', userId: string): number {
  return new SeedStream(serverSeed, roundId).below(`pick:${kind}:${userId}`, kind === 'chest' ? CHEST_COUNT : FLAPPERS.length);
}

export interface CrazyPicks { chest: number; flap: Flapper }

/** What one Ember on `spot` wins on top of being returned (0 when the spot lost). The multiplier slot applies to its spot. */
export function winMultiple(script: CrazyScript, spot: CrazySpot, picks: CrazyPicks): number {
  if (spot !== script.outcome) return 0;
  const boost = script.top.hit && script.top.spot === spot ? script.top.multiplier : 1;
  switch (spot) {
    case 'coin': return script.coin![script.coin!.side] * boost;
    case 'pachinko': return script.pachinko!.multiplier * boost;
    case 'chests': return script.chests!.grid[picks.chest]! * boost;
    case 'crazy': return script.bigWheel!.results[picks.flap] * boost;
    default: return Number(spot) * boost;
  }
}

/** What a slip pays back, stake included. No cap. */
export function payoutFor(stakes: CrazyStakes, script: CrazyScript, picks: CrazyPicks): number {
  let total = 0;
  for (const spot of CRAZY_SPOTS) {
    const multiple = winMultiple(script, spot, picks);
    if (stakes[spot] > 0 && multiple > 0) total += stakes[spot] * (multiple + 1);
  }
  return total;
}

export const stakeTotal = (stakes: CrazyStakes) => CRAZY_SPOTS.reduce((sum, spot) => sum + stakes[spot], 0);

/** How long each part runs (ms); the client plays its animation on the same marks. */
export const TIMING = {
  /** Betting closes, then the multiplier slot is revealed. */
  revealDelay: 500,
  topSlot: 3_000,
  spin: 6_000,
  /** A number segment: result right after the wheel stops. */
  numberResult: 600,
  /** A bonus segment: a moment to show which game, then the game. */
  bonusIntro: 2_500,
  coin: 7_000,
  pachinkoIntro: 2_500,
  pachinkoDrop: 4_500,
  chestsReveal: 3_500,
  bigSpin: 7_000,
  /** The result stays on screen this long before the next round may open. */
  show: 5_000,
} as const;

export interface CrazyTimeline { revealAt: number; stopAt: number; bonusAt: number | null; pickEndsAt: number | null; resultAt: number; endsAt: number }

export function timeline(script: CrazyScript, lockAt: number, pickMs: number): CrazyTimeline {
  const revealAt = lockAt + TIMING.revealDelay;
  const stopAt = revealAt + TIMING.topSlot + TIMING.spin;
  if (!isBonus(script.outcome)) {
    const resultAt = stopAt + TIMING.numberResult;
    return { revealAt, stopAt, bonusAt: null, pickEndsAt: null, resultAt, endsAt: resultAt + TIMING.show };
  }
  const bonusAt = stopAt + TIMING.bonusIntro;
  let pickEndsAt: number | null = null;
  let resultAt: number;
  if (script.outcome === 'coin') resultAt = bonusAt + TIMING.coin;
  else if (script.outcome === 'pachinko') resultAt = bonusAt + TIMING.pachinkoIntro + script.pachinko!.drops.length * TIMING.pachinkoDrop;
  else if (script.outcome === 'chests') { pickEndsAt = bonusAt + pickMs; resultAt = pickEndsAt + TIMING.chestsReveal; }
  else { pickEndsAt = bonusAt + pickMs; resultAt = pickEndsAt + script.bigWheel!.spins.length * TIMING.bigSpin; }
  return { revealAt, stopAt, bonusAt, pickEndsAt, resultAt, endsAt: resultAt + TIMING.show };
}
