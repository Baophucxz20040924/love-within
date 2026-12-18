export interface SportsOdd {
  key: string;
  multiplier: number;
}

export type SportsLeague = "epl" | "laliga" | "valorant";

export interface SportsEsportInfo {
  /** Competition, for example VCT. */
  tournament: string;
  /** Season or region inside the competition. */
  series: string;
  /** Round inside the series. */
  stage: string;
  bestOf: number | null;
  homeTag: string;
  awayTag: string;
  homeLogo: string;
  awayLogo: string;
  /** Why an ended match is still waiting for its result; empty when nothing is held. */
  holdReason?: "" | "score_incomplete" | "awaiting_settlement" | "settlement_mismatch";
}

export interface SportsMatch {
  id: string;
  espnEventId: string;
  league: SportsLeague;
  homeTeam: string;
  awayTeam: string;
  stadium: string;
  kickoff: string;
  odds: SportsOdd[];
  /** Valorant only: in-play prices for reference while the match runs (refreshed once a minute). Not bettable. */
  liveOdds?: SportsOdd[];
  liveOddsAt?: string | null;
  scoreHome: number | null;
  scoreAway: number | null;
  isLive: boolean;
  betLocked: boolean;
  status: "open" | "closed";
  voided: boolean;
  winnerKeys: string[];
  /** Present for Valorant matches only. */
  esport?: SportsEsportInfo | null;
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
  /** Valorant room only: heartbeat of the Polymarket feed, so an empty room can say "updating" instead of "nothing". */
  feed?: { updatedAt: string | null; stale: boolean };
}
export interface SportsOperation {
  operationId: string;
  expectedRevision: number;
}
