import { SeedStream } from '../shared/seedStream.js';

/**
 * Funky Ember (plan/EMBER_FUNKY.md): a 64-segment disco wheel (1, twelve letters, four bonus games), a few stage
 * lights that drop a multiplier on wheel segments before every spin, and the bonus games' scripts. Everything about a
 * round is drawn from its own server seed when the round opens (players' glass and ladder picks aside), so the whole
 * round can be replayed from the seed published after it. The draws are plain random; the ladder's bag and the two
 * dance floors are set so those games give back a little less than is staked on them (v2; v1 paid several times it).
 */
export const FUNKY_ALGORITHM = 'hmac-sha256-funky-v2';

/** Twelve different letters, read as three words: FUNK · BEAT · GLOW. */
export const LETTERS = ['F', 'U', 'N', 'K', 'B', 'E', 'A', 'T', 'G', 'L', 'O', 'W'] as const;
export type Letter = (typeof LETTERS)[number];
export type FunkyBonus = 'bar' | 'disco' | 'ladder' | 'vip';
export type FunkySpot = '1' | Letter | FunkyBonus;
export const BONUS_SPOTS: readonly FunkyBonus[] = ['bar', 'disco', 'ladder', 'vip'];
/** The 17 betting spots: 1, the twelve letters, the four bonus games. */
export const FUNKY_SPOTS: readonly FunkySpot[] = ['1', ...LETTERS, ...BONUS_SPOTS];
export type FunkyStakes = Partial<Record<FunkySpot, number>>;
export const isFunkySpot = (value: string): value is FunkySpot => (FUNKY_SPOTS as readonly string[]).includes(value);
export const isBonus = (spot: FunkySpot): spot is FunkyBonus => (BONUS_SPOTS as readonly string[]).includes(spot);
export const isLetter = (spot: FunkySpot): spot is Letter => (LETTERS as readonly string[]).includes(spot);

/** "N to 1" before any stage light. */
export const ONE_PAYS = 1;
export const LETTER_PAYS = 25;

/**
 * The wheel clockwise from the top: 1 ×28, each letter ×2 (24), Quầy Lửa ×6, Vũ Trường ×3, Leo Thang ×2, Vũ Trường
 * VIP ×1. The two segments of a letter sit far apart.
 */
export const WHEEL: readonly FunkySpot[] = [
  'vip', '1', 'F', '1', 'B', 'bar', '1', 'G', '1', 'U', '1', 'disco', 'E', '1', 'L', '1', 'bar', '1', 'N', '1', 'A', 'ladder', '1', 'O', '1', 'K', '1', 'bar', 'T', '1', 'W', '1',
  'disco', '1', 'N', '1', 'A', 'bar', '1', 'O', '1', 'K', '1', 'ladder', 'T', '1', 'W', '1', 'bar', '1', 'F', '1', 'B', 'disco', '1', 'G', '1', 'U', '1', 'bar', 'E', '1', 'L', '1',
];

/** Stage lights: how many segments get a multiplier each spin (count, weight), and the multipliers (value, weight). */
const LIGHT_COUNTS: readonly (readonly [number, number])[] = [[1, 30], [2, 35], [3, 25], [4, 10]];
const LIGHT_TABLE: readonly (readonly [number, number])[] = [[2, 30], [3, 22], [5, 18], [7, 10], [10, 8], [15, 5], [20, 3], [25, 2], [50, 2]];
export const LIGHT_MULTIPLIERS = LIGHT_TABLE.map(([value]) => value);

/** The three colours of Quầy Lửa's glasses and of Leo Thang's ladders. */
export const COLORS = ['blue', 'gold', 'purple'] as const;
export type FunkyColor = (typeof COLORS)[number];

/** Quầy Lửa: each glass 2×–20×; about one round in three one glass gets an extra ×2 or ×3. */
const GLASS_TABLE: readonly (readonly [number, number])[] = [[2, 30], [3, 25], [4, 20], [5, 18], [6, 12], [7, 10], [8, 8], [10, 8], [12, 5], [15, 4], [20, 3]];
export interface BarScript { glasses: number[]; extra: { glass: number; factor: number } | null; values: number[] }

/** Leo Thang: 20 rungs; every ladder starts on the first. */
export const RUNGS = [5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 100, 150, 200, 250, 300, 500, 600, 700, 800, 1000] as const;
/** The bag: per colour 14 one-step and 6 two-step balls, and 30 black ones (90 in all). Four black balls end it. */
const STEP_ONE_BALLS = 14;
const STEP_TWO_BALLS = 6;
const BLACK_BALLS = 30;
export const BLACKS_TO_END = 4;
/** Balls drawn at most (the lights go out after the last one). */
export const MAX_BALLS = 45;
/** A ball: a colour and how many rungs it climbs, or a black one. */
export type Ball = { color: number; step: 1 | 2 } | 'black';
export interface LadderScript { balls: Ball[]; rungs: number[]; results: number[] }

/**
 * Vũ Trường and Vũ Trường VIP: a floor of squares with multipliers and two ×2 squares; the dancer starts in the
 * middle; a wheel of 8 arrows (up, right, down, left, twice each) sends them one square at a time; the first visit to
 * a square adds its multiplier to the sum, the first visit to a ×2 square doubles the end total (a square visited
 * again adds nothing); stepping off the floor ends it.
 */
export interface FloorShape { width: number; height: number; rows: readonly number[] }
export const DISCO_FLOOR: FloorShape = { width: 7, height: 7, rows: [3, 5, 7, 7, 7, 5, 3] };
export const VIP_FLOOR: FloorShape = { width: 9, height: 7, rows: [9, 9, 9, 9, 9, 9, 9] };
const DISCO_TABLE: readonly (readonly [number, number])[] = [[1, 70], [2, 20], [3, 7], [5, 3]];
const VIP_TABLE: readonly (readonly [number, number])[] = [[1, 30], [2, 30], [3, 20], [5, 12], [10, 6], [25, 2]];
export const DOUBLE_SQUARES = 2;
export const MAX_STEPS = 40;
/** The arrow wheel clockwise from the top: up, right, down, left, twice. */
export const ARROWS = ['up', 'right', 'down', 'left', 'up', 'right', 'down', 'left'] as const;
const MOVES: Record<(typeof ARROWS)[number], readonly [number, number]> = { up: [0, -1], right: [1, 0], down: [0, 1], left: [-1, 0] };
/** A square: its multiplier, a ×2 square, or no square (outside the floor's shape). */
export type Square = number | 'double' | null;
/** One step: the arrow segment the wheel stopped on, and the square the dancer moved to (null: off the floor). */
export interface DiscoStep { arrow: number; to: number | null }
export interface DiscoScript { width: number; height: number; squares: Square[]; start: number; steps: DiscoStep[]; sum: number; doubles: number; total: number }

/** A stage light: a wheel segment and its multiplier for this spin. */
export interface Light { segment: number; multiplier: number }

export interface FunkyScript {
  segment: number;
  /** Where in its segment the pointer stops, 0..1 (for the look only). */
  offset: number;
  outcome: FunkySpot;
  lights: Light[];
  bar?: BarScript;
  ladder?: LadderScript;
  disco?: DiscoScript;
}

/** Test runs only: the kind of segment to stop on ("letter": any letter), and a light to put on it. */
export interface FunkyForce { outcome: FunkySpot | 'letter'; light?: number }

function bar(stream: SeedStream): BarScript {
  const glasses = COLORS.map(() => stream.weighted('bar-glass', GLASS_TABLE));
  const extra = stream.below('bar-extra', 3) === 0
    ? { glass: stream.below('bar-extra-glass', COLORS.length), factor: stream.weighted('bar-extra-factor', [[2, 70], [3, 30]] as const) }
    : null;
  return { glasses, extra, values: glasses.map((value, index) => (extra?.glass === index ? value * extra.factor : value)) };
}

function ladder(stream: SeedStream): LadderScript {
  const bag: Ball[] = [];
  for (let color = 0; color < COLORS.length; color++) {
    for (let i = 0; i < STEP_ONE_BALLS; i++) bag.push({ color, step: 1 });
    for (let i = 0; i < STEP_TWO_BALLS; i++) bag.push({ color, step: 2 });
  }
  for (let i = 0; i < BLACK_BALLS; i++) bag.push('black');
  const rungs = COLORS.map(() => 0);
  const balls: Ball[] = [];
  let blacks = 0;
  const top = RUNGS.length - 1;
  while (blacks < BLACKS_TO_END && balls.length < MAX_BALLS && rungs.some(rung => rung < top)) {
    const ball = bag.splice(stream.below('ladder-ball', bag.length), 1)[0]!;
    balls.push(ball);
    if (ball === 'black') blacks += 1;
    else rungs[ball.color] = Math.min(top, rungs[ball.color]! + ball.step);
  }
  return { balls, rungs, results: rungs.map(rung => RUNGS[rung]!) };
}

/** The squares of a floor in reading order: null outside its shape (each row is centred). */
export function floorMask(shape: FloorShape): boolean[] {
  const mask: boolean[] = [];
  for (let y = 0; y < shape.height; y++) {
    const width = shape.rows[y]!;
    const left = (shape.width - width) / 2;
    for (let x = 0; x < shape.width; x++) mask.push(x >= left && x < left + width);
  }
  return mask;
}

function disco(stream: SeedStream, vip: boolean): DiscoScript {
  const shape = vip ? VIP_FLOOR : DISCO_FLOOR;
  const table = vip ? VIP_TABLE : DISCO_TABLE;
  const prefix = vip ? 'vip' : 'disco';
  const mask = floorMask(shape);
  const start = Math.floor(shape.height / 2) * shape.width + Math.floor(shape.width / 2);
  const squares: Square[] = mask.map((inside, index) => (!inside ? null : index === start ? 0 : stream.weighted(`${prefix}-square`, table)));
  const open = squares.map((square, index) => (square !== null && index !== start ? index : -1)).filter(index => index >= 0);
  for (let i = 0; i < DOUBLE_SQUARES; i++) squares[open.splice(stream.below(`${prefix}-double`, open.length), 1)[0]!] = 'double';
  const steps: DiscoStep[] = [];
  const visited = new Set<number>([start]);
  let at = start;
  let sum = 0;
  let doubles = 0;
  while (steps.length < MAX_STEPS) {
    const arrow = stream.below(`${prefix}-arrow`, ARROWS.length);
    const [dx, dy] = MOVES[ARROWS[arrow]!];
    const x = (at % shape.width) + dx;
    const y = Math.floor(at / shape.width) + dy;
    const to = x >= 0 && x < shape.width && y >= 0 && y < shape.height && squares[y * shape.width + x] !== null ? y * shape.width + x : null;
    steps.push({ arrow, to });
    if (to === null) break;
    at = to;
    if (visited.has(to)) continue;
    visited.add(to);
    const square = squares[to]!;
    if (square === 'double') doubles += 1;
    else sum += square;
  }
  // At least ×1, so a dance that only found ×2 squares still pays.
  return { width: shape.width, height: shape.height, squares, start, steps, sum, doubles, total: Math.max(1, sum) * 2 ** doubles };
}

/** The whole round from its seed. Labels are the published recipe; each keeps its own count. */
export function buildScript(serverSeed: string, roundId: string, force?: FunkyForce): FunkyScript {
  const stream = new SeedStream(serverSeed, roundId);
  const wanted = force?.outcome;
  const candidates = wanted ? WHEEL.map((spot, index) => ((wanted === 'letter' ? isLetter(spot) : spot === wanted) ? index : -1)).filter(index => index >= 0) : null;
  const segment = candidates?.length ? candidates[stream.below('segment', candidates.length)]! : stream.below('segment', WHEEL.length);
  const offset = 0.15 + stream.below('segment-offset', 1000) * 0.0007;
  const count = stream.weighted('lights', LIGHT_COUNTS);
  const left = WHEEL.map((_, index) => index);
  const lights: Light[] = [];
  for (let i = 0; i < count; i++) {
    const lit = left.splice(stream.below('light-segment', left.length), 1)[0]!;
    lights.push({ segment: lit, multiplier: stream.weighted('light-mult', LIGHT_TABLE) });
  }
  if (force?.light) {
    const index = lights.findIndex(light => light.segment === segment);
    if (index >= 0) lights[index] = { segment, multiplier: force.light };
    else lights[0] = { segment, multiplier: force.light };
  }
  const outcome = WHEEL[segment]!;
  const script: FunkyScript = { segment, offset: Math.round(offset * 1000) / 1000, outcome, lights };
  if (outcome === 'bar') script.bar = bar(stream);
  if (outcome === 'ladder') script.ladder = ladder(stream);
  if (outcome === 'disco' || outcome === 'vip') script.disco = disco(stream, outcome === 'vip');
  return script;
}

export type PickKind = 'glass' | 'ladder';
/** A player's glass or ladder when they made no pick: drawn from the seed and their id, fixed before anyone sees it. */
export function defaultPick(serverSeed: string, roundId: string, kind: PickKind, userId: string): number {
  return new SeedStream(serverSeed, roundId).below(`pick:${kind}:${userId}`, COLORS.length);
}
export interface FunkyPicks { glass: number; ladder: number }

/** The stage light on the segment the wheel stopped on (1 when there is none). */
export const landedLight = (script: FunkyScript) => script.lights.find(light => light.segment === script.segment)?.multiplier ?? 1;

/** What one Ember on `spot` wins on top of being returned (0 when it lost). A light multiplies a bonus game's result. */
export function winMultiple(script: FunkyScript, spot: FunkySpot, picks: FunkyPicks): number {
  if (spot !== script.outcome) return 0;
  const light = landedLight(script);
  if (spot === '1') return ONE_PAYS * light;
  if (isLetter(spot)) return LETTER_PAYS * light;
  if (spot === 'bar') return script.bar!.values[picks.glass]! * light;
  if (spot === 'ladder') return script.ladder!.results[picks.ladder]! * light;
  return script.disco!.total * light;
}

/** What a slip pays back, stakes included. No cap. */
export function payoutFor(stakes: FunkyStakes, script: FunkyScript, picks: FunkyPicks): number {
  let total = 0;
  for (const spot of FUNKY_SPOTS) {
    const stake = stakes[spot] ?? 0;
    const multiple = stake > 0 ? winMultiple(script, spot, picks) : 0;
    if (multiple > 0) total += stake * (multiple + 1);
  }
  return total;
}

export const stakeTotal = (stakes: FunkyStakes) => FUNKY_SPOTS.reduce((sum, spot) => sum + (stakes[spot] ?? 0), 0);

/** Rounds whose stop an operator's steer changed after betting closed: the seed does not give their stop, and the seed check says so. */
export const FUNKY_STEERED_ALGORITHM = 'funky-steered-v1';
/** Scripts tried per spot when no free stop will do. */
const STEER_DRAWS = 8;

/** The most a script can pay these stakes, whichever glass or ladder their players pick. */
const mostPaid = (stakes: FunkyStakes, script: FunkyScript) => Math.max(...COLORS.map((_, pick) => payoutFor(stakes, script, { glass: pick, ladder: pick })));

/**
 * The script for a round that must not pay the steered players, given what they (`targets`) and everyone else
 * (`others`) have on each spot. The drawn script stays when it misses the steered players. Otherwise the wheel stops
 * on a spot they left free, every such segment equally likely, as long as the round then pays no more than was staked
 * on it: a stop that avoids one player is easy to guess, and without that limit anyone on the free spots would win at
 * will. When no free stop fits (the whole board backed, for one), it is the stop that costs least.
 */
export function steeredScript(serverSeed: string, roundId: string, drawn: FunkyScript, targets: FunkyStakes, others: FunkyStakes): FunkyScript {
  if (!targets[drawn.outcome]) return drawn;
  const id = `${roundId}:steer`;
  const stream = new SeedStream(serverSeed, id);
  const staked = stakeTotal(targets) + stakeTotal(others);
  const free = WHEEL.filter(spot => !targets[spot]);
  while (free.length) {
    const outcome = free.splice(stream.below('stop', free.length), 1)[0]!;
    const script = buildScript(serverSeed, `${id}:${free.length}`, { outcome });
    if (mostPaid(others, script) <= staked) return script;
  }
  const cost = (script: FunkyScript) => mostPaid(targets, script) + mostPaid(others, script);
  const tried = [drawn, ...FUNKY_SPOTS.flatMap(outcome => Array.from({ length: STEER_DRAWS }, (_, n) => buildScript(serverSeed, `${id}:${outcome}:${n}`, { outcome })))];
  const least = Math.min(...tried.map(cost));
  const cheapest = tried.filter(script => cost(script) === least);
  return cheapest[stream.below('least', cheapest.length)]!;
}

/** How long each part runs (ms); the client plays its animation on the same marks. */
export const TIMING = {
  /** Betting closes, then the stage lights drop their multipliers. */
  revealDelay: 500,
  lights: 3_000,
  spin: 6_000,
  /** 1 or a letter: result right after the wheel stops. */
  numberResult: 600,
  /** A bonus segment: a moment to show which game, then the game. */
  bonusIntro: 2_500,
  barReveal: 4_500,
  ladderIntro: 1_500,
  ladderBall: 700,
  ladderOutro: 1_500,
  /** Vũ Trường: the floor shows a moment before the first step; each step (the arrow wheel turning, then the dancer moving) is slow enough to follow. */
  discoIntro: 2_500,
  discoStep: 1_500,
  /** The result stays on screen this long before the next round opens. */
  show: 5_000,
} as const;

export interface FunkyTimeline { revealAt: number; spinAt: number; stopAt: number; bonusAt: number | null; pickEndsAt: number | null; resultAt: number; endsAt: number }

export function timeline(script: FunkyScript, lockAt: number, pickMs: number): FunkyTimeline {
  const revealAt = lockAt + TIMING.revealDelay;
  const spinAt = revealAt + TIMING.lights;
  const stopAt = spinAt + TIMING.spin;
  const marks = { revealAt, spinAt, stopAt };
  if (!isBonus(script.outcome)) {
    const resultAt = stopAt + TIMING.numberResult;
    return { ...marks, bonusAt: null, pickEndsAt: null, resultAt, endsAt: resultAt + TIMING.show };
  }
  const bonusAt = stopAt + TIMING.bonusIntro;
  let pickEndsAt: number | null = null;
  let resultAt: number;
  if (script.bar) { pickEndsAt = bonusAt + pickMs; resultAt = pickEndsAt + TIMING.barReveal; }
  else if (script.ladder) { pickEndsAt = bonusAt + pickMs; resultAt = pickEndsAt + TIMING.ladderIntro + script.ladder.balls.length * TIMING.ladderBall + TIMING.ladderOutro; }
  else resultAt = bonusAt + TIMING.discoIntro + script.disco!.steps.length * TIMING.discoStep;
  return { ...marks, bonusAt, pickEndsAt, resultAt, endsAt: resultAt + TIMING.show };
}

/** Parses FUNKY_TEST_FORCE items: a spot ("1", "F", "bar") or "letter", optionally with a light on it: "bar/x5". */
export function parseForce(item: string): FunkyForce | null {
  const [kind, light] = item.split('/').map(part => part.trim());
  if (!kind || (kind !== 'letter' && !isFunkySpot(kind))) return null;
  if (light === undefined) return { outcome: kind as FunkySpot | 'letter' };
  const match = /^x(\d+)$/.exec(light);
  const multiplier = match ? Number(match[1]) : NaN;
  return LIGHT_MULTIPLIERS.includes(multiplier) ? { outcome: kind as FunkySpot | 'letter', light: multiplier } : null;
}
