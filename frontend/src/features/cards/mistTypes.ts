import type { SlotFairness, SlotSeedView } from './slotTypes';

/** Sương Đen DTOs. Mirrors backend/src/services/slot/mist/engine.ts, mathV1.ts and slot.service.ts. */

export type MistMode = 'base' | 'ante' | 'buy';

export interface MistWin {
  symbol: number;
  count: number;
  /** Cell indexes, column-major (`column * 5 + row`, row 0 at the top). */
  cells: number[];
  /** Ember before multipliers. */
  amount: number;
}

export interface MistStep {
  /** 30 cells: 0..8 paying symbols, 9 Mắt Sương, 1000 + value for a Cầu Sương. */
  grid: number[];
  wins: MistWin[];
  amount: number;
}

export interface MistRound {
  steps: MistStep[];
  rawWin: number;
  orbs: { cell: number; value: number }[];
  orbSum: number;
  /** Multiplier applied to the sequence (orb sum in the base game, running total in free spins), 1 when none. */
  multiplier: number;
  /** Free spins: running total after this round. */
  totalMultiplier: number;
  scatters: number;
  scatterPay: number;
  /** Ember credited by this round, scatter pay included, after the cap. */
  win: number;
  awarded: number;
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

export interface MistSymbolMeta { id: number; key: string; name: string; group: 'high' | 'low' | 'scatter' | 'orb' }

/** Public math description (backend describeMist). Enough to replay a spin in the browser. */
export interface MistMath {
  version: string;
  hash: string;
  columns: number;
  rows: number;
  symbols: MistSymbolMeta[];
  /** Percent of the bet for 8–9, 10–11 and 12–30 of a kind. */
  paytable: [number, number, number][];
  minCount: number;
  tiers: [number, number, number];
  orbValues: number[];
  orbWeights: { base: number[]; free: number[] };
  scatterPays: [number, number, number];
  scatterTrigger: number;
  freeSpins: number;
  retriggerScatters: number;
  retriggerSpins: number;
  freeSpinsMax: number;
  buyScatterWeights: [number, number, number];
  anteCostPercent: number;
  buyCostPercent: number;
  maxWinMultiplier: number;
  stats: {
    spins: number; rtp: number; rtpConfidence: number; rtpAnte: number; rtpBuy: number; hitRate: number;
    freeSpinOneIn: number; freeSpinOneInAnte: number; averageFeatureWin: number; maxWinOneIn: number; volatility: string;
  };
  strips: { base: number[][]; ante: number[][]; free: number[][] };
}

export interface MistSpinSummary {
  id: string;
  game: 'forge' | 'mist';
  mode: MistMode;
  bet: number;
  stake: number;
  payout: number;
  maxMultiplier: number;
  freeSpins: number;
  capped: boolean;
  status: 'pending' | 'settled' | 'void';
  createdAt: string;
  fairness: SlotFairness;
}

export interface MistSpinView extends MistSpinSummary { script: MistSpinResult }

export interface MistConfig { game: 'mist'; modes: MistMode[]; betLevels: number[]; maxPayout: number; maxWinMultiplier: number }

export interface MistState {
  config: MistConfig;
  math: MistMath;
  seed: SlotSeedView;
  last: MistSpinView | null;
  ember: number;
  revision: number;
}

export interface MistSpinResponse { spin: MistSpinView; ember: number; revision: number; seed: SlotSeedView | null }
export interface MistHistoryResponse { spins: MistSpinSummary[] }

/** Lobby card (backend slotService.lobby). */
export interface SlotLobbyGame {
  id: 'forge' | 'mist';
  name: string;
  tagline: string;
  enabled: boolean;
  modes: MistMode[];
  betLevels: number[];
  math: { version: string; hash: string };
  card: { rtp: number; rtpAnte?: number; rtpBuy?: number; hitRate: number; freeSpinOneIn: number; maxWinMultiplier: number; volatility: string; isNew?: boolean };
  last: { id: string; bet: number; stake: number; payout: number; freeSpins: number; createdAt: string } | null;
}
export interface SlotLobby { games: SlotLobbyGame[]; ember: number; revision: number }
