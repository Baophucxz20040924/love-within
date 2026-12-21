/** Derby Lửa (plan/EMBER_DERBY.md): the shapes of backend/src/services/derby.service.ts. */
export type DerbySide = 'home' | 'draw' | 'away';
export type DerbyStakes = Record<DerbySide, number>;
export type DerbyPhase = 'betting' | 'locked' | 'revealed';

export interface DerbyResult {
  /** 0..12 stand for 2, 3, …, 10, J, Q, K, A. */
  home: number;
  away: number;
  winner: DerbySide;
}

export interface DerbyRound {
  id: string;
  phase: DerbyPhase;
  serverNow: string;
  openAt: string;
  lockAt: string;
  revealAt: string;
  endsAt: string;
  result: DerbyResult | null;
  fairness: { algorithm: string; seedCommit: string; serverSeed: string | null };
}

export interface DerbyBet {
  id: string;
  roundId: string;
  stakes: DerbyStakes;
  amount: number;
  status: 'pending' | 'open' | 'settled' | 'cancelled';
  payout: number;
  createdAt: string;
  settledAt: string | null;
}

export interface DerbyWinner {
  me: boolean;
  player: { id: string; displayName: string; avatarUrl: string | null } | null;
  net: number;
}

export interface DerbyConfig {
  chips: number[];
  minBet: number;
  maxRoundStake: number;
  bettingMs: number;
  lockMs: number;
  showMs: number;
  /** Paid back per staked Ember, stake included. */
  returns: { side: number; draw: number };
}

export interface DerbyState {
  round: DerbyRound;
  bets: DerbyBet[];
  lastStakes: DerbyStakes | null;
  crowd: { players: number; winners: DerbyWinner[] };
  ember: number;
  revision: number;
  config: DerbyConfig;
}

export interface DerbyMine {
  roundId: string;
  stakes: DerbyStakes;
  amount: number;
  payout: number;
  settled: boolean;
  at: string;
  result: DerbyResult | null;
}

export interface DerbyHistory {
  rounds: DerbyRound[];
  mine: DerbyMine[];
}
