/**
 * Lò Thiêng: players burn Ember for good and earn titles by how much they have burned in total. A title is for show
 * only: it never touches cards, packs, odds or matches.
 */
export interface ShrineTier { id: string; name: string; burned: number }
/** From the lowest up. An id is stored on the player who wears it, so never rename one. */
export const SHRINE_TIERS: readonly ShrineTier[] = [
  { id: 'ash', name: 'Tàn Tro', burned: 100_000_000 },
  { id: 'keeper', name: 'Người Giữ Lửa', burned: 1_000_000_000 },
  { id: 'smith', name: 'Thợ Rèn Lửa', burned: 10_000_000_000 },
  { id: 'general', name: 'Hỏa Tướng', burned: 50_000_000_000 },
  { id: 'phoenix', name: 'Phượng Hoàng', burned: 300_000_000_000 },
  { id: 'king', name: 'Hỏa Vương', burned: 350_000_000_000 },
];
export const SHRINE_MIN_BURN = 1_000_000;

/** The highest tier a total has reached, or null below the first. */
export const shrineTierOf = (burned: number): ShrineTier | null => [...SHRINE_TIERS].reverse().find(tier => burned >= tier.burned) ?? null;
/** The title as others see it, or null when none is worn. */
export function shrineTitle(id: string | null | undefined): { id: string; name: string } | null {
  const tier = SHRINE_TIERS.find(item => item.id === id);
  return tier ? { id: tier.id, name: tier.name } : null;
}
