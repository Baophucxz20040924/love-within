import type { AviatorBet, AviatorRound, AviatorState } from './aviatorTypes';

/**
 * Mirrors GROWTH_RATE in backend/src/services/aviator/logic.ts. The server stays the only
 * authority for crashes and payouts; the client uses the same public curve only to animate
 * smoothly between snapshots instead of jumping once per poll.
 */
export const GROWTH_RATE = 0.12;

export type FlightPhase = 'waiting' | 'running' | 'crashed' | 'preparing';
export type MultiplierTone = 'low' | 'mid' | 'high';

/** Snapshot plus the estimated difference between the server clock and this browser's clock. */
export type AviatorSnapshot = AviatorState & { clockOffset: number };

export interface FlightFrame {
  phase: FlightPhase;
  /** Seconds since take-off (or the crash time once crashed). */
  elapsed: number;
  /** Unfloored curve value, used for drawing. */
  curve: number;
  /** Floored to hundredths, as the server computes it. */
  multiplier: number;
  /** Waiting phase only. */
  remainingMs: number;
  totalWaitMs: number;
}

export const formatMultiplier = (value: number) => `${value.toFixed(2)}x`;
export const formatEmber = (value: number) => value.toLocaleString('vi-VN');
export const multiplierTone = (value: number): MultiplierTone => value >= 10 ? 'high' : value >= 2 ? 'mid' : 'low';
export const curveAt = (seconds: number) => Math.exp(GROWTH_RATE * Math.max(0, seconds));
export const secondsToReach = (multiplier: number) => Math.log(Math.max(1, multiplier)) / GROWTH_RATE;

/** Same rounding as payoutFor() on the server; the cap is only known to the server. */
export function estimatePayout(amount: number, multiplier: number): number {
  return Math.floor((amount * Math.round(multiplier * 100) + 50) / 100);
}

export function isActiveBet(bet: AviatorBet): boolean {
  return bet.status === 'open' || bet.status === 'pending';
}

/** Where the shared round is right now, extrapolated from the last server snapshot. */
export function flightFrame(round: AviatorRound, clockOffset: number, clientNow = Date.now()): FlightFrame {
  const now = clientNow + clockOffset;
  const startAt = Date.parse(round.startAt);
  const totalWaitMs = Math.max(1, startAt - Date.parse(round.openAt));
  if (round.phase === 'crashed') {
    const crash = round.crashMultiplier ?? round.currentMultiplier;
    const endsAt = round.phaseEndsAt ? Date.parse(round.phaseEndsAt) : Number.POSITIVE_INFINITY;
    return { phase: now >= endsAt ? 'preparing' : 'crashed', elapsed: secondsToReach(crash), curve: crash, multiplier: crash, remainingMs: 0, totalWaitMs };
  }
  if (round.phase === 'waiting' && now < startAt) {
    return { phase: 'waiting', elapsed: 0, curve: 1, multiplier: 1, remainingMs: startAt - now, totalWaitMs };
  }
  // Running, or waiting past its start time: take off now rather than wait for the next poll.
  const elapsed = Math.max(0, (now - startAt) / 1000);
  const curve = Math.max(curveAt(elapsed), round.phase === 'running' ? round.currentMultiplier : 1);
  return { phase: 'running', elapsed, curve, multiplier: Math.max(1, Math.floor(curve * 100) / 100), remainingMs: 0, totalWaitMs };
}

/** SHA-256 of the revealed seed, compared with the hash published before the round. */
export async function seedMatchesCommit(serverSeed: string, seedCommit: string): Promise<boolean | null> {
  if (!globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serverSeed));
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return hex === seedCommit.toLowerCase();
}
