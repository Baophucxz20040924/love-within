export const PACK_SPIN_SOUND_NAMES = ['csgo_ui_crate_open', 'csgo_ui_crate_item_scroll', 'item_reveal3_rare'] as const;
export type PackSpinSound = typeof PACK_SPIN_SOUND_NAMES[number];

/** Cosmetic timing only. The server has already selected the awarded pack. */
export function createPackSpinProfile(random = Math.random, reducedMotion = false) {
  if (reducedMotion) return { durationMs: 4000 + Math.floor(random() * 1001), tiles: 10 + Math.floor(random() * 4), friction: 2.7 + random() * 0.6 };
  return { durationMs: 7500 + Math.floor(random() * 2001), tiles: 30 + Math.floor(random() * 11), friction: 2.7 + random() * 0.6 };
}

export function spinProgress(progress: number, friction: number) {
  const p = Math.max(0, Math.min(1, progress));
  return 1 - Math.pow(1 - p, friction);
}

export function stopFraction(random = Math.random) {
  return (Math.floor(random() * 81) + 10) / 100;
}
