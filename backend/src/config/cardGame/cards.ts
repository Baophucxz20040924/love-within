/**
 * Ember Duel card set `core-v4`: 122 collectible cards (stats in tens) + tokens across five themes.
 * Static, versioned content: never change or remove an `id` once released; balance changes bump SET_VERSION so
 * clients refresh their cached catalog. Effects are composed from primitives (engine.ts) so no card needs bespoke code.
 * `art` is the file name of an icon in frontend/public/card-art (game-icons.net, CC BY 3.0 - see CREDITS.md there).
 */
export const SET_VERSION = 'core-v4';

export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';
export type CardType = 'minion' | 'spell' | 'trap';
/** When a face-down trap fires. Traps only react during the opponent's turn and are discarded after one use. */
export type TrapTrigger = 'enemyAttack' | 'enemySummon' | 'enemySpell' | 'allyDestroyed';
/** Five factions. Decks are not restricted by theme; it drives art, flavour and the AI deck lists. */
export type Theme = 'harbor' | 'alley' | 'lantern' | 'ember' | 'mist';
export type Keyword = 'taunt' | 'rush' | 'charge' | 'lifesteal' | 'shield' | 'poison' | 'stealth' | 'windfury' | 'spellPower';
export type Target =
  | 'self' | 'enemyHero' | 'friendlyHero'
  | 'chosenMinion' | 'chosenEnemyMinion' | 'chosenFriendlyMinion' | 'chosenAny'
  | 'randomEnemyMinion' | 'randomFriendlyOther' | 'allEnemyMinions' | 'allFriendlyMinions' | 'allFriendlyOthers' | 'allMinions'
  /** Trap cards only: the minion that attacked / was summoned / was destroyed. */
  | 'trigger';
/** Checked when the effect resolves; a failed condition skips that effect only. */
export type Condition = 'combo' | 'heroBelowHalf' | 'enemyBoardEmpty' | 'friendlyTaunt' | 'enemyHas3' | 'handEmpty';
type EffectBody =
  | { k: 'damage'; target: Target; n: number }
  | { k: 'randomDamage'; n: number }
  | { k: 'heal'; target: Target; n: number }
  | { k: 'draw'; n: number }
  | { k: 'discard'; side: 'self' | 'enemy'; n: number }
  | { k: 'buff'; target: Target; attack: number; health: number }
  | { k: 'grant'; target: Target; keyword: Keyword }
  | { k: 'silence'; target: Target }
  | { k: 'summon'; cardId: string; count: number }
  | { k: 'summonCopy'; target: Target }
  | { k: 'transform'; target: Target; cardId: string }
  | { k: 'swapStats'; target: Target }
  | { k: 'destroy'; target: Target }
  | { k: 'freeze'; target: Target }
  | { k: 'shield'; target: Target }
  | { k: 'gainMana'; n: number };
export type Effect = EffectBody & { if?: Condition };
export const EFFECT_KINDS: readonly Effect['k'][] = ['damage', 'randomDamage', 'heal', 'draw', 'discard', 'buff', 'grant', 'silence', 'summon', 'summonCopy', 'transform', 'swapStats', 'destroy', 'freeze', 'shield', 'gainMana'];
/** Restricts the chosen target of a card. Heroes are never valid when a filter is present. */
export interface TargetFilter { minAttack?: number; maxAttack?: number; damaged?: boolean }

export interface CardDef {
  id: string;
  set: typeof SET_VERSION;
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

export const RARITIES: Rarity[] = ['common', 'rare', 'epic', 'legendary'];
export const THEMES: Theme[] = ['harbor', 'alley', 'lantern', 'ember', 'mist'];
/** Copies of one card a deck may hold. Owning one copy is enough: every copy in the deck plays at your best level. */
export const MAX_COPIES_IN_DECK: Record<Rarity, number> = { common: 2, rare: 2, epic: 2, legendary: 1 };
/** Cards of a rarity a deck may hold in total (owner, đợt 6). Matches the strongest Hard AI decks (3 epic + 2 legendary). */
export const MAX_RARITY_IN_DECK: Partial<Record<Rarity, number>> = { epic: 4, legendary: 2 };

type Extra = Partial<Pick<CardDef, 'keywords' | 'effects' | 'onDeath' | 'onTurnEnd' | 'targetFilter' | 'token'>>;
const trap = (id: string, theme: Theme, name: string, rarity: Rarity, cost: number, art: string, trigger: TrapTrigger, text: string, effects: Effect[], extra: Extra = {}): CardDef =>
  ({ id, set: SET_VERSION, name, theme, type: 'trap', rarity, cost, art, text, trigger, effects, ...extra });
const minion = (id: string, theme: Theme, name: string, rarity: Rarity, cost: number, attack: number, health: number, art: string, text: string, extra: Extra = {}): CardDef =>
  ({ id, set: SET_VERSION, name, theme, type: 'minion', rarity, cost, attack, health, art, text, ...extra });
const spell = (id: string, theme: Theme, name: string, rarity: Rarity, cost: number, art: string, text: string, effects: Effect[], extra: Extra = {}): CardDef =>
  ({ id, set: SET_VERSION, name, theme, type: 'spell', rarity, cost, art, text, effects, ...extra });

export const CARDS: CardDef[] = [
  // ============================================================ common (52)
  minion('c001', 'alley', 'Chuột cống', 'common', 1, 13, 23, 'rat', 'Nhỏ, nhanh và không bao giờ thiếu.'),
  minion('c002', 'lantern', 'Lính gác hẻm', 'common', 2, 19, 33, 'checked-shield', 'Chắn.', { keywords: ['taunt'] }),
  minion('c003', 'alley', 'Thợ săn đêm', 'common', 3, 34, 21, 'bow-arrow', 'Xông.', { keywords: ['rush'] }),
  spell('c004', 'ember', 'Mồi lửa', 'common', 1, 'flame', 'Gây 18 sát thương lên một mục tiêu.', [{ k: 'damage', target: 'chosenAny', n: 18 }]),
  spell('c005', 'lantern', 'Hớp hơi ấm', 'common', 2, 'coffee-cup', 'Hồi 37 máu cho tướng của bạn. Rút 1 lá.', [{ k: 'heal', target: 'friendlyHero', n: 37 }, { k: 'draw', n: 1 }]),
  minion('c006', 'mist', 'Đom đóm', 'common', 1, 11, 12, 'sparkles', 'Khi vào sân: rút 1 lá.', { effects: [{ k: 'draw', n: 1 }] }),
  minion('c007', 'lantern', 'Người bán đèn', 'common', 2, 23, 18, 'paper-lantern', 'Khi vào sân: hồi 23 máu cho tướng của bạn.', { effects: [{ k: 'heal', target: 'friendlyHero', n: 23 }] }),
  minion('c008', 'alley', 'Mèo hoang', 'common', 2, 33, 13, 'cat', 'Nhanh hơn cả tiếng động.'),
  minion('c009', 'harbor', 'Người chèo đò', 'common', 3, 21, 37, 'canoe', 'Chở ai cũng được, miễn là trả tiền.'),
  minion('c010', 'harbor', 'Thuyền giấy', 'common', 1, 0, 34, 'paper-boat', 'Chắn.', { keywords: ['taunt'] }),
  spell('c011', 'alley', 'Rượu đêm', 'common', 1, 'beer-stein', 'Một sinh vật của bạn được +21 công.', [{ k: 'buff', target: 'chosenFriendlyMinion', attack: 21, health: 0 }]),
  spell('c012', 'mist', 'Gió lạnh', 'common', 2, 'windy-stripes', 'Đóng băng một sinh vật địch và gây 8 sát thương lên nó.', [{ k: 'freeze', target: 'chosenEnemyMinion' }, { k: 'damage', target: 'chosenEnemyMinion', n: 8 }]),
  minion('c013', 'alley', 'Kẻ lang thang', 'common', 4, 38, 36, 'hooded-figure', 'Không ai biết hắn từ đâu tới.'),
  minion('c014', 'lantern', 'Người gõ mõ', 'common', 3, 34, 29, 'drum', 'Mỗi tiếng gõ là một giờ trôi qua.'),
  minion('c015', 'alley', 'Bước chân nhẹ', 'common', 2, 19, 22, 'footprint', 'Ẩn thân.', { keywords: ['stealth'] }),
  spell('c016', 'lantern', 'Bùa hộ mệnh', 'common', 2, 'tied-scroll', 'Một sinh vật của bạn nhận Khiên và +9 máu.', [{ k: 'shield', target: 'chosenFriendlyMinion' }, { k: 'buff', target: 'chosenFriendlyMinion', attack: 0, health: 9 }]),
  spell('c017', 'ember', 'Lửa trại', 'common', 3, 'campfire', 'Gây 34 sát thương lên một mục tiêu.', [{ k: 'damage', target: 'chosenAny', n: 34 }]),
  minion('c018', 'harbor', 'Ngư dân già', 'common', 4, 29, 54, 'boat-fishing', 'Chắn.', { keywords: ['taunt'] }),
  minion('c019', 'lantern', 'Bà bán xôi', 'common', 3, 22, 38, 'bowl-of-rice', 'Khi vào sân: hồi 33 máu cho tướng của bạn.', { effects: [{ k: 'heal', target: 'friendlyHero', n: 33 }] }),
  minion('c020', 'mist', 'Cú đêm', 'common', 4, 31, 28, 'owl', 'Khi vào sân: rút 1 lá.', { effects: [{ k: 'draw', n: 1 }] }),
  minion('c021', 'alley', 'Chó đi hoang', 'common', 3, 39, 23, 'sniffing-dog', 'Sủa to, cắn còn to hơn.'),
  spell('c022', 'harbor', 'Lưới đánh cá', 'common', 3, 'fishing-net', 'Đóng băng tất cả sinh vật địch.', [{ k: 'freeze', target: 'allEnemyMinions' }]),
  minion('c023', 'lantern', 'Người thắp đèn', 'common', 5, 37, 62, 'candle-holder', 'Đi hết phố thì trời cũng sáng.'),
  spell('c024', 'ember', 'Tro tàn', 'common', 1, 'burning-embers', 'Gây 13 sát thương lên tất cả sinh vật địch.', [{ k: 'damage', target: 'allEnemyMinions', n: 13 }]),
  // ---- harbor
  minion('c049', 'harbor', 'Thủy thủ tập sự', 'common', 1, 12, 8, 'anchor', 'Khi vào sân: triệu hồi một Thủy thủ 12/12.', { effects: [{ k: 'summon', cardId: 't002', count: 1 }] }),
  spell('c050', 'harbor', 'Cánh buồm rách', 'common', 1, 'sail', 'Một sinh vật của bạn được Lao.', [{ k: 'grant', target: 'chosenFriendlyMinion', keyword: 'charge' }]),
  minion('c051', 'harbor', 'Cá chuồn', 'common', 2, 19, 12, 'fish-escape', 'Song kích.', { keywords: ['windfury'] }),
  minion('c052', 'harbor', 'Cua đá', 'common', 3, 18, 47, 'crab', 'Khi vào sân: nếu sân địch trống, rút 1 lá.', { effects: [{ k: 'draw', n: 1, if: 'enemyBoardEmpty' }] }),
  spell('c053', 'harbor', 'Mỏ neo cũ', 'common', 2, 'pulley-hook', 'Đóng băng một sinh vật địch. Rút 1 lá.', [{ k: 'freeze', target: 'chosenEnemyMinion' }, { k: 'draw', n: 1 }]),
  // ---- alley
  minion('c054', 'alley', 'Móc túi', 'common', 2, 23, 23, 'cloak-dagger', 'Khi vào sân: đối thủ bỏ ngẫu nhiên 1 lá trên tay.', { effects: [{ k: 'discard', side: 'enemy', n: 1 }] }),
  spell('c055', 'alley', 'Dao lam', 'common', 1, 'plain-dagger', 'Gây 12 sát thương lên một mục tiêu. Combo: gây thêm 19.', [{ k: 'damage', target: 'chosenAny', n: 12 }, { k: 'damage', target: 'chosenAny', n: 19, if: 'combo' }]),
  minion('c056', 'alley', 'Nhện hẻm', 'common', 2, 12, 12, 'hanging-spider', 'Ẩn thân. Độc.', { keywords: ['stealth', 'poison'] }),
  spell('c057', 'alley', 'Hù dọa', 'common', 2, 'screaming', 'Một sinh vật địch bị -18 công.', [{ k: 'buff', target: 'chosenEnemyMinion', attack: -18, health: 0 }]),
  spell('c058', 'alley', 'Bầy chuột', 'common', 3, 'mouse', 'Triệu hồi ba Chuột nhắt 12/8.', [{ k: 'summon', cardId: 't003', count: 3 }]),
  minion('c059', 'alley', 'Kẻ nghe lén', 'common', 3, 26, 33, 'domino-mask', 'Combo: rút 1 lá.', { effects: [{ k: 'draw', n: 1, if: 'combo' }] }),
  // ---- lantern
  minion('c060', 'lantern', 'Tiểu đồng', 'common', 1, 11, 17, 'monk-face', 'Khi chết: hồi 22 máu cho tướng của bạn.', { onDeath: [{ k: 'heal', target: 'friendlyHero', n: 22 }] }),
  minion('c061', 'lantern', 'Thợ xây', 'common', 2, 9, 29, 'brick-wall', 'Khi vào sân: một sinh vật của bạn được Chắn.', { effects: [{ k: 'grant', target: 'chosenFriendlyMinion', keyword: 'taunt' }] }),
  spell('c062', 'lantern', 'Lời cầu an', 'common', 1, 'incense', 'Hồi 31 máu cho một mục tiêu.', [{ k: 'heal', target: 'chosenAny', n: 31 }]),
  minion('c063', 'lantern', 'Sư cô', 'common', 4, 32, 37, 'meditation', 'Cuối lượt của bạn: hồi 12 máu cho tướng của bạn.', { onTurnEnd: [{ k: 'heal', target: 'friendlyHero', n: 12 }] }),
  spell('c064', 'lantern', 'Chuông chùa', 'common', 3, 'ringing-bell', 'Tất cả sinh vật của bạn được +0/+22.', [{ k: 'buff', target: 'allFriendlyMinions', attack: 0, health: 22 }]),
  minion('c065', 'lantern', 'Người quét sân', 'common', 3, 18, 44, 'broom', 'Khi vào sân: hồi 23 máu cho tất cả sinh vật của bạn.', { effects: [{ k: 'heal', target: 'allFriendlyOthers', n: 23 }] }),
  // ---- ember
  spell('c066', 'ember', 'Tia lửa', 'common', 0, 'ember-shot', 'Gây 11 sát thương lên một mục tiêu.', [{ k: 'damage', target: 'chosenAny', n: 11 }]),
  minion('c067', 'ember', 'Thợ nướng', 'common', 2, 23, 21, 'hot-meal', 'Phép mạnh.', { keywords: ['spellPower'] }),
  spell('c068', 'ember', 'Pháo tép', 'common', 2, 'firework-rocket', 'Gây 33 sát thương chia ngẫu nhiên cho kẻ địch.', [{ k: 'randomDamage', n: 33 }]),
  minion('c069', 'ember', 'Than đỏ', 'common', 3, 34, 21, 'burning-dot', 'Khi chết: gây 19 sát thương lên tướng địch.', { onDeath: [{ k: 'damage', target: 'enemyHero', n: 19 }] }),
  spell('c070', 'ember', 'Thổi bùng', 'common', 3, 'fire-wave', 'Gây 19 sát thương lên tất cả sinh vật, kể cả của bạn.', [{ k: 'damage', target: 'allMinions', n: 19 }]),
  minion('c071', 'ember', 'Lò rèn nhỏ', 'common', 4, 43, 31, 'bellows', 'Cuối lượt của bạn: +9 công.', { onTurnEnd: [{ k: 'buff', target: 'self', attack: 9, health: 0 }] }),
  // ---- mist
  spell('c072', 'mist', 'Sương sớm', 'common', 1, 'fog', 'Một sinh vật mất hết từ khóa và hiệu ứng.', [{ k: 'silence', target: 'chosenMinion' }]),
  minion('c073', 'mist', 'Bóng nước', 'common', 2, 17, 17, 'ghost-ally', 'Khi chết: đóng băng một sinh vật địch ngẫu nhiên.', { onDeath: [{ k: 'freeze', target: 'randomEnemyMinion' }] }),
  spell('c074', 'mist', 'Hoán vị', 'common', 2, 'clockwise-rotation', 'Đổi công và máu của một sinh vật.', [{ k: 'swapStats', target: 'chosenMinion' }]),
  spell('c075', 'mist', 'Ảo ảnh', 'common', 4, 'double-face-mask', 'Triệu hồi bản sao của một sinh vật của bạn.', [{ k: 'summonCopy', target: 'chosenFriendlyMinion' }]),
  minion('c076', 'mist', 'Đèn ma', 'common', 4, 29, 34, 'lantern-flame', 'Khi vào sân: đóng băng một sinh vật địch.', { effects: [{ k: 'freeze', target: 'chosenEnemyMinion' }] }),

  // ============================================================ rare (32)
  minion('c025', 'alley', 'Kẻ bám đuôi', 'rare', 3, 23, 39, 'spy', 'Ẩn thân.', { keywords: ['stealth'] }),
  minion('c026', 'mist', 'Thầy bói mù', 'rare', 4, 19, 51, 'crystal-ball', 'Khi vào sân: rút 2 lá.', { effects: [{ k: 'draw', n: 2 }] }),
  spell('c027', 'alley', 'Sương độc', 'rare', 4, 'poison-gas', 'Gây 17 sát thương lên tất cả sinh vật địch.', [{ k: 'damage', target: 'allEnemyMinions', n: 17 }]),
  minion('c028', 'alley', 'Rắn hẻm', 'rare', 2, 13, 17, 'snake', 'Độc.', { keywords: ['poison'] }),
  minion('c029', 'harbor', 'Bóng ma bến tàu', 'rare', 4, 29, 44, 'ghost', 'Hút máu.', { keywords: ['lifesteal'] }),
  minion('c030', 'ember', 'Tay đấm lò rèn', 'rare', 5, 47, 52, 'blacksmith', 'Xông.', { keywords: ['rush'] }),
  spell('c031', 'mist', 'Hồi ức', 'rare', 2, 'open-book', 'Rút 2 lá.', [{ k: 'draw', n: 2 }]),
  spell('c032', 'harbor', 'Dây thừng', 'rare', 5, 'rope-coil', 'Tiêu diệt một sinh vật địch.', [{ k: 'destroy', target: 'chosenEnemyMinion' }]),
  minion('c033', 'lantern', 'Người gác đền', 'rare', 4, 19, 58, 'temple-gate', 'Chắn. Khiên.', { keywords: ['taunt', 'shield'] }),
  spell('c034', 'ember', 'Sấm đêm', 'rare', 4, 'lightning-storm', 'Gây 43 sát thương lên một mục tiêu.', [{ k: 'damage', target: 'chosenAny', n: 43 }]),
  minion('c035', 'alley', 'Đứa trẻ nhặt ve chai', 'rare', 2, 17, 17, 'knapsack', 'Khi chết: rút 1 lá.', { onDeath: [{ k: 'draw', n: 1 }] }),
  minion('c036', 'harbor', 'Lính đánh thuê', 'rare', 5, 44, 49, 'crossed-swords', 'Lao.', { keywords: ['charge'] }),
  spell('c037', 'lantern', 'Nước mắt đèn dầu', 'rare', 3, 'drop', 'Hồi 58 máu cho tướng của bạn và 21 máu cho mọi sinh vật của bạn.', [{ k: 'heal', target: 'friendlyHero', n: 58 }, { k: 'heal', target: 'allFriendlyMinions', n: 21 }]),
  minion('c038', 'ember', 'Thợ rèn lưu động', 'rare', 3, 18, 32, 'anvil', 'Khi vào sân: các sinh vật khác của bạn được +12/+8.', { effects: [{ k: 'buff', target: 'allFriendlyOthers', attack: 12, health: 8 }] }),
  // ---- harbor
  minion('c077', 'harbor', 'Cướp biển say', 'rare', 4, 31, 28, 'pirate-hat', 'Song kích.', { keywords: ['windfury'] }),
  spell('c078', 'harbor', 'Mưa biển', 'rare', 3, 'droplet-splash', 'Rút 2 lá. Nếu tướng của bạn dưới nửa máu, hồi 42 máu.', [{ k: 'draw', n: 2 }, { k: 'heal', target: 'friendlyHero', n: 42, if: 'heroBelowHalf' }]),
  minion('c079', 'harbor', 'Hải tặc vô danh', 'rare', 5, 43, 41, 'pirate-skull', 'Lao. Khi vào sân: bỏ ngẫu nhiên 1 lá trên tay bạn.', { keywords: ['charge'], effects: [{ k: 'discard', side: 'self', n: 1 }] }),
  spell('c080', 'harbor', 'Sóng dữ', 'rare', 5, 'wave-crest', 'Gây 23 sát thương lên tất cả sinh vật địch và đóng băng chúng.', [{ k: 'damage', target: 'allEnemyMinions', n: 23 }, { k: 'freeze', target: 'allEnemyMinions' }]),
  // ---- alley
  minion('c081', 'alley', 'Trùm hẻm', 'rare', 4, 42, 27, 'rogue', 'Combo: tiêu diệt một sinh vật địch có công không quá 32.', { effects: [{ k: 'destroy', target: 'chosenEnemyMinion', if: 'combo' }], targetFilter: { maxAttack: 32 } }),
  spell('c082', 'alley', 'Thuốc chuột', 'rare', 2, 'poison-bottle', 'Tiêu diệt một sinh vật địch có công không quá 22.', [{ k: 'destroy', target: 'chosenEnemyMinion' }], { targetFilter: { maxAttack: 22 } }),
  minion('c083', 'alley', 'Tay ném dao', 'rare', 3, 23, 18, 'thrown-knife', 'Ẩn thân. Cuối lượt của bạn: gây 11 sát thương lên tướng địch.', { keywords: ['stealth'], onTurnEnd: [{ k: 'damage', target: 'enemyHero', n: 11 }] }),
  spell('c084', 'alley', 'Bóng đêm hẻm', 'rare', 3, 'hooded-assassin', 'Các sinh vật của bạn được Ẩn thân.', [{ k: 'grant', target: 'allFriendlyMinions', keyword: 'stealth' }]),
  // ---- lantern
  minion('c085', 'lantern', 'Hộ pháp', 'rare', 5, 27, 72, 'static-guard', 'Chắn. Khi vào sân: nếu bạn có sinh vật Chắn khác, nhận Khiên.', { keywords: ['taunt'], effects: [{ k: 'shield', target: 'self', if: 'friendlyTaunt' }] }),
  spell('c086', 'lantern', 'Nến hồng', 'rare', 2, 'candle-flame', 'Một sinh vật của bạn được +21/+19 và Chắn.', [{ k: 'buff', target: 'chosenFriendlyMinion', attack: 21, health: 19 }, { k: 'grant', target: 'chosenFriendlyMinion', keyword: 'taunt' }]),
  minion('c087', 'lantern', 'Người gieo duyên', 'rare', 3, 23, 34, 'lotus', 'Cuối lượt của bạn: một sinh vật khác của bạn được +9/+8.', { onTurnEnd: [{ k: 'buff', target: 'randomFriendlyOther', attack: 9, health: 8 }] }),
  spell('c088', 'lantern', 'Hàng đèn lồng', 'rare', 2, 'asian-lantern', 'Triệu hồi hai Đèn lồng 0/21 có Chắn.', [{ k: 'summon', cardId: 't004', count: 2 }]),
  // ---- ember
  minion('c089', 'ember', 'Pháp sư than', 'rare', 3, 21, 37, 'fire-spell-cast', 'Phép mạnh. Khi vào sân: gây 9 sát thương lên một mục tiêu.', { keywords: ['spellPower'], effects: [{ k: 'damage', target: 'chosenAny', n: 9 }] }),
  spell('c090', 'ember', 'Bão lửa', 'rare', 5, 'fire-ring', 'Gây 49 sát thương chia ngẫu nhiên cho kẻ địch.', [{ k: 'randomDamage', n: 49 }]),
  minion('c091', 'ember', 'Kỵ sĩ lò nung', 'rare', 6, 51, 48, 'fire-dash', 'Xông. Khi vào sân: tướng của bạn mất 23 máu.', { keywords: ['rush'], effects: [{ k: 'damage', target: 'friendlyHero', n: 23 }] }),
  spell('c092', 'ember', 'Hỏa châu', 'rare', 2, 'flaming-arrow', 'Gây 38 sát thương lên một sinh vật địch đã bị thương.', [{ k: 'damage', target: 'chosenEnemyMinion', n: 38 }], { targetFilter: { damaged: true } }),
  // ---- mist
  spell('c093', 'mist', 'Lời nguyền cóc', 'rare', 4, 'frog', 'Biến một sinh vật thành Cóc 13/11.', [{ k: 'transform', target: 'chosenMinion', cardId: 't005' }]),
  minion('c094', 'mist', 'Hơi lạnh', 'rare', 4, 21, 49, 'snowflake-1', 'Cuối lượt của bạn: đóng băng một sinh vật địch ngẫu nhiên.', { onTurnEnd: [{ k: 'freeze', target: 'randomEnemyMinion' }] }),

  // ============================================================ epic (18)
  minion('c039', 'lantern', 'Người gác đèn', 'epic', 5, 38, 56, 'lighthouse', 'Chắn. Khiên.', { keywords: ['taunt', 'shield'] }),
  minion('c040', 'mist', 'Bóng trong gương', 'epic', 4, 28, 26, 'mirror-mirror', 'Khi vào sân: triệu hồi một Bóng phản chiếu 33/31.', { effects: [{ k: 'summon', cardId: 't001', count: 1 }] }),
  spell('c041', 'harbor', 'Thủy triều đen', 'epic', 6, 'big-wave', 'Gây 28 sát thương lên tất cả sinh vật địch. Hồi 33 máu cho tướng của bạn.', [{ k: 'damage', target: 'allEnemyMinions', n: 28 }, { k: 'heal', target: 'friendlyHero', n: 33 }]),
  minion('c042', 'mist', 'Kẻ mộng du', 'epic', 6, 61, 58, 'night-sleep', 'Ẩn thân.', { keywords: ['stealth'] }),
  minion('c043', 'harbor', 'Lão thuyền trưởng', 'epic', 6, 49, 54, 'ship-wheel', 'Khi vào sân: triệu hồi hai Thủy thủ 12/12.', { effects: [{ k: 'summon', cardId: 't002', count: 2 }] }),
  spell('c044', 'alley', 'Lời nguyền hẻm tối', 'epic', 5, 'candle-skull', 'Tiêu diệt một sinh vật địch. Tướng của bạn mất 18 máu.', [{ k: 'destroy', target: 'chosenEnemyMinion' }, { k: 'damage', target: 'friendlyHero', n: 18 }]),
  minion('c045', 'ember', 'Rồng lửa than', 'epic', 7, 72, 47, 'dragon-head', 'Khi vào sân: gây 17 sát thương lên tất cả sinh vật địch.', { effects: [{ k: 'damage', target: 'allEnemyMinions', n: 17 }] }),
  // ---- harbor
  minion('c095', 'harbor', 'Thuyền trưởng Sóng Bạc', 'epic', 6, 36, 63, 'captain-hat-profile', 'Cuối lượt của bạn: triệu hồi một Thủy thủ 12/12.', { onTurnEnd: [{ k: 'summon', cardId: 't002', count: 1 }] }),
  spell('c096', 'harbor', 'Hải triều', 'epic', 5, 'wave-strike', 'Các sinh vật của bạn được +11 công và Lao.', [{ k: 'buff', target: 'allFriendlyMinions', attack: 11, health: 0 }, { k: 'grant', target: 'allFriendlyMinions', keyword: 'charge' }]),
  // ---- alley
  minion('c097', 'alley', 'Vua chuột', 'epic', 5, 43, 41, 'crowned-skull', 'Ẩn thân. Khi chết: triệu hồi hai Chuột nhắt 12/8.', { keywords: ['stealth'], onDeath: [{ k: 'summon', cardId: 't003', count: 2 }] }),
  spell('c098', 'alley', 'Độc dược hoàn hảo', 'epic', 4, 'poison', 'Một sinh vật của bạn được Độc và Song kích.', [{ k: 'grant', target: 'chosenFriendlyMinion', keyword: 'poison' }, { k: 'grant', target: 'chosenFriendlyMinion', keyword: 'windfury' }]),
  // ---- lantern
  spell('c099', 'lantern', 'Đại hồng chung', 'epic', 6, 'gong', 'Hồi 83 máu cho tướng của bạn. Tất cả sinh vật của bạn nhận Khiên.', [{ k: 'heal', target: 'friendlyHero', n: 83 }, { k: 'shield', target: 'allFriendlyMinions' }]),
  minion('c100', 'lantern', 'Thần giữ cửa', 'epic', 6, 32, 87, 'temple-door', 'Chắn. Cuối lượt của bạn: hồi 21 máu cho tướng và mọi sinh vật của bạn.', { keywords: ['taunt'], onTurnEnd: [{ k: 'heal', target: 'friendlyHero', n: 21 }, { k: 'heal', target: 'allFriendlyMinions', n: 21 }] }),
  // ---- ember
  minion('c101', 'ember', 'Phượng hoàng than', 'epic', 6, 53, 41, 'flaming-claw', 'Khi chết: gây 26 sát thương chia ngẫu nhiên cho kẻ địch.', { onDeath: [{ k: 'randomDamage', n: 26 }] }),
  spell('c102', 'ember', 'Lửa thiêu', 'epic', 6, 'flame-tunnel', 'Gây 26 sát thương lên tất cả sinh vật, kể cả của bạn, và 21 sát thương lên tướng địch.', [{ k: 'damage', target: 'allMinions', n: 26 }, { k: 'damage', target: 'enemyHero', n: 21 }]),
  // ---- mist
  minion('c103', 'mist', 'Kẻ trộm hình bóng', 'epic', 5, 26, 43, 'spectre', 'Khi vào sân: triệu hồi bản sao của một sinh vật địch.', { effects: [{ k: 'summonCopy', target: 'chosenEnemyMinion' }] }),
  spell('c104', 'mist', 'Sương mù dày', 'epic', 3, 'smoke-bomb', 'Tất cả sinh vật địch mất hết từ khóa và hiệu ứng.', [{ k: 'silence', target: 'allEnemyMinions' }]),
  minion('c105', 'mist', 'Hồn đèn cổ', 'epic', 7, 48, 66, 'old-lantern', 'Cuối lượt của bạn: đổi công và máu của một sinh vật địch ngẫu nhiên.', { onTurnEnd: [{ k: 'swapStats', target: 'randomEnemyMinion' }] }),

  // ============================================================ legendary (8)
  minion('c046', 'harbor', 'Thuyền đêm', 'legendary', 7, 46, 73, 'sailboat', 'Lao. Hút máu.', { keywords: ['charge', 'lifesteal'] }),
  spell('c047', 'lantern', 'Nhịp tim thứ tư', 'legendary', 6, 'heart-beats', 'Gây 36 sát thương lên tướng địch. Hồi 36 máu cho tướng của bạn. Rút 1 lá.', [{ k: 'damage', target: 'enemyHero', n: 36 }, { k: 'heal', target: 'friendlyHero', n: 36 }, { k: 'draw', n: 1 }]),
  minion('c048', 'ember', 'Người giữ lửa', 'legendary', 8, 58, 76, 'fire-bowl', 'Chắn. Khi vào sân: các sinh vật khác của bạn được +23/+22.', { keywords: ['taunt'], effects: [{ k: 'buff', target: 'allFriendlyOthers', attack: 23, health: 22 }] }),
  minion('c106', 'harbor', 'Thuyền ma Vô Định', 'legendary', 7, 39, 84, 'ship-wreck', 'Chắn. Hút máu. Cuối lượt của bạn: hồi 34 máu cho tướng của bạn.', { keywords: ['taunt', 'lifesteal'], onTurnEnd: [{ k: 'heal', target: 'friendlyHero', n: 34 }] }),
  minion('c107', 'alley', 'Vua Hẻm Không Tên', 'legendary', 6, 51, 48, 'cowled', 'Ẩn thân. Cuối lượt của bạn: nếu lượt này bạn đã chơi bài, đối thủ bỏ 1 lá và bạn rút 1 lá.', { keywords: ['stealth'], onTurnEnd: [{ k: 'discard', side: 'enemy', n: 1, if: 'combo' }, { k: 'draw', n: 1, if: 'combo' }] }),
  minion('c108', 'lantern', 'Tổ sư Đèn Lồng', 'legendary', 7, 42, 77, 'lotus-flower', 'Chắn. Cuối lượt của bạn: các sinh vật khác của bạn được +13/+11.', { keywords: ['taunt'], onTurnEnd: [{ k: 'buff', target: 'allFriendlyOthers', attack: 13, health: 11 }] }),
  minion('c109', 'ember', 'Hỏa Long Than Hồng', 'legendary', 5, 43, 51, 'dragon-breath', 'Phép mạnh. Cuối lượt của bạn: gây 17 sát thương chia ngẫu nhiên cho kẻ địch.', { keywords: ['spellPower'], onTurnEnd: [{ k: 'randomDamage', n: 17 }] }),
  minion('c110', 'mist', 'Bà Chúa Sương', 'legendary', 8, 56, 83, 'moon', 'Khi vào sân: biến tất cả sinh vật địch thành Cóc 13/11.', { effects: [{ k: 'transform', target: 'allEnemyMinions', cardId: 't005' }] }),


  // ============================================================ traps (12): set face-down, fire once during the enemy turn
  trap('c111', 'alley', 'Hố bẫy nhỏ', 'common', 1, 'spiked-wall', 'enemyAttack', 'Bẫy. Khi sinh vật địch tấn công: gây 19 sát thương lên nó.', [{ k: 'damage', target: 'trigger', n: 19 }]),
  trap('c112', 'harbor', 'Lưới chụp', 'common', 2, 'bug-net', 'enemySummon', 'Bẫy. Khi địch triệu hồi sinh vật: đóng băng nó.', [{ k: 'freeze', target: 'trigger' }]),
  trap('c113', 'lantern', 'Chuông báo động', 'common', 1, 'bell-shield', 'enemySpell', 'Bẫy. Khi địch dùng phép: bạn rút 1 lá.', [{ k: 'draw', n: 1 }]),
  trap('c114', 'ember', 'Than nổ', 'common', 2, 'fire-bomb', 'enemyAttack', 'Bẫy. Khi sinh vật địch tấn công: gây 32 sát thương lên tướng địch.', [{ k: 'damage', target: 'enemyHero', n: 32 }]),
  trap('c115', 'mist', 'Sương che', 'common', 1, 'fog-light', 'allyDestroyed', 'Bẫy. Khi sinh vật của bạn bị tiêu diệt trong lượt địch: bạn rút 1 lá.', [{ k: 'draw', n: 1 }]),
  trap('c116', 'alley', 'Hố sâu', 'rare', 3, 'wolf-trap', 'enemySummon', 'Bẫy. Khi địch triệu hồi sinh vật có công từ 36: tiêu diệt nó.', [{ k: 'destroy', target: 'trigger' }], { targetFilter: { minAttack: 36 } }),
  trap('c117', 'mist', 'Gương phản chiếu', 'rare', 3, 'shinto-shrine-mirror', 'enemyAttack', 'Bẫy. Khi sinh vật địch tấn công: triệu hồi bản sao của nó cho bạn.', [{ k: 'summonCopy', target: 'trigger' }]),
  trap('c118', 'lantern', 'Đèn lồng hộ thân', 'rare', 2, 'lantern', 'enemyAttack', 'Bẫy. Khi sinh vật địch tấn công: tất cả sinh vật của bạn nhận Khiên.', [{ k: 'shield', target: 'allFriendlyMinions' }]),
  trap('c119', 'harbor', 'Thủy triều ngược', 'rare', 4, 'waves', 'enemySummon', 'Bẫy. Khi địch triệu hồi sinh vật: đóng băng tất cả sinh vật địch và bạn rút 1 lá.', [{ k: 'freeze', target: 'allEnemyMinions' }, { k: 'draw', n: 1 }]),
  trap('c120', 'ember', 'Hỏa ngục mở', 'epic', 4, 'fire-shrine', 'enemyAttack', 'Bẫy. Khi sinh vật địch tấn công: tiêu diệt nó và gây 19 sát thương lên tướng địch.', [{ k: 'destroy', target: 'trigger' }, { k: 'damage', target: 'enemyHero', n: 19 }]),
  trap('c121', 'mist', 'Bóng ma trả thù', 'epic', 3, 'haunting', 'allyDestroyed', 'Bẫy. Khi sinh vật của bạn bị tiêu diệt trong lượt địch: triệu hồi một Hồn ma 29/34 có Ẩn thân.', [{ k: 'summon', cardId: 't006', count: 1 }]),
  trap('c122', 'harbor', 'Hải Long nổi giận', 'legendary', 5, 'sea-dragon', 'enemyAttack', 'Bẫy. Khi sinh vật địch tấn công: biến tất cả sinh vật địch thành Cóc 13/11.', [{ k: 'transform', target: 'allEnemyMinions', cardId: 't005' }]),
  // ============================================================ tokens
  minion('t001', 'mist', 'Bóng phản chiếu', 'epic', 4, 33, 31, 'mirror-mirror', 'Một hình bóng không có chủ.', { token: true }),
  minion('t002', 'harbor', 'Thủy thủ', 'common', 1, 12, 12, 'anchor', 'Nghe lệnh thuyền trưởng.', { token: true }),
  minion('t003', 'alley', 'Chuột nhắt', 'common', 1, 12, 8, 'seated-mouse', 'Đi theo bầy.', { token: true }),
  minion('t004', 'lantern', 'Đèn lồng', 'common', 1, 0, 21, 'paper-lantern', 'Chắn.', { keywords: ['taunt'], token: true }),
  minion('t005', 'mist', 'Cóc', 'common', 1, 13, 11, 'frog', 'Ộp.', { token: true }),
  minion('t006', 'mist', 'Hồn ma', 'epic', 3, 29, 34, 'floating-ghost', 'Ẩn thân.', { keywords: ['stealth'], token: true }),
];

export const CARD_BY_ID: ReadonlyMap<string, CardDef> = new Map(CARDS.map(card => [card.id, card]));
export const COLLECTIBLE_CARDS: readonly CardDef[] = CARDS.filter(card => !card.token);
export function cardDef(id: string): CardDef {
  const def = CARD_BY_ID.get(id);
  if (!def) throw new Error(`Unknown card ${id}`);
  return def;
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
  lantern: { label: 'Đèn lồng', blurb: 'Người gác và lời cầu an. Chắn, Khiên, hồi máu, cường hóa.' },
  ember: { label: 'Than hồng', blurb: 'Lửa và sát thương diện rộng. Phép mạnh, sát thương ngẫu nhiên, rồng.' },
  mist: { label: 'Sương mù', blurb: 'Lạnh và khó lường. Đóng băng, im lặng, biến hình, đổi công máu, sao chép.' },
};
