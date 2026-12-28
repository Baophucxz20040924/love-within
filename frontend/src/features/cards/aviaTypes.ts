/** Aviator Ember 2 DTOs. Mirrors backend/src/services/slot/avia/engine.ts, avia/mathV1.ts and slot.service.ts. */
import type { SlotFairness, SlotSeedView } from './slotTypes';

export type AviaMode = 'base' | 'buy';
export type AviaKind = 'rocket' | 'add' | 'mul' | 'laser' | 'nitro' | 'magnet' | 'buoy';
export type AviaEffect = 'hit' | 'shot' | 'shield' | 'collect';
export type AviaLegEnd = 'island' | 'sea' | 'magnet' | 'buoy' | 'water' | 'max';
export type AviaBooster = 'laser' | 'nitro' | 'magnet' | 'buoy';

export interface AviaNear { kind: 'add' | 'mul'; value: number; pulled: boolean }
export interface AviaEvent { kind: AviaKind; value: number; effect: AviaEffect; near: AviaNear | null; m100: number }
export interface AviaLeg { events: AviaEvent[]; end: AviaLegEnd; m100: number }

export interface AviaFlight {
  game: 'avia';
  bet: number;
  mode: AviaMode;
  stake: number;
  mathVersion: string;
  mathHash: string;
  legs: AviaLeg[];
  landed: boolean;
  m100: number;
  totalWin: number;
  maxMultiplier: number;
  capped: boolean;
  draws: number;
}

export interface AviaModeTable {
  stakeMultiplier: number;
  alwaysLand: boolean;
  leg: [number, number];
  extraLeg: [number, number];
  kindWeights: number[];
  addValues: number[];
  addWeights: number[];
  mulValues: number[];
  mulWeights: number[];
  nearWeight: number;
  nearMulWeight: number;
  landWeight: number;
  magnetSaveWeight: number;
  maxLegs: number;
}

export interface AviaStats {
  flights: number;
  rtp: number;
  rtpConfidence: number;
  hitRate: number;
  landRate: number;
  profitableLandRate: number;
  averageLandedMultiplier: number;
  over100OneIn: number;
  largestMultiplier: number;
}

/** Public math description (backend describeAvia): the whole table. */
export interface AviaMath {
  version: string;
  hash: string;
  chanceDenominator: number;
  laserShots: number;
  nitroEvents: number;
  magnetEvents: number;
  techMaxM100: number;
  maxWinMultiplier: number;
  winTiers: { big: number; mega: number; superMega: number };
  modes: Record<AviaMode, AviaModeTable>;
  stats: Record<AviaMode, AviaStats>;
}

export interface AviaSpinSummary {
  id: string;
  game?: 'avia';
  mode?: AviaMode;
  bet: number;
  stake?: number;
  payout: number;
  maxMultiplier: number;
  freeSpins: number;
  capped: boolean;
  status: 'pending' | 'settled' | 'void';
  createdAt: string;
  fairness: SlotFairness;
}
export interface AviaSpinView extends AviaSpinSummary { script: AviaFlight }

export interface AviaState {
  config: { betLevels: number[]; maxPayout: number; maxWinMultiplier: number; modes: AviaMode[] };
  math: AviaMath;
  seed: SlotSeedView;
  last: AviaSpinView | null;
  ember: number;
  revision: number;
}
export interface AviaSpinResponse { spin: AviaSpinView; ember: number; revision: number; seed: SlotSeedView | null }
export interface AviaHistoryResponse { spins: AviaSpinSummary[] }
