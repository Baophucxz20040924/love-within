import type { Rarity } from './cards.js';

/** Ember is the game-only currency. It is never bought, sold or linked to the couple wallet. */
export const EMBER = {
  name: 'Ember',
  nameVi: 'Than hồng',
  symbol: '🔥',
} as const;

export interface UpgradeStep {
  to: number;
  /** Success chance in percent. Server-only: the client never sees a number, like FIFA Online. */
  chance: number;
  /**
   * Where the card lands when the attempt fails. Index = landing level (0 … to-1); value = weight.
   * Index 	o-1 is "stays at the current level". Levels below the current one are drops; index 0 is back to base.
   */
  drop: number[];
  ember: number;
  copies: Record<Rarity, number>;
}
const ONE: Record<Rarity, number> = { common: 1, rare: 1, epic: 1, legendary: 1 };
/**
 * FIFA-Online-style enhancement: one identical card per attempt, no Ember, no pity. Index = target level - 1.
 * Every step can fail, including +1. A failure can knock the card down to any lower level (weighted toward one step);
 * failing at +1 always drops to base. The player always keeps the copies a deck needs.
 */
export const UPGRADE_STEPS: readonly UpgradeStep[] = [
  //                        landing level on failure:  +0   +1   +2   +3   +4   +5   +6   +7   +8   +9
  { to: 1, chance: 95, ember: 0, copies: ONE, drop: [100] },
  { to: 2, chance: 85, ember: 0, copies: ONE, drop: [100, 0] },
  { to: 3, chance: 70, ember: 0, copies: ONE, drop: [20, 40, 40] },
  { to: 4, chance: 55, ember: 0, copies: ONE, drop: [10, 15, 35, 40] },
  { to: 5, chance: 45, ember: 0, copies: ONE, drop: [5, 8, 15, 32, 40] },
  { to: 6, chance: 35, ember: 0, copies: ONE, drop: [3, 5, 8, 14, 30, 40] },
  { to: 7, chance: 25, ember: 0, copies: ONE, drop: [2, 3, 5, 8, 12, 30, 40] },
  { to: 8, chance: 15, ember: 0, copies: ONE, drop: [1, 2, 3, 5, 8, 11, 30, 40] },
  { to: 9, chance: 10, ember: 0, copies: ONE, drop: [1, 1, 2, 3, 5, 8, 12, 18, 50] },
  { to: 10, chance: 5, ember: 0, copies: ONE, drop: [1, 1, 1, 2, 3, 5, 8, 12, 17, 50] },
];
/** Picks the landing level after a failed attempt from the step's weights. */
export function failLanding(step: UpgradeStep, roll: number): number {
  let r = roll;
  for (let level = 0; level < step.drop.length; level++) { r -= step.drop[level]!; if (r < 0) return level; }
  return step.to - 1;
}
export const dropWeightTotal = (step: UpgradeStep): number => step.drop.reduce((s, w) => s + w, 0);
/** What the client may know about a step: no odds, only what is at stake. */
export function publicUpgradeStep(step: UpgradeStep) {
  const landings = step.drop.map((w, level) => (w > 0 ? level : -1)).filter(l => l >= 0);
  return { to: step.to, ember: step.ember, copies: step.copies, failFloor: landings.length ? Math.min(...landings) : step.to - 1, canStay: (step.drop[step.to - 1] ?? 0) > 0 };
}
export type PublicUpgradeStep = ReturnType<typeof publicUpgradeStep>;
/**
 * Ember income has no daily ceiling: every finished match pays, and every claimed quest is replaced by a new one.
 * Only the login gift (once a day) and the first win per difficulty (once ever) are one-off.
 */
export const REWARDS = {
  onboardingEmber: 300,
  onboardingPacks: 2,
  dailyLogin: 40,
  /** Every win pays `winBase` × the difficulty's `rewardMultiplier`. */
  winBase: 50,
  loss: 10,
  draw: 10,
  firstWinPerDifficulty: 100,
  quest: 30,
  /** Quests on the board at once. Claiming one draws a new quest into its slot. */
  questSlots: 3,
} as const;

export function winReward(multiplier: number): number {
  return Math.round(REWARDS.winBase * multiplier);
}

export type QuestKind = 'spellsPlayed' | 'minionsPlayed' | 'damageDealt' | 'wins' | 'winsNormalPlus' | 'matchesFinished' | 'packsOpened' | 'healed' | 'kills' | 'drawn' | 'tauntsPlayed' | 'upgrades';
export interface QuestDef { id: string; kind: QuestKind; target: number; text: string }
/**
 * `REWARDS.questSlots` distinct quests are on the board; a claimed quest is replaced by one not on the board. The board
 * resets each day. Progress counts only finished matches (not conceded/expired) except pack/upgrade quests.
 */
export const QUEST_POOL: readonly QuestDef[] = [
  { id: 'q-spells-3', kind: 'spellsPlayed', target: 3, text: 'Chơi 3 lá phép' },
  { id: 'q-minions-5', kind: 'minionsPlayed', target: 5, text: 'Triệu hồi 5 sinh vật' },
  { id: 'q-damage-20', kind: 'damageDealt', target: 20, text: 'Gây 20 sát thương' },
  { id: 'q-win-1', kind: 'wins', target: 1, text: 'Thắng 1 trận' },
  { id: 'q-win-normal', kind: 'winsNormalPlus', target: 1, text: 'Thắng 1 trận độ Vừa trở lên' },
  { id: 'q-matches-2', kind: 'matchesFinished', target: 2, text: 'Chơi hết 2 trận' },
  { id: 'q-pack-1', kind: 'packsOpened', target: 1, text: 'Mở 1 pack' },
  { id: 'q-heal-8', kind: 'healed', target: 8, text: 'Hồi 8 máu' },
  { id: 'q-kills-4', kind: 'kills', target: 4, text: 'Tiêu diệt 4 sinh vật địch' },
  { id: 'q-draw-6', kind: 'drawn', target: 6, text: 'Rút 6 lá trong trận' },
  { id: 'q-upgrade-1', kind: 'upgrades', target: 1, text: 'Thử nâng cấp 1 lần' },
];
export const QUEST_BY_ID: ReadonlyMap<string, QuestDef> = new Map(QUEST_POOL.map(quest => [quest.id, quest]));
