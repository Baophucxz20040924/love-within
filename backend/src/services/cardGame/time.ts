import { RULES } from '../../config/cardGame/rules.js';
import type { MatchState } from './engine/types.js';

/** Daily resets follow Asia/Ho_Chi_Minh (UTC+7, no DST). The friends space has no per-user timezone. */
const OFFSET_MS = 7 * 3600_000;
export function dayKey(now = Date.now()): string {
  return new Date(now + OFFSET_MS).toISOString().slice(0, 10);
}
/** Epoch ms of the next 00:00 in Asia/Ho_Chi_Minh. */
export function nextDayStart(now = Date.now()): number {
  const local = new Date(now + OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1) - OFFSET_MS;
}
export function matchDeadline(match: MatchState): number {
  const last = Date.parse(match.lastActionAt);
  return Number.isFinite(last) ? last + RULES.idleTimeoutMs : 0;
}
export function matchExpired(match: MatchState, now = Date.now()): boolean {
  return match.status === 'active' && now >= matchDeadline(match);
}
