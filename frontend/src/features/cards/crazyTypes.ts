/** Crazy Ember (plan/EMBER_WHEEL.md): the shapes of backend/src/services/crazy.service.ts. */
export type NumberSpot = '1' | '2' | '5' | '10';
export type BonusSpot = 'coin' | 'chests' | 'pachinko' | 'crazy';
export type CrazySpot = NumberSpot | BonusSpot;
export type CrazyStakes = Record<CrazySpot, number>;
export type Flapper = 'blue' | 'gold' | 'purple';
export type BigSegment = number | 'double' | 'triple';
export type CrazyPhase = 'betting' | 'locked' | 'spinning' | 'bonus' | 'result';

export interface TopSlot { spot: CrazySpot; multiplier: number; hit: boolean }
export interface CoinScript { red: number; blue: number; side: 'red' | 'blue' }
export interface PachinkoDrop { start: number; steps: (1 | -1)[]; slot: number }
export interface PachinkoScript { slots: (number | 'double')[]; drops: PachinkoDrop[]; factor: number; slot: number; multiplier: number }
export interface BigSpin { offset: number; landed: Partial<Record<Flapper, BigSegment>> }
export interface BigWheelScript { spins: BigSpin[]; results: Record<Flapper, number> }

export interface CrazyRound {
  id: string;
  phase: CrazyPhase;
  serverNow: string;
  openAt: string;
  lockAt: string;
  revealAt: string;
  stopAt: string | null;
  bonusAt: string | null;
  pickEndsAt: string | null;
  resultAt: string | null;
  endsAt: string | null;
  spin: { segment: number; offset: number; outcome: CrazySpot; top: TopSlot } | null;
  bonus: { coin?: CoinScript; pachinko?: PachinkoScript; chests?: { grid: number[] | null }; bigWheel?: BigWheelScript | null } | null;
  fairness: { algorithm: string; seedCommit: string; serverSeed: string | null };
}

export interface CrazyBet {
  id: string;
  roundId: string;
  stakes: CrazyStakes;
  amount: number;
  status: 'pending' | 'open' | 'settled' | 'cancelled';
  payout: number;
  createdAt: string;
  settledAt: string | null;
}

export interface CrazyWinner { me: boolean; player: { id: string; displayName: string; avatarUrl: string | null } | null; net: number }

export interface CrazyTiming {
  revealDelay: number; topSlot: number; spin: number; numberResult: number; bonusIntro: number; coin: number;
  pachinkoIntro: number; pachinkoDrop: number; chestsReveal: number; bigSpin: number; show: number;
}

export interface CrazyConfig {
  chips: number[];
  minBet: number;
  maxRoundStake: number;
  bettingMs: number;
  pickMs: number;
  timing: CrazyTiming;
  layout: {
    wheel: CrazySpot[];
    bigWheel: BigSegment[];
    flappers: Flapper[];
    flapOffset: Record<Flapper, number>;
    topMultipliers: number[];
    chests: number;
    pachinkoSlots: number;
    pachinkoRows: number;
  };
}

export interface CrazyState {
  round: CrazyRound;
  bets: CrazyBet[];
  picks: { chest: number | null; flap: Flapper | null };
  lastStakes: CrazyStakes | null;
  crowd: { players: number; winners: CrazyWinner[] };
  ember: number;
  revision: number;
  config: CrazyConfig;
}

export interface CrazyRoadRow { id: string; outcome: CrazySpot; top: TopSlot; best: number | null; resultAt: string }
export interface CrazyMine { roundId: string; stakes: CrazyStakes; amount: number; payout: number; settled: boolean; at: string; outcome: CrazySpot | null }
export interface CrazyHistory { rounds: CrazyRoadRow[]; mine: CrazyMine[] }
