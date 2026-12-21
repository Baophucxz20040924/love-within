import { createHmac } from 'node:crypto';

/**
 * Every draw of a seeded round (Crazy Ember, Ember Blackjack): HMAC-SHA256 keyed by the server seed over
 * "roundId:label:n" (n counts per label), first 32 bits, rejection-sampled so each outcome is equally likely. The
 * labels are part of each game's published recipe, so a browser can redo the draws once the seed is public.
 */
export class SeedStream {
  private readonly counters = new Map<string, number>();
  constructor(private readonly seed: string, private readonly roundId: string) {}

  word(label: string): number {
    const n = this.counters.get(label) ?? 0;
    this.counters.set(label, n + 1);
    return createHmac('sha256', this.seed).update(`${this.roundId}:${label}:${n}`).digest().readUInt32BE(0);
  }

  /** Uniform in 0..n-1. */
  below(label: string, n: number): number {
    const limit = Math.floor(2 ** 32 / n) * n;
    for (;;) {
      const value = this.word(label);
      if (value < limit) return value % n;
    }
  }

  weighted<T>(label: string, table: readonly (readonly [T, number])[]): T {
    const total = table.reduce((sum, [, weight]) => sum + weight, 0);
    let roll = this.below(label, total);
    for (const [value, weight] of table) {
      if (roll < weight) return value;
      roll -= weight;
    }
    return table[table.length - 1]![0];
  }
}
