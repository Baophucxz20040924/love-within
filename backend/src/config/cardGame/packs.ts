import { SET_VERSION, SHAPE_PACK_SET_VERSION, type CardType, type Rarity, type Theme } from './cards.js';

/** Per-mille weights for one slot. Slots without a key never roll that rarity. */
export type SlotOdds = Partial<Record<Rarity, number>>;
/** Bumped when packs, prices, odds or pity rules change so clients refresh the catalog without resetting card balances. */
export const PACKS_VERSION = 'packs-v8';
/** Ember charged for a random-pack spin after using the daily free spin. */
export const RANDOM_PACK_PRICE = 300;
/** The golden pack is a random-spin reward only. Forty per mille = 4%. */
export const GOLDEN_PACK_ODDS_PER_MILLE = 40;
export const GOLDEN_PACK_ID = 'golden-legendary';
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
  /** Restricts the card pool to one faction; `null` = every faction. */
  theme: Theme | null;
  /** Restricts the card pool to these card types; `null` = every type. */
  cardTypes: CardType[] | null;
  /** Odds per slot, first slot first. Length = cards per pack. */
  slots: SlotOdds[];
  /** Packs opened without a legendary before the last slot of the next pack is forced to legendary. */
  legendaryPity: number;
  /** Cards from `set` only (future expansions get their own packs). */
  set: string;
  /** Eligible sets for packs that span multiple sets. */
  sets?: readonly string[];
  /** Special packs are awarded by a dedicated random operation and cannot be bought directly. */
  randomOnly?: boolean;
}

/**
 * Owner-specified slot tables: slots 1–3 are common with a rare chance, slot 4 is 86.5% common / 13% epic / 0.5% legendary,
 * slot 5 is 59.5% common / 40% epic / 0.5% legendary. Every number is per mille so the tables sum exactly.
 * Since 2026-12-04 the slot-5 legendary is 0.5% (was 1%); the freed share went to common and the epic odds did not change.
 * Natural legendary odds are ~1% per pack; the 100-pack pity ends roughly a third of the droughts.
 */
const EARLY: SlotOdds = { common: 760, rare: 240 };
const FOURTH: SlotOdds = { common: 865, epic: 130, legendary: 5 };
const FIFTH: SlotOdds = { common: 595, epic: 400, legendary: 5 };
export const STANDARD_SLOTS: SlotOdds[] = [EARLY, EARLY, EARLY, FOURTH, FIFTH];

/**
 * Owner prices from 2026-12-04: every earlier pack +100 Ember (10-pack +1000, so the bundle saving stays the same),
 * and the spell & trap pack at 250. Ember rewards did not change with them.
 */
export const PACKS: PackDef[] = [
  { id: 'core', name: 'Pack Đêm Dark Within', tagline: 'Mọi phe, mọi lá. Nơi bắt đầu của mọi bộ sưu tập.', colors: ['#1f2a44', '#3b5bdb'], art: 'moon', price: 200, price10: 1950, theme: null, cardTypes: null, slots: STANDARD_SLOTS, legendaryPity: 100, set: SET_VERSION },
  { id: 'spelltrap', name: 'Pack Phép & Bẫy', tagline: 'Phép và bẫy của cả năm phe, không có sinh vật nào.', colors: ['#3a0f33', '#c2367f'], art: 'open-book', price: 250, price10: 2400, theme: null, cardTypes: ['spell', 'trap'], slots: STANDARD_SLOTS, legendaryPity: 100, set: SET_VERSION },
  { id: 'harbor', name: 'Pack Bến tàu', tagline: 'Thủy thủ, sóng và bẫy nước. Chỉ lá phe Bến tàu.', colors: ['#0b3b5c', '#1f7a8c'], art: 'anchor', price: 230, price10: 2200, theme: 'harbor', cardTypes: null, slots: STANDARD_SLOTS, legendaryPity: 100, set: SET_VERSION, sets: [SET_VERSION, SHAPE_PACK_SET_VERSION] },
  { id: 'alley', name: 'Pack Hẻm tối', tagline: 'Chuột, dao và mưu mẹo. Chỉ lá phe Hẻm tối.', colors: ['#241a36', '#6d4fb3'], art: 'rat', price: 230, price10: 2200, theme: 'alley', cardTypes: null, slots: STANDARD_SLOTS, legendaryPity: 100, set: SET_VERSION, sets: [SET_VERSION, SHAPE_PACK_SET_VERSION] },
  { id: 'lantern', name: 'Pack Đèn lồng', tagline: 'Người gác và lời cầu an. Chỉ lá phe Đèn lồng.', colors: ['#7a3e0b', '#e0a53a'], art: 'paper-lantern', price: 230, price10: 2200, theme: 'lantern', cardTypes: null, slots: STANDARD_SLOTS, legendaryPity: 100, set: SET_VERSION, sets: [SET_VERSION, SHAPE_PACK_SET_VERSION] },
  { id: 'ember', name: 'Pack Than hồng', tagline: 'Lửa và sát thương diện rộng. Chỉ lá phe Than hồng.', colors: ['#5a0f0f', '#d9480f'], art: 'fire-bowl', price: 230, price10: 2200, theme: 'ember', cardTypes: null, slots: STANDARD_SLOTS, legendaryPity: 100, set: SET_VERSION, sets: [SET_VERSION, SHAPE_PACK_SET_VERSION] },
  { id: 'mist', name: 'Pack Sương mù', tagline: 'Lạnh và khó lường. Chỉ lá phe Sương mù.', colors: ['#1e2f4a', '#5b8fb9'], art: 'fog', price: 230, price10: 2200, theme: 'mist', cardTypes: null, slots: STANDARD_SLOTS, legendaryPity: 100, set: SET_VERSION, sets: [SET_VERSION, SHAPE_PACK_SET_VERSION] },
  { id: 'shape', name: 'Pack Update', tagline: 'Bảy lá mới từ bản cập nhật Ember Duel.', colors: ['#26324a', '#c6a15b'], art: 'mask-pack-wrapper', price: 350, price10: 3000, theme: null, cardTypes: null, slots: STANDARD_SLOTS, legendaryPity: 100, set: SHAPE_PACK_SET_VERSION },
];
export const PACK_BY_ID: ReadonlyMap<string, PackDef> = new Map(PACKS.map(pack => [pack.id, pack]));
/** Five-card golden pack. It is deliberately outside PACKS/PACK_BY_ID so shop and admin gift flows cannot buy it. */
export const GOLDEN_PACK: PackDef = {
  id: GOLDEN_PACK_ID,
  name: 'Pack Hoàng Kim Huyền Thoại',
  tagline: 'Năm lá đặc biệt với ba lá Huyền thoại chắc chắn.',
  colors: ['#8a5a00', '#f6c453'],
  art: 'sparkles',
  price: 0,
  price10: 0,
  theme: null,
  cardTypes: null,
  slots: [
    { epic: 700, legendary: 300 },
    { epic: 700, legendary: 300 },
    { legendary: 1000 },
    { legendary: 1000 },
    { legendary: 1000 },
  ],
  legendaryPity: 1,
  set: SET_VERSION,
  sets: [SET_VERSION, SHAPE_PACK_SET_VERSION],
  randomOnly: true,
};
export const RANDOM_ONLY_PACKS: readonly PackDef[] = [GOLDEN_PACK];
export const RANDOM_ONLY_PACK_BY_ID: ReadonlyMap<string, PackDef> = new Map(RANDOM_ONLY_PACKS.map(pack => [pack.id, pack]));
/** Pack granted at onboarding. */
export const ONBOARDING_PACK_ID = 'core';
export function packDef(id: string): PackDef {
  const pack = PACK_BY_ID.get(id);
  if (!pack) throw new Error(`Unknown pack ${id}`);
  return pack;
}
