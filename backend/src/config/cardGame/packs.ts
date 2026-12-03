import { SET_VERSION, type Rarity, type Theme } from './cards.js';

/** Per-mille weights for one slot. Slots without a key never roll that rarity. */
export type SlotOdds = Partial<Record<Rarity, number>>;
/** Bumped when pack odds or pity rules change so clients refresh the catalog without resetting card balances. */
export const PACKS_VERSION = 'packs-v2';
export interface PackDef {
  id: string;
  name: string;
  tagline: string;
  /** Wrapper colour pair shown in the shop and on the pack stack. */
  colors: [string, string];
  /** Icon on the wrapper (frontend/public/card-art). */
  art: string;
  price: number;
  price10: number;
  /** Restricts the card pool to one faction; `null` = every collectible card. */
  theme: Theme | null;
  /** Odds per slot, first slot first. Length = cards per pack. */
  slots: SlotOdds[];
  /** Packs opened without a legendary before the last slot of the next pack is forced to legendary. */
  legendaryPity: number;
  /** Cards from `set` only (future expansions get their own packs). */
  set: string;
}

/**
 * Owner-specified slot tables: slots 1–3 are common with a rare chance, slot 4 is 86.5% common / 13% epic / 0.5% legendary,
 * slot 5 is 59% common / 40% epic / 1% legendary. Every number is per mille so the tables sum exactly.
 * Natural legendary odds are ~1.5% per pack; the 100-pack pity adds a small safety net.
 */
const EARLY: SlotOdds = { common: 760, rare: 240 };
const FOURTH: SlotOdds = { common: 865, epic: 130, legendary: 5 };
const FIFTH: SlotOdds = { common: 590, epic: 400, legendary: 10 };
export const STANDARD_SLOTS: SlotOdds[] = [EARLY, EARLY, EARLY, FOURTH, FIFTH];

export const PACKS: PackDef[] = [
  { id: 'core', name: 'Pack Đêm Dark Within', tagline: 'Mọi phe, mọi lá. Nơi bắt đầu của mọi bộ sưu tập.', colors: ['#1f2a44', '#3b5bdb'], art: 'moon', price: 100, price10: 950, theme: null, slots: STANDARD_SLOTS, legendaryPity: 100, set: SET_VERSION },
  { id: 'harbor', name: 'Pack Bến tàu', tagline: 'Thủy thủ, sóng và bẫy nước. Chỉ lá phe Bến tàu.', colors: ['#0b3b5c', '#1f7a8c'], art: 'anchor', price: 130, price10: 1200, theme: 'harbor', slots: STANDARD_SLOTS, legendaryPity: 100, set: SET_VERSION },
  { id: 'alley', name: 'Pack Hẻm tối', tagline: 'Chuột, dao và mưu mẹo. Chỉ lá phe Hẻm tối.', colors: ['#241a36', '#6d4fb3'], art: 'rat', price: 130, price10: 1200, theme: 'alley', slots: STANDARD_SLOTS, legendaryPity: 100, set: SET_VERSION },
  { id: 'lantern', name: 'Pack Đèn lồng', tagline: 'Người gác và lời cầu an. Chỉ lá phe Đèn lồng.', colors: ['#7a3e0b', '#e0a53a'], art: 'paper-lantern', price: 130, price10: 1200, theme: 'lantern', slots: STANDARD_SLOTS, legendaryPity: 100, set: SET_VERSION },
  { id: 'ember', name: 'Pack Than hồng', tagline: 'Lửa và sát thương diện rộng. Chỉ lá phe Than hồng.', colors: ['#5a0f0f', '#d9480f'], art: 'fire-bowl', price: 130, price10: 1200, theme: 'ember', slots: STANDARD_SLOTS, legendaryPity: 100, set: SET_VERSION },
  { id: 'mist', name: 'Pack Sương mù', tagline: 'Lạnh và khó lường. Chỉ lá phe Sương mù.', colors: ['#1e2f4a', '#5b8fb9'], art: 'fog', price: 130, price10: 1200, theme: 'mist', slots: STANDARD_SLOTS, legendaryPity: 100, set: SET_VERSION },
];
export const PACK_BY_ID: ReadonlyMap<string, PackDef> = new Map(PACKS.map(pack => [pack.id, pack]));
/** Pack granted at onboarding. */
export const ONBOARDING_PACK_ID = 'core';
export function packDef(id: string): PackDef {
  const pack = PACK_BY_ID.get(id);
  if (!pack) throw new Error(`Unknown pack ${id}`);
  return pack;
}
