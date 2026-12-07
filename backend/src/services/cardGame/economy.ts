import { CARD_BY_ID, COLLECTIBLE_CARDS, MAX_COPIES_IN_DECK, MAX_RARITY_IN_DECK, RARITIES, SET_VERSION, THEME_INFO, TRAP_TRIGGER_INFO, cardDef, effectiveCardDef, type CardBalanceSnapshot, type CardDef, type Rarity } from '../../config/cardGame/cards.js';
import { GOLDEN_PACK, GOLDEN_PACK_ODDS_PER_MILLE, PACKS, PACKS_VERSION, PACK_BY_ID, RANDOM_ONLY_PACK_BY_ID, RANDOM_PACK_PRICE, type PackDef, type SlotOdds } from '../../config/cardGame/packs.js';
import { AI_DECKS } from '../../config/cardGame/decks.js';
import { QUEST_BY_ID, QUEST_POOL, REWARDS, UPGRADE_STEPS, dropWeightTotal, failLanding, publicUpgradeStep, winReward, type QuestKind } from '../../config/cardGame/economy.js';
import { DIFFICULTIES, DIFFICULTY_INFO, LEVEL_BONUS, RULES, type Difficulty } from '../../config/cardGame/rules.js';
import type { CardPlayer, CollectionEntry, Daily, QuestState } from '../../models/CardGamePlayer.js';
import { AppError } from '../../utils/errors.js';
import type { MatchState } from './engine/types.js';

/** Random source for economy rolls. Production uses crypto; tests inject sequences. */
export interface EconomyRng { int(exclusiveMax: number): number }

export const levelText = (level: number) => `+${level}`;
const LEVEL_SLOTS = RULES.maxLevel + 1;
const count = (n: unknown) => Math.max(0, Math.floor(Number(n) || 0));
/**
 * Reads a stored entry into the canonical `{ byLevel }` shape. Also accepts the pre-v5 shape `{ copies, level }`
 * (every copy shared one level) and the short-lived draft `{ levels: number[] }` (one item per copy).
 */
export function normalizeEntry(raw: unknown): CollectionEntry {
  const r = (raw ?? {}) as { byLevel?: unknown; levels?: unknown; copies?: unknown; level?: unknown };
  const byLevel: number[] = Array.from({ length: LEVEL_SLOTS }, () => 0);
  const level = (n: unknown) => Math.min(RULES.maxLevel, count(n));
  if (Array.isArray(r.byLevel)) r.byLevel.slice(0, LEVEL_SLOTS).forEach((n, l) => { byLevel[l] = count(n); });
  else if (Array.isArray(r.levels)) for (const l of r.levels) byLevel[level(l)]! += 1;
  else byLevel[level(r.level)] = count(r.copies);
  return { byLevel };
}
const isCanonical = (raw: unknown) => Array.isArray((raw as { byLevel?: unknown } | null)?.byLevel) && (raw as { byLevel: unknown[] }).byLevel.length === LEVEL_SLOTS;
/** True when any stored entry still has an older shape; `settled()` then rewrites the collection once. */
export const collectionNeedsMigration = (collection: Record<string, unknown>) => Object.values(collection).some(raw => !isCanonical(raw));
export const entryOf = (player: CardPlayer, cardId: string): CollectionEntry => normalizeEntry(player.collection[cardId]);
export const copiesOf = (entry: CollectionEntry): number => entry.byLevel.reduce((sum, n) => sum + n, 0);
/** Highest level among your copies (0 when you own none). Every copy of the card in a deck plays at this level. */
export function bestLevel(entry: CollectionEntry): number {
  for (let level = entry.byLevel.length - 1; level > 0; level--) if (entry.byLevel[level]! > 0) return level;
  return 0;
}
/** v5 migration: one level per copy. Old shared levels stay on every copy, so nobody loses anything. */
export function migrateCollection(collection: Record<string, unknown>): Record<string, CollectionEntry> {
  const out: Record<string, CollectionEntry> = {};
  for (const [cardId, raw] of Object.entries(collection)) { const entry = normalizeEntry(raw); if (copiesOf(entry) > 0) out[cardId] = entry; }
  return out;
}
/** What the client gets: `copies` is derived; `byLevel[l]` = copies at +l. */
export function collectionView(collection: Record<string, unknown>): Record<string, { copies: number; byLevel: number[] }> {
  return Object.fromEntries(Object.entries(migrateCollection(collection)).map(([cardId, entry]) => [cardId, { copies: copiesOf(entry), byLevel: entry.byLevel }]));
}
/** A new copy always arrives at +0. */
export function addCopy(player: CardPlayer, cardId: string): CollectionEntry {
  const entry = entryOf(player, cardId);
  entry.byLevel[0]! += 1;
  player.collection[cardId] = entry;
  return entry;
}
// ---------------------------------------------------------------------------------------------- packs

export interface PackCard { cardId: string; rarity: Rarity; wasDuplicate: boolean; copies: number }
export interface BuyResult { packId: string; count: number; emberSpent: number; owned: number }
export interface OpenResult { packId: string; count: number; cards: PackCard[]; packsSinceLegendary: number; remaining: number }
export interface RandomPackResult { packId: string; count: 1; emberSpent: number; owned: number }

function rollSlot(rng: EconomyRng, odds: SlotOdds, pool: readonly CardDef[]): Rarity {
  const entries = RARITIES.filter(r => (odds[r] ?? 0) > 0 && pool.some(card => card.rarity === r));
  const total = entries.reduce((sum, r) => sum + (odds[r] ?? 0), 0);
  let roll = rng.int(total);
  for (const rarity of entries) {
    roll -= odds[rarity] ?? 0;
    if (roll < 0) return rarity;
  }
  return entries[entries.length - 1]!;
}
export function packPool(pack: PackDef): readonly CardDef[] {
  const sets = pack.sets ?? [pack.set];
  return COLLECTIBLE_CARDS.filter(card => sets.includes(card.set) && (pack.theme === null || card.theme === pack.theme) && (pack.cardTypes === null || pack.cardTypes.includes(card.type)));
}
function openablePack(packId: string): PackDef | undefined {
  return PACK_BY_ID.get(packId) ?? RANDOM_ONLY_PACK_BY_ID.get(packId);
}
export function packPrice(pack: PackDef, count: number): number {
  if (count === 1) return pack.price;
  if (count === 10) return pack.price10;
  throw new AppError(400, 'BAD_REQUEST', 'Chỉ mua 1 hoặc 10 pack mỗi lần.');
}
/** Uses the daily free spin before charging Ember and stores the selected pack unopened. */
export function spinRandomPack(player: CardPlayer, rng: EconomyRng): RandomPackResult {
  const emberSpent = player.daily.freeSpinUsed === true ? RANDOM_PACK_PRICE : 0;
  if (player.ember < emberSpent) throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', `Cần ${emberSpent} Ember, bạn còn ${player.ember}.`);
  if (!PACKS.length) throw new AppError(500, 'INTERNAL', 'Không có pack nào khả dụng.');
  const goldenRoll = rng.int(1000);
  const pack = goldenRoll < GOLDEN_PACK_ODDS_PER_MILLE ? GOLDEN_PACK : PACKS[rng.int(PACKS.length)];
  if (!pack) throw new AppError(500, 'INTERNAL', 'Không thể chọn pack.');
  player.daily.freeSpinUsed = true;
  player.ember -= emberSpent;
  player.packs[pack.id] = (player.packs[pack.id] ?? 0) + 1;
  player.stats.packsBought += 1;
  return { packId: pack.id, count: 1, emberSpent, owned: player.packs[pack.id]! };
}
/** Buying only moves Ember into unopened packs; nothing is rolled yet. */
export function buyPacks(player: CardPlayer, packId: string, count: number, free = false): BuyResult {
  const pack = PACK_BY_ID.get(packId) ?? RANDOM_ONLY_PACK_BY_ID.get(packId);
  if (!pack) throw new AppError(404, 'NOT_FOUND', 'Không có loại pack này.');
  if (pack.randomOnly) throw new AppError(400, 'CARD_RANDOM_ONLY_PACK', 'Pack này chỉ nhận được từ vòng quay.');
  const price = free ? 0 : packPrice(pack, count);
  if (player.ember < price) throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', `Cần ${price} Ember, bạn còn ${player.ember}.`);
  player.ember -= price;
  player.packs[packId] = (player.packs[packId] ?? 0) + count;
  player.stats.packsBought += count;
  return { packId, count, emberSpent: price, owned: player.packs[packId]! };
}
/** Opens owned packs, rolling each slot, adding copies and advancing Legendary pity. */
export function openPack(player: CardPlayer, packId: string, rng: EconomyRng, count = 1): OpenResult {
  const pack = openablePack(packId);
  if (!pack) throw new AppError(404, 'NOT_FOUND', 'Không có loại pack này.');
  if (!Number.isInteger(count) || count < 1 || count > 10) throw new AppError(400, 'BAD_REQUEST', 'Chỉ mở từ 1 đến 10 pack mỗi lần.');
  if ((player.packs[packId] ?? 0) < count) throw new AppError(422, 'CARD_NO_PACK', `Bạn cần ${count} pack ${pack.name}, hiện chỉ còn ${player.packs[packId] ?? 0}.`);
  const pool = packPool(pack);
  if (!pool.length) throw new AppError(500, 'INTERNAL', 'Pack không có lá nào.');
  player.packs[packId] = player.packs[packId]! - count;
  if (player.packs[packId] === 0) delete player.packs[packId];
  const cards: PackCard[] = [];
  for (let packNumber = 0; packNumber < count; packNumber++) {
    let hasLegendary = false;
    pack.slots.forEach((odds, index) => {
      const last = index === pack.slots.length - 1;
      let rarity: Rarity;
      if (last && !hasLegendary && player.packsSinceLegendary + 1 >= pack.legendaryPity && pool.some(card => card.rarity === 'legendary')) rarity = 'legendary';
      else rarity = rollSlot(rng, odds, pool);
      if (rarity === 'legendary') hasLegendary = true;
      const candidates = pool.filter(card => card.rarity === rarity);
      const cardId = candidates[rng.int(candidates.length)]!.id;
      const before = copiesOf(entryOf(player, cardId));
      const entry = addCopy(player, cardId);
      cards.push({ cardId, rarity, wasDuplicate: before > 0, copies: copiesOf(entry) });
    });
    player.packsSinceLegendary = hasLegendary ? 0 : player.packsSinceLegendary + 1;
    player.stats.packsOpened += 1;
    bumpQuest(player.daily, 'packsOpened', 1);
  }
  return { packId, count, cards, packsSinceLegendary: player.packsSinceLegendary, remaining: player.packs[packId] ?? 0 };
}

// ---------------------------------------------------------------------------------------------- upgrades

/**
 * Merge quote ("ghép thẻ"): main = one copy at `level`, material = `copiesNeeded` copies at +0 of the same card.
 * What the client sees before an attempt: what it costs and what is at stake, never a number for the odds.
 */
export interface UpgradeQuote {
  cardId: string;
  /** Level of the main copy. */
  level: number;
  nextLevel: number | null;
  /** Material copies consumed per attempt, always at +0. */
  copiesNeeded: number;
  emberNeeded: number;
  /** +0 copies usable as material right now (every +0 except the main copy). Decks only need one owned copy, and the main copy always stays. */
  materials: number;
  copies: number;
  /** Copies at each level: `byLevel[l]` = copies at +l. */
  byLevel: number[];
  /** Lowest level a failure can send the main copy to; equals `level` when a failure cannot drop it. */
  failFloor: number;
  /** A failure may also leave the level untouched. */
  canStay: boolean;
  canAfford: boolean;
  reason: string | null;
}
function materialsFor(entry: CollectionEntry, mainLevel: number): number {
  return Math.max(0, entry.byLevel[0]! - (mainLevel === 0 ? 1 : 0));
}
/** The copy a quote starts on when none is given: the best copy that can merge now, else the best copy below max. */
function defaultMainLevel(entry: CollectionEntry, needed: number): number {
  const owned = entry.byLevel.map((n, level) => (n > 0 ? level : -1)).filter(level => level >= 0).reverse();
  return owned.find(level => level < RULES.maxLevel && materialsFor(entry, level) >= needed)
    ?? owned.find(level => level < RULES.maxLevel) ?? owned[0] ?? 0;
}
export function upgradeQuote(player: CardPlayer, cardId: string, level?: number): UpgradeQuote {
  const def = CARD_BY_ID.get(cardId);
  if (!def || def.token) throw new AppError(404, 'NOT_FOUND', 'Không có lá bài này.');
  const entry = entryOf(player, cardId);
  const needed = UPGRADE_STEPS[0]!.copies[def.rarity];
  const main = level ?? defaultMainLevel(entry, needed);
  const base = { cardId, level: main, copies: copiesOf(entry), byLevel: [...entry.byLevel], emberNeeded: 0, canAfford: false };
  const stuck = (reason: string): UpgradeQuote => ({ ...base, nextLevel: null, copiesNeeded: needed, materials: 0, failFloor: main, canStay: true, reason });
  if (!base.copies) return stuck('Bạn chưa sở hữu lá này.');
  if (!(entry.byLevel[main]! > 0)) return stuck(`Bạn không có thẻ ${def.name} ${levelText(main)}.`);
  const step = UPGRADE_STEPS[main];
  if (!step || main >= RULES.maxLevel) return stuck(`${def.name} ${levelText(main)} đã đạt cấp tối đa.`);
  const copiesNeeded = step.copies[def.rarity];
  const pub = publicUpgradeStep(step);
  const materials = materialsFor(entry, main);
  let reason: string | null = null;
  if (materials < copiesNeeded) reason = `Cần ${copiesNeeded} thẻ ${def.name} +0 làm nguyên liệu. Mở pack để có thêm.`;
  else if (player.ember < step.ember) reason = `Cần ${step.ember} Ember, bạn còn ${player.ember}.`;
  return { ...base, nextLevel: step.to, copiesNeeded, emberNeeded: step.ember, materials, failFloor: pub.failFloor, canStay: pub.canStay, canAfford: reason === null, reason };
}/** Sent to the client. `chance` and `roll` stay on the server (log only). */
export interface UpgradeResult { cardId: string; success: boolean; fromLevel: number; level: number; /** Levels lost on a failure (0 when it stayed). */ dropped: number; copiesSpent: number; emberSpent: number; copies: number; byLevel: number[]; invalidDeckIds: string[] }
export interface UpgradeRoll extends UpgradeResult { chance: number; roll: number; dropRoll: number | null }
/**
 * Merges a +0 copy into the main copy. The material is consumed either way. Success: the main copy goes up one
 * level. Failure: it lands on a level drawn from the step's drop weights (anywhere from base up to "stays").
 * No pity; every attempt is independent. Other copies never change.
 */
export function upgradeCard(player: CardPlayer, cardId: string, level: number | undefined, rng: EconomyRng): UpgradeRoll {
  const quote = upgradeQuote(player, cardId, level);
  if (!quote.canAfford || quote.nextLevel === null) throw new AppError(422, 'CARD_UPGRADE_BLOCKED', quote.reason ?? 'Không thể ép thẻ.');
  const step = UPGRADE_STEPS[quote.level]!;
  const byLevel = [...quote.byLevel];
  byLevel[0]! -= quote.copiesNeeded; // the material
  byLevel[quote.level]! -= 1; // the main copy leaves its level and lands below
  const roll = rng.int(100);
  const success = roll < step.chance;
  let dropRoll: number | null = null;
  let landed: number;
  if (success) { landed = quote.nextLevel; player.stats.upgradesOk += 1; }
  else {
    dropRoll = rng.int(dropWeightTotal(step));
    landed = Math.min(quote.level, failLanding(step, dropRoll));
    player.stats.upgradesFail += 1;
  }
  byLevel[landed]! += 1;
  const entry = { byLevel };
  player.collection[cardId] = entry;
  const copies = copiesOf(entry);
  player.ember -= quote.emberNeeded;
  bumpQuest(player.daily, 'upgrades', 1);
  // The main copy always stays, so a deck that owned the card still owns it; kept so a client can warn if that ever changes.
  const invalidDeckIds = copies > 0 ? [] : player.decks.filter(deck => deck.cardIds.includes(cardId)).map(deck => deck.id);
  return { cardId, success, fromLevel: quote.level, level: landed, dropped: Math.max(0, quote.level - landed), copiesSpent: quote.copiesNeeded, emberSpent: quote.emberNeeded, copies, byLevel: [...byLevel], invalidDeckIds, chance: step.chance, roll, dropRoll };
}
// ---------------------------------------------------------------------------------------------- decks

const RARITY_VI: Record<Rarity, string> = { common: 'Thường', rare: 'Hiếm', epic: 'Sử thi', legendary: 'Huyền thoại' };
/**
 * Deck rules (đợt 6). Empty list = valid; messages are shown to the player as-is.
 * - exactly `RULES.deckSize` cards; owning one copy of a card is enough to run up to `MAX_COPIES_IN_DECK[rarity]` of it
 * - at most `MAX_RARITY_IN_DECK[rarity]` cards of that rarity in total (4 epic, 2 legendary)
 */
export function deckProblems(player: CardPlayer, cardIds: string[]): string[] {
  const problems: string[] = [];
  if (cardIds.length !== RULES.deckSize) problems.push(`Bộ bài cần đúng ${RULES.deckSize} lá (hiện ${cardIds.length}).`);
  const counts = new Map<string, number>();
  for (const id of cardIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  const byRarity: Partial<Record<Rarity, number>> = {};
  for (const [id, count] of counts) {
    const def = CARD_BY_ID.get(id);
    if (!def || def.token) { problems.push(`Lá ${id} không tồn tại.`); continue; }
    byRarity[def.rarity] = (byRarity[def.rarity] ?? 0) + count;
    const limit = MAX_COPIES_IN_DECK[def.rarity];
    if (count > limit) problems.push(`${def.name}: tối đa ${limit} lá trong bộ.`);
    if (copiesOf(entryOf(player, id)) < 1) problems.push(`${def.name}: bạn chưa có lá này.`);
  }
  for (const rarity of RARITIES) {
    const cap = MAX_RARITY_IN_DECK[rarity];
    if (cap !== undefined && (byRarity[rarity] ?? 0) > cap) problems.push(`Tối đa ${cap} lá ${RARITY_VI[rarity]} mỗi bộ (đang có ${byRarity[rarity]}).`);
  }
  return problems;
}
/** Levels a deck plays with: every copy of a card plays at the best level you own for it. */
export function deckCards(player: CardPlayer, cardIds: string[]): { cardId: string; level: number }[] {
  const best = new Map<string, number>();
  return cardIds.map(cardId => {
    if (!best.has(cardId)) best.set(cardId, bestLevel(entryOf(player, cardId)));
    return { cardId, level: best.get(cardId)! };
  });
}
// ---------------------------------------------------------------------------------------------- daily and rewards

/** A fresh quest that is not on the board yet (claimed rows count as on the board), or null when the pool is used up. */
function drawQuest(board: readonly QuestState[], rng: EconomyRng): QuestState | null {
  const pool = QUEST_POOL.filter(def => !board.some(quest => quest.id === def.id));
  if (!pool.length) return null;
  const def = pool[rng.int(pool.length)]!;
  return { id: def.id, progress: 0, target: def.target, claimed: false };
}
export function newDaily(dayKey: string, rng: EconomyRng): Daily {
  const quests: QuestState[] = [];
  while (quests.length < REWARDS.questSlots) {
    const quest = drawQuest(quests, rng);
    if (!quest) break;
    quests.push(quest);
  }
  return { dayKey, loginClaimed: false, freeSpinUsed: false, quests };
}
/**
 * True when a claimed quest is still on the board and a new one can take its place. Boards stored before quests
 * refilled keep claimed rows; `settled()` swaps them on the next read. The pool size check keeps that read write-free
 * when no replacement exists.
 */
export const questsNeedRefill = (daily: Daily): boolean => daily.quests.some(quest => quest.claimed) && QUEST_POOL.length > daily.quests.length;
/** Puts a new quest in every claimed slot, so finishing quests keeps paying Ember for the rest of the day. */
export function refillQuests(daily: Daily, rng: EconomyRng): void {
  daily.quests.forEach((quest, index) => {
    if (!quest.claimed) return;
    const next = drawQuest(daily.quests, rng);
    if (next) daily.quests[index] = next;
  });
}
export function bumpQuest(daily: Daily, kind: QuestKind, amount: number): void {
  if (amount <= 0) return;
  for (const quest of daily.quests) {
    const def = QUEST_BY_ID.get(quest.id);
    if (def?.kind === kind && !quest.claimed) quest.progress = Math.min(quest.target, quest.progress + amount);
  }
}
/** Pays a finished quest and draws a new one into its slot. The claimed id leaves the board, so a retry gets 404. */
export function claimQuest(player: CardPlayer, questId: string, rng: EconomyRng): number {
  const quest = player.daily.quests.find(q => q.id === questId);
  if (!quest) throw new AppError(404, 'NOT_FOUND', 'Nhiệm vụ không có trong hôm nay.');
  if (quest.claimed) throw new AppError(409, 'CARD_ALREADY_CLAIMED', 'Nhiệm vụ này đã nhận thưởng.');
  if (quest.progress < quest.target) throw new AppError(422, 'CARD_QUEST_INCOMPLETE', 'Nhiệm vụ chưa hoàn thành.');
  quest.claimed = true;
  refillQuests(player.daily, rng);
  player.ember += REWARDS.quest;
  return REWARDS.quest;
}

export interface MatchReward { ember: number; firstWinBonus: number; outcome: MatchState['status'] }
/** Called exactly once when a match leaves `active`. Every win, loss and draw pays; conceded and expired matches pay nothing. */
export function settleMatch(player: CardPlayer, match: MatchState): MatchReward {
  const difficulty: Difficulty = match.difficulty;
  const reward: MatchReward = { ember: 0, firstWinBonus: 0, outcome: match.status };
  const stats = match.player.stats;
  if (match.status === 'won') {
    player.stats.wins += 1;
    reward.ember = winReward(DIFFICULTY_INFO[difficulty].rewardMultiplier);
    if (!player.stats.firstWin[difficulty]) { player.stats.firstWin[difficulty] = true; reward.firstWinBonus = REWARDS.firstWinPerDifficulty; }
    bumpQuest(player.daily, 'wins', 1);
    if (difficulty !== 'easy') bumpQuest(player.daily, 'winsNormalPlus', 1);
  } else if (match.status === 'lost' || match.status === 'draw') {
    if (match.status === 'lost') player.stats.losses += 1; else player.stats.draws += 1;
    reward.ember = match.status === 'lost' ? REWARDS.loss : REWARDS.draw;
  } else if (match.status === 'conceded') player.stats.conceded += 1;
  if (match.status === 'won' || match.status === 'lost' || match.status === 'draw') {
    bumpQuest(player.daily, 'matchesFinished', 1);
    bumpQuest(player.daily, 'spellsPlayed', stats.spellsPlayed);
    bumpQuest(player.daily, 'minionsPlayed', stats.minionsPlayed);
    bumpQuest(player.daily, 'damageDealt', stats.damageDealt);
    bumpQuest(player.daily, 'healed', stats.healed);
    bumpQuest(player.daily, 'kills', stats.kills);
    bumpQuest(player.daily, 'drawn', stats.drawn);
    bumpQuest(player.daily, 'tauntsPlayed', stats.tauntsPlayed);
  }
  player.ember += reward.ember + reward.firstWinBonus;
  return reward;
}

function catalogCard(id: string, snapshot?: CardBalanceSnapshot): CardDef {
  const card = effectiveCardDef(id, snapshot);
  if (!snapshot?.version) return card;
  let text = card.text;
  // Summon and transform descriptions quote the token's base stats.
  for (const effects of [card.effects, card.onDeath, card.onTurnStart, card.onTurnEnd]) {
    for (const effect of effects ?? []) {
      if ((effect.k !== 'summon' && effect.k !== 'transform') || !snapshot.overrides[effect.cardId]) continue;
      const base = cardDef(effect.cardId);
      const token = effectiveCardDef(effect.cardId, snapshot);
      text = text.replace(`${base.name} ${base.attack}/${base.health}`, `${token.name} ${token.attack}/${token.health}`);
    }
  }
  return text === card.text ? card : { ...card, text };
}

/** Catalog payload: everything the client needs to render cards and explain odds. */
export function catalog(snapshot?: CardBalanceSnapshot) {
  return {
    setVersion: SET_VERSION,
    packVersion: PACKS_VERSION,
    balanceVersion: snapshot?.version ?? 0,
    cards: [...CARD_BY_ID.keys()].map(id => catalogCard(id, snapshot)),
    themes: THEME_INFO,
    upgradeSteps: UPGRADE_STEPS.map(publicUpgradeStep),
    maxRarityInDeck: MAX_RARITY_IN_DECK,
    levelBonus: LEVEL_BONUS,
    packs: PACKS.map(pack => ({ ...pack, poolSize: packPool(pack).length })),
    randomPackPrice: RANDOM_PACK_PRICE,
    randomPack: { ...GOLDEN_PACK, poolSize: packPool(GOLDEN_PACK).filter(card => card.rarity === 'epic' || card.rarity === 'legendary').length },
    trapTriggers: TRAP_TRIGGER_INFO,
    rewards: REWARDS,
    rules: RULES,
    difficulties: DIFFICULTY_INFO,
    aiDecks: Object.fromEntries(DIFFICULTIES.map(d => [d, AI_DECKS[d].decks.map(deck => ({ name: deck.name, theme: deck.theme }))])),
    quests: QUEST_POOL,
    maxCopiesInDeck: MAX_COPIES_IN_DECK,
  };
}
export const cardName = (cardId: string) => cardDef(cardId).name;
