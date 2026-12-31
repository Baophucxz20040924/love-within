export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';
export type Keyword = 'taunt' | 'rush' | 'charge' | 'lifesteal' | 'shield' | 'poison' | 'stealth' | 'windfury' | 'spellPower' | 'shapeGuard';
export type Theme = 'harbor' | 'alley' | 'lantern' | 'ember' | 'mist';
export type Condition = 'combo' | 'heroBelowHalf' | 'enemyBoardEmpty' | 'friendlyTaunt' | 'enemyHas3' | 'handEmpty';
export type Difficulty = 'easy' | 'normal' | 'hard';
export type Side = 'player' | 'ai';
export type Position = 'attack' | 'defense';
export type TrapTrigger = 'enemyAttack' | 'enemySummon' | 'enemySpell' | 'allyDestroyed';
export type Effect = (
  | { k: 'damage'; target: string; n: number }
  | { k: 'randomDamage'; n: number }
  | { k: 'splitDamage'; n: number }
  | { k: 'timedDamage'; target: string; n: number; turns: number }
  | { k: 'heal'; target: string; n: number }
  | { k: 'draw'; n: number; cardType?: CardDef['type']; rarity?: Rarity }
  | { k: 'discard'; side: 'self' | 'enemy'; n: number }
  | { k: 'buff'; target: string; attack: number; health: number }
  | { k: 'grant'; target: string; keyword: Keyword }
  | { k: 'silence'; target: string }
  | { k: 'summon'; cardId: string; count: number; lane?: 'frontline'; allowTemporarySlot?: boolean }
  | { k: 'summonCopy'; target: string }
  | { k: 'copyToHand'; target: string }
  | { k: 'transform'; target: string; cardId: string }
  | { k: 'markForRemoval'; target: string; turns: number }
  | { k: 'swapStats'; target: string; drain?: number }
  | { k: 'destroy'; target: string }
  | { k: 'freeze'; target: string }
  | { k: 'shield'; target: string }
  | { k: 'gainMana'; n: number }) & { if?: Condition };
export interface CardDef {
  id: string; name: string; theme: Theme; type: 'minion' | 'spell' | 'trap'; rarity: Rarity; cost: number; attack?: number; health?: number;
  keywords?: Keyword[]; effects?: Effect[]; onDeath?: Effect[]; onTurnEnd?: Effect[]; onTurnStart?: Effect[]; permanentStealth?: boolean; cardEffectImmuneWhileStealthed?: boolean; silenceImmune?: boolean;
  trigger?: TrapTrigger; targetFilter?: { minAttack?: number; maxAttack?: number; maxHealth?: number; damaged?: boolean };
  text: string; art: string; token?: boolean;
}
/** No odds here: like FIFA Online, the server keeps the numbers. ailFloor = lowest level a miss can land on. */
export interface UpgradeStep { to: number; ember: number; copies: Record<Rarity, number>; failFloor: number; canStay: boolean }
export interface QuestDef { id: string; kind: string; target: number; text: string }
export interface PackDef { id: string; name: string; tagline: string; colors: [string, string]; art: string; price: number; price10: number; theme: Theme | null; cardTypes?: CardDef['type'][] | null; slots: Partial<Record<Rarity, number>>[]; legendaryPity: number; set: string; sets?: string[]; poolSize: number; randomOnly?: boolean }
export type RandomPackDef = PackDef;
export interface Catalog {
  setVersion: string;
  packVersion: string;
  balanceVersion: number;
  cards: CardDef[];
  themes: Record<Theme, { label: string; blurb: string }>;
  packs: PackDef[];
  randomPackPrice: number;
  /** Server-only random reward metadata, intentionally omitted from packs/shop. */
  randomPack?: RandomPackDef;
  trapTriggers: Record<TrapTrigger, { label: string; help: string }>;
  aiDecks: Record<Difficulty, { name: string; theme: string }[]>;
  upgradeSteps: UpgradeStep[];
  rewards: { onboardingEmber: number; onboardingPacks: number; dailyLogin: number; winBase: number; loss: number; draw: number; firstWinPerDifficulty: number; quest: number; questSlots: number };
  rules: { heroHp: number; deckSize: number; maxDecks: number; deckNameMax: number; handMax: number | null; manaPerTurn: number; boardMax: number; trapMax: number; turnsPerSide: number; idleTimeoutMs: number; maxLevel: number; poisonDamagePerStack: number };
  difficulties: Record<Difficulty, { label: string; description: string; aiLevel: number; rewardMultiplier: number }>;
  quests: QuestDef[];
  maxCopiesInDeck: Record<Rarity, number>;
  /** Total cards of a rarity a deck may hold (epic 4, legendary 2); rarities without a key are uncapped. */
  maxRarityInDeck: Partial<Record<Rarity, number>>;
  /** Server copy of the level bonus table; presentation.ts mirrors it and checks the two match in dev builds. */
  levelBonus: LevelBonus;
}
export interface LevelBonus { minion: Record<Rarity, { attack: number[]; health: number[] }>; spell: Record<Rarity, number[]>; cheaperAt: number[] }

/** Every copy has its own level: `byLevel[l]` = copies you own at +l (length maxLevel + 1); `copies` = their sum. */
export interface CollectionEntry { copies: number; byLevel: number[] }
export type Lane = 'frontline' | 'backline';
export interface FormationSlot { id: string; lane: Lane; row: number; column: number; temporary?: true }
export interface FormationSnapshot { presetName: string; slots: FormationSlot[] }
export interface Deck { id: string; name: string; cardIds: string[]; updatedAt: string; problems: string[]; formation?: FormationSnapshot }
export type BattlePhase = 'start' | 'formation' | 'main' | 'end';
export interface QuestState { id: string; progress: number; target: number; claimed: boolean }
export interface CardInstance { iid: number; cardId: string; level: number }
export interface Minion extends CardInstance { attack: number; health: number; maxHealth: number; slotId?: string; keywords: Keyword[]; silenced: boolean; shield: boolean; frozen: boolean; stealth: boolean; attacksLeft: number; summonedTurn: number; position: Position; canSwitch: boolean; poisonStacks: number; shapeMarkRounds?: number }
export interface FormationLegal { slots: string[] }
export interface TrapInstance extends CardInstance { setTurn: number }
export interface LegalMoves extends FormationLegal { playable: number[]; targets: Record<number, string[]>; attackers: Record<number, string[]>; positions: number[]; sellable: number[] }
export type MatchStatus = 'active' | 'won' | 'lost' | 'draw' | 'conceded' | 'expired';
export interface MatchView {
  setVersion: string;
  balanceVersion: number;
  id: string; difficulty: Difficulty; status: MatchStatus; turn: number; whoseTurn: Side; first: Side; startedAt: string; expiresAt: number; endedAt: string | null;
  winner: Side | 'draw' | null; endReason: string | null; turnsPerSide: number;
  player: { hp: number; maxHp: number; mana: number; poisonStacks: number; formation: FormationSnapshot; phase: BattlePhase; formationActionUsed: boolean; deckCount: number; hand: CardInstance[]; board: Minion[]; traps: TrapInstance[]; fatigue: number; turns: number; deckName: string };
  ai: { hp: number; maxHp: number; mana: number; poisonStacks: number; formation: FormationSnapshot; phase: BattlePhase; formationActionUsed: boolean; deckCount: number; handCount: number; board: Minion[]; trapCount: number; fatigue: number; turns: number; deckName: string };
  legal: LegalMoves;
}
/** A Lò Thiêng title as worn: the tier's id (its colours) and name. */
export interface ShrineTitleView { id: string; name: string }
export interface Shrine {
  minBurn: number; tiers: { id: string; name: string; burned: number }[];
  board: { player: { id: string; displayName: string; avatarUrl: string | null }; burned: number; title: ShrineTitleView | null }[];
}
export interface PlayerView {
  balanceVersion: number;
  revision: number; serverNow: number; setVersion: string; packVersion: string; ruleVersion: number; onboarded: boolean; ember: number;
  collection: Record<string, CollectionEntry>; packs: Record<string, number>; decks: Deck[]; activeDeckId: string | null;
  packsSinceLegendary: number; legendaryPityIn: number;
  stats: { wins: number; losses: number; draws: number; conceded: number; packsOpened: number; packsBought: number; upgradesOk: number; upgradesFail: number; firstWin: Record<Difficulty, boolean> };
  daily: { dayKey: string; loginClaimed: boolean; freeSpinUsed: boolean; quests: QuestState[]; resetsAt: number };
  match: MatchView | null;
  /** Absent from a server older than Lò Thiêng. */
  shrine?: { burned: number; burns: number; title: ShrineTitleView | null };
  recentOperations: string[];
}
export interface LogEvent {
  t: string; text: string; side?: Side; iids?: number[]; hero?: Side; amount?: number; cardId?: string;
  source?: { side: Side; cardId: string; iid: number; via: 'attack' | 'counter' | 'play' | 'enter' | 'death' | 'turnStart' | 'turnEnd' | 'trap' };
  target?: { kind: 'hero'; side: Side } | { kind: 'minion'; side: Side; cardId: string; iid: number };
  attack?: number; health?: number; maxHealth?: number; position?: Position; slotId?: string; level?: number;
  keyword?: Keyword; keywords?: Keyword[]; shield?: boolean; stealth?: boolean; silenced?: boolean;
  cause?: 'poison' | 'timedDamage' | 'copy'; poisonStacks?: number; shapeMarkRounds?: number; removed?: boolean;
}
export interface PackCard { cardId: string; rarity: Rarity; wasDuplicate: boolean; copies: number }
export interface BuyResult { packId: string; count: number; emberSpent: number; owned: number }
/** Result of the random sealed-pack spin. The server chooses the concrete pack. */
export interface RandomPackResult { packId: string; count: 1; emberSpent: number; owned: number }
export type RandomSpinResult = RandomPackResult;
export interface OpenResult { packId: string; count: number; cards: PackCard[]; packsSinceLegendary: number; remaining: number }
export interface UpgradeResult { cardId: string; success: boolean; fromLevel: number; level: number; dropped: number; copiesSpent: number; emberSpent: number; copies: number; byLevel: number[]; invalidDeckIds: string[] }
export interface MatchReward { ember: number; firstWinBonus: number; outcome: MatchStatus }
export interface MatchResult { matchId?: string; events: LogEvent[]; reward: MatchReward | null }
export interface PvpChallenge { id: string; status: 'pending' | 'accepted' | 'declined' | 'expired'; role: 'sent' | 'received'; opponent: { id: string; displayName: string }; revision: number; expiresAt: string; active: boolean; matchId: string | null }
export interface PvpChallengeList { challenges: PvpChallenge[]; friends: { id: string; displayName: string }[] }
export interface EmberDuelNotice {
  id: string; kind: 'gift' | 'announcement'; title: string; body: string;
  packId: string | null; packCount: number | null; banner: boolean;
  createdAt: string; expiresAt: string; claimed: boolean; seen: boolean;
}
export interface EmberDuelInbox { notices: EmberDuelNotice[]; banner: EmberDuelNotice[]; unread: number }
/** Engine events of one server revision, already written for this viewer. */
export interface PvpLogEntry { revision: number; events: LogEvent[] }
export interface PvpMatchView extends MatchView {
  revision: number; serverNow: number; opponent: { id: string; displayName: string; avatarUrl: string | null };
  /** Revisions after the requested `since` (all kept revisions on a first load). */
  log: PvpLogEntry[];
  /** Action responses only: the events of that action. */
  events?: LogEvent[];
}
export interface WriteResult<T> { player: PlayerView; result: T }
export type Action =
  | { type: 'play'; handIndex: number; targetId?: string; position?: Position; slotId?: string }
  | { type: 'attack'; attackerIid: number; targetId: string }
  | { type: 'sell'; iid: number }
  | { type: 'position'; iid: number }
  | { type: 'endTurn' }
  | { type: 'concede' };
export interface Board { items: { player: { id: string; displayName: string; avatarUrl: string | null }; wins: number; packs: number; rank: number; title?: ShrineTitleView | null }[]; nextCursor: string | null }
