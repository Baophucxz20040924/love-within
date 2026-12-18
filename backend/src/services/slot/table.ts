import { createHash } from 'node:crypto';

/**
 * One frozen Ember Slot math table. The engine reads every rule from here, so several versions can run side by side:
 * new spins use the current table, older spins are replayed and verified against the table they were made with.
 */
export interface SymbolMeta { id: number; key: string; name: string; group: 'high' | 'low' | 'wild' | 'scatter' }

export interface PublishedStats {
  spins: number;
  rtp: number;
  rtpConfidence: number;
  rtpBase: number;
  rtpFree: number;
  hitRate: number;
  freeSpinOneIn: number;
  averageFeatureWin: number;
  maxWinOneIn: number;
  volatility: 'high';
}

export interface SlotMathTable {
  version: string;
  /** Rows per column, left to right. */
  columnHeights: readonly number[];
  symbols: readonly SymbolMeta[];
  /** Tenths of the bet per way for 3, 4, 5 and 6 matching columns, by paying symbol id. */
  paytable: readonly (readonly [number, number, number, number])[];
  minMatchColumns: number;
  baseStrips: readonly (readonly number[])[];
  freeStrips: readonly (readonly number[])[];
  frameColumns: readonly number[];
  frameDenominator: number;
  frameChanceBase: number;
  frameChanceFree: number;
  multiplierSteps: readonly number[];
  freeStartStep: number;
  scatterTrigger: number;
  freeSpinsBase: number;
  freeSpinsPerExtraScatter: number;
  freeSpinsRetrigger: number;
  freeSpinsMax: number;
  maxWinMultiplier: number;
  /**
   * Feature buy (v4 onwards): the stake is `buyCostMultiplier` × bet and the first grid gets 3, 4 or 5 Moons by these
   * weights. Absent on older tables, which have no buy.
   */
  buyCostMultiplier?: number;
  buyScatterWeights?: readonly number[];
  /** Simulation results for the paytable dialog. Not used by the engine and not part of the hash. */
  stats: PublishedStats;
}

export interface HashedMathTable extends SlotMathTable { hash: string }

/**
 * SHA-256 of every rule in a table. The key names and order match the original v1 hash, so
 * `ember-slot-v1` keeps the hash its spins already recorded.
 */
export function hashTable(table: SlotMathTable): string {
  const content = JSON.stringify({
    MATH_VERSION: table.version, COLUMN_HEIGHTS: table.columnHeights, PAYTABLE: table.paytable, MIN_MATCH_COLUMNS: table.minMatchColumns,
    BASE_STRIPS: table.baseStrips, FREE_STRIPS: table.freeStrips, FRAME_COLUMNS: table.frameColumns, FRAME_DENOMINATOR: table.frameDenominator,
    FRAME_CHANCE_BASE: table.frameChanceBase, FRAME_CHANCE_FREE: table.frameChanceFree, MULTIPLIER_STEPS: table.multiplierSteps,
    FREE_START_STEP: table.freeStartStep, SCATTER_TRIGGER: table.scatterTrigger, FREE_SPINS_BASE: table.freeSpinsBase,
    FREE_SPINS_PER_EXTRA_SCATTER: table.freeSpinsPerExtraScatter, FREE_SPINS_RETRIGGER: table.freeSpinsRetrigger,
    FREE_SPINS_MAX: table.freeSpinsMax, MAX_WIN_MULTIPLIER: table.maxWinMultiplier,
    // Only tables with a buy carry these keys, so the hashes of v1–v3 are unchanged.
    ...(table.buyCostMultiplier ? { BUY_COST_MULTIPLIER: table.buyCostMultiplier, BUY_SCATTER_WEIGHTS: table.buyScatterWeights } : {}),
  });
  return createHash('sha256').update(content).digest('hex');
}

export function withHash(table: SlotMathTable): HashedMathTable {
  return { ...table, hash: hashTable(table) };
}

/** Public description for the paytable dialog and the browser engine. Strips are included so players can replay a spin. */
export function describeTable(table: HashedMathTable) {
  return {
    version: table.version,
    hash: table.hash,
    columnHeights: table.columnHeights,
    ways: table.columnHeights.reduce((product, height) => product * height, 1),
    symbols: table.symbols,
    paytable: table.paytable,
    minMatchColumns: table.minMatchColumns,
    frameColumns: table.frameColumns,
    frameDenominator: table.frameDenominator,
    frameWeights: { base: table.frameChanceBase, free: table.frameChanceFree },
    frameChance: { base: table.frameChanceBase / table.frameDenominator, free: table.frameChanceFree / table.frameDenominator },
    multiplierSteps: table.multiplierSteps,
    freeStartMultiplier: table.multiplierSteps[table.freeStartStep],
    scatter: { trigger: table.scatterTrigger, spins: table.freeSpinsBase, perExtra: table.freeSpinsPerExtraScatter, retrigger: table.freeSpinsRetrigger, max: table.freeSpinsMax },
    maxWinMultiplier: table.maxWinMultiplier,
    buy: table.buyCostMultiplier ? { costMultiplier: table.buyCostMultiplier, scatterWeights: table.buyScatterWeights ?? [] } : null,
    stats: table.stats,
    strips: { base: table.baseStrips, free: table.freeStrips },
  };
}
