import type { CardDef, Rarity } from './cards.js';

/**
 * Battle constants for Ember Duel. Changing a value that alters outcomes bumps RULE_VERSION.
 * v4: stats in tens, +8 upgrades. v5: every copy has its own level (merge two copies), rarity-scaled level bonus,
 * spells/traps without numbers get cheaper. v6: one owned copy lets a deck run the full copy limit, every copy plays at the
 * best level you own, and decks hold at most 4 epic + 2 legendary cards. v7: unbounded mana pool with threshold bonuses.
 * v8: balance pass uses a 1-10 mana range, with only the two top legendary minions at 10 mana.
 * v9: new mana thresholds, sequential attack-position combat, and revised Lao, Xông, Hút máu and Độc.
 */
export const RULE_VERSION = 9;
/** Every attack/health/damage number is a multiple of this; upgrades add small flat amounts on top. */
export const STAT_SCALE = 10;

export const RULES = {
  heroHp: 250,
  deckSize: 20,
  maxDecks: 5,
  deckNameMax: 24,
  openingHand: 3,
  secondPlayerBonusCards: 1,
  drawPerTurn: 1,
  handMax: 7,
  /** Fixed mana added at the start of every own turn. */
  manaPerTurn: 3,
  poisonDamagePerStack: 5,
  boardMax: 5,
  /** Face-down traps per side. */
  trapMax: 2,
  turnsPerSide: 30,
  /** A match with no action for this long ends as `expired` (no reward). */
  idleTimeoutMs: 30 * 60_000,
  maxLevel: 8,
} as const;

/** Highest bonus awarded from mana held before the new turn starts. */
export function manaThresholdBonus(preTurnMana: number): number {
  if (!Number.isSafeInteger(preTurnMana) || preTurnMana < 0) throw new Error('Mana must be a non-negative safe integer.');
  return Math.min(4, Math.floor(preTurnMana / 4));
}

export type Difficulty = 'easy' | 'normal' | 'hard';
export const DIFFICULTIES: Difficulty[] = ['easy', 'normal', 'hard'];
export const DIFFICULTY_INFO: Record<Difficulty, { label: string; description: string; aiLevel: number; rewardMultiplier: number }> = {
  easy: { label: 'Dễ', description: 'AI chơi bộ cơ bản, không tính toán nhiều. Hợp để học luật.', aiLevel: 0, rewardMultiplier: 1 },
  normal: { label: 'Vừa', description: 'AI biết tìm nước kết liễu, chọn thế thủ và trao đổi có lợi. Mỗi trận một bộ bài khác.', aiLevel: 0, rewardMultiplier: 2 },
  hard: { label: 'Khó', description: 'Bộ bài mạnh, mọi lá ở +2, úp bẫy và giữ phép giải cho lá nguy hiểm.', aiLevel: 2, rewardMultiplier: 3 },
};

/**
 * FIFA-Online-style growth: every level adds a small flat amount on top of base stats that are in tens, and rarer
 * cards gain more per level (owner request). Mirrored in frontend/src/features/cards/presentation.ts (LEVEL_BONUS);
 * the client compares its copy with `catalog.levelBonus` in dev builds.
 */
export const LEVEL_BONUS = {
  /** Minions: attack / health added per level. */
  minion: { common: { attack: 1, health: 2 }, rare: { attack: 2, health: 3 }, epic: { attack: 3, health: 4 }, legendary: { attack: 4, health: 5 } },
  /**
   * Spells and traps with numbers (damage, heal, buff or debuff, random damage): added to every number per level.
   * Same as minion health growth of that rarity, so removal keeps pace with upgraded bodies. Spell power is separate.
   */
  spell: { common: 2, rare: 3, epic: 4, legendary: 5 },
  /** Spells and traps without numbers (freeze, silence, destroy, transform, summon, draw, shield…): mana -1 at each of these levels, never below 0. */
  cheaperAt: [4, 8],
} as const satisfies { minion: Record<Rarity, { attack: number; health: number }>; spell: Record<Rarity, number>; cheaperAt: readonly number[] };

const clampLevel = (level: number) => Math.max(0, Math.min(RULES.maxLevel, Math.floor(level)));
export function minionBonus(level: number, rarity: Rarity): { attack: number; health: number } {
  const l = clampLevel(level), per = LEVEL_BONUS.minion[rarity];
  return { attack: l * per.attack, health: l * per.health };
}
export function spellBonus(level: number, rarity: Rarity): number {
  return clampLevel(level) * LEVEL_BONUS.spell[rarity];
}
/** How a card grows: minions get stats, spells/traps with numbers get bigger numbers, every other spell/trap gets cheaper. */
export type UpgradeKind = 'stats' | 'numbers' | 'cost';
const NUMBER_EFFECTS: ReadonlySet<string> = new Set(['damage', 'randomDamage', 'splitDamage', 'timedDamage', 'heal', 'buff']);
export function upgradeKind(def: Pick<CardDef, 'type' | 'effects'>): UpgradeKind {
  if (def.type === 'minion') return 'stats';
  return (def.effects ?? []).some(effect => NUMBER_EFFECTS.has(effect.k)) ? 'numbers' : 'cost';
}
export function costReduction(level: number): number {
  return LEVEL_BONUS.cheaperAt.filter(at => clampLevel(level) >= at).length;
}
/** Mana a card costs at a level. Only `cost` cards change; the engine, the AI and the client all read cost through this. */
export function cardCost(def: Pick<CardDef, 'type' | 'effects' | 'cost'>, level: number): number {
  return upgradeKind(def) === 'cost' ? Math.max(0, def.cost - costReduction(level)) : def.cost;
}
