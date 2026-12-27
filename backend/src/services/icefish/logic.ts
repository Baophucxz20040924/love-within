import { SeedStream } from '../shared/seedStream.js';

/**
 * Câu Cá Băng (plan/EMBER_ICEFISH.md): a 53-segment wheel of two leaves and three fish, a boost dropped on one leaf
 * segment (and, about every other round, on every segment of one fish) before each spin, and the fishing game a fish
 * segment opens. Everything about a round is drawn from its own server seed when the round opens, so the whole round
 * can be replayed from the seed published after it. The draws are plain random for fun: nothing here is tuned
 * towards a return.
 */
export const ICEFISH_ALGORITHM = 'hmac-sha256-icefish-v1';

export type Leaf = 'leaf1' | 'leaf2';
export type Fish = 'blue' | 'orange' | 'red';
export type IcefishSpot = Leaf | Fish;
export const LEAVES: readonly Leaf[] = ['leaf1', 'leaf2'];
export const FISH: readonly Fish[] = ['blue', 'orange', 'red'];
/** The five betting spots, in the board's order. */
export const ICEFISH_SPOTS: readonly IcefishSpot[] = ['leaf1', 'leaf2', 'blue', 'orange', 'red'];
export type IcefishStakes = Partial<Record<IcefishSpot, number>>;
export const isIcefishSpot = (value: string): value is IcefishSpot => (ICEFISH_SPOTS as readonly string[]).includes(value);
export const isFish = (spot: IcefishSpot): spot is Fish => (FISH as readonly string[]).includes(spot);
export const isLeaf = (spot: IcefishSpot): spot is Leaf => (LEAVES as readonly string[]).includes(spot);

/** A leaf pays "1 to 1" before any boost. */
export const LEAF_PAYS = 1;

const L1 = 'leaf1';
const L2 = 'leaf2';
/**
 * The wheel clockwise from the top: Cá Đỏ at the top, the seven fish spread evenly (Cá Xanh ×4, Cá Cam ×2, Cá Đỏ ×1)
 * and the leaves alternating between them (Lá 1 ×23, Lá 2 ×23).
 */
export const WHEEL: readonly IcefishSpot[] = [
  'red', L1, L2, L1, L2, L1, L2, L1, 'blue', L2, L1, L2, L1, L2, L1, 'orange', L2, L1, L2, L1, L2, L1, L2, 'blue',
  L1, L2, L1, L2, L1, L2, 'blue', L1, L2, L1, L2, L1, L2, L1, 'orange', L2, L1, L2, L1, L2, L1, 'blue', L2, L1, L2, L1, L2, L1, L2,
];

/** Every round one leaf segment gets a boost (value, weight). */
const LEAF_BOOST_TABLE: readonly (readonly [number, number])[] = [[3, 35], [4, 25], [5, 20], [7, 12], [10, 8]];
export const LEAF_BOOSTS = LEAF_BOOST_TABLE.map(([value]) => value);
/** About every other round every segment of one fish (picked evenly) gets a boost. */
const FISH_BOOST_ODDS = 2;
const FISH_BOOST_TABLE: readonly (readonly [number, number])[] = [[2, 30], [3, 25], [4, 15], [5, 12], [6, 7], [7, 5], [8, 4], [10, 2]];
export const FISH_BOOSTS = FISH_BOOST_TABLE.map(([value]) => value);

/** What a caught fish is worth (value, weight), before a boost; low values come up most. */
export const FISH_TABLES: Record<Fish, readonly (readonly [number, number])[]> = {
  blue: [[3, 220], [4, 180], [5, 150], [6, 110], [8, 90], [10, 80], [12, 50], [15, 40], [20, 30], [25, 20], [30, 12], [40, 9], [50, 5], [75, 3], [100, 1]],
  orange: [[4, 170], [5, 150], [7, 130], [10, 120], [12, 95], [15, 80], [20, 65], [25, 50], [30, 35], [40, 28], [50, 20], [75, 14], [100, 9], [150, 5], [200, 3]],
  red: [[10, 200], [15, 170], [20, 140], [25, 115], [30, 95], [40, 80], [50, 65], [75, 45], [100, 35], [150, 22], [200, 15], [250, 8], [300, 6], [400, 3], [500, 1]],
};
/** Each fish's values from low to high: the meter climbs through them while the fish is reeled in. */
export const FISH_LADDERS: Record<Fish, number[]> = {
  blue: FISH_TABLES.blue.map(([value]) => value),
  orange: FISH_TABLES.orange.map(([value]) => value),
  red: FISH_TABLES.red.map(([value]) => value),
};
/** Fish swimming under the ice in the fishing game; one of them bites. */
export const SCHOOL_SIZE = 5;

export interface LeafBoost { segment: number; multiplier: number }
export interface FishBoost { fish: Fish; multiplier: number }

/** The fishing game: the school under the ice (values before the boost), the one that bites, and what it is worth. */
export interface FishingScript {
  fish: Fish;
  /** The fish boost on this fish this round (1 when none). */
  boost: number;
  school: number[];
  caught: number;
  /** The caught fish's own value; `multiplier` is it times the boost. */
  value: number;
  multiplier: number;
  /** Share of the reel (0.55..0.9) at which the meter reaches the multiplier; only the look. */
  reach: number;
}

export interface IcefishScript {
  segment: number;
  /** Where in its segment the flapper stops, 0..1 (for the look only). */
  offset: number;
  outcome: IcefishSpot;
  leafBoost: LeafBoost;
  fishBoost: FishBoost | null;
  fishing?: FishingScript;
}

/** Test runs only: the kind of segment to stop on ("leaf": either leaf), and a boost to put on it. */
export interface IcefishForce { outcome: IcefishSpot | 'leaf'; boost?: number }

function fishing(stream: SeedStream, fish: Fish, boost: number): FishingScript {
  const school = Array.from({ length: SCHOOL_SIZE }, () => stream.weighted('fish-school', FISH_TABLES[fish]));
  const caught = stream.below('fish-caught', SCHOOL_SIZE);
  const reach = 0.55 + stream.below('fish-reach', 36) / 100;
  const value = school[caught]!;
  return { fish, boost, school, caught, value, multiplier: value * boost, reach: Math.round(reach * 100) / 100 };
}

/** The whole round from its seed. Labels are the published recipe; each keeps its own count. */
export function buildScript(serverSeed: string, roundId: string, force?: IcefishForce): IcefishScript {
  const stream = new SeedStream(serverSeed, roundId);
  const wanted = force?.outcome;
  const candidates = wanted ? WHEEL.map((spot, index) => ((wanted === 'leaf' ? isLeaf(spot) : spot === wanted) ? index : -1)).filter(index => index >= 0) : null;
  const segment = candidates?.length ? candidates[stream.below('segment', candidates.length)]! : stream.below('segment', WHEEL.length);
  const offset = 0.15 + stream.below('segment-offset', 1000) * 0.0007;
  const leafSegments = WHEEL.map((spot, index) => (isLeaf(spot) ? index : -1)).filter(index => index >= 0);
  let leafBoost: LeafBoost = { segment: leafSegments[stream.below('leaf-boost-segment', leafSegments.length)]!, multiplier: stream.weighted('leaf-boost', LEAF_BOOST_TABLE) };
  let fishBoost: FishBoost | null = stream.below('fish-boost', FISH_BOOST_ODDS) === 0
    ? { fish: FISH[stream.below('fish-boost-fish', FISH.length)]!, multiplier: stream.weighted('fish-boost-mult', FISH_BOOST_TABLE) }
    : null;
  const outcome = WHEEL[segment]!;
  if (force?.boost) {
    if (isLeaf(outcome)) leafBoost = { segment, multiplier: force.boost };
    else fishBoost = { fish: outcome, multiplier: force.boost };
  }
  const script: IcefishScript = { segment, offset: Math.round(offset * 1000) / 1000, outcome, leafBoost, fishBoost };
  if (isFish(outcome)) script.fishing = fishing(stream, outcome, fishBoost?.fish === outcome ? fishBoost.multiplier : 1);
  return script;
}

/** The boost on the segment the wheel stopped on (1 when there is none). */
export function landedBoost(script: IcefishScript): number {
  if (isLeaf(script.outcome)) return script.leafBoost.segment === script.segment ? script.leafBoost.multiplier : 1;
  return script.fishBoost?.fish === script.outcome ? script.fishBoost.multiplier : 1;
}

/** What one Ember on `spot` wins on top of being returned (0 when it lost). */
export function winMultiple(script: IcefishScript, spot: IcefishSpot): number {
  if (spot !== script.outcome) return 0;
  if (isLeaf(spot)) return LEAF_PAYS * landedBoost(script);
  return script.fishing!.multiplier;
}

/** What a slip pays back, stakes included. No cap. */
export function payoutFor(stakes: IcefishStakes, script: IcefishScript): number {
  let total = 0;
  for (const spot of ICEFISH_SPOTS) {
    const stake = stakes[spot] ?? 0;
    const multiple = stake > 0 ? winMultiple(script, spot) : 0;
    if (multiple > 0) total += stake * (multiple + 1);
  }
  return total;
}

export const stakeTotal = (stakes: IcefishStakes) => ICEFISH_SPOTS.reduce((sum, spot) => sum + (stakes[spot] ?? 0), 0);

/** How long each part runs (ms); the client plays its animation on the same marks. */
export const TIMING = {
  /** Betting closes, then the boosts land. */
  revealDelay: 400,
  boosts: 2_800,
  spin: 5_500,
  /** A leaf: the result right after the wheel stops. */
  leafResult: 600,
  /** A fish: a moment to show which one, then the lake. */
  bonusIntro: 2_200,
  lake: 2_500,
  bite: 1_800,
  reel: 7_000,
  catch: 1_700,
  /** The result stays on screen this long before the next round opens. */
  show: 4_500,
  bonusShow: 5_500,
} as const;

export interface IcefishTimeline { revealAt: number; spinAt: number; stopAt: number; bonusAt: number | null; resultAt: number; endsAt: number }

/** Every length is fixed by the kind of segment, which shows when the wheel starts to spin. */
export function timeline(script: IcefishScript, lockAt: number): IcefishTimeline {
  const revealAt = lockAt + TIMING.revealDelay;
  const spinAt = revealAt + TIMING.boosts;
  const stopAt = spinAt + TIMING.spin;
  if (isLeaf(script.outcome)) {
    const resultAt = stopAt + TIMING.leafResult;
    return { revealAt, spinAt, stopAt, bonusAt: null, resultAt, endsAt: resultAt + TIMING.show };
  }
  const bonusAt = stopAt + TIMING.bonusIntro;
  const resultAt = bonusAt + TIMING.lake + TIMING.bite + TIMING.reel + TIMING.catch;
  return { revealAt, spinAt, stopAt, bonusAt, resultAt, endsAt: resultAt + TIMING.bonusShow };
}

/** Parses ICEFISH_TEST_FORCE items: a spot ("leaf1", "red") or "leaf", optionally with a boost on it: "red/x5". */
export function parseForce(item: string): IcefishForce | null {
  const [kind, boost] = item.split('/').map(part => part.trim());
  if (!kind || (kind !== 'leaf' && !isIcefishSpot(kind))) return null;
  if (boost === undefined) return { outcome: kind as IcefishSpot | 'leaf' };
  const match = /^x(\d+)$/.exec(boost);
  const multiplier = match ? Number(match[1]) : NaN;
  const allowed = kind === 'leaf' || isLeaf(kind as IcefishSpot) ? LEAF_BOOSTS : FISH_BOOSTS;
  return allowed.includes(multiplier) ? { outcome: kind as IcefishSpot | 'leaf', boost: multiplier } : null;
}
