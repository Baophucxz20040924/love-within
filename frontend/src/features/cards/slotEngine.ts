import type { SlotMath, SlotRound, SlotSpinResult, SlotStep, SlotWin } from './slotTypes';

/**
 * Browser copy of backend/src/services/slot/engine.ts, driven by the math description the server publishes
 * (strips, paytable, frame odds). Used to recompute a spin from a revealed seed so players can check that the
 * script they watched is exactly what seed, client seed, nonce and the frozen math produce. The golden vectors in
 * frontend/tests/cards/slot-engine.cjs pin it to the server.
 */

/** SHA-256 of each frozen math table as published by the server; a different hash means the server runs other numbers. */
export const KNOWN_MATH_HASHES: Record<string, string> = {
  'ember-slot-v1': '6aae6bc78884f177fe9080081b183d0d39e5ef7302285786d336a75e1978e091',
  'ember-slot-v2': '21224874c318701566c325023fa8485d974c92cab741a4a945c5da5ec327ee15',
  'ember-slot-v3': '81470660de815c67c7dba3edfcb1c69eada79ba4bf7b9ecc26549c0f1de929e3',
  'ember-slot-v4': 'caa4e7778dbc6f16fe538fc9bbe124256a8b775ae8527778c71062b0cfa4331b',
};

export const WILD = 8;
export const SCATTER = 9;
export const FRAME = 10;
export const MAX_CASCADES = 64;

export interface SeedStream { int(n: number): number; readonly drawn: number }

export class NeedMoreBlocks extends Error { constructor() { super('need more blocks'); this.name = 'NeedMoreBlocks'; } }

const TWO_32 = 0x1_0000_0000;

/** A stream over pre-computed HMAC blocks. Throws NeedMoreBlocks when the engine outruns what was generated. */
export function blockStream(blocks: Uint8Array[]): SeedStream {
  let block = 0;
  let index = 0;
  let drawn = 0;
  const word = (): number => {
    if (index === 8) { block += 1; index = 0; }
    if (block >= blocks.length) throw new NeedMoreBlocks();
    const bytes = blocks[block];
    const offset = index * 4;
    index += 1;
    drawn += 1;
    return ((bytes[offset] << 24) >>> 0) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3];
  };
  return {
    int(n: number): number {
      if (n === 1) return 0;
      const limit = TWO_32 - (TWO_32 % n);
      for (;;) {
        const value = word();
        if (value < limit) return value % n;
      }
    },
    get drawn() { return drawn; },
  };
}

const encoder = new TextEncoder();

export async function hmacBlock(serverSeed: string, clientSeed: string, nonce: number, cursor: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(serverSeed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`${clientSeed}:${nonce}:${cursor}`));
  return new Uint8Array(signature);
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function columnOffsets(heights: number[]): number[] {
  const offsets: number[] = [];
  let total = 0;
  for (const height of heights) { offsets.push(total); total += height; }
  return offsets;
}

interface Mode { strips: number[][]; frameWeight: number; startStep: number; buy?: boolean }
export type SlotSpinMode = 'base' | 'buy';

export function stakeFor(math: SlotMath, bet: number, mode: SlotSpinMode): number {
  return mode === 'buy' && math.buy ? bet * math.buy.costMultiplier : bet;
}
interface Budget { cap: number; total: number; capped: boolean }

export function evaluate(math: SlotMath, grid: number[], bet: number): SlotWin[] {
  const offsets = columnOffsets(math.columnHeights);
  const columnsTotal = math.columnHeights.length;
  const wins: SlotWin[] = [];
  for (let symbol = 0; symbol < math.paytable.length; symbol++) {
    let columns = 0;
    let ways = 1;
    for (let column = 0; column < columnsTotal; column++) {
      let matches = 0;
      for (let row = 0; row < math.columnHeights[column]; row++) {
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
      for (let row = 0; row < math.columnHeights[column]; row++) {
        const value = grid[offsets[column] + row] % FRAME;
        if (value === symbol || value === WILD) cells.push(offsets[column] + row);
      }
    }
    const pay = math.paytable[symbol][columns - math.minMatchColumns];
    wins.push({ symbol, columns, ways, cells, amount: (pay * ways * bet) / 10 });
  }
  return wins;
}

function playRound(math: SlotMath, stream: SeedStream, bet: number, mode: Mode, budget: Budget): SlotRound {
  const offsets = columnOffsets(math.columnHeights);
  const columnsTotal = math.columnHeights.length;
  const cellCount = offsets[columnsTotal - 1] + math.columnHeights[columnsTotal - 1];
  const land = (column: number, symbol: number): number => {
    if (!math.frameColumns.includes(column) || symbol === SCATTER) return symbol;
    return stream.int(math.frameDenominator) < mode.frameWeight ? symbol + FRAME : symbol;
  };
  const grid = new Array<number>(cellCount);
  const cursor = new Array<number>(columnsTotal);
  for (let column = 0; column < columnsTotal; column++) {
    const strip = mode.strips[column];
    const stop = stream.int(strip.length);
    cursor[column] = stop;
    for (let row = 0; row < math.columnHeights[column]; row++) grid[offsets[column] + row] = land(column, strip[(stop + row) % strip.length]);
  }
  // Bought spin: same placement and draw order as the server engine.
  let placedScatters: number[] | undefined;
  if (mode.buy && math.buy) {
    const weights = math.buy.scatterWeights.length ? math.buy.scatterWeights : [1];
    let total = 0;
    for (const weight of weights) total += weight;
    let pick = stream.int(total);
    let extra = 0;
    while (extra < weights.length - 1 && pick >= weights[extra]) { pick -= weights[extra]; extra++; }
    const want = math.scatter.trigger + extra;
    const available = Array.from({ length: columnsTotal }, (_, column) => column);
    placedScatters = [];
    for (let i = 0; i < want && available.length; i++) {
      const column = available.splice(stream.int(available.length), 1)[0];
      const row = stream.int(math.columnHeights[column]);
      let already = false;
      for (let r = 0; r < math.columnHeights[column]; r++) if (grid[offsets[column] + r] === SCATTER) already = true;
      if (already) continue;
      grid[offsets[column] + row] = SCATTER;
      placedScatters.push(offsets[column] + row);
    }
  }
  const steps: SlotStep[] = [];
  let roundWin = 0;
  let stepIndex = mode.startStep;
  const removed = new Array<boolean>(cellCount);
  for (let cascade = 0; cascade < MAX_CASCADES; cascade++) {
    const multiplier = math.multiplierSteps[Math.min(stepIndex, math.multiplierSteps.length - 1)];
    const wins = budget.capped ? [] : evaluate(math, grid, bet);
    const step: SlotStep = { grid: grid.slice(), multiplier, wins, wilds: [], win: 0 };
    steps.push(step);
    if (wins.length === 0) break;
    let amount = 0;
    for (const win of wins) amount += win.amount;
    let stepWin = amount * multiplier;
    if (budget.total + stepWin >= budget.cap) { stepWin = budget.cap - budget.total; budget.capped = true; }
    budget.total += stepWin;
    step.win = stepWin;
    roundWin += stepWin;
    removed.fill(false);
    for (const win of wins) {
      for (const cell of win.cells) {
        if (removed[cell]) continue;
        if (grid[cell] >= FRAME) { grid[cell] = WILD; step.wilds.push(cell); } else removed[cell] = true;
      }
    }
    for (const cell of step.wilds) removed[cell] = false;
    step.wilds.sort((a, b) => a - b);
    if (budget.capped) break;
    for (let column = 0; column < columnsTotal; column++) {
      const offset = offsets[column];
      const height = math.columnHeights[column];
      let write = height - 1;
      for (let row = height - 1; row >= 0; row--) {
        if (removed[offset + row]) continue;
        grid[offset + write] = grid[offset + row];
        write--;
      }
      const strip = mode.strips[column];
      for (let row = write; row >= 0; row--) {
        cursor[column] = (cursor[column] - 1 + strip.length) % strip.length;
        grid[offset + row] = land(column, strip[cursor[column]]);
      }
    }
    stepIndex++;
  }
  let scatters = 0;
  for (let cell = 0; cell < cellCount; cell++) if (grid[cell] === SCATTER) scatters++;
  return { steps, win: roundWin, scatters, awarded: 0, ...(placedScatters ? { placedScatters } : {}) };
}

function freeSpinsFor(math: SlotMath, scatters: number, retrigger: boolean): number {
  if (scatters < math.scatter.trigger) return 0;
  return (retrigger ? math.scatter.retrigger : math.scatter.spins) + math.scatter.perExtra * (scatters - math.scatter.trigger);
}

/** Synchronous engine over a stream. Throws NeedMoreBlocks if a block stream runs dry. */
export function spin(math: SlotMath, stream: SeedStream, bet: number, mode: SlotSpinMode = 'base'): SlotSpinResult {
  // maxWinMultiplier 0 means the table has no win cap (ember-slot-v3 onwards).
  const budget: Budget = { cap: math.maxWinMultiplier > 0 ? bet * math.maxWinMultiplier : Infinity, total: 0, capped: false };
  const freeStart = math.multiplierSteps.indexOf(math.freeStartMultiplier);
  const base = playRound(math, stream, bet, { strips: math.strips.base, frameWeight: math.frameWeights.base, startStep: 0, buy: mode === 'buy' }, budget);
  base.awarded = freeSpinsFor(math, base.scatters, false);
  const free: SlotRound[] = [];
  let freeSpinsTotal = Math.min(math.scatter.max, base.awarded);
  for (let index = 0; index < freeSpinsTotal && !budget.capped; index++) {
    const round = playRound(math, stream, bet, { strips: math.strips.free, frameWeight: math.frameWeights.free, startStep: freeStart }, budget);
    const added = Math.min(math.scatter.max - freeSpinsTotal, freeSpinsFor(math, round.scatters, true));
    round.awarded = added;
    freeSpinsTotal += added;
    free.push(round);
  }
  let maxMultiplier = 0;
  for (const round of [base, ...free]) for (const step of round.steps) if (step.wins.length && step.multiplier > maxMultiplier) maxMultiplier = step.multiplier;
  return { bet, ...(mode === 'buy' ? { mode, stake: stakeFor(math, bet, mode) } : {}), mathVersion: math.version, mathHash: math.hash, base, free, freeSpinsTotal, totalWin: budget.total, maxMultiplier, capped: budget.capped, draws: stream.drawn };
}

/** Recompute a spin from a revealed server seed. Generates HMAC blocks as the engine needs them. */
export async function replaySpin(math: SlotMath, serverSeed: string, clientSeed: string, nonce: number, bet: number, mode: SlotSpinMode = 'base'): Promise<SlotSpinResult> {
  const blocks: Uint8Array[] = [];
  let want = 8;
  for (let attempt = 0; attempt < 12; attempt++) {
    while (blocks.length < want) blocks.push(await hmacBlock(serverSeed, clientSeed, nonce, blocks.length));
    try {
      return spin(math, blockStream(blocks), bet, mode);
    } catch (error) {
      if (!(error instanceof NeedMoreBlocks)) throw error;
      want *= 2;
    }
  }
  throw new Error('spin needs more randomness than expected');
}

/** Structural equality of two scripts (grids, wins, multipliers, totals). */
export function sameScript(a: SlotSpinResult, b: SlotSpinResult): boolean {
  const strip = (result: SlotSpinResult) => JSON.stringify({ base: result.base, free: result.free, totalWin: result.totalWin, freeSpinsTotal: result.freeSpinsTotal, capped: result.capped });
  return strip(a) === strip(b);
}
