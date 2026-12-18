import type { SeedStream } from './rng.js';
import { CURRENT_MATH } from './math.js';
import type { HashedMathTable } from './table.js';

/**
 * Ember Slot engine: one call resolves a whole spin, including the free spin feature it may open. Pure and
 * deterministic: the same seed stream, bet and math table always give the same script. The browser replays the
 * script and can recompute it with the revealed seed (frontend/src/features/cards/slotEngine.ts mirrors this file).
 *
 * Random draws, in order, per spin: for each column left to right, one stop position on that column's strip, then
 * one frame roll for every landing cell on a frame column that is not a scatter. Each cascade draws one frame roll
 * per new cell on a frame column (top to bottom) in the same way. Nothing else consumes randomness.
 */

/** Wild and Scatter ids, and the frame marker: a cell value `>= FRAME` is a fire-framed symbol. Same in every table. */
export const WILD = 8;
export const SCATTER = 9;
export const FRAME = 10;
/** Safety bound on cascades within a spin. Real chains end long before this; it only guards the loop. */
const MAX_CASCADES = 64;

export interface SlotWin {
  symbol: number;
  /** Matching columns counted from the left (3..6). */
  columns: number;
  ways: number;
  /** Cell indexes (column-major) that take part in this win. */
  cells: number[];
  /** Ember before the step multiplier. */
  amount: number;
}

export interface SlotStep {
  /** The cells evaluated in this step. `cell % FRAME` is the symbol, `cell >= FRAME` means a fire frame. */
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
  /** Bought spin: cells where Moons were placed on the first grid. */
  placedScatters?: number[];
}

export interface SlotSpinResult {
  bet: number;
  /** Present on bought spins only, so base scripts are byte-for-byte what earlier versions produced. */
  mode?: SlotSpinMode;
  stake?: number;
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

interface Layout { heights: readonly number[]; offsets: number[]; cells: number; columns: number; frameColumn: boolean[] }
interface Mode { strips: readonly (readonly number[])[]; frameChance: number; startStep: number; buy?: boolean }
export type SlotSpinMode = 'base' | 'buy';
interface Budget { cap: number; total: number; capped: boolean }

const layouts = new WeakMap<HashedMathTable, Layout>();
function layoutOf(math: HashedMathTable): Layout {
  let layout = layouts.get(math);
  if (!layout) {
    const offsets: number[] = [];
    let cells = 0;
    for (const height of math.columnHeights) { offsets.push(cells); cells += height; }
    layout = { heights: math.columnHeights, offsets, cells, columns: math.columnHeights.length, frameColumn: math.columnHeights.map((_, column) => math.frameColumns.includes(column)) };
    layouts.set(math, layout);
  }
  return layout;
}

function land(stream: SeedStream, math: HashedMathTable, layout: Layout, mode: Mode, column: number, symbol: number): number {
  if (!layout.frameColumn[column] || symbol === SCATTER) return symbol;
  return stream.int(math.frameDenominator) < mode.frameChance ? symbol + FRAME : symbol;
}

/** Ways evaluation of one grid. Exported for tests; `spin` is the only entry point the service uses. */
export function evaluate(grid: number[], bet: number, math: HashedMathTable = CURRENT_MATH): SlotWin[] {
  const { heights, offsets, columns: columnCount } = layoutOf(math);
  const wins: SlotWin[] = [];
  for (let symbol = 0; symbol < math.paytable.length; symbol++) {
    let columns = 0;
    let ways = 1;
    for (let column = 0; column < columnCount; column++) {
      let matches = 0;
      for (let row = 0; row < heights[column]; row++) {
        const value = grid[offsets[column] + row] % FRAME;
        if (value === symbol || value === WILD) matches++;
      }
      if (matches === 0) break;
      columns++;
      ways *= matches;
    }
    if (columns < math.minMatchColumns) continue;
    const cells: number[] = [];
    for (let column = 0; column < columns; column++) {
      for (let row = 0; row < heights[column]; row++) {
        const value = grid[offsets[column] + row] % FRAME;
        if (value === symbol || value === WILD) cells.push(offsets[column] + row);
      }
    }
    const pay = math.paytable[symbol][columns - math.minMatchColumns];
    wins.push({ symbol, columns, ways, cells, amount: (pay * ways * bet) / 10 });
  }
  return wins;
}

function playRound(stream: SeedStream, bet: number, math: HashedMathTable, mode: Mode, budget: Budget): SlotRound {
  const layout = layoutOf(math);
  const { heights, offsets, cells, columns } = layout;
  const grid = new Array<number>(cells);
  const cursor = new Array<number>(columns);
  for (let column = 0; column < columns; column++) {
    const strip = mode.strips[column];
    const stop = stream.int(strip.length);
    cursor[column] = stop;
    for (let row = 0; row < heights[column]; row++) {
      grid[offsets[column] + row] = land(stream, math, layout, mode, column, strip[(stop + row) % strip.length]);
    }
  }

  // Bought spin: place 3, 4 or 5 Moons on distinct columns of the first grid (a column that already shows one keeps it).
  // Draws: the count pick, then per Moon a column pick and a row.
  let placedScatters: number[] | undefined;
  if (mode.buy) {
    const weights = math.buyScatterWeights ?? [1];
    let total = 0;
    for (const weight of weights) total += weight;
    let pick = stream.int(total);
    let extra = 0;
    while (extra < weights.length - 1 && pick >= weights[extra]) { pick -= weights[extra]; extra++; }
    const want = math.scatterTrigger + extra;
    const available = Array.from({ length: columns }, (_, column) => column);
    placedScatters = [];
    for (let i = 0; i < want && available.length; i++) {
      const column = available.splice(stream.int(available.length), 1)[0];
      const row = stream.int(heights[column]);
      let already = false;
      for (let r = 0; r < heights[column]; r++) if (grid[offsets[column] + r] === SCATTER) already = true;
      if (already) continue;
      grid[offsets[column] + row] = SCATTER;
      placedScatters.push(offsets[column] + row);
    }
  }

  const steps: SlotStep[] = [];
  let roundWin = 0;
  let stepIndex = mode.startStep;
  const ladder = math.multiplierSteps;
  const removed = new Array<boolean>(cells);
  for (let cascade = 0; cascade < MAX_CASCADES; cascade++) {
    const multiplier = ladder[Math.min(stepIndex, ladder.length - 1)];
    const wins = budget.capped ? [] : evaluate(grid, bet, math);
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

    for (let column = 0; column < columns; column++) {
      const offset = offsets[column];
      let write = heights[column] - 1;
      for (let row = heights[column] - 1; row >= 0; row--) {
        if (removed[offset + row]) continue;
        grid[offset + write] = grid[offset + row];
        write--;
      }
      const strip = mode.strips[column];
      for (let row = write; row >= 0; row--) {
        cursor[column] = (cursor[column] - 1 + strip.length) % strip.length;
        grid[offset + row] = land(stream, math, layout, mode, column, strip[cursor[column]]);
      }
    }
    stepIndex++;
  }

  let scatters = 0;
  for (let cell = 0; cell < cells; cell++) if (grid[cell] === SCATTER) scatters++;
  return { steps, win: roundWin, scatters, awarded: 0, ...(placedScatters ? { placedScatters } : {}) };
}

function freeSpinsFor(math: HashedMathTable, scatters: number, retrigger: boolean): number {
  if (scatters < math.scatterTrigger) return 0;
  return (retrigger ? math.freeSpinsRetrigger : math.freeSpinsBase) + math.freeSpinsPerExtraScatter * (scatters - math.scatterTrigger);
}

function maxMultiplierOf(rounds: SlotRound[]): number {
  let max = 0;
  for (const round of rounds) for (const step of round.steps) if (step.wins.length && step.multiplier > max) max = step.multiplier;
  return max;
}

export function stakeFor(math: HashedMathTable, bet: number, mode: SlotSpinMode): number {
  return mode === 'buy' && math.buyCostMultiplier ? bet * math.buyCostMultiplier : bet;
}

export function spin(stream: SeedStream, bet: number, math: HashedMathTable = CURRENT_MATH, mode: SlotSpinMode = 'base'): SlotSpinResult {
  if (!Number.isSafeInteger(bet) || bet <= 0 || bet % 10 !== 0) throw new RangeError('bet must be a positive multiple of 10');
  if (mode === 'buy' && !math.buyCostMultiplier) throw new RangeError(` has no feature buy`);
  // maxWinMultiplier 0 means the table has no win cap (ember-slot-v3 onwards).
  const budget: Budget = { cap: math.maxWinMultiplier > 0 ? bet * math.maxWinMultiplier : Infinity, total: 0, capped: false };
  const baseMode: Mode = { strips: math.baseStrips, frameChance: math.frameChanceBase, startStep: 0 };
  const freeMode: Mode = { strips: math.freeStrips, frameChance: math.frameChanceFree, startStep: math.freeStartStep };
  const base = playRound(stream, bet, math, mode === 'buy' ? { ...baseMode, buy: true } : baseMode, budget);
  base.awarded = freeSpinsFor(math, base.scatters, false);
  const free: SlotRound[] = [];
  let freeSpinsTotal = Math.min(math.freeSpinsMax, base.awarded);
  for (let index = 0; index < freeSpinsTotal && !budget.capped; index++) {
    const round = playRound(stream, bet, math, freeMode, budget);
    const added = Math.min(math.freeSpinsMax - freeSpinsTotal, freeSpinsFor(math, round.scatters, true));
    round.awarded = added;
    freeSpinsTotal += added;
    free.push(round);
  }
  return {
    bet, ...(mode === 'buy' ? { mode, stake: stakeFor(math, bet, mode) } : {}), mathVersion: math.version, mathHash: math.hash, base, free, freeSpinsTotal,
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
