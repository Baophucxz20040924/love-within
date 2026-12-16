import type { SeedStream } from './rng.js';
import {
  BASE_STRIPS, CELL_COUNT, COLUMN_HEIGHTS, COLUMN_OFFSETS, COLUMNS, FRAME, FRAME_CHANCE_BASE, FRAME_CHANCE_FREE, FRAME_COLUMNS,
  FRAME_DENOMINATOR, FREE_SPINS_BASE, FREE_SPINS_MAX, FREE_SPINS_PER_EXTRA_SCATTER, FREE_SPINS_RETRIGGER, FREE_START_STEP, FREE_STRIPS,
  MATH_HASH, MATH_VERSION, MAX_CASCADES, MAX_WIN_MULTIPLIER, MIN_MATCH_COLUMNS, MULTIPLIER_STEPS, PAYING_SYMBOLS, PAYTABLE, SCATTER,
  SCATTER_TRIGGER, WILD,
} from './mathV1.js';

/**
 * Ember Slot engine: one call resolves a whole spin, including the free spin feature it may open. Pure and
 * deterministic: the same seed stream and bet always give the same script. The browser replays the script and can
 * recompute it with the revealed seed (frontend/src/features/cards/slotEngine.ts mirrors this file).
 *
 * Random draws, in order, per spin: for each column left to right, one stop position on that column's strip, then
 * one frame roll for every landing cell on a frame column that is not a scatter. Each cascade draws one frame roll
 * per new cell on a frame column (top to bottom) in the same way. Nothing else consumes randomness.
 */

export interface SlotWin {
  symbol: number;
  /** Matching columns counted from the left (3..6). */
  columns: number;
  ways: number;
  /** Cell indexes (column-major, see COLUMN_OFFSETS) that take part in this win. */
  cells: number[];
  /** Ember before the step multiplier. */
  amount: number;
}

export interface SlotStep {
  /** The 24 cells evaluated in this step. `cell % FRAME` is the symbol, `cell >= FRAME` means a fire frame. */
  grid: number[];
  multiplier: number;
  wins: SlotWin[];
  /** Cells whose framed symbol burns into a Wild instead of exploding. */
  wilds: number[];
  /** Ember credited by this step after the multiplier and the global cap. */
  win: number;
}

export interface SlotRound {
  steps: SlotStep[];
  win: number;
  /** Scatters on the final grid. */
  scatters: number;
  /** Free spins this round added to the feature (0 if none). */
  awarded: number;
}

export interface SlotSpinResult {
  bet: number;
  mathVersion: string;
  mathHash: string;
  base: SlotRound;
  free: SlotRound[];
  freeSpinsTotal: number;
  totalWin: number;
  /** Highest multiplier applied to a winning step. */
  maxMultiplier: number;
  capped: boolean;
  /** Random words consumed (diagnostics, golden vectors). */
  draws: number;
}

interface Mode { strips: readonly (readonly number[])[]; frameChance: number; startStep: number }
const BASE_MODE: Mode = { strips: BASE_STRIPS, frameChance: FRAME_CHANCE_BASE, startStep: 0 };
const FREE_MODE: Mode = { strips: FREE_STRIPS, frameChance: FRAME_CHANCE_FREE, startStep: FREE_START_STEP };
const IS_FRAME_COLUMN = COLUMN_HEIGHTS.map((_, column) => FRAME_COLUMNS.includes(column));

interface Budget { cap: number; total: number; capped: boolean }

function land(stream: SeedStream, mode: Mode, column: number, symbol: number): number {
  if (!IS_FRAME_COLUMN[column] || symbol === SCATTER) return symbol;
  return stream.int(FRAME_DENOMINATOR) < mode.frameChance ? symbol + FRAME : symbol;
}

/** Ways evaluation of one grid. Exported for tests; `spin` is the only entry point the service uses. */
export function evaluate(grid: number[], bet: number): SlotWin[] {
  const wins: SlotWin[] = [];
  const count = new Array<number>(COLUMNS);
  for (let symbol = 0; symbol < PAYING_SYMBOLS; symbol++) {
    let columns = 0;
    let ways = 1;
    for (let column = 0; column < COLUMNS; column++) {
      const offset = COLUMN_OFFSETS[column];
      const height = COLUMN_HEIGHTS[column];
      let matches = 0;
      for (let row = 0; row < height; row++) {
        const value = grid[offset + row] % FRAME;
        if (value === symbol || value === WILD) matches++;
      }
      if (matches === 0) break;
      count[column] = matches;
      columns++;
      ways *= matches;
    }
    if (columns < MIN_MATCH_COLUMNS) continue;
    const cells: number[] = [];
    for (let column = 0; column < columns; column++) {
      const offset = COLUMN_OFFSETS[column];
      for (let row = 0; row < COLUMN_HEIGHTS[column]; row++) {
        const value = grid[offset + row] % FRAME;
        if (value === symbol || value === WILD) cells.push(offset + row);
      }
    }
    const pay = PAYTABLE[symbol][columns - MIN_MATCH_COLUMNS];
    wins.push({ symbol, columns, ways, cells, amount: (pay * ways * bet) / 10 });
  }
  return wins;
}

function playRound(stream: SeedStream, bet: number, mode: Mode, budget: Budget): SlotRound {
  const grid = new Array<number>(CELL_COUNT);
  const cursor = new Array<number>(COLUMNS);
  for (let column = 0; column < COLUMNS; column++) {
    const strip = mode.strips[column];
    const stop = stream.int(strip.length);
    cursor[column] = stop;
    const offset = COLUMN_OFFSETS[column];
    for (let row = 0; row < COLUMN_HEIGHTS[column]; row++) {
      grid[offset + row] = land(stream, mode, column, strip[(stop + row) % strip.length]);
    }
  }

  const steps: SlotStep[] = [];
  let roundWin = 0;
  let stepIndex = mode.startStep;
  const removed = new Array<boolean>(CELL_COUNT);
  for (let cascade = 0; cascade < MAX_CASCADES; cascade++) {
    const multiplier = MULTIPLIER_STEPS[Math.min(stepIndex, MULTIPLIER_STEPS.length - 1)];
    const wins = budget.capped ? [] : evaluate(grid, bet);
    const step: SlotStep = { grid: grid.slice(), multiplier, wins, wilds: [], win: 0 };
    steps.push(step);
    if (wins.length === 0) break;

    let amount = 0;
    for (const win of wins) amount += win.amount;
    let stepWin = amount * multiplier;
    if (budget.total + stepWin >= budget.cap) {
      stepWin = budget.cap - budget.total;
      budget.capped = true;
    }
    budget.total += stepWin;
    step.win = stepWin;
    roundWin += stepWin;

    removed.fill(false);
    for (const win of wins) {
      for (const cell of win.cells) {
        if (removed[cell]) continue;
        if (grid[cell] >= FRAME) {
          grid[cell] = WILD;
          step.wilds.push(cell);
        } else {
          removed[cell] = true;
        }
      }
    }
    // A framed cell shared by two wins is only burned once; `removed` already skips it on the second pass.
    for (const cell of step.wilds) removed[cell] = false;
    step.wilds.sort((a, b) => a - b);

    if (budget.capped) break;

    for (let column = 0; column < COLUMNS; column++) {
      const offset = COLUMN_OFFSETS[column];
      const height = COLUMN_HEIGHTS[column];
      let write = height - 1;
      for (let row = height - 1; row >= 0; row--) {
        if (removed[offset + row]) continue;
        grid[offset + write] = grid[offset + row];
        write--;
      }
      const strip = mode.strips[column];
      for (let row = write; row >= 0; row--) {
        cursor[column] = (cursor[column] - 1 + strip.length) % strip.length;
        grid[offset + row] = land(stream, mode, column, strip[cursor[column]]);
      }
    }
    stepIndex++;
  }

  let scatters = 0;
  for (let cell = 0; cell < CELL_COUNT; cell++) if (grid[cell] === SCATTER) scatters++;
  return { steps, win: roundWin, scatters, awarded: 0 };
}

function freeSpinsFor(scatters: number, retrigger: boolean): number {
  if (scatters < SCATTER_TRIGGER) return 0;
  return (retrigger ? FREE_SPINS_RETRIGGER : FREE_SPINS_BASE) + FREE_SPINS_PER_EXTRA_SCATTER * (scatters - SCATTER_TRIGGER);
}

function maxMultiplierOf(rounds: SlotRound[]): number {
  let max = 0;
  for (const round of rounds) for (const step of round.steps) if (step.wins.length && step.multiplier > max) max = step.multiplier;
  return max;
}

export function spin(stream: SeedStream, bet: number): SlotSpinResult {
  if (!Number.isSafeInteger(bet) || bet <= 0 || bet % 10 !== 0) throw new RangeError('bet must be a positive multiple of 10');
  const budget: Budget = { cap: bet * MAX_WIN_MULTIPLIER, total: 0, capped: false };
  const base = playRound(stream, bet, BASE_MODE, budget);
  base.awarded = freeSpinsFor(base.scatters, false);
  const free: SlotRound[] = [];
  let freeSpinsTotal = Math.min(FREE_SPINS_MAX, base.awarded);
  for (let index = 0; index < freeSpinsTotal && !budget.capped; index++) {
    const round = playRound(stream, bet, FREE_MODE, budget);
    const added = Math.min(FREE_SPINS_MAX - freeSpinsTotal, freeSpinsFor(round.scatters, true));
    round.awarded = added;
    freeSpinsTotal += added;
    free.push(round);
  }
  return {
    bet, mathVersion: MATH_VERSION, mathHash: MATH_HASH, base, free, freeSpinsTotal,
    totalWin: budget.total, maxMultiplier: maxMultiplierOf([base, ...free]), capped: budget.capped, draws: stream.drawn,
  };
}

/** Compact statistics of one result for simulations and monitoring. */
export function summarize(result: SlotSpinResult) {
  let cascades = 0;
  for (const step of result.base.steps) if (step.wins.length) cascades++;
  return {
    bet: result.bet, win: result.totalWin, baseWin: result.base.win, freeWin: result.totalWin - result.base.win,
    hit: result.totalWin > 0, baseCascades: cascades, freeSpins: result.freeSpinsTotal, maxMultiplier: result.maxMultiplier, capped: result.capped,
  };
}
