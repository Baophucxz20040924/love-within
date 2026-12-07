export const PACK_SPIN_SOUND_NAMES = ['csgo_ui_crate_open', 'csgo_ui_crate_item_scroll', 'item_reveal3_rare'] as const;
export type PackSpinSound = typeof PACK_SPIN_SOUND_NAMES[number];

/** Cosmetic timing only. The server has already selected the awarded pack. */
export function createPackSpinProfile(random = Math.random) {
  return { durationMs: 6500 + Math.floor(random() * 1001), tiles: 28 + Math.floor(random() * 7), friction: 3.25 };
}

export function spinProgress(progress: number, friction: number) {
  const p = Math.max(0, Math.min(1, progress));
  return 1 - Math.pow(1 - p, friction);
}
