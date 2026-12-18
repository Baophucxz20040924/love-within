/** Ember Slot DTOs. Mirrors backend/src/services/slot/engine.ts and slot.service.ts. */

export interface SlotWin {
  symbol: number;
  /** Matching columns counted from the left (3..6). */
  columns: number;
  ways: number;
  /** Cell indexes, column-major (see SlotMath.columnHeights). */
  cells: number[];
  /** Ember before the step multiplier. */
  amount: number;
}

export interface SlotStep {
  /** 24 cells. `cell % 10` is the symbol; `cell >= 10` carries a fire frame. */
  grid: number[];
  multiplier: number;
  wins: SlotWin[];
  /** Framed winning cells that burn into Wilds instead of exploding. */
  wilds: number[];
  /** Ember credited by this step after the multiplier and the cap. */
  win: number;
}

export interface SlotRound {
  steps: SlotStep[];
  win: number;
  scatters: number;
  /** Free spins this round added (0 if none). */
  awarded: number;
  /** Bought spin: cells where Moons were placed on the first grid. */
  placedScatters?: number[];
}

export interface SlotSpinResult {
  bet: number;
  /** Present on bought spins only. */
  mode?: 'base' | 'buy';
  stake?: number;
  mathVersion: string;
  mathHash: string;
  base: SlotRound;
  free: SlotRound[];
  freeSpinsTotal: number;
  totalWin: number;
  maxMultiplier: number;
  capped: boolean;
  draws: number;
}

export interface SlotFairness {
  seedId: string;
  commit: string;
  clientSeed: string;
  nonce: number;
  /** Revealed only after the seed pair was rotated. */
  serverSeed: string | null;
  algorithm: string;
  mathVersion: string;
  mathHash: string;
}

export interface SlotSpinSummary {
  id: string;
  mode?: 'base' | 'buy';
  bet: number;
  /** Ember debited: the bet, or the buy price. */
  stake?: number;
  payout: number;
  maxMultiplier: number;
  freeSpins: number;
  capped: boolean;
  status: 'pending' | 'settled' | 'void';
  createdAt: string;
  fairness: SlotFairness;
}

export interface SlotSpinView extends SlotSpinSummary { script: SlotSpinResult }

export interface SlotSeedView { id: string; commit: string; clientSeed: string; nonce: number; algorithm: string }

export interface SlotSymbolMeta { id: number; key: string; name: string; group: 'high' | 'low' | 'wild' | 'scatter' }

/** Public math description (backend describeMath). Enough to replay a spin in the browser. */
export interface SlotMath {
  version: string;
  hash: string;
  columnHeights: number[];
  ways: number;
  symbols: SlotSymbolMeta[];
  /** Tenths of the bet per way for 3, 4, 5, 6 columns. */
  paytable: [number, number, number, number][];
  minMatchColumns: number;
  frameColumns: number[];
  frameDenominator: number;
  /** Frame odds as weight / frameDenominator, exactly as the engine rolls them. */
  frameWeights: { base: number; free: number };
  frameChance: { base: number; free: number };
  multiplierSteps: number[];
  freeStartMultiplier: number;
  scatter: { trigger: number; spins: number; perExtra: number; retrigger: number; max: number };
  maxWinMultiplier: number;
  /** Feature buy, or null on tables without one. */
  buy?: { costMultiplier: number; scatterWeights: number[] } | null;
  /** Measured by the 10^9-spin simulation in plan/EMBER_SLOT_MATH_v1.md. */
  stats: { spins: number; rtp: number; rtpConfidence: number; rtpBase: number; rtpFree: number; hitRate: number; freeSpinOneIn: number; averageFeatureWin: number; maxWinOneIn: number; volatility: 'high' };
  strips: { base: number[][]; free: number[][] };
}

export interface SlotConfig { betLevels: number[]; maxPayout: number; maxWinMultiplier: number; modes?: ('base' | 'buy')[] }

export interface SlotState {
  config: SlotConfig;
  math: SlotMath;
  seed: SlotSeedView;
  last: SlotSpinView | null;
  ember: number;
  revision: number;
}

export interface SlotSpinResponse { spin: SlotSpinView; ember: number; revision: number; seed: SlotSeedView | null }
export interface SlotHistoryResponse { spins: SlotSpinSummary[] }
export interface SlotRotateResponse {
  revealed: { id: string; serverSeed: string; commit: string; clientSeed: string; nonceEnd: number; algorithm: string } | null;
  seed: SlotSeedView;
  ember: number;
  revision: number;
}
