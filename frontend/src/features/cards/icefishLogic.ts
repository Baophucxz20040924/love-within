import type { FishBoost, FishingScript, IcefishBet, IcefishFish, IcefishLeaf, IcefishRound, IcefishSpot, IcefishStakes, IcefishState, IcefishTiming, LeafBoost } from './icefishTypes';

/**
 * Câu Cá Băng on the client: the 5 spots, their names and colours, the round's stages on the server's marks, sums,
 * the fishing game's moments, and the stop, boosts and fish recomputed from the seed (a copy of
 * backend/src/services/icefish/logic.ts).
 */
export const LEAVES: readonly IcefishLeaf[] = ['leaf1', 'leaf2'];
export const FISH: readonly IcefishFish[] = ['blue', 'orange', 'red'];
export const SPOTS: readonly IcefishSpot[] = [...LEAVES, ...FISH];
export const isFish = (spot: IcefishSpot): spot is IcefishFish => (FISH as readonly string[]).includes(spot);
export const isLeaf = (spot: IcefishSpot): spot is IcefishLeaf => (LEAVES as readonly string[]).includes(spot);

export const SPOT_NAME: Record<IcefishSpot, string> = { leaf1: 'Lá 1', leaf2: 'Lá 2', blue: 'Cá Xanh', orange: 'Cá Cam', red: 'Cá Đỏ' };
export const SPOT_COLOR: Record<IcefishSpot, string> = { leaf1: '#9fe3ff', leaf2: '#6fe3a8', blue: '#3d8bff', orange: '#ff9a2e', red: '#ff4b5c' };
/** The wheel's segment colours (a shade deeper than the board's). */
export const SEGMENT_FILL: Record<IcefishSpot, string> = { leaf1: '#d8f2ff', leaf2: '#5fd49b', blue: '#2f74e8', orange: '#f08a1c', red: '#e23347' };

export type IcefishSnapshot = IcefishState & { clockOffset: number };
export type IcefishStage = 'betting' | 'locked' | 'boosts' | 'spin' | 'stopped' | 'intro' | 'fishing' | 'result' | 'next';

export interface IcefishFrame {
  stage: IcefishStage;
  /** Server time (ms). */
  now: number;
  msToLock: number;
  /** Share of the betting time left, 1 → 0. */
  left: number;
  /** The result is final and on screen (payouts may show). */
  resultShown: boolean;
}

const at = (iso: string | null) => (iso ? Date.parse(iso) : Number.NaN);

export function icefishFrame(round: IcefishRound, clockOffset: number, clientNow = Date.now()): IcefishFrame {
  const now = clientNow + clockOffset;
  const lockAt = at(round.lockAt);
  const base = { now, msToLock: 0, left: 0, resultShown: false };
  if (now < lockAt) {
    const span = Math.max(1, lockAt - at(round.openAt));
    return { ...base, stage: 'betting', msToLock: lockAt - now, left: Math.min(1, (lockAt - now) / span) };
  }
  // A stage that needs data the screen does not have yet waits for it (the watch brings it on the mark).
  if (now < at(round.revealAt) || !round.boosts) return { ...base, stage: 'locked' };
  if (now < at(round.spinAt) || !round.spin) return { ...base, stage: 'boosts' };
  const resultAt = at(round.resultAt);
  if (Number.isFinite(resultAt) && now >= resultAt && (!round.bonusAt || round.fishing)) return { ...base, stage: now >= at(round.endsAt) ? 'next' : 'result', resultShown: true };
  if (now < at(round.stopAt)) return { ...base, stage: 'spin' };
  if (!round.bonusAt) return { ...base, stage: 'stopped' };
  return { ...base, stage: now < at(round.bonusAt) || !round.fishing ? 'intro' : 'fishing' };
}

/** How far the round has moved past a mark, in ms (negative before it). */
export const since = (frame: IcefishFrame, iso: string | null) => frame.now - at(iso);

/** A snapshot that knows less about the same round (a poll sent before a mark) must not hide what is already shown. */
export function revealLevel(round: IcefishRound): number {
  return (round.boosts ? 1 : 0) + (round.spin ? 1 : 0) + (round.fishing ? 1 : 0) + (round.fairness.serverSeed ? 1 : 0);
}

/** The boost on the segment the wheel stopped on (1 when there is none). */
export function landedBoost(round: IcefishRound): number {
  if (!round.spin || !round.boosts) return 1;
  const { outcome, segment } = round.spin;
  if (isLeaf(outcome)) return round.boosts.leaf.segment === segment ? round.boosts.leaf.multiplier : 1;
  return round.boosts.fish?.fish === outcome ? round.boosts.fish.multiplier : 1;
}

/** The boost a spot carries this spin: the leaf boost for the leaf it sits on, the fish boost for its fish. */
export function spotBoost(spot: IcefishSpot, boosts: { leaf: LeafBoost; fish: FishBoost | null } | null, wheel: readonly IcefishSpot[]): number | null {
  if (!boosts) return null;
  if (isLeaf(spot)) return wheel[boosts.leaf.segment] === spot ? boosts.leaf.multiplier : null;
  return boosts.fish?.fish === spot ? boosts.fish.multiplier : null;
}

export function addStakes(a: IcefishStakes, b: IcefishStakes): IcefishStakes {
  const sum: IcefishStakes = { ...a };
  for (const spot of SPOTS) if (b[spot]) sum[spot] = (sum[spot] ?? 0) + b[spot]!;
  return sum;
}
export const total = (stakes: IcefishStakes) => SPOTS.reduce((sum, spot) => sum + (stakes[spot] ?? 0), 0);
export function placedStakes(bets: readonly IcefishBet[]): IcefishStakes {
  return bets.filter(bet => bet.status !== 'cancelled').reduce<IcefishStakes>((sum, bet) => addStakes(sum, bet.stakes), {});
}
/** Only the spots with a stake (what the server takes). */
export const compact = (stakes: IcefishStakes): IcefishStakes => Object.fromEntries(SPOTS.filter(spot => (stakes[spot] ?? 0) > 0).map(spot => [spot, stakes[spot]!]));

const EMBER_FORMAT = new Intl.NumberFormat('vi-VN');
export const formatEmber = (value: number) => EMBER_FORMAT.format(value);
export const signedEmber = (value: number) => `${value > 0 ? '+' : value < 0 ? '-' : ''}${formatEmber(Math.abs(value))}`;
export const times = (value: number) => `×${EMBER_FORMAT.format(value)}`;

// ---- the fishing game -----------------------------------------------------------------------------------------------

/**
 * Who lands the fish: the rod, then a bigger rod, a crane, a helicopter, a robot and a UFO. The reel starts with the
 * helper for the smallest fish of its kind and calls the next one each time the meter reaches a cut (layout.helperCuts).
 */
export const HELPERS = [
  { id: 'rod', name: 'Cần câu', call: '', banner: '' },
  { id: 'bigrod', name: 'Cần câu lớn', call: 'Cá nặng quá! Đổi cần lớn!', banner: 'ĐỔI CẦN LỚN!' },
  { id: 'crane', name: 'Cần cẩu', call: 'Kéo không nổi! Gọi cần cẩu!', banner: 'GỌI CẦN CẨU!' },
  { id: 'heli', name: 'Trực thăng', call: 'Vẫn chưa lên! Gọi trực thăng!', banner: 'GỌI TRỰC THĂNG!' },
  { id: 'robot', name: 'Robot', call: 'Cá khổng lồ! Robot ra tay!', banner: 'ROBOT RA TAY!' },
  { id: 'ufo', name: 'UFO', call: 'Không thể tin nổi! UFO đến kéo cá!', banner: 'UFO ĐẾN RỒI!' },
] as const;
export type HelperId = (typeof HELPERS)[number]['id'];
export const helperTier = (multiplier: number, cuts: readonly number[]) => cuts.filter(cut => multiplier >= cut).length;

export type FishingPart = 'lake' | 'bite' | 'reel' | 'arrive' | 'catch' | 'done';
export interface FishingMoment {
  part: FishingPart;
  /** 0..1 through the current part. */
  progress: number;
  /** The helper on screen (the one arriving, during "arrive"). */
  helper: number;
  /** The helper the reel starts with, and the one that lands the fish. */
  first: number;
  last: number;
  /** 0..1 through the whole reel (0 before it, 1 after). */
  reel: number;
  /** What the meter shows (boost included). */
  meter: number;
  /** The meter shows the fish's value. */
  reached: boolean;
  /** The meter holds at a cut: this helper cannot pull more, the next one is coming. */
  straining: boolean;
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const easeInOut = (value: number) => (value < 0.5 ? 2 * value * value : 1 - (-2 * value + 2) ** 2 / 2);

/** How long the reel takes (a copy of the server's reelMs). */
export function reelMs(fishing: FishingScript, ladder: readonly number[], cuts: readonly number[], timing: IcefishTiming): number {
  const first = helperTier(ladder[0]! * fishing.boost, cuts);
  return timing.reelFirst + (helperTier(fishing.multiplier, cuts) - first) * (timing.helperArrive + timing.helperReel);
}

/** Where the fishing game is `t` ms after it started: the part, the helper, the reel, and the meter. */
export function fishingAt(fishing: FishingScript, ladder: readonly number[], cuts: readonly number[], timing: IcefishTiming, t: number): FishingMoment {
  const start = ladder[0]! * fishing.boost;
  const first = helperTier(start, cuts);
  const last = helperTier(fishing.multiplier, cuts);
  const reelAt = timing.lake + timing.bite;
  const reelTotal = reelMs(fishing, ladder, cuts, timing);
  const catchAt = reelAt + reelTotal;
  const base = { first, last, reel: clamp((t - reelAt) / reelTotal) };
  if (t < timing.lake) return { ...base, part: 'lake', progress: clamp(t / timing.lake), helper: first, meter: start, reached: false, straining: false };
  if (t < reelAt) return { ...base, part: 'bite', progress: clamp((t - timing.lake) / timing.bite), helper: first, meter: start, reached: false, straining: false };
  if (t >= catchAt) {
    const done = t >= catchAt + timing.catch;
    return { ...base, part: done ? 'done' : 'catch', progress: done ? 1 : clamp((t - catchAt) / timing.catch), helper: last, meter: fishing.multiplier, reached: true, straining: false };
  }
  let into = t - reelAt;
  for (let helper = first; helper <= last; helper++) {
    if (helper > first) {
      if (into < timing.helperArrive) return { ...base, part: 'arrive', progress: into / timing.helperArrive, helper, meter: cuts[helper - 1]!, reached: false, straining: true };
      into -= timing.helperArrive;
    }
    const pull = helper === first ? timing.reelFirst : timing.helperReel;
    if (into < pull || helper === last) {
      // Each helper pulls the meter up to the next cut (the last one to the fish's value), then strains.
      const from = helper === first ? start : cuts[helper - 1]!;
      const to = helper === last ? fishing.multiplier : cuts[helper]!;
      const top = helper === last ? fishing.reach : 0.8;
      const progress = clamp(into / pull);
      const meter = Math.round(from + (to - from) * easeInOut(clamp(progress / top)));
      return { ...base, part: 'reel', progress, helper, meter, reached: helper === last && progress >= top, straining: helper !== last && progress >= top };
    }
    into -= pull;
  }
  return { ...base, part: 'catch', progress: 0, helper: last, meter: fishing.multiplier, reached: true, straining: false };
}
/** How big a fish looks, from where its value sits on its ladder (0.7 small → 1.25 big). */
export const fishScale = (value: number, ladder: readonly number[]) => 0.7 + 0.55 * (Math.max(0, ladder.indexOf(value)) / Math.max(1, ladder.length - 1));

// ---- fairness: recompute the stop, the boosts and the fish in the browser --------------------------------------------

const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
const LEAF_BOOST_TABLE: readonly (readonly [number, number])[] = [[3, 35], [4, 25], [5, 20], [7, 12], [10, 8]];
const FISH_BOOST_TABLE: readonly (readonly [number, number])[] = [[2, 30], [3, 25], [4, 15], [5, 12], [6, 7], [7, 5], [8, 4], [10, 2]];
const FISH_TABLES: Record<IcefishFish, readonly (readonly [number, number])[]> = {
  blue: [[3, 220], [4, 180], [5, 150], [6, 110], [8, 90], [10, 80], [12, 50], [15, 40], [20, 30], [25, 20], [30, 12], [40, 9], [50, 5], [75, 3], [100, 1]],
  orange: [[4, 170], [5, 150], [7, 130], [10, 120], [12, 95], [15, 80], [20, 65], [25, 50], [30, 35], [40, 28], [50, 20], [75, 14], [100, 9], [150, 5], [200, 3]],
  red: [[10, 200], [15, 170], [20, 140], [25, 115], [30, 95], [40, 80], [50, 65], [75, 45], [100, 35], [150, 22], [200, 15], [250, 8], [300, 6], [400, 3], [500, 1]],
};

export interface IcefishCheck { commitOk: boolean; segment: number; leaf: LeafBoost; fish: FishBoost | null; school: number[] | null; caught: number | null }

/**
 * The server's recipe: HMAC-SHA256 keyed by the seed over "roundId:label:n", first 32 bits, rejection-sampled; every
 * label keeps its own count. "segment" picks the stop; "leaf-boost-segment" and "leaf-boost" the leaf boost;
 * "fish-boost", "fish-boost-fish" and "fish-boost-mult" the fish boost; "fish-school" and "fish-caught" the fishing.
 * Null without Web Crypto (an insecure origin).
 */
export async function verifyRound(round: IcefishRound, wheel: readonly IcefishSpot[]): Promise<IcefishCheck | null> {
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
  const segment = await below('segment', wheel.length);
  const leaves = wheel.map((spot, index) => (isLeaf(spot) ? index : -1)).filter(index => index >= 0);
  const leaf = { segment: leaves[await below('leaf-boost-segment', leaves.length)]!, multiplier: await weighted('leaf-boost', LEAF_BOOST_TABLE) };
  const fish = await below('fish-boost', 2) === 0
    ? { fish: FISH[await below('fish-boost-fish', FISH.length)]!, multiplier: await weighted('fish-boost-mult', FISH_BOOST_TABLE) }
    : null;
  const stop = wheel[segment];
  let school: number[] | null = null;
  let caught: number | null = null;
  if (stop && isFish(stop)) {
    school = [];
    for (let i = 0; i < 5; i++) school.push(await weighted('fish-school', FISH_TABLES[stop]));
    caught = await below('fish-caught', 5);
  }
  const commit = hex(await subtle.digest('SHA-256', encoder.encode(seed)));
  return { commitOk: commit === round.fairness.seedCommit.toLowerCase(), segment, leaf, fish, school, caught };
}
