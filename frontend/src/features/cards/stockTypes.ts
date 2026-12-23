/** Sàn Ember (plan/EMBER_STOCK.md): the shapes of backend/src/services/stock.service.ts. */
export type StockSide = 'up' | 'down';
export type StockStakes = Partial<Record<StockSide, number>>;
export type StockTier = 'calm' | 'lively' | 'storm';
export type StockPhase = 'betting' | 'bell' | 'trading' | 'closed';

/** Breaking news: the point it lands on (1–200) and its jump in whole percent, signed. */
export interface StockNews { step: number; pct: number }

export interface StockRound {
  id: string;
  phase: StockPhase;
  serverNow: string;
  openAt: string;
  lockAt: string;
  startAt: string;
  closeAt: string;
  endsAt: string;
  sessionMs: number;
  steps: number;
  /** Prices are whole hundredths of a point: 100 000 is 1 000,00. */
  open: number;
  tier: StockTier | null;
  points: number[];
  news: StockNews | null;
  close: number | null;
  fairness: { algorithm: string; seedCommit: string; serverSeed: string | null };
}

export interface StockBet {
  id: string;
  roundId: string;
  stakes: StockStakes;
  amount: number;
  status: 'pending' | 'open' | 'settled' | 'cancelled';
  payout: number;
  createdAt: string;
  settledAt: string | null;
}

export interface StockWinner { me: boolean; player: { id: string; displayName: string; avatarUrl: string | null } | null; net: number }

export interface StockConfig { chips: number[]; minBet: number; bettingMs: number; sessionMs: number; steps: number; open: number; timing: { bell: number; show: number } }

export interface StockState {
  round: StockRound;
  bets: StockBet[];
  lastStakes: StockStakes | null;
  crowd: { players: number; winners: StockWinner[] };
  ember: number;
  revision: number;
  config: StockConfig;
}

export interface StockSession { id: string; tier: StockTier; open: number; close: number; low: number; high: number; news: StockNews | null; spark: number[]; closeAt: string }
export interface StockMine { roundId: string; stakes: StockStakes; amount: number; payout: number; settled: boolean; at: string; close: number | null }
export interface StockHistory { rounds: StockSession[]; mine: StockMine[] }
