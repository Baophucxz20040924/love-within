import { createHash, createHmac, randomBytes } from 'node:crypto';

export const AVIATOR_ALGORITHM = 'hmac-sha256-v2';
export const GROWTH_RATE = 0.12;

export function newServerSeed(): string {
  return randomBytes(32).toString('hex');
}

export function commitServerSeed(serverSeed: string): string {
  return createHash('sha256').update(serverSeed).digest('hex');
}

/** Derive one deterministic crash point from the committed seed and public round id. */
export function deriveCrashCents(serverSeed: string, roundId: string, nonce: number, houseEdgeBps: number, maxMultiplierCents: number): number {
  const digest = createHmac('sha256', serverSeed).update(`${roundId}:${nonce}`).digest();
  const value = digest.readBigUInt64BE(0) >> 12n;
  const unit = Number(value) / 2 ** 52;
  const edge = houseEdgeBps / 10_000;
  // `crashCents` is hundredths of a multiplier. A 1.00x floor is therefore
  // 100 cents. The previous 10_000 factor made every round crash at 99x or
  // higher, which let players cash out at effectively risk-free high odds.
  const raw = Math.floor((100 * (1 - edge)) / Math.max(Number.EPSILON, 1 - unit));
  return Math.max(100, Math.min(maxMultiplierCents, raw));
}

export function multiplierAt(now: Date, startAt: Date, crashCents: number): number {
  if (now.getTime() <= startAt.getTime()) return 100;
  const elapsedSeconds = (now.getTime() - startAt.getTime()) / 1000;
  return Math.min(crashCents, Math.max(100, Math.floor(Math.exp(GROWTH_RATE * elapsedSeconds) * 100)));
}

export function crashDurationMs(crashCents: number): number {
  return Math.max(0, Math.ceil(Math.log(Math.max(1, crashCents / 100)) / GROWTH_RATE * 1000));
}

export function payoutFor(amount: number, multiplierCents: number, maxPayout: number): number {
  const payout = Math.floor((amount * multiplierCents + 50) / 100);
  return Math.min(maxPayout, Math.max(0, payout));
}
