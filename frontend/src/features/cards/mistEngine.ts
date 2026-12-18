import { NeedMoreBlocks, blockStream, hmacBlock, type SeedStream } from './slotEngine';
import type { MistMath, MistMode, MistRound, MistSpinResult, MistStep, MistWin } from './mistTypes';

/**
 * Browser copy of backend/src/services/slot/mist/engine.ts, driven by the math description the server publishes
 * (strips, paytable, orb weights). Used to recompute a Sương Đen spin from a revealed seed so players can check the
 * script they watched. The golden vectors in frontend/tests/cards/mist-engine.cjs pin it to the server.
 */

/** SHA-256 of each frozen Sương Đen table as published by the server. */
export const KNOWN_MIST_HASHES: Record<string, string> = {
  'ember-mist-v1': 'feaffdb83eda98063fed406e8fd2b8a32f364bc06d47b6bbf444e591f54a0c03',
  'ember-mist-v2': '9ce1e923c600f22d37d2326554c6ccf591867c2eb78f0bbf831b6c53429ec8c5',
};

export const MIST_SCATTER = 9;
export const MIST_ORB_SYMBOL = 10;
export const ORB = 1000;
const MAX_TUMBLES = 100;

interface Budget { cap: number; total: number; capped: boolean }

export function stakeFor(math: Pick<MistMath, 'anteCostPercent' | 'buyCostPercent'>, bet: number, mode: MistMode): number {
  if (mode === 'ante') return (bet * math.anteCostPercent) / 100;
  if (mode === 'buy') return (bet * math.buyCostPercent) / 100;
  return bet;
}

function weighted(stream: SeedStream, weights: number[]): number {
  let total = 0;
  for (const weight of weights) total += weight;
  let pick = stream.int(total);
  for (let index = 0; index < weights.length; index++) {
    if (pick < weights[index]) return index;
    pick -= weights[index];
  }
  return weights.length - 1;
}

function land(stream: SeedStream, math: MistMath, symbol: number, free: boolean): number {
  if (symbol !== MIST_ORB_SYMBOL) return symbol;
  return ORB + math.orbValues[weighted(stream, free ? math.orbWeights.free : math.orbWeights.base)];
}

export function evaluate(math: MistMath, grid: number[], bet: number): MistWin[] {
  const counts = new Array<number>(math.paytable.length).fill(0);
  for (const value of grid) if (value < math.paytable.length) counts[value]++;
  const wins: MistWin[] = [];
  for (let symbol = 0; symbol < counts.length; symbol++) {
    const count = counts[symbol];
    if (count < math.minCount) continue;
    const tier = count >= math.tiers[2] ? 2 : count >= math.tiers[1] ? 1 : 0;
    const cells: number[] = [];
    for (let cell = 0; cell < grid.length; cell++) if (grid[cell] === symbol) cells.push(cell);
    wins.push({ symbol, count, cells, amount: (math.paytable[symbol][tier] * bet) / 100 });
  }
  return wins;
}

function scatterPayFor(math: MistMath, scatters: number, bet: number): number {
  if (scatters < math.scatterTrigger) return 0;
  const index = Math.min(2, scatters - math.scatterTrigger);
  return (math.scatterPays[index] * bet) / 100;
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

interface RoundOptions { strips: number[][]; free: boolean; buy: boolean; totalMultiplier: number }

function playRound(math: MistMath, stream: SeedStream, bet: number, options: RoundOptions, budget: Budget): MistRound {
  const { columns, rows } = math;
  const grid = new Array<number>(columns * rows);
  const cursor = new Array<number>(columns);
  for (let column = 0; column < columns; column++) {
    const strip = options.strips[column];
    const stop = stream.int(strip.length);
    cursor[column] = stop;
    for (let row = 0; row < rows; row++) grid[column * rows + row] = land(stream, math, strip[(stop + row) % strip.length], options.free);
  }

  let placedScatters: number[] | undefined;
  if (options.buy) {
    const want = math.scatterTrigger + weighted(stream, math.buyScatterWeights);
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
    const wins = evaluate(math, grid, bet);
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
        grid[offset + row] = land(stream, math, strip[cursor[column]], options.free);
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
  const scatterPay = options.free ? 0 : scatterPayFor(math, scatters, bet);
  const win = credit(budget, sequenceWin) + credit(budget, scatterPay);
  return { steps, rawWin, orbs, orbSum, multiplier, totalMultiplier, scatters, scatterPay, win, awarded: 0, ...(placedScatters ? { placedScatters } : {}) };
}

/** Synchronous engine over a stream. Throws NeedMoreBlocks if a block stream runs dry. */
export function spinMist(math: MistMath, stream: SeedStream, bet: number, mode: MistMode): MistSpinResult {
  // maxWinMultiplier 0 means the table has no win cap (ember-mist-v2 onwards).
  const budget: Budget = { cap: math.maxWinMultiplier > 0 ? bet * math.maxWinMultiplier : Infinity, total: 0, capped: false };
  const base = playRound(math, stream, bet, {
    strips: mode === 'ante' ? math.strips.ante : math.strips.base, free: false, buy: mode === 'buy', totalMultiplier: 0,
  }, budget);
  base.awarded = base.scatters >= math.scatterTrigger ? math.freeSpins : 0;
  const free: MistRound[] = [];
  let freeSpinsTotal = base.awarded;
  let total = 0;
  for (let index = 0; index < freeSpinsTotal && !budget.capped; index++) {
    const round = playRound(math, stream, bet, { strips: math.strips.free, free: true, buy: false, totalMultiplier: total }, budget);
    total = round.totalMultiplier;
    if (round.scatters >= math.retriggerScatters) {
      round.awarded = Math.min(math.retriggerSpins, math.freeSpinsMax - freeSpinsTotal);
      freeSpinsTotal += round.awarded;
    }
    free.push(round);
  }
  let maxMultiplier = base.rawWin > 0 && base.orbSum > 0 ? base.multiplier : 0;
  for (const round of free) if (round.rawWin > 0 && round.orbSum > 0 && round.multiplier > maxMultiplier) maxMultiplier = round.multiplier;
  return {
    game: 'mist', bet, mode, stake: stakeFor(math, bet, mode), mathVersion: math.version, mathHash: math.hash,
    base, free, freeSpinsTotal, totalWin: budget.total, maxMultiplier, capped: budget.capped, draws: stream.drawn,
  };
}

/** Recompute a spin from a revealed server seed. Generates HMAC blocks as the engine needs them. */
export async function replayMist(math: MistMath, serverSeed: string, clientSeed: string, nonce: number, bet: number, mode: MistMode): Promise<MistSpinResult> {
  const blocks: Uint8Array[] = [];
  let want = 16;
  for (let attempt = 0; attempt < 14; attempt++) {
    while (blocks.length < want) blocks.push(await hmacBlock(serverSeed, clientSeed, nonce, blocks.length));
    try {
      return spinMist(math, blockStream(blocks), bet, mode);
    } catch (error) {
      if (!(error instanceof NeedMoreBlocks)) throw error;
      want *= 2;
    }
  }
  throw new Error('spin needs more randomness than expected');
}

/** Structural equality of two scripts (grids, wins, multipliers, totals). */
export function sameMistScript(a: MistSpinResult, b: MistSpinResult): boolean {
  const strip = (result: MistSpinResult) => JSON.stringify({ base: result.base, free: result.free, totalWin: result.totalWin, freeSpinsTotal: result.freeSpinsTotal, capped: result.capped, stake: result.stake });
  return strip(a) === strip(b);
}
