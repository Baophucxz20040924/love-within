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
  /** Round score of every map from vlr.gg, in play order. Empty when vlr.gg has no data for the match. */
  maps?: SportsMapScore[];
  /** Winner of each played map once the match is settled. */
  mapWinners?: string[];
}

export interface SportsMapScore {
  name: string;
  home: number;
  away: number;
  state: "done" | "live" | "upcoming";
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
  /** Valorant only: in-play prices while the match runs (refreshed once a minute), bettable while recent. */
  liveOdds?: SportsOdd[];
  liveOddsAt?: string | null;
  scoreHome: number | null;
  scoreAway: number | null;
  isLive: boolean;
  betLocked: boolean;
  status: "open" | "closed";
  voided: boolean;
  winnerKeys: string[];
  /** Feed state: pre, in, post (ended, result not confirmed yet). */
  feedState?: string;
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
  /** Taken on an in-play price (Valorant). */
  inPlay?: boolean;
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
  /** Days a placed or settled ticket stays in `bets` (every ticket still waiting is there whatever its age). */
  historyDays?: number;
  /** Valorant room only: heartbeat of the Polymarket feed, so an empty room can say "updating" instead of "nothing". */
  feed?: { updatedAt: string | null; stale: boolean };
}
export interface SportsOperation {
  operationId: string;
  expectedRevision: number;
}
