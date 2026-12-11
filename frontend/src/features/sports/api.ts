import { apiRequest } from "../../lib/apiClient";
import type {
  SportsBet,
  SportsMatch,
  SportsOperation,
  SportsState,
} from "./types";

const base = "/friends/sports";
export const sportsKey = ["friends", "sports"] as const;

export const sportsApi = {
  state: (signal?: AbortSignal) =>
    apiRequest<SportsState>(`${base}/state`, { signal, timeoutMs: 20_000 }),
  matches: (signal?: AbortSignal) =>
    apiRequest<{ matches: SportsMatch[]; ember: number; revision: number }>(
      `${base}/matches`,
      { signal, timeoutMs: 20_000 },
    ),
  placeBet: (
    op: SportsOperation,
    matchId: string,
    pickKey: string,
    amount: number,
    expectedMultiplier: number,
  ) =>
    apiRequest<{ bet: SportsBet; ember: number; revision: number }>(
      `${base}/bets`,
      {
        method: "POST",
        body: { ...op, matchId, pickKey, amount, expectedMultiplier },
        timeoutMs: 20_000,
      },
    ),
};
