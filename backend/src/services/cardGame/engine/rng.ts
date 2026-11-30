/** mulberry32: a tiny deterministic generator. Every match stores its state so a seed replays identically. */
export function nextUint(state: { rng: number }): number {
  let t = (state.rng = (state.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}
export function nextInt(state: { rng: number }, n: number): number {
  return n <= 0 ? 0 : nextUint(state) % n;
}
export function shuffle<T>(state: { rng: number }, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = nextInt(state, i + 1);
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
  return items;
}
export function pick<T>(state: { rng: number }, items: readonly T[]): T | undefined {
  return items.length ? items[nextInt(state, items.length)] : undefined;
}
