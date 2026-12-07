/**
 * Ember Duel card set `core-v10` plus the Khuôn Nguyên Hình expansion.
 * Static, versioned content: never change or remove an `id` once released; compiled card changes bump SET_VERSION so
 * clients refresh their cached catalog. Pack odds use their own version because they must not reset card balance history.
 * `art` is the file name of an icon in frontend/public/card-art (game-icons.net, CC BY 3.0 - see CREDITS.md there).
 */
export const SET_VERSION = 'core-v10';
export const SHAPE_PACK_SET_VERSION = 'shape-v1';
/** Set in use before balance snapshots were stamped on matches. */
export const LEGACY_BALANCE_SET_VERSION: string = 'core-v6';

export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';
export type CardType = 'minion' | 'spell' | 'trap';
/** When a face-down trap fires. Traps only react during the opponent's turn and are discarded after one use. */
export type TrapTrigger = 'enemyAttack' | 'enemySummon' | 'enemySpell' | 'allyDestroyed';
/** Five factions. Decks are not restricted by theme; it drives art, flavour and the AI deck lists. */
export type Theme = 'harbor' | 'alley' | 'lantern' | 'ember' | 'mist';
export type Keyword = 'taunt' | 'rush' | 'charge' | 'lifesteal' | 'shield' | 'poison' | 'stealth' | 'windfury' | 'spellPower' | 'shapeGuard';
export type Target =
  | 'self' | 'enemyHero' | 'friendlyHero'
  | 'chosenMinion' | 'chosenEnemyMinion' | 'chosenFriendlyMinion' | 'chosenAny'
  | 'randomEnemyMinion' | 'randomFriendlyOther' | 'allEnemyMinions' | 'allFriendlyMinions' | 'allFriendlyOthers' | 'allMinions'
  | 'allEnemyBackline' | 'allFriendlyBackline' | 'firstFriendlyWithoutShield'
  /** Trap cards only: the minion that attacked / was summoned / was destroyed. */
  | 'trigger';
/** Checked when the effect resolves; a failed condition skips that effect only. */
export type Condition = 'combo' | 'heroBelowHalf' | 'enemyBoardEmpty' | 'friendlyTaunt' | 'enemyHas3' | 'handEmpty';
type EffectBody =
  | { k: 'damage'; target: Target; n: number }
  | { k: 'randomDamage'; n: number }
  | { k: 'splitDamage'; n: number }
  | { k: 'timedDamage'; target: Target; n: number; turns: number }
  | { k: 'heal'; target: Target; n: number }
  | { k: 'draw'; n: number; cardType?: CardType; rarity?: Rarity }
  | { k: 'discard'; side: 'self' | 'enemy'; n: number }
  | { k: 'buff'; target: Target; attack: number; health: number }
  | { k: 'grant'; target: Target; keyword: Keyword }
  | { k: 'silence'; target: Target }
  | { k: 'summon'; cardId: string; count: number; lane?: 'frontline'; allowTemporarySlot?: boolean }
  | { k: 'summonCopy'; target: Target }
  | { k: 'copyToHand'; target: Target }
  | { k: 'transform'; target: Target; cardId: string }
  | { k: 'markForRemoval'; target: Target; turns: number }
  | { k: 'swapStats'; target: Target; drain?: number }
  | { k: 'destroy'; target: Target }
  | { k: 'freeze'; target: Target }
  | { k: 'shield'; target: Target }
  | { k: 'gainMana'; n: number };
export type Effect = EffectBody & { if?: Condition };
export const EFFECT_KINDS: readonly Effect['k'][] = ['damage', 'randomDamage', 'splitDamage', 'timedDamage', 'heal', 'draw', 'discard', 'buff', 'grant', 'silence', 'summon', 'summonCopy', 'copyToHand', 'transform', 'markForRemoval', 'swapStats', 'destroy', 'freeze', 'shield', 'gainMana'];
/** Restricts the chosen target of a card. Heroes are never valid when a filter is present. */
export interface TargetFilter { minAttack?: number; maxAttack?: number; maxHealth?: number; damaged?: boolean }

export interface CardDef {
  id: string;
  set: string;
  name: string;
  theme: Theme;
  type: CardType;
  rarity: Rarity;
  cost: number;
  attack?: number;
  health?: number;
  keywords?: Keyword[];
  /** Spell effects, or a minion's "when played" effects. */
  effects?: Effect[];
  /** Minion "when it dies" effects. Must not use chosen targets. */
  onDeath?: Effect[];
  /** Minion "at the end of your turn" effects. Must not use chosen targets. */
  onTurnEnd?: Effect[];
  /** Minion "at the start of your turn" effects. Must not use chosen targets. */
  onTurnStart?: Effect[];
  /** Stealth survives attacks while this ability is active. */
  permanentStealth?: boolean;
  /** This minion ignores hostile card effects while its stealth is active. */
  cardEffectImmuneWhileStealthed?: boolean;
  /** This minion cannot be silenced. */
  silenceImmune?: boolean;
  /** Trap cards: the event that fires it. */
  trigger?: TrapTrigger;
  /** Chosen-target cards: restricts the choice. Traps: the triggering minion must pass it or the trap stays set. */
  targetFilter?: TargetFilter;
  text: string;
  /** Icon file name (frontend/public/card-art/<art>.svg). */
  art: string;
  /** Tokens are summoned by other cards: never in packs, never in a deck. */
  token?: boolean;
}

/** Runtime overrides are absolute values layered on the immutable card set. */
export interface CardBalanceOverride { cost?: number; attack?: number; health?: number }
export interface CardBalanceSnapshot { version: number; overrides: Record<string, CardBalanceOverride | null> }

export const RARITIES: Rarity[] = ['common', 'rare', 'epic', 'legendary'];
export const THEMES: Theme[] = ['harbor', 'alley', 'lantern', 'ember', 'mist'];
/** Copies of one card a deck may hold. Owning one copy is enough: every copy in the deck plays at your best level. */
export const MAX_COPIES_IN_DECK: Record<Rarity, number> = { common: 2, rare: 2, epic: 2, legendary: 1 };
/** Cards of a rarity a deck may hold in total (owner, đợt 6). Matches the strongest Hard AI decks (3 epic + 2 legendary). */
export const MAX_RARITY_IN_DECK: Partial<Record<Rarity, number>> = { epic: 4, legendary: 2 };

type Extra = Partial<Pick<CardDef, 'keywords' | 'effects' | 'onDeath' | 'onTurnEnd' | 'onTurnStart' | 'permanentStealth' | 'cardEffectImmuneWhileStealthed' | 'silenceImmune' | 'targetFilter' | 'token'>> & { set?: string };
const trap = (id: string, theme: Theme, name: string, rarity: Rarity, cost: number, art: string, trigger: TrapTrigger, text: string, effects: Effect[], extra: Extra = {}): CardDef =>
  ({ id, set: SET_VERSION, name, theme, type: 'trap', rarity, cost, art, text, trigger, effects, ...extra });
const minion = (id: string, theme: Theme, name: string, rarity: Rarity, cost: number, attack: number, health: number, art: string, text: string, extra: Extra = {}): CardDef =>
  ({ id, set: SET_VERSION, name, theme, type: 'minion', rarity, cost, attack, health, art, text, ...extra });
const spell = (id: string, theme: Theme, name: string, rarity: Rarity, cost: number, art: string, text: string, effects: Effect[], extra: Extra = {}): CardDef =>
  ({ id, set: SET_VERSION, name, theme, type: 'spell', rarity, cost, art, text, effects, ...extra });

export const CARDS: CardDef[] = [
  // ============================================================ common (52)
  minion('c001', 'alley', 'Chuột cống', 'common', 1, 11, 18, 'rat', 'Nhỏ, nhanh và không bao giờ thiếu.'),
  minion('c002', 'lantern', 'Lính gác hẻm', 'common', 2, 10, 25, 'checked-shield', 'Phòng thủ tốt.', ),
  minion('c003', 'alley', 'Thợ săn đêm', 'common', 3, 33, 20, 'bow-arrow', 'Xông.', { keywords: ['rush'] }),
  spell('c004', 'ember', 'Mồi lửa', 'common', 1, 'flame', 'Gây 18 sát thương lên một mục tiêu.', [{ k: 'damage', target: 'chosenAny', n: 18 }]),
  spell('c005', 'lantern', 'Hớp hơi ấm', 'common', 2, 'coffee-cup', 'Hồi 37 máu cho tướng của bạn. Rút 1 lá.', [{ k: 'heal', target: 'friendlyHero', n: 37 }, { k: 'draw', n: 1 }]),
  minion('c006', 'mist', 'Đom đóm', 'common', 1, 0, 15, 'sparkles', 'Khi vào sân: rút 1 lá.', { effects: [{ k: 'draw', n: 1 }] }),
  minion('c007', 'lantern', 'Người bán đèn', 'common', 3, 16, 17, 'paper-lantern', 'Khi vào sân: hồi 23 máu cho tướng của bạn.', { effects: [{ k: 'heal', target: 'friendlyHero', n: 23 }] }),
  minion('c008', 'alley', 'Mèo hoang', 'common', 3, 36, 11, 'cat', 'Nhanh hơn cả tiếng động.'),
  minion('c009', 'harbor', 'Người chèo đò', 'common', 3, 15, 35, 'canoe', 'Chở ai cũng được, miễn là trả tiền.'),
  minion('c010', 'harbor', 'Thuyền giấy', 'common', 1, 0, 25, 'paper-boat', 'Phòng thủ eco.', ),
  spell('c011', 'alley', 'Rượu đêm', 'common', 2, 'beer-stein', 'Một sinh vật của bạn được +21 công.', [{ k: 'buff', target: 'chosenFriendlyMinion', attack: 21, health: 0 }]),
  spell('c012', 'mist', 'Gió lạnh', 'common', 1, 'windy-stripes', 'Đóng băng một sinh vật địch và gây 8 sát thương lên nó.', [{ k: 'freeze', target: 'chosenEnemyMinion' }, { k: 'damage', target: 'chosenEnemyMinion', n: 8 }]),
  minion('c013', 'alley', 'Kẻ lang thang', 'common', 4, 42, 35, 'hooded-figure', 'Không ai biết hắn từ đâu tới.'),
  minion('c014', 'lantern', 'Người gõ mõ', 'common', 3, 28, 26, 'drum', 'Mỗi tiếng gõ là một giờ trôi qua.'),
  minion('c015', 'alley', 'Bước chân nhẹ', 'common', 2, 17, 18, 'footprint', 'Ẩn thân.', { keywords: ['stealth'] }),
  spell('c016', 'lantern', 'Bùa hộ mệnh', 'common', 2, 'tied-scroll', 'Một sinh vật của bạn nhận Khiên và +9 máu.', [{ k: 'shield', target: 'chosenFriendlyMinion' }, { k: 'buff', target: 'chosenFriendlyMinion', attack: 0, health: 9 }]),
  spell('c017', 'ember', 'Lửa trại', 'common', 3, 'campfire', 'Gây 34 sát thương lên một mục tiêu.', [{ k: 'damage', target: 'chosenAny', n: 34 }]),
  minion('c018', 'harbor', 'Ngư dân già', 'common', 4, 18, 50, 'boat-fishing', 'Phòng thủ tốt.', ),
  minion('c019', 'lantern', 'Bà bán xôi', 'common', 3, 16, 23, 'bowl-of-rice', 'Khi vào sân: hồi 33 máu cho tướng của bạn.', { effects: [{ k: 'heal', target: 'friendlyHero', n: 33 }] }),
  minion('c020', 'mist', 'Cú đêm', 'common', 4, 28, 27, 'owl', 'Khi vào sân: rút 1 lá Bẫy.', { effects: [{ k: 'draw', n: 1, cardType: 'trap' }] }),
  minion('c021', 'alley', 'Chó đi hoang', 'common', 4, 33, 21, 'sniffing-dog', 'Sủa to, cắn còn to hơn.'),
  spell('c022', 'harbor', 'Lưới đánh cá', 'common', 3, 'fishing-net', 'Đóng băng tất cả sinh vật địch.', [{ k: 'freeze', target: 'allEnemyMinions' }]),
  minion('c023', 'lantern', 'Người thắp đèn', 'common', 5, 38, 60, 'candle-holder', 'Đi hết phố thì trời cũng sáng.'),
  spell('c024', 'ember', 'Tro tàn', 'common', 2, 'burning-embers', 'Gây 8 sát thương lên tất cả sinh vật địch.', [{ k: 'damage', target: 'allEnemyMinions', n: 8 }]),
  // ---- harbor
  minion('c049', 'harbor', 'Thủy thủ tập sự', 'common', 2, 10, 8, 'anchor', 'Khi vào sân: triệu hồi một Thủy thủ 12/12 vào hàng thủ. Mở ô thủ tạm thời nếu hàng thủ đầy.', { effects: [{ k: 'summon', cardId: 't002', count: 1, lane: 'frontline', allowTemporarySlot: true }] }),
  spell('c050', 'harbor', 'Cánh buồm rách', 'common', 1, 'sail', 'Một sinh vật của bạn được Lao.', [{ k: 'grant', target: 'chosenFriendlyMinion', keyword: 'charge' }]),
  minion('c051', 'harbor', 'Cá chuồn', 'common', 2, 16, 10, 'fish-escape', 'Song kích.', { keywords: ['windfury'] }),
  minion('c052', 'harbor', 'Cua đá', 'common', 5, 12, 32, 'crab', 'Khi vào sân: nếu sân địch trống, rút 1 lá Huyền thoại.', { effects: [{ k: 'draw', n: 1, rarity: 'legendary', if: 'enemyBoardEmpty' }] }),
  spell('c053', 'harbor', 'Mỏ neo cũ', 'common', 2, 'pulley-hook', 'Đóng băng một sinh vật địch. Rút 1 lá.', [{ k: 'freeze', target: 'chosenEnemyMinion' }, { k: 'draw', n: 1 }]),
  // ---- alley
  minion('c054', 'alley', 'Móc túi', 'common', 3, 18, 18, 'cloak-dagger', 'Khi vào sân: đối thủ bỏ ngẫu nhiên 1 lá trên tay.', { effects: [{ k: 'discard', side: 'enemy', n: 1 }] }),
  spell('c055', 'alley', 'Dao lam', 'common', 2, 'plain-dagger', 'Gây 10 sát thương lên một mục tiêu vào đầu mỗi lượt của bên đó trong 3 lượt.', [{ k: 'timedDamage', target: 'chosenAny', n: 10, turns: 3 }]),
  minion('c056', 'alley', 'Nhện hẻm', 'common', 3, 34, 3, 'hanging-spider', 'Ẩn thân. Độc.', { keywords: ['stealth', 'poison'] }),
  spell('c057', 'alley', 'Hù dọa', 'common', 2, 'screaming', 'Một sinh vật địch bị -20 công.', [{ k: 'buff', target: 'chosenEnemyMinion', attack: -20, health: 0 }]),
  spell('c058', 'alley', 'Bầy chuột', 'common', 4, 'mouse', 'Triệu hồi hai Chuột nhắt 12/8 vào hàng thủ. Mở ô thủ tạm thời nếu hàng thủ đầy.', [{ k: 'summon', cardId: 't003', count: 2, lane: 'frontline', allowTemporarySlot: true }]),
  minion('c059', 'alley', 'Kẻ nghe lén', 'common', 3, 24, 31, 'domino-mask', 'Combo: rút 1 lá.', { effects: [{ k: 'draw', n: 1, if: 'combo' }] }),
  // ---- lantern
  minion('c060', 'lantern', 'Tiểu đồng', 'common', 2, 8, 13, 'monk-face', 'Khi chết: hồi 22 máu cho tướng của bạn.', { onDeath: [{ k: 'heal', target: 'friendlyHero', n: 22 }] }),
  minion('c061', 'lantern', 'Thợ xây', 'common', 2, 8, 18, 'brick-wall', 'Khi vào sân: tất cả sinh vật của bạn được +0/+8.', { effects: [{ k: 'buff', target: 'allFriendlyMinions', attack: 0, health: 8 }] }),
  spell('c062', 'lantern', 'Lời cầu an', 'common', 1, 'incense', 'Hồi 31 máu cho một sinh vật của bạn.', [{ k: 'heal', target: 'chosenFriendlyMinion', n: 31 }]),
  minion('c063', 'lantern', 'Sư cô', 'common', 4, 12, 36, 'meditation', 'Cuối lượt của bạn: hồi 17 máu cho tướng của bạn.', { onTurnEnd: [{ k: 'heal', target: 'friendlyHero', n: 17 }] }),
  spell('c064', 'lantern', 'Chuông chùa', 'common', 3, 'ringing-bell', 'Tất cả sinh vật của bạn được +0/+18.', [{ k: 'buff', target: 'allFriendlyMinions', attack: 0, health: 18 }]),
  minion('c065', 'lantern', 'Người quét sân', 'common', 4, 12, 36, 'broom', 'Khi vào sân: hồi 23 máu cho tất cả sinh vật của bạn.', { effects: [{ k: 'heal', target: 'allFriendlyOthers', n: 23 }] }),
  // ---- ember
  spell('c066', 'ember', 'Tia lửa', 'common', 1, 'ember-shot', 'Gây 21 sát thương lên một mục tiêu.', [{ k: 'damage', target: 'chosenAny', n: 21 }]),
  minion('c067', 'ember', 'Thợ nướng', 'common', 2, 15, 15, 'hot-meal', 'Phép mạnh.', { keywords: ['spellPower'] }),
  spell('c068', 'ember', 'Pháo tép', 'common', 3, 'firework-rocket', 'Gây 33 sát thương chia đều cho kẻ địch.', [{ k: 'splitDamage', n: 33 }]),
  minion('c069', 'ember', 'Than đỏ', 'common', 3, 27, 17, 'burning-dot', 'Khi chết: gây 19 sát thương lên tướng địch.', { onDeath: [{ k: 'damage', target: 'enemyHero', n: 19 }] }),
  spell('c070', 'ember', 'Thổi bùng', 'common', 3, 'fire-wave', 'Gây 19 sát thương lên tất cả sinh vật, kể cả của bạn.', [{ k: 'damage', target: 'allMinions', n: 19 }]),
  minion('c071', 'ember', 'Lò rèn nhỏ', 'common', 4, 15, 32, 'bellows', 'Cuối lượt của bạn: +9 công.', { onTurnEnd: [{ k: 'buff', target: 'self', attack: 9, health: 0 }] }),
  // ---- mist
  spell('c072', 'mist', 'Sương sớm', 'common', 1, 'fog', 'Một sinh vật mất hết từ khóa và hiệu ứng.', [{ k: 'silence', target: 'chosenMinion' }]),
  minion('c073', 'mist', 'Bóng nước', 'common', 2, 15, 16, 'ghost-ally', 'Khi chết: đóng băng một sinh vật địch ngẫu nhiên.', { onDeath: [{ k: 'freeze', target: 'randomEnemyMinion' }] }),
  spell('c074', 'mist', 'Hoán vị', 'common', 2, 'clockwise-rotation', 'Đổi công và máu của một sinh vật.', [{ k: 'swapStats', target: 'chosenMinion' }]),
  spell('c075', 'mist', 'Ảo ảnh', 'common', 4, 'double-face-mask', 'Triệu hồi bản sao của một sinh vật của bạn.', [{ k: 'summonCopy', target: 'chosenFriendlyMinion' }]),
  minion('c076', 'mist', 'Đèn ma', 'common', 4, 32, 33, 'lantern-flame', 'Khi vào sân: đóng băng một sinh vật địch.', { effects: [{ k: 'freeze', target: 'chosenEnemyMinion' }] }),

  // ============================================================ rare (32)
  minion('c025', 'alley', 'Kẻ bám đuôi', 'rare', 3, 21, 36, 'spy', 'Ẩn thân.', { keywords: ['stealth'] }),
  minion('c026', 'mist', 'Thầy bói mù', 'rare', 5, 19, 36, 'crystal-ball', 'Khi vào sân: rút 2 lá.', { effects: [{ k: 'draw', n: 2 }] }),
  spell('c027', 'alley', 'Sương độc', 'rare', 4, 'poison-gas', 'Gây 17 sát thương lên tất cả sinh vật địch.', [{ k: 'damage', target: 'allEnemyMinions', n: 17 }]),
  minion('c028', 'alley', 'Rắn hẻm', 'rare', 2, 11, 15, 'snake', 'Độc.', { keywords: ['poison'] }),
  minion('c029', 'harbor', 'Bóng ma bến tàu', 'rare', 4, 27, 43, 'ghost', 'Hút máu.', { keywords: ['lifesteal'] }),
  minion('c030', 'ember', 'Tay đấm lò rèn', 'rare', 5, 44, 50, 'blacksmith', 'Xông.', { keywords: ['rush'] }),
  spell('c031', 'mist', 'Hồi ức', 'rare', 2, 'open-book', 'Rút 2 lá.', [{ k: 'draw', n: 2 }]),
  spell('c032', 'harbor', 'Dây thừng', 'rare', 5, 'rope-coil', 'Tiêu diệt một sinh vật địch.', [{ k: 'destroy', target: 'chosenEnemyMinion' }]),
  minion('c033', 'lantern', 'Người gác đền', 'rare', 4, 2, 58, 'temple-gate', ''),
  spell('c034', 'ember', 'Sấm đêm', 'rare', 4, 'lightning-storm', 'Gây 46 sát thương lên một sinh vật.', [{ k: 'damage', target: 'chosenMinion', n: 46 }]),
  minion('c035', 'alley', 'Đứa trẻ nhặt ve chai', 'rare', 1, 14, 13, 'knapsack', 'Khi chết: rút 1 lá.', { onDeath: [{ k: 'draw', n: 1 }] }),
  minion('c036', 'harbor', 'Lính đánh thuê', 'rare', 5, 37, 47, 'crossed-swords', 'Lao.', { keywords: ['charge'] }),
  spell('c037', 'lantern', 'Nước mắt đèn dầu', 'rare', 3, 'drop', 'Hồi 30 máu cho tướng của bạn và 8 máu cho mọi sinh vật của bạn.', [{ k: 'heal', target: 'friendlyHero', n: 30 }, { k: 'heal', target: 'allFriendlyMinions', n: 8 }]),
  minion('c038', 'ember', 'Thợ rèn lưu động', 'rare', 4, 20, 30, 'anvil', 'Khi vào sân: các sinh vật khác của bạn được +12/+8.', { effects: [{ k: 'buff', target: 'allFriendlyOthers', attack: 12, health: 8 }] }),
  // ---- harbor
  minion('c077', 'harbor', 'Cướp biển say', 'rare', 4, 27, 28, 'pirate-hat', 'Song kích.', { keywords: ['windfury'] }),
  spell('c078', 'harbor', 'Mưa biển', 'rare', 3, 'droplet-splash', 'Rút 2 lá. Nếu tướng của bạn dưới nửa máu, hồi 42 máu.', [{ k: 'draw', n: 2 }, { k: 'heal', target: 'friendlyHero', n: 42, if: 'heroBelowHalf' }]),
  minion('c079', 'harbor', 'Hải tặc vô danh', 'rare', 5, 42, 40, 'pirate-skull', 'Lao. Khi vào sân: bỏ ngẫu nhiên 1 lá trên tay bạn.', { keywords: ['charge'], effects: [{ k: 'discard', side: 'self', n: 1 }] }),
  spell('c080', 'harbor', 'Sóng dữ', 'rare', 5, 'wave-crest', 'Gây 23 sát thương lên tất cả sinh vật địch và đóng băng chúng.', [{ k: 'damage', target: 'allEnemyMinions', n: 23 }, { k: 'freeze', target: 'allEnemyMinions' }]),
  // ---- alley
  minion('c081', 'alley', 'Trùm hẻm', 'rare', 4, 36, 27, 'rogue', 'Khi vào sân: tất cả sinh vật địch bị -5 công.', { effects: [{ k: 'buff', target: 'allEnemyMinions', attack: -5, health: 0 }] }),
  spell('c082', 'alley', 'Thuốc chuột', 'rare', 4, 'poison-bottle', 'Tiêu diệt một sinh vật địch có máu không quá 40.', [{ k: 'destroy', target: 'chosenEnemyMinion' }], { targetFilter: { maxHealth: 40 } }),
  minion('c083', 'alley', 'Tay ném dao', 'rare', 4, 10, 10, 'thrown-knife', 'Ẩn thân. Cuối lượt của bạn: gây 8 sát thương lên tướng địch.', { keywords: ['stealth'], onTurnEnd: [{ k: 'damage', target: 'enemyHero', n: 8 }] }),
  spell('c084', 'alley', 'Bóng đêm hẻm', 'rare', 5, 'hooded-assassin', 'Sinh vật ở hàng công của bạn được Ẩn thân. Hồi 30 máu cho tướng của bạn.', [{ k: 'grant', target: 'allFriendlyBackline', keyword: 'stealth' }, { k: 'heal', target: 'friendlyHero', n: 30 }]),
  // ---- lantern
  minion('c085', 'lantern', 'Hộ pháp', 'rare', 5, 20, 43, 'static-guard', 'Khi vào sân: nhận Khiên.', { keywords: [], effects: [{ k: 'shield', target: 'self' }] }),
  spell('c086', 'lantern', 'Nến hồng', 'rare', 3, 'candle-flame', 'Một sinh vật của bạn được +18/+14.', [{ k: 'buff', target: 'chosenFriendlyMinion', attack: 18, health: 14 }]),
  minion('c087', 'lantern', 'Người gieo duyên', 'rare', 4, 14, 18, 'lotus', 'Cuối lượt của bạn: một sinh vật khác của bạn được +9/+8.', { onTurnEnd: [{ k: 'buff', target: 'randomFriendlyOther', attack: 9, health: 8 }] }),
  spell('c088', 'lantern', 'Hàng đèn lồng', 'rare', 4, 'asian-lantern', 'Triệu hồi hai Đèn lồng 0/21 vào hàng thủ. Mở ô thủ tạm thời nếu hàng thủ đầy.', [{ k: 'summon', cardId: 't004', count: 2, lane: 'frontline', allowTemporarySlot: true }]),
  // ---- ember
  minion('c089', 'ember', 'Pháp sư than', 'rare', 4, 19, 34, 'fire-spell-cast', 'Phép mạnh. Khi vào sân: gây 9 sát thương lên một mục tiêu.', { keywords: ['spellPower'], effects: [{ k: 'damage', target: 'chosenAny', n: 9 }] }),
  spell('c090', 'ember', 'Bão lửa', 'rare', 5, 'fire-ring', 'Gây 49 sát thương chia ngẫu nhiên cho kẻ địch.', [{ k: 'randomDamage', n: 49 }]),
  minion('c091', 'ember', 'Kỵ sĩ lò nung', 'rare', 6, 53, 51, 'fire-dash', 'Xông. Khi vào sân: tướng của bạn mất 23 máu.', { keywords: ['rush'], effects: [{ k: 'damage', target: 'friendlyHero', n: 23 }] }),
  spell('c092', 'ember', 'Hỏa châu', 'rare', 1, 'flaming-arrow', 'Gây 22 sát thương lên một sinh vật địch đã bị thương.', [{ k: 'damage', target: 'chosenEnemyMinion', n: 22 }], { targetFilter: { damaged: true } }),
  // ---- mist
  spell('c093', 'mist', 'Lời nguyền cóc', 'rare', 4, 'frog', 'Biến một sinh vật thành Cóc 10/10.', [{ k: 'transform', target: 'chosenMinion', cardId: 't005' }]),
  minion('c094', 'mist', 'Hơi lạnh', 'rare', 4, 20, 46, 'snowflake-1', 'Cuối lượt của bạn: đóng băng một sinh vật địch ngẫu nhiên.', { onTurnEnd: [{ k: 'freeze', target: 'randomEnemyMinion' }] }),

  // ============================================================ epic (18)
  minion('c039', 'lantern', 'Người gác đèn', 'epic', 5, 24, 59, 'lighthouse', ''),
  minion('c040', 'mist', 'Bóng trong gương', 'epic', 5, 25, 25, 'mirror-mirror', 'Khi vào sân: triệu hồi một Bóng phản chiếu 34/36.', { effects: [{ k: 'summon', cardId: 't001', count: 1 }] }),
  spell('c041', 'harbor', 'Thủy triều đen', 'epic', 6, 'big-wave', 'Gây 28 sát thương lên tất cả sinh vật địch. Hồi 33 máu cho tướng của bạn.', [{ k: 'damage', target: 'allEnemyMinions', n: 28 }, { k: 'heal', target: 'friendlyHero', n: 33 }]),
  minion('c042', 'mist', 'Kẻ mộng du', 'epic', 6, 58, 55, 'night-sleep', 'Ẩn thân.', { keywords: ['stealth'] }),
  minion('c043', 'harbor', 'Lão thuyền trưởng', 'epic', 7, 48, 34, 'ship-wheel', 'Khi vào sân: triệu hồi hai Thủy thủ 12/12 vào hàng thủ. Mở ô thủ tạm thời nếu hàng thủ đầy.', { effects: [{ k: 'summon', cardId: 't002', count: 2, lane: 'frontline', allowTemporarySlot: true }] }),
  spell('c044', 'alley', 'Lời nguyền hẻm tối', 'epic', 5, 'candle-skull', 'Tiêu diệt một sinh vật địch. Tướng của bạn mất 18 máu.', [{ k: 'destroy', target: 'chosenEnemyMinion' }, { k: 'damage', target: 'friendlyHero', n: 18 }]),
  minion('c045', 'ember', 'Rồng lửa than', 'epic', 8, 65, 65, 'dragon-head', 'Khi vào sân: gây 17 sát thương lên tất cả sinh vật địch.', { effects: [{ k: 'damage', target: 'allEnemyMinions', n: 17 }] }),
  // ---- harbor
  minion('c095', 'harbor', 'Thuyền trưởng Sóng Bạc', 'epic', 6, 36, 32, 'captain-hat-profile', 'Cuối lượt của bạn: triệu hồi một Thủy thủ 12/12 vào hàng thủ. Mở ô thủ tạm thời nếu hàng thủ đầy.', { onTurnEnd: [{ k: 'summon', cardId: 't002', count: 1, lane: 'frontline', allowTemporarySlot: true }] }),
  spell('c096', 'harbor', 'Hải triều', 'epic', 5, 'wave-strike', 'Các sinh vật của bạn được +11 công. Đóng băng hàng công của địch.', [{ k: 'buff', target: 'allFriendlyMinions', attack: 11, health: 0 }, { k: 'freeze', target: 'allEnemyBackline' }]),
  // ---- alley
  minion('c097', 'alley', 'Vua chuột', 'epic', 5, 12, 44, 'crowned-skull', 'Ẩn thân. Khi chết: triệu hồi hai Chuột nhắt 12/8 vào hàng thủ. Mở ô thủ tạm thời nếu hàng thủ đầy.', { keywords: ['stealth'], onDeath: [{ k: 'summon', cardId: 't003', count: 2, lane: 'frontline', allowTemporarySlot: true }] }),
  spell('c098', 'alley', 'Độc dược hoàn hảo', 'epic', 4, 'poison', 'Một sinh vật của bạn được Độc.', [{ k: 'grant', target: 'chosenFriendlyMinion', keyword: 'poison' }]),
  // ---- lantern
  spell('c099', 'lantern', 'Đại hồng chung', 'epic', 7, 'gong', 'Hồi 83 máu cho tướng của bạn. Tất cả sinh vật của bạn nhận Khiên.', [{ k: 'heal', target: 'friendlyHero', n: 83 }, { k: 'shield', target: 'allFriendlyMinions' }]),
  minion('c100', 'lantern', 'Thần giữ cửa', 'epic', 7, 11, 82, 'temple-door', 'Cuối lượt của bạn: hồi 21 máu cho tướng và mọi sinh vật của bạn.', { keywords: [], onTurnEnd: [{ k: 'heal', target: 'friendlyHero', n: 21 }, { k: 'heal', target: 'allFriendlyMinions', n: 21 }] }),
  // ---- ember
  minion('c101', 'ember', 'Phượng hoàng than', 'epic', 6, 50, 40, 'flaming-claw', 'Khi chết: gây 26 sát thương chia ngẫu nhiên cho kẻ địch.', { onDeath: [{ k: 'randomDamage', n: 26 }] }),
  spell('c102', 'ember', 'Lửa thiêu', 'epic', 7, 'flame-tunnel', 'Gây 26 sát thương lên tất cả sinh vật, kể cả của bạn, và 21 sát thương lên tướng địch.', [{ k: 'damage', target: 'allMinions', n: 26 }, { k: 'damage', target: 'enemyHero', n: 21 }]),
  // ---- mist
  minion('c103', 'mist', 'Kẻ trộm hình bóng', 'epic', 5, 12, 11, 'spectre', 'Khi vào sân: triệu hồi bản sao của một sinh vật địch.', { effects: [{ k: 'summonCopy', target: 'chosenEnemyMinion' }] }),
  spell('c104', 'mist', 'Sương mù dày', 'epic', 5, 'smoke-bomb', 'Tất cả sinh vật địch mất hết từ khóa và hiệu ứng.', [{ k: 'silence', target: 'allEnemyMinions' }]),
  minion('c105', 'mist', 'Hồn đèn cổ', 'epic', 7, 46, 74, 'old-lantern', 'Cuối lượt của bạn: đổi công và máu của một sinh vật địch ngẫu nhiên, sau đó giảm 7 công và 7 máu của nó.', { onTurnEnd: [{ k: 'swapStats', target: 'randomEnemyMinion', drain: 7 }] }),

  // ============================================================ legendary (8)
  minion('c046', 'harbor', 'Thuyền đêm', 'legendary', 8, 51, 74, 'sailboat', 'Lao. Hút máu.', { keywords: ['charge', 'lifesteal'] }),
  spell('c047', 'lantern', 'Nhịp tim thứ tư', 'legendary', 4, 'heart-beats', 'Gây 36 sát thương lên tướng địch. Hồi 36 máu cho tướng của bạn. Rút 1 lá.', [{ k: 'damage', target: 'enemyHero', n: 36 }, { k: 'heal', target: 'friendlyHero', n: 36 }, { k: 'draw', n: 1 }]),
  minion('c048', 'ember', 'Người giữ lửa', 'legendary', 10, 37, 80, 'fire-bowl', 'Khi vào sân: các sinh vật khác của bạn được +23/+22. Cuối mỗi lượt của bạn: tất cả sinh vật của bạn được +8/+7.', { effects: [{ k: 'buff', target: 'allFriendlyOthers', attack: 23, health: 22 }], onTurnEnd: [{ k: 'buff', target: 'allFriendlyMinions', attack: 8, health: 7 }] }),
  minion('c106', 'harbor', 'Thuyền ma Vô Định', 'legendary', 8, 45, 78, 'ship-wreck', 'Hút máu. Cuối lượt của bạn: hồi 34 máu cho tướng của bạn.', { keywords: ['lifesteal'], onTurnEnd: [{ k: 'heal', target: 'friendlyHero', n: 34 }] }),
  minion('c107', 'alley', 'Vua Hẻm Không Tên', 'legendary', 8, 35, 1, 'cowled', 'Ẩn thân. Giữ Ẩn thân khi tấn công. Không bị lá bài đối thủ tác động khi đang Ẩn thân. Không thể bị Im lặng.', { keywords: ['stealth'], permanentStealth: true, cardEffectImmuneWhileStealthed: true, silenceImmune: true }),
  minion('c108', 'lantern', 'Tổ sư Đèn Lồng', 'legendary', 9, 45, 76, 'lotus-flower', 'Cuối lượt của bạn: các sinh vật khác của bạn được +13/+11.', { keywords: [], onTurnEnd: [{ k: 'buff', target: 'allFriendlyOthers', attack: 13, health: 11 }] }),
  minion('c109', 'ember', 'Hỏa Long Than Hồng', 'legendary', 7, 45, 53, 'dragon-breath', 'Phép mạnh. Khi vào sân và đầu mỗi lượt của bạn: gây 30 sát thương lên tất cả sinh vật địch.', { keywords: ['spellPower'], effects: [{ k: 'damage', target: 'allEnemyMinions', n: 30 }], onTurnStart: [{ k: 'damage', target: 'allEnemyMinions', n: 30 }] }),
  minion('c110', 'mist', 'Bà Chúa Sương', 'legendary', 10, 52, 55, 'moon', 'Khi vào sân: biến tất cả sinh vật địch thành Cóc 10/10.', { effects: [{ k: 'transform', target: 'allEnemyMinions', cardId: 't005' }] }),


  // ============================================================ traps (12): set face-down, fire once during the enemy turn
  trap('c111', 'alley', 'Hố bẫy nhỏ', 'common', 1, 'spiked-wall', 'enemyAttack', 'Bẫy. Khi sinh vật địch tấn công: gây 19 sát thương lên nó.', [{ k: 'damage', target: 'trigger', n: 19 }]),
  trap('c112', 'harbor', 'Lưới chụp', 'common', 2, 'bug-net', 'enemySummon', 'Bẫy. Khi địch triệu hồi sinh vật: đóng băng nó.', [{ k: 'freeze', target: 'trigger' }]),
  trap('c113', 'lantern', 'Chuông báo động', 'common', 1, 'bell-shield', 'enemySpell', 'Bẫy. Khi địch dùng phép: bạn rút 1 lá.', [{ k: 'draw', n: 1 }]),
  trap('c114', 'ember', 'Than nổ', 'common', 2, 'fire-bomb', 'enemyAttack', 'Bẫy. Khi sinh vật địch tấn công: gây 32 sát thương lên tướng địch.', [{ k: 'damage', target: 'enemyHero', n: 32 }]),
  trap('c115', 'mist', 'Sương che', 'common', 1, 'fog-light', 'allyDestroyed', 'Bẫy. Khi sinh vật của bạn bị tiêu diệt trong lượt địch: bạn rút 1 lá.', [{ k: 'draw', n: 1 }]),
  trap('c116', 'alley', 'Hố sâu', 'rare', 3, 'wolf-trap', 'enemySummon', 'Bẫy. Khi địch triệu hồi sinh vật có công từ 36: tiêu diệt nó.', [{ k: 'destroy', target: 'trigger' }], { targetFilter: { minAttack: 36 } }),
  trap('c117', 'mist', 'Gương phản chiếu', 'rare', 5, 'shinto-shrine-mirror', 'enemyAttack', 'Bẫy. Khi sinh vật địch tấn công: triệu hồi bản sao của nó cho bạn.', [{ k: 'summonCopy', target: 'trigger' }]),
  trap('c118', 'lantern', 'Đèn lồng hộ thân', 'rare', 2, 'lantern', 'enemyAttack', 'Bẫy. Khi sinh vật địch tấn công: một sinh vật của bạn nhận Khiên, ưu tiên hàng thủ.', [{ k: 'shield', target: 'firstFriendlyWithoutShield' }]),
  trap('c119', 'harbor', 'Thủy triều ngược', 'rare', 4, 'waves', 'enemySummon', 'Bẫy. Khi địch triệu hồi sinh vật: đóng băng tất cả sinh vật địch và bạn rút 1 lá.', [{ k: 'freeze', target: 'allEnemyMinions' }, { k: 'draw', n: 1 }]),
  trap('c120', 'ember', 'Hỏa ngục mở', 'epic', 4, 'fire-shrine', 'enemyAttack', 'Bẫy. Khi sinh vật địch tấn công: tiêu diệt nó và gây 19 sát thương lên tướng địch.', [{ k: 'destroy', target: 'trigger' }, { k: 'damage', target: 'enemyHero', n: 19 }]),
  trap('c121', 'mist', 'Bóng ma trả thù', 'epic', 3, 'haunting', 'allyDestroyed', 'Bẫy. Khi sinh vật của bạn bị tiêu diệt trong lượt địch: triệu hồi một Hồn ma 26/24 có Ẩn thân.', [{ k: 'summon', cardId: 't006', count: 1 }]),
  trap('c122', 'harbor', 'Hải Long nổi giận', 'legendary', 8, 'sea-dragon', 'enemyAttack', 'Bẫy. Khi sinh vật địch tấn công: biến tất cả sinh vật địch thành Cóc 10/10.', [{ k: 'transform', target: 'allEnemyMinions', cardId: 't005' }]),
  // ============================================================ khuôn nguyên hình
  spell('c123', 'ember', 'Mưa tro', 'common', 3, 'mask-ember-rain', 'Gây 10 sát thương lên tất cả sinh vật địch.', [{ k: 'damage', target: 'allEnemyMinions', n: 10 }], { set: SHAPE_PACK_SET_VERSION }),
  minion('c124', 'lantern', 'Đèn soi nguyên mẫu', 'common', 2, 10, 22, 'mask-crystal-lens', 'Khi vào sân: rút 1 lá Phép.', { effects: [{ k: 'draw', n: 1, cardType: 'spell' }], set: SHAPE_PACK_SET_VERSION }),
  spell('c125', 'lantern', 'Bùa Giữ Hình', 'rare', 2, 'mask-ward-scroll', 'Một sinh vật đồng minh nhận Giữ Hình. Lần biến hình kế tiếp lên nó bị chặn rồi mất Giữ Hình.', [{ k: 'grant', target: 'chosenFriendlyMinion', keyword: 'shapeGuard' }], { set: SHAPE_PACK_SET_VERSION }),
  trap('c126', 'mist', 'Bẫy Phá Khuôn', 'rare', 3, 'mask-break-trap', 'enemySummon', 'Bẫy. Khi địch triệu hồi sinh vật: đóng băng nó và gây 12 sát thương lên nó.', [{ k: 'freeze', target: 'trigger' }, { k: 'damage', target: 'trigger', n: 12 }], { set: SHAPE_PACK_SET_VERSION }),
  minion('c127', 'lantern', 'Người Khắc Ấn', 'epic', 4, 26, 36, 'mask-hidden-carver', 'Khi vào sân: một sinh vật đồng minh nhận Giữ Hình.', { effects: [{ k: 'grant', target: 'chosenFriendlyMinion', keyword: 'shapeGuard' }], set: SHAPE_PACK_SET_VERSION }),
  minion('c128', 'mist', 'Thợ Đúc Người', 'epic', 3, 13, 6, 'mask-forger-wheel', 'Lượt vào sân tính là lượt đầu tiên. Cứ sau 3 lượt của bạn: đánh dấu một sinh vật địch trong 3 lượt. Khi hết dấu, nếu Thợ Đúc Người còn sống, tiêu diệt mục tiêu rồi tiếp tục đánh dấu. Không bị Đóng băng hoặc Im lặng làm chậm chức năng.', { onTurnStart: [{ k: 'markForRemoval', target: 'randomEnemyMinion', turns: 3 }], set: SHAPE_PACK_SET_VERSION }),
  spell('c129', 'mist', 'Bản Sao Dự Phòng', 'legendary', 3, 'mask-reflection-pair', 'Chọn một sinh vật trên bàn. Tạo bản sao của nó trên tay bạn. Khi triệu hồi bản sao, phải trả đủ mana theo chi phí của lá gốc.', [{ k: 'copyToHand', target: 'chosenMinion' }], { set: SHAPE_PACK_SET_VERSION }),
  // ============================================================ tokens
  minion('t001', 'mist', 'Bóng phản chiếu', 'epic', 4, 34, 36, 'mirror-mirror', 'Một hình bóng không có chủ.', { token: true }),
  minion('t002', 'harbor', 'Thủy thủ', 'common', 1, 12, 12, 'anchor', 'Nghe lệnh thuyền trưởng.', { token: true }),
  minion('t003', 'alley', 'Chuột nhắt', 'common', 1, 12, 8, 'seated-mouse', 'Đi theo bầy.', { token: true }),
  minion('t004', 'lantern', 'Đèn lồng', 'common', 1, 0, 21, 'paper-lantern', 'Phòng thủ tốt.', { keywords: [], token: true }),
  minion('t005', 'mist', 'Cóc', 'common', 1, 10, 10, 'frog', 'Ộp.', { token: true }),
  minion('t006', 'mist', 'Hồn ma', 'epic', 3, 26, 24, 'floating-ghost', 'Ẩn thân.', { keywords: ['stealth'], token: true }),
];

export const CARD_BY_ID: ReadonlyMap<string, CardDef> = new Map(CARDS.map(card => [card.id, card]));
export const COLLECTIBLE_CARDS: readonly CardDef[] = CARDS.filter(card => !card.token);
export function cardDef(id: string): CardDef {
  const def = CARD_BY_ID.get(id);
  if (!def) throw new Error(`Unknown card ${id}`);
  return def;
}
/** Resolves a card against a point-in-time balance snapshot without changing its compiled definition. */
export function effectiveCardDef(id: string, snapshot?: CardBalanceSnapshot): CardDef {
  const base = cardDef(id);
  const override = snapshot?.overrides[id];
  if (!override) return base;
  return { ...base, ...(override.cost === undefined ? {} : { cost: override.cost }),
    ...(base.attack === undefined || override.attack === undefined ? {} : { attack: override.attack }),
    ...(base.health === undefined || override.health === undefined ? {} : { health: override.health }) };
}
export const isChosenTarget = (target: Target): boolean => target.startsWith('chosen');
export function effectTargets(effects: Effect[] | undefined): Target[] {
  return (effects ?? []).flatMap(effect => ('target' in effect ? [effect.target] : []));
}
/** A spell or a minion with a chosen-target effect must be played with `targetId` (when a legal target exists). Traps never choose. */
export function needsChosenTarget(def: CardDef): boolean {
  return def.type !== 'trap' && effectTargets(def.effects).some(isChosenTarget);
}
export const TRAP_TRIGGER_INFO: Record<TrapTrigger, { label: string; help: string }> = {
  enemyAttack: { label: 'Khi sinh vật địch tấn công', help: 'Kích hoạt ngay khi địch tuyên bố tấn công, trước khi đòn đánh xảy ra. Nếu kẻ tấn công bị tiêu diệt hoặc đóng băng, đòn đánh bị hủy.' },
  enemySummon: { label: 'Khi địch triệu hồi sinh vật', help: 'Kích hoạt sau khi sinh vật địch vào sân và hiệu ứng Khi vào sân của nó đã xong.' },
  enemySpell: { label: 'Khi địch dùng phép', help: 'Kích hoạt sau khi phép của địch đã xong.' },
  allyDestroyed: { label: 'Khi sinh vật của bạn bị tiêu diệt trong lượt địch', help: 'Chỉ trong lượt của địch; mọi nguyên nhân (chiến đấu hay phép).' },
};
export const THEME_INFO: Record<Theme, { label: string; blurb: string }> = {
  harbor: { label: 'Bến tàu', blurb: 'Thủy thủ, sóng và những cú lao thẳng. Lao, Hút máu, Song kích, triệu hồi.' },
  alley: { label: 'Hẻm tối', blurb: 'Chuột, dao và mưu mẹo. Ẩn thân, Độc, Combo, làm đối thủ bỏ bài.' },
  lantern: { label: 'Đèn lồng', blurb: 'Người gác và lời cầu an. Khiên, hồi máu, cường hóa.' },
  ember: { label: 'Than hồng', blurb: 'Lửa và sát thương diện rộng. Phép mạnh, sát thương ngẫu nhiên, rồng.' },
  mist: { label: 'Sương mù', blurb: 'Lạnh và khó lường. Đóng băng, im lặng, biến hình, đổi công máu, sao chép.' },
};
