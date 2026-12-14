export interface SportsOdd {
  key: string;
  multiplier: number;
}

export type SportsLeague = "epl" | "laliga";

export interface SportsMatch {
  id: string;
  espnEventId: string;
  league: SportsLeague;
  homeTeam: string;
  awayTeam: string;
  stadium: string;
  kickoff: string;
  odds: SportsOdd[];
  scoreHome: number | null;
  scoreAway: number | null;
  isLive: boolean;
  betLocked: boolean;
  status: "open" | "closed";
  voided: boolean;
  winnerKeys: string[];
}
export type SportsBetStatus = "pending" | "open" | "won" | "lost" | "cancelled";
export interface SportsBet {
  id: string;
  matchId: string;
  pickKey: string;
  amount: number;
  multiplier: number;
  status: SportsBetStatus;
  payout: number;
  createdAt: string;
  settledAt: string | null;
  match: SportsMatch | null;
}
export interface SportsState {
  matches: SportsMatch[];
  bets: SportsBet[];
  ember: number;
  revision: number;
}
export interface SportsOperation {
  operationId: string;
  expectedRevision: number;
}
