import type { CardDef, Catalog, CollectionEntry, Difficulty, Effect, Keyword, LevelBonus, Rarity, Theme } from './types';

export const RARITY_LABEL: Record<Rarity, string> = { common: 'Thường', rare: 'Hiếm', epic: 'Sử thi', legendary: 'Huyền thoại' };
export const RARITY_ORDER: Rarity[] = ['common', 'rare', 'epic', 'legendary'];
export const THEME_ORDER: Theme[] = ['harbor', 'alley', 'lantern', 'ember', 'mist'];
export const THEME_LABEL: Record<Theme, string> = { harbor: 'Bến tàu', alley: 'Hẻm tối', lantern: 'Đèn lồng', ember: 'Than hồng', mist: 'Sương mù' };
export const KEYWORD_LABEL: Partial<Record<Keyword, string>> = { rush: 'Xông', charge: 'Lao', lifesteal: 'Hút máu', shield: 'Khiên', poison: 'Độc', stealth: 'Ẩn thân', windfury: 'Song kích', spellPower: 'Phép mạnh', shapeGuard: 'Giữ Hình' };
export const KEYWORD_HELP: Partial<Record<Keyword, string>> = {
  rush: 'Có thể đánh ngay lượt vào sân, và riêng lượt đó được chọn tướng dù địch còn hàng thủ. Từ lượt sau, Xông đánh như sinh vật thường: phải hạ hết hàng thủ rồi mới đánh được hàng công hoặc tướng.',
  charge: 'Có thể đánh sinh vật ở cả hai hàng từ lượt sau khi vào sân. Khi hàng thủ trống, có thể đánh thẳng tướng.',
  lifesteal: 'Hồi cho tướng của bạn 70% sát thương thực tế từ đòn đánh, làm tròn xuống.',
  shield: 'Chặn toàn bộ sát thương của một lần bị đánh, trúng phép hoặc trúng Độc, rồi mất Khiên. Không chặn Tiêu diệt, Biến hình hay Đóng băng.',
  poison: 'Đòn đánh hoặc phản công gây sát thương mà mục tiêu chưa chết sẽ đặt 1 cộng dồn Độc lên mục tiêu. Mỗi cộng dồn gây 5 sát thương đầu lượt của bên nhiễm. Độc do sinh vật gây ra mất khi sinh vật đó rời sân.',
  stealth: 'Địch không thể chọn sinh vật này làm mục tiêu tấn công hay mục tiêu phép. Hiệu ứng diện rộng và ngẫu nhiên vẫn trúng, trừ Vua Hẻm Không Tên khi đang Ẩn thân. Vua Hẻm cũng miễn tác động từ lá bài đối thủ khi đang Ẩn thân và không thể bị Im lặng. Thông thường, Ẩn thân mất sau khi tấn công.',
  windfury: 'Có thể tấn công hai lần mỗi lượt.',
  spellPower: 'Mỗi sinh vật có Phép mạnh trên sân của bạn cộng +10 sát thương cho các lá Phép gây sát thương mà bạn dùng. Không áp dụng cho Bẫy và hiệu ứng của sinh vật.',
  shapeGuard: 'Chặn một lần biến hình do đối thủ gây ra rồi mất Giữ Hình. Im lặng xóa dấu này.',
};
/** Short glyphs for the tiny badge row on board minions. */
export const KEYWORD_BADGE: Partial<Record<Keyword, string>> = { rush: '»', charge: '⚡', lifesteal: '💗', shield: '🔰', poison: '☠', stealth: '👁', windfury: '🌀', spellPower: '✨', shapeGuard: '🪞' };
export function visibleKeywords(keywords: Keyword[] | undefined): Keyword[] {
  return (keywords ?? []).filter(keyword => keyword !== 'taunt');
}
export function cardKeywords(def: CardDef): Keyword[] {
  const effects = [...(def.effects ?? []), ...(def.onDeath ?? []), ...(def.onTurnEnd ?? []), ...(def.onTurnStart ?? [])];
  const granted = new Set<Keyword>(def.keywords);
  for (const effect of effects) {
    if (effect.k === 'grant') granted.add(effect.keyword);
    if (effect.k === 'shield') granted.add('shield');
  }
  return visibleKeywords([...granted]);
}
export function cardText(def: Pick<CardDef, 'text'>): string {
  return def.text.replace(/Chắn\.?\s*/gu, '').replace(/\s{2,}/g, ' ').trim();
}
export function keywordHelpText(keywords: Keyword[]): string {
  return keywords.map(keyword => `${KEYWORD_LABEL[keyword]}. ${KEYWORD_HELP[keyword]}`).join(' ');
}
export const DIFFICULTY_ICON: Record<Difficulty, string> = { easy: '🌙', normal: '⚓', hard: '🔥' };
export const EMBER = '🔥';
/** Rule words used in card text that deserve a one-line explanation in the detail sheet and on the duel board. */
export const RULE_TERMS: { match: RegExp; label: string; help: string }[] = [
  { match: /^Bẫy\./, label: 'Bẫy', help: 'Úp sấp, đối thủ chỉ biết bạn đang úp bẫy chứ không biết lá nào. Bẫy chỉ kích hoạt trong lượt địch, dùng một lần rồi bỏ.' },
  { match: /Combo/, label: 'Combo', help: 'Chỉ có hiệu lực nếu lượt này bạn đã chơi hoặc úp một lá khác trước đó.' },
  { match: /Cuối (mỗi )?lượt của bạn/, label: 'Cuối lượt', help: 'Kích hoạt khi bạn bấm Kết thúc lượt, trước lượt đối thủ. Lá bị Im lặng không kích hoạt.' },
  { match: /đầu lượt của bạn/i, label: 'Đầu lượt', help: 'Kích hoạt ở đầu lượt của bạn, trước khi bạn có thể hành động. Lá bị Im lặng không kích hoạt.' },
  { match: /Khi chết/, label: 'Khi chết', help: 'Kích hoạt khi lá này rời sân vì hết máu hoặc bị tiêu diệt.' },
  { match: /[Đđ]óng băng/, label: 'Đóng băng', help: 'Sinh vật bị đóng băng không thể tấn công. Băng tan khi bên sở hữu nó kết thúc lượt, nên sinh vật địch bị đóng băng trong lượt của bạn sẽ mất lượt đánh kế tiếp.' },
  { match: /mất hết từ khóa/, label: 'Im lặng', help: 'Xóa mọi từ khóa, Khiên, Ẩn thân và tắt hiệu ứng Khi chết / Cuối lượt / Đầu lượt của mục tiêu.' },
  { match: /chia đều/, label: 'Chia đều', help: 'Tổng sát thương chia đều cho tướng địch và từng sinh vật địch còn sống. Phần dư cộng thêm cho các sinh vật đứng đầu đội hình.' },
  { match: /chia ngẫu nhiên/, label: 'Chia ngẫu nhiên', help: 'Sát thương bắn thành từng phát 10, phát cuối gộp cả phần lẻ. Mỗi phát rơi ngẫu nhiên vào tướng địch hoặc một sinh vật địch còn sống. Khiên chỉ chặn một phát.' },
  { match: /[Đđ]ổi công và máu/, label: 'Đổi công và máu', help: 'Công mới bằng máu hiện tại, máu mới bằng công cũ. Sinh vật 0 công sẽ chết ngay vì máu về 0.' },
  { match: /biến .* thành/i, label: 'Biến hình', help: 'Lá bị biến mất hẳn các chỉ số và hiệu ứng cũ, giữ nguyên vị trí trên sân.' },
  { match: /bản sao/, label: 'Bản sao', help: 'Bản sao được đưa lên tay bạn. Khi triệu hồi vẫn phải trả đủ mana theo lá gốc.' },
  { match: /Giữ Hình/, label: 'Giữ Hình', help: 'Chặn một lần biến hình do đối thủ gây ra rồi mất dấu. Im lặng xóa dấu này.' },
  { match: /đánh dấu/, label: 'Đánh dấu', help: 'Bộ đếm hiển thị trên sinh vật. Khi về 0, sinh vật bị loại bỏ nếu Thợ Đúc Người vẫn còn sống.' },
  { match: /(^|[.:]\s*)[Tt]iêu diệt/, label: 'Tiêu diệt', help: 'Hạ ngay sinh vật dù nó còn bao nhiêu máu. Khiên không chặn được.' },
  { match: /ô thủ tạm/, label: 'Ô thủ tạm', help: 'Khi hàng thủ đã đầy, quân được triệu hồi mở thêm một ô ở hàng thủ. Ô này biến mất khi sinh vật trong ô rời sân.' },
  { match: /hàng thủ|hàng công/, label: 'Hàng thủ / hàng công', help: 'Sinh vật ở hàng thủ luôn ở thế thủ: không chủ động tấn công nhưng phải bị đánh trước. Nếu Công bên đánh không lớn hơn Máu của nó, nó chỉ mất nửa Công đó và đánh trả bằng Công của mình. Chỉ sinh vật ở hàng công mới tấn công được.' },
];
export function ruleTermsFor(text: string): { label: string; help: string }[] {
  return RULE_TERMS.filter(term => term.match.test(text)).map(({ label, help }) => ({ label, help }));
}
/** Minions with no keyword and no triggered effect: their card text is flavour only. */
export function hasNoAbility(def: CardDef): boolean {
  return def.type === 'minion' && cardKeywords(def).length === 0 && !def.permanentStealth
    && ![def.effects, def.onDeath, def.onTurnEnd, def.onTurnStart].some(list => list?.length);
}

/**
 * Mirrors backend config/cardGame/rules.ts. Legendary minions gain +10/+10 per level and epic minions gain
 * +5/+5 per level. Other spells and traps keep their own upgrade tables and get cheaper at +5, +8 and +10 when appropriate.
 */
export const MAX_LEVEL = 10;
export const LEVEL_BONUS: LevelBonus = {
  minion: {
    common: { attack: [1, 1, 1, 1, 1, 1, 4, 4, 4, 4], health: [2, 2, 2, 2, 2, 2, 6, 6, 6, 6] },
    rare: { attack: [2, 2, 2, 2, 2, 2, 6, 6, 6, 6], health: [3, 3, 3, 3, 3, 3, 8, 8, 8, 8] },
    epic: { attack: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5], health: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5] },
    legendary: { attack: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10], health: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10] },
  },
  spell: { common: [2, 2, 2, 2, 2, 2, 6, 6, 6, 6], rare: [3, 3, 3, 3, 3, 3, 8, 8, 8, 8], epic: [4, 4, 4, 4, 4, 4, 10, 10, 10, 10], legendary: [5, 5, 5, 5, 5, 5, 12, 12, 12, 12] },
  cheaperAt: [5, 8, 10],
};
const clampLevel = (level: number) => Math.max(0, Math.min(MAX_LEVEL, Math.floor(level)));
function cumulative(level: number, gains: readonly number[]): number {
  return gains.slice(0, clampLevel(level)).reduce((total, gain) => total + gain, 0);
}
export function minionBonus(level: number, rarity: Rarity): { attack: number; health: number } {
  const gains = LEVEL_BONUS.minion[rarity];
  return { attack: cumulative(level, gains.attack), health: cumulative(level, gains.health) };
}
export function spellBonus(level: number, rarity: Rarity): number {
  return cumulative(level, LEVEL_BONUS.spell[rarity]);
}
export type UpgradeKind = 'stats' | 'numbers' | 'cost';
const NUMBER_EFFECT_LABEL: Partial<Record<Effect['k'], string>> = {
  damage: 'sát thương', randomDamage: 'sát thương', splitDamage: 'sát thương', timedDamage: 'sát thương mỗi lượt',
  heal: 'máu hồi', buff: 'mức tăng hoặc giảm chỉ số',
};
export function upgradeKind(def: CardDef): UpgradeKind {
  if (def.type === 'minion') return 'stats';
  return (def.effects ?? []).some(effect => NUMBER_EFFECT_LABEL[effect.k]) ? 'numbers' : 'cost';
}
function boostedNumbers(def: CardDef) {
  return [...new Set((def.effects ?? []).map(effect => NUMBER_EFFECT_LABEL[effect.k]).filter(Boolean))].join(', ');
}
export function costReduction(level: number): number {
  return LEVEL_BONUS.cheaperAt.filter(at => clampLevel(level) >= at).length;
}
export function cardCost(def: CardDef, level: number): number {
  return upgradeKind(def) === 'cost' ? Math.max(0, def.cost - costReduction(level)) : def.cost;
}
export function scaledStats(def: CardDef, level: number): { attack: number; health: number } {
  const bonus = minionBonus(level, def.rarity);
  return { attack: (def.attack ?? 0) + bonus.attack, health: (def.health ?? 0) + bonus.health };
}
/** Badge text: empty at +0. */
export const levelLabel = (level: number) => (level > 0 ? `+${level}` : '');
/** Always shows the level, +0 included. */
export const plusLevel = (level: number) => `+${level}`;
/** What leveling gives this card, as a short sentence: "Mỗi cấp +1 công / +2 máu", "Rẻ hơn 1 mana ở +5". */
export function levelPerk(def: CardDef): string {
  const kind = upgradeKind(def);
  if (kind === 'stats') {
    const per = LEVEL_BONUS.minion[def.rarity];
    const early = `+${per.attack[0]} công / +${per.health[0]} máu`;
    const late = `+${per.attack[6]} công / +${per.health[6]} máu`;
    if (early === late) return `Cấp +1–+10: ${early} mỗi cấp`;
    return `Cấp +1–+6: ${early} mỗi cấp · Cấp +7–+10: ${late} mỗi cấp`;
  }
  if (kind === 'numbers') {
    const per = LEVEL_BONUS.spell[def.rarity];
    return `Cấp +1–+6: +${per[0]} · Cấp +7–+10: +${per[6]} vào ${boostedNumbers(def)}`;
  }
  return `Rẻ hơn 1 mana ở ${LEVEL_BONUS.cheaperAt.map(plusLevel).join(' và ')}`;
}
/** Stats, effect bonus or mana at a given level. */
export function levelSummary(def: CardDef, level: number): string {
  const kind = upgradeKind(def);
  if (kind === 'stats') { const s = scaledStats(def, level); return `${s.attack}/${s.health}`; }
  if (kind === 'numbers') return level > 0 ? `+${spellBonus(level, def.rarity)} vào ${boostedNumbers(def)}` : 'số gốc';
  return `${cardCost(def, level)} mana`;
}

// ------------------------------------------------------------------ copies and merging ("ghép thẻ")

export const copiesOf = (entry?: CollectionEntry) => entry?.copies ?? 0;
export function bestLevel(entry?: CollectionEntry): number {
  const byLevel = entry?.byLevel ?? [];
  for (let level = byLevel.length - 1; level >= 0; level--) if ((byLevel[level] ?? 0) > 0) return level;
  return 0;
}
/** Copies grouped by level, highest first: [{ level: 2, count: 1 }, { level: 0, count: 2 }]. */
export function levelGroups(entry?: CollectionEntry): { level: number; count: number }[] {
  return (entry?.byLevel ?? []).map((count, level) => ({ level, count })).filter(g => g.count > 0).reverse();
}
/** Decks that contain this card at least once. */
export function decksUsing(decks: { cardIds: string[] }[], cardId: string): number {
  return decks.filter(deck => deck.cardIds.includes(cardId)).length;
}

// ------------------------------------------------------------------ deck rules (mirror of services/cardGame/economy.ts deckProblems)

/** How many copies of this card the deck may hold: the rarity limit as soon as you own one copy, else 0. */
export function deckLimit(catalog: Catalog, def: CardDef, entry: CollectionEntry | undefined): number {
  return copiesOf(entry) > 0 ? catalog.maxCopiesInDeck[def.rarity] : 0;
}
/** Total cards of a rarity a deck may hold, or Infinity when that rarity has no cap. */
export function rarityCap(catalog: Catalog, rarity: Rarity): number {
  return catalog.maxRarityInDeck[rarity] ?? Infinity;
}

export interface UpgradeQuote { level: number; nextLevel: number | null; needed: number; materials: number; failFloor: number; canStay: boolean; reason: string | null }
/**
 * Mirrors services/cardGame/economy.ts upgradeQuote: main copy at `level` + one +0 copy of the same card.
 * Decks only need one owned copy and the main copy always stays, so every other +0 copy is usable material.
 */
export function upgradeQuote(catalog: Catalog, def: CardDef, entry: CollectionEntry | undefined, level: number, ember = 0): UpgradeQuote {
  const byLevel = entry?.byLevel ?? [], copies = entry?.copies ?? 0;
  const stuck = (reason: string): UpgradeQuote => ({ level, nextLevel: null, needed: 1, materials: 0, failFloor: level, canStay: true, reason });
  if (!copies) return stuck('Bạn chưa sở hữu lá này.');
  if (!((byLevel[level] ?? 0) > 0)) return stuck(`Bạn không có thẻ ${def.name} ${plusLevel(level)}.`);
  const step = catalog.upgradeSteps[level];
  if (!step || level >= catalog.rules.maxLevel) return stuck(`${def.name} ${plusLevel(level)} đã đạt cấp tối đa.`);
  const needed = step.copies[def.rarity];
  const materials = Math.max(0, (byLevel[0] ?? 0) - (level === 0 ? 1 : 0));
  let reason: string | null = null;
  if (materials < needed) reason = `Cần ${needed} thẻ ${def.name} +0 làm nguyên liệu. Mở pack để có thêm.`;
  else if (ember < step.ember) reason = `Cần ${step.ember} Ember, bạn còn ${ember}.`;
  return { level, nextLevel: step.to, needed, materials, failFloor: step.failFloor, canStay: step.canStay, reason };
}
/** The copy the bench starts on: the best copy that can merge now, else the best copy below max. Same rule as the server. */
export function defaultMainLevel(catalog: Catalog, def: CardDef, entry: CollectionEntry | undefined): number {
  const levels = levelGroups(entry).map(g => g.level);
  return levels.find(level => upgradeQuote(catalog, def, entry, level, Infinity).reason === null)
    ?? levels.find(level => level < catalog.rules.maxLevel) ?? levels[0] ?? 0;
}
/** True when some copy of this card can merge right now. */
export function canMerge(catalog: Catalog, def: CardDef, entry: CollectionEntry | undefined, ember = 0): boolean {
  return levelGroups(entry).some(g => upgradeQuote(catalog, def, entry, g.level, ember).reason === null);
}
/** Short label of what a miss does to the main copy, without any number for the odds. */
export function missShort(level: number, quote: Pick<UpgradeQuote, 'failFloor' | 'canStay'>): string {
  if (quote.failFloor >= level) return `Giữ ${plusLevel(level)}`;
  const range = quote.failFloor === level - 1 ? plusLevel(level - 1) : `${plusLevel(quote.failFloor)}…${plusLevel(level - 1)}`;
  return quote.canStay ? `Giữ ${plusLevel(level)} hoặc rớt về ${range}` : `Rớt về ${range}`;
}
/** One sentence on what a miss does, for the bench and the detail sheet. */
export function missText(level: number, quote: Pick<UpgradeQuote, 'failFloor' | 'canStay'>): string {
  return `Hụt: mất thẻ nguyên liệu, thẻ chính ${missShort(level, quote).toLowerCase()}.`;
}
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(total / 60), m = total % 60;
  return h > 0 ? `${h} giờ ${m} phút` : `${m} phút`;
}
