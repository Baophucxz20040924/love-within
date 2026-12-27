/** Tỷ Phú Ember (plan/EMBER_TYCOON.md): the shapes of backend/src/services/tycoon.service.ts. */
export type TycoonNumber = '1' | '2' | '5' | '10';
export type TycoonBonus = 'roll2' | 'roll4';
export type TycoonSpot = TycoonNumber | TycoonBonus;
export type TycoonSegment = TycoonSpot | 'chance';
export type TycoonStakes = Partial<Record<TycoonSpot, number>>;
export type TycoonPhase = 'betting' | 'locked' | 'spinning' | 'chance' | 'bonus' | 'result';

export type ChanceCard = { kind: 'cash'; value: number } | { kind: 'multiplier'; value: number };
export interface TycoonSpin { segment: number; offset: number; outcome: TycoonSegment }
export type SquareKind = 'go' | 'prop' | 'chest' | 'chance' | 'tax' | 'station' | 'utility' | 'jail' | 'parking' | 'gotojail';
export interface BoardSquare { kind: SquareKind; group?: number }
export interface BoardRoll {
  dice: [number, number]; from: number; to: number; steps: number; passedGo: number; jail: 'out' | 'stay' | null; jailed: boolean; extra: boolean;
  prize: number; card: number | null; factor: number;
}
export interface BoardScript { kind: TycoonBonus; houses: number[]; prizes: number[]; rolls: BoardRoll[]; total: number }

export interface TycoonRound {
  id: string;
  phase: TycoonPhase;
  serverNow: string;
  openAt: string;
  lockAt: string;
  spinAt: string;
  stopAt: string | null;
  chanceAt: string | null;
  respinAt: string | null;
  restopAt: string | null;
  chance2At: string | null;
  bonusAt: string | null;
  resultAt: string | null;
  endsAt: string | null;
  spins: TycoonSpin[];
  cards: ChanceCard[];
  board: BoardScript | null;
  fairness: { algorithm: string; seedCommit: string; serverSeed: string | null };
}

export interface TycoonBet {
  id: string;
  roundId: string;
  stakes: TycoonStakes;
  amount: number;
  status: 'pending' | 'open' | 'settled' | 'cancelled';
  payout: number;
  createdAt: string;
  settledAt: string | null;
}

export interface TycoonWinner { me: boolean; player: { id: string; displayName: string; avatarUrl: string | null } | null; net: number }

export interface TycoonTiming {
  spinDelay: number; spin: number; numberResult: number; chanceIntro: number; chanceReveal: number; respinDelay: number; bonusIntro: number;
  build: number; roll: number; step: number; land: number; jail: number; bonusOutro: number; show: number;
}

export interface TycoonConfig {
  chips: number[];
  minBet: number;
  bettingMs: number;
  timing: TycoonTiming;
  layout: {
    wheel: TycoonSegment[]; numberPays: Record<TycoonNumber, number>; board: BoardSquare[]; groupPrizes: number[][]; hotel: number;
    stationPrize: number; utilityPrize: number; cardSquareValues: number[]; cashValues: number[]; multiplierValues: number[];
    rolls: Record<TycoonBonus, { base: number; max: number }>; jail: number; goToJail: number;
  };
}

export interface TycoonState {
  round: TycoonRound;
  bets: TycoonBet[];
  lastStakes: TycoonStakes | null;
  crowd: { players: number; winners: TycoonWinner[] };
  ember: number;
  revision: number;
  config: TycoonConfig;
}

export interface TycoonRoadRow { id: string; outcome: TycoonSegment; first: TycoonSegment; multiplier: number; cash: number | null; multiple: number; resultAt: string }
export interface TycoonMine { roundId: string; stakes: TycoonStakes; amount: number; payout: number; settled: boolean; at: string; outcome: TycoonSegment | null }
export interface TycoonHistory { rounds: TycoonRoadRow[]; mine: TycoonMine[] }
