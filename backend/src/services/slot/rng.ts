import { createHash, createHmac, randomBytes } from 'node:crypto';

/**
 * Provably fair number stream for Ember Slot.
 *
 * Block `cursor` is `HMAC-SHA256(serverSeed, "clientSeed:nonce:cursor")`, read as eight big-endian 32-bit words.
 * `int(n)` draws words until one falls under the largest multiple of `n` that fits in 32 bits, so every value in
 * `[0, n)` is equally likely. The browser copy (frontend/src/features/cards/slotEngine.ts) consumes the same words in
 * the same order; the golden vectors in tests/card-game/slot.logic.test.cjs pin both sides.
 */
export interface SeedStream {
  /** Uniform integer in `[0, n)`, `1 <= n <= 2^32`. */
  int(n: number): number;
  /** Words consumed so far (diagnostics and golden vectors). */
  readonly drawn: number;
}

export const SLOT_ALGORITHM = 'hmac-sha256-blocks-v1';
const WORDS_PER_BLOCK = 8;
const TWO_32 = 0x1_0000_0000;

export function newServerSeed(): string {
  return randomBytes(32).toString('hex');
}

export function newClientSeed(): string {
  return randomBytes(8).toString('hex');
}

export function commitServerSeed(serverSeed: string): string {
  return createHash('sha256').update(serverSeed).digest('hex');
}

export function seedBlock(serverSeed: string, clientSeed: string, nonce: number, cursor: number): Buffer {
  return createHmac('sha256', serverSeed).update(`${clientSeed}:${nonce}:${cursor}`).digest();
}

export function seedStream(serverSeed: string, clientSeed: string, nonce: number): SeedStream {
  let cursor = 0;
  let block = seedBlock(serverSeed, clientSeed, nonce, cursor);
  let index = 0;
  let drawn = 0;
  const word = (): number => {
    if (index === WORDS_PER_BLOCK) {
      cursor += 1;
      block = seedBlock(serverSeed, clientSeed, nonce, cursor);
      index = 0;
    }
    const value = block.readUInt32BE(index * 4);
    index += 1;
    drawn += 1;
    return value;
  };
  return {
    int(n: number): number {
      if (!Number.isInteger(n) || n < 1 || n > TWO_32) throw new RangeError(`int(${n}) out of range`);
      if (n === 1) return 0;
      const limit = TWO_32 - (TWO_32 % n);
      for (;;) {
        const value = word();
        if (value < limit) return value % n;
      }
    },
    get drawn() { return drawn; },
  };
}

/** Fast, non-cryptographic stream for simulations (xoshiro128**). Same `int` contract as the HMAC stream. */
export function simulationStream(seed: number): SeedStream {
  let s0 = seed >>> 0 || 0x9e3779b9, s1 = 0x243f6a88, s2 = 0xb7e15162, s3 = 0x6a09e667;
  for (let i = 0; i < 8; i++) next();
  let drawn = 0;
  function next(): number {
    const result = Math.imul(rotl(Math.imul(s1, 5), 7), 9) >>> 0;
    const t = (s1 << 9) >>> 0;
    s2 ^= s0; s3 ^= s1; s1 ^= s2; s0 ^= s3;
    s2 ^= t;
    s3 = rotl(s3, 11);
    return result;
  }
  function rotl(x: number, k: number): number { return ((x << k) | (x >>> (32 - k))) >>> 0; }
  return {
    int(n: number): number {
      if (n === 1) return 0;
      const limit = TWO_32 - (TWO_32 % n);
      for (;;) {
        const value = next();
        drawn += 1;
        if (value < limit) return value % n;
      }
    },
    get drawn() { return drawn; },
  };
}
