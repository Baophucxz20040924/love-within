export type AviatorPhase = 'waiting' | 'running' | 'crashed';

export interface AviatorBet {
  id: string;
  roundId: string;
  amount: number;
  autoCashoutMultiplier: number | null;
  status: 'pending' | 'open' | 'cashed_out' | 'lost' | 'cancelled';
  cashoutMultiplier: number | null;
  payout: number;
  createdAt: string;
  settledAt: string | null;
}

export interface AviatorRound {
  id: string;
  phase: AviatorPhase;
  serverNow: string;
  openAt: string;
  startAt: string;
  /** Null while running: the server keeps the crash time secret until it happens. */
  phaseEndsAt: string | null;
  currentMultiplier: number;
  crashMultiplier: number | null;
  fairness: { algorithm: string; seedCommit: string; nonce: number; serverSeed: string | null };
}

/** A cash out in the shared round. `player` is null for anyone who is not the viewer or a friend. */
export interface AviatorCashout {
  id: string;
  multiplier: number;
  at: string;
  me: boolean;
  player: { id: string; displayName: string; avatarUrl: string | null } | null;
}

export interface AviatorCrowd {
  /** Bets in the round from every player (not cancelled). */
  players: number;
  cashouts: AviatorCashout[];
}

export interface AviatorState {
  round: AviatorRound;
  bets: AviatorBet[];
  crowd: AviatorCrowd;
  ember: number;
  revision: number;
}
