/** Sicbo Ember (plan/EMBER_SICBO.md): the shapes of backend/src/services/sicbo.service.ts. */
export type SicboSpot = string;
export type SicboStakes = Partial<Record<SicboSpot, number>>;
export type Dice = [number, number, number];
export type SicboPhase = 'betting' | 'locked' | 'lightning' | 'rolling' | 'covered' | 'result';

/** One struck spot: its raised odds (a single: `odds` with two dice matched, `odds3` with three). */
export interface Strike { spot: SicboSpot; level: number; odds: number; odds3?: number }

export interface SicboRound {
  id: string;
  phase: SicboPhase;
  serverNow: string;
  openAt: string;
  lockAt: string;
  revealAt: string;
  rollAt: string;
  landAt: string;
  resultAt: string;
  endsAt: string;
  strikes: Strike[] | null;
  dice: Dice | null;
  fairness: { algorithm: string; seedCommit: string; serverSeed: string | null };
}

export interface SicboBet {
  id: string;
  roundId: string;
  stakes: SicboStakes;
  amount: number;
  status: 'pending' | 'open' | 'settled' | 'cancelled';
  payout: number;
  createdAt: string;
  settledAt: string | null;
}

export interface SicboWinner { me: boolean; player: { id: string; displayName: string; avatarUrl: string | null } | null; net: number }

export interface SicboTiming { lockDelay: number; lightning: number; shake: number; show: number }

export interface SicboConfig { chips: number[]; minBet: number; bettingMs: number; peekMs: number; timing: SicboTiming }

export interface SicboState {
  round: SicboRound;
  bets: SicboBet[];
  lastStakes: SicboStakes | null;
  crowd: { players: number; winners: SicboWinner[] };
  ember: number;
  revision: number;
  config: SicboConfig;
}

export interface SicboRoadRow { id: string; dice: Dice; total: number; strikes: Strike[]; resultAt: string }
export interface SicboMine { roundId: string; stakes: SicboStakes; amount: number; payout: number; settled: boolean; at: string; dice: Dice | null }
export interface SicboHistory { rounds: SicboRoadRow[]; mine: SicboMine[] }
