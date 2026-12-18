import type { SeedStream } from '../rng.js';
import { MIST_V1, type MistMathTable } from './mathV1.js';

/**
 * Sương Đen engine. One call resolves a whole spin, free spins included. Pure and deterministic for a seed stream,
 * bet, mode and table; frontend/src/features/cards/mistEngine.ts mirrors it for seed verification.
 *
 * Grid: 6 columns × 5 rows, column-major (`cell = column * 5 + row`, row 0 at the top). A cell value below 9 is a
 * paying symbol, 9 is Mắt Sương (scatter), and `ORB + value` (≥ 1000) is a Cầu Sương carrying that multiplier.
 *
 * Random draws, in order: for each column left to right, one stop on its strip, then for each landing cell top to
 * bottom that is a Cầu Sương, one draw of its value. A buy spin then draws, for the scatter count, one weighted pick,
 * and for each scatter, a column (distinct) and a row. Each tumble refills columns left to right, new cells from the
 * bottom-most up, drawing an orb value whenever a Cầu Sương lands. Nothing else consumes randomness.
 */

export type MistMode = 'base' | 'ante' | 'buy';
export const MIST_SCATTER = 9;
export const MIST_ORB_SYMBOL = 10;
export const ORB = 1000;
const MAX_TUMBLES = 100;

export interface MistWin {
  symbol: number;
  count: number;
  cells: number[];
  /** Ember before multipliers. */
  amount: number;
}

export interface MistStep {
  grid: number[];
  wins: MistWin[];
  /** Sum of this step's wins, before multipliers. */
  amount: number;
}

export interface MistRound {
  steps: MistStep[];
  /** Raw win of the tumble sequence, before multipliers. */
  rawWin: number;
  /** Cầu Sương on the final grid, with their values. */
  orbs: { cell: number; value: number }[];
  orbSum: number;
  /** Multiplier applied to the sequence: orb sum in the base game, the running total in free spins; 1 when none. */
  multiplier: number;
  /** Free spins: running total after this round (0 in the base game). */
  totalMultiplier: number;
  scatters: number;
  /** Scatter pay credited on the base or buy spin. */
  scatterPay: number;
  /** Ember credited by this round after multipliers and the cap, scatter pay included. */
  win: number;
  /** Free spins added by this round. */
  awarded: number;
  /** Buy spins: cells where scatters were placed on the first grid. */
  placedScatters?: number[];
}

export interface MistSpinResult {
  game: 'mist';
  bet: number;
  mode: MistMode;
  stake: number;
  mathVersion: string;
  mathHash: string;
  base: MistRound;
  free: MistRound[];
  freeSpinsTotal: number;
  totalWin: number;
  maxMultiplier: number;
  capped: boolean;
  draws: number;
}

interface Budget { cap: number; total: number; capped: boolean }

export function stakeFor(table: MistMathTable, bet: number, mode: MistMode): number {
  if (mode === 'ante') return (bet * table.anteCostPercent) / 100;
  if (mode === 'buy') return (bet * table.buyCostPercent) / 100;
  return bet;
}

function weighted(stream: SeedStream, weights: readonly number[]): number {
  let total = 0;
  for (const weight of weights) total += weight;
  let pick = stream.int(total);
  for (let index = 0; index < weights.length; index++) {
    if (pick < weights[index]) return index;
    pick -= weights[index];
  }
  return weights.length - 1;
}

function land(stream: SeedStream, table: MistMathTable, symbol: number, free: boolean): number {
  if (symbol !== MIST_ORB_SYMBOL) return symbol;
  return ORB + table.orbValues[weighted(stream, free ? table.orbWeightsFree : table.orbWeightsBase)];
}

/** Pays-anywhere evaluation of one grid. Exported for tests. */
export function evaluate(grid: number[], bet: number, table: MistMathTable = MIST_V1): MistWin[] {
  const counts = new Array<number>(table.paytable.length).fill(0);
  for (const value of grid) if (value < table.paytable.length) counts[value]++;
  const wins: MistWin[] = [];
  for (let symbol = 0; symbol < counts.length; symbol++) {
    const count = counts[symbol];
    if (count < table.minCount) continue;
    const tier = count >= table.tiers[2] ? 2 : count >= table.tiers[1] ? 1 : 0;
    const cells: number[] = [];
    for (let cell = 0; cell < grid.length; cell++) if (grid[cell] === symbol) cells.push(cell);
    wins.push({ symbol, count, cells, amount: (table.paytable[symbol][tier] * bet) / 100 });
  }
  return wins;
}

function scatterPayFor(table: MistMathTable, scatters: number, bet: number): number {
  if (scatters < table.scatterTrigger) return 0;
  const index = Math.min(2, scatters - table.scatterTrigger);
  return (table.scatterPays[index] * bet) / 100;
}

function credit(budget: Budget, amount: number): number {
  if (budget.capped || amount <= 0) return 0;
  if (budget.total + amount >= budget.cap) {
    const paid = budget.cap - budget.total;
    budget.total = budget.cap;
    budget.capped = true;
    return paid;
  }
  budget.total += amount;
  return amount;
}

interface RoundOptions { strips: readonly (readonly number[])[]; free: boolean; buy: boolean; totalMultiplier: number }

function playRound(stream: SeedStream, table: MistMathTable, bet: number, options: RoundOptions, budget: Budget): MistRound {
  const { columns, rows } = table;
  const grid = new Array<number>(columns * rows);
  const cursor = new Array<number>(columns);
  for (let column = 0; column < columns; column++) {
    const strip = options.strips[column];
    const stop = stream.int(strip.length);
    cursor[column] = stop;
    for (let row = 0; row < rows; row++) grid[column * rows + row] = land(stream, table, strip[(stop + row) % strip.length], options.free);
  }

  let placedScatters: number[] | undefined;
  if (options.buy) {
    // Buy: make sure the first grid shows at least 4 Mắt Sương, on distinct columns.
    const want = table.scatterTrigger + weighted(stream, table.buyScatterWeights);
    const available = Array.from({ length: columns }, (_, column) => column);
    placedScatters = [];
    for (let i = 0; i < want; i++) {
      const pick = stream.int(available.length);
      const column = available.splice(pick, 1)[0];
      const row = stream.int(rows);
      let already = false;
      for (let r = 0; r < rows; r++) if (grid[column * rows + r] === MIST_SCATTER) already = true;
      if (already) continue;
      grid[column * rows + row] = MIST_SCATTER;
      placedScatters.push(column * rows + row);
    }
  }

  const steps: MistStep[] = [];
  let rawWin = 0;
  const removed = new Array<boolean>(grid.length);
  for (let tumble = 0; tumble < MAX_TUMBLES; tumble++) {
    const wins = evaluate(grid, bet, table);
    let amount = 0;
    for (const win of wins) amount += win.amount;
    steps.push({ grid: grid.slice(), wins, amount });
    if (wins.length === 0) break;
    rawWin += amount;
    removed.fill(false);
    for (const win of wins) for (const cell of win.cells) removed[cell] = true;
    for (let column = 0; column < columns; column++) {
      const offset = column * rows;
      let write = rows - 1;
      for (let row = rows - 1; row >= 0; row--) {
        if (removed[offset + row]) continue;
        grid[offset + write] = grid[offset + row];
        write--;
      }
      const strip = options.strips[column];
      for (let row = write; row >= 0; row--) {
        cursor[column] = (cursor[column] - 1 + strip.length) % strip.length;
        grid[offset + row] = land(stream, table, strip[cursor[column]], options.free);
      }
    }
  }

  const orbs: { cell: number; value: number }[] = [];
  let scatters = 0;
  for (let cell = 0; cell < grid.length; cell++) {
    if (grid[cell] >= ORB) orbs.push({ cell, value: grid[cell] - ORB });
    else if (grid[cell] === MIST_SCATTER) scatters++;
  }
  let orbSum = 0;
  for (const orb of orbs) orbSum += orb.value;

  let multiplier = 1;
  let totalMultiplier = options.totalMultiplier;
  let sequenceWin = rawWin;
  if (rawWin > 0 && orbSum > 0) {
    if (options.free) {
      totalMultiplier += orbSum;
      multiplier = totalMultiplier;
    } else {
      multiplier = orbSum;
    }
    sequenceWin = rawWin * multiplier;
  }
  const scatterPay = options.free ? 0 : scatterPayFor(table, scatters, bet);
  const win = credit(budget, sequenceWin) + credit(budget, scatterPay);
  return { steps, rawWin, orbs, orbSum, multiplier, totalMultiplier, scatters, scatterPay, win, awarded: 0, ...(placedScatters ? { placedScatters } : {}) };
}

export function spinMist(stream: SeedStream, bet: number, mode: MistMode = 'base', table: MistMathTable = MIST_V1): MistSpinResult {
  if (!Number.isSafeInteger(bet) || bet <= 0 || bet % 20 !== 0) throw new RangeError('bet must be a positive multiple of 20');
  // maxWinMultiplier 0 means the table has no win cap (ember-mist-v2 onwards).
  const budget: Budget = { cap: table.maxWinMultiplier > 0 ? bet * table.maxWinMultiplier : Infinity, total: 0, capped: false };
  const base = playRound(stream, table, bet, {
    strips: mode === 'ante' ? table.anteStrips : table.baseStrips, free: false, buy: mode === 'buy', totalMultiplier: 0,
  }, budget);
  base.awarded = base.scatters >= table.scatterTrigger ? table.freeSpins : 0;
  const free: MistRound[] = [];
  let freeSpinsTotal = base.awarded;
  let total = 0;
  for (let index = 0; index < freeSpinsTotal && !budget.capped; index++) {
    const round = playRound(stream, table, bet, { strips: table.freeStrips, free: true, buy: false, totalMultiplier: total }, budget);
    total = round.totalMultiplier;
    if (round.scatters >= table.retriggerScatters) {
      round.awarded = Math.min(table.retriggerSpins, table.freeSpinsMax - freeSpinsTotal);
      freeSpinsTotal += round.awarded;
    }
    free.push(round);
  }
  let maxMultiplier = base.rawWin > 0 && base.orbSum > 0 ? base.multiplier : 0;
  for (const round of free) if (round.rawWin > 0 && round.orbSum > 0 && round.multiplier > maxMultiplier) maxMultiplier = round.multiplier;
  return {
    game: 'mist', bet, mode, stake: stakeFor(table, bet, mode), mathVersion: table.version, mathHash: table.hash,
    base, free, freeSpinsTotal, totalWin: budget.total, maxMultiplier, capped: budget.capped, draws: stream.drawn,
  };
}
