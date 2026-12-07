'use strict';
// Engine rules, card set integrity, targeting, combat, traps, determinism and seeded AI fuzz.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { loader } = require('./harness.cjs');

// VM-realm objects have foreign prototypes: compare by JSON shape.
const plain = (v) => JSON.parse(JSON.stringify(v));
const same = (a, b, msg) => assert.deepEqual(plain(a), plain(b), msg);
const notSame = (a, b, msg) => assert.notDeepEqual(plain(a), plain(b), msg);
const load = loader();
const cards = load('config/cardGame/cards.ts');
const rules = load('config/cardGame/rules.ts');
const decks = load('config/cardGame/decks.ts');
const packs = load('config/cardGame/packs.ts');
const engine = load('services/cardGame/engine/engine.ts');
const { runAiTurn } = load('services/cardGame/engine/ai.ts');
const { matchView, matchViewForSide } = load('services/cardGame/engine/view.ts');
const rng = load('services/cardGame/engine/rng.ts');
const HP = rules.RULES.heroHp;
const SCALE = rules.STAT_SCALE;
// Expected numbers are derived from the card definitions so stat rebalances do not break the rule assertions.
const def = id => cards.cardDef(id);
const atk = id => def(id).attack;
const hp = id => def(id).health;
const n = (id, i = 0) => def(id).effects[i].n;

const deck = (ids, level = 0) => ({ deckName: 'T', cards: ids.map(cardId => ({ cardId, level })) });
const starter = () => deck(decks.STARTER_DECK_CARDS);
function match(seed, player = starter(), ai = starter(), difficulty = 'normal') {
  return engine.createMatch({ id: 'm1', difficulty, seed, now: '2026-01-01T00:00:00.000Z', player, ai });
}
/** Hand-built position: both sides on turn, chosen boards and hands, player to move. Minions are ready and in attack position unless told otherwise. */
function position({ playerBoard = [], aiBoard = [], hand = [], mana = 8, aiHp = HP, playerHp = HP, playerDeck = [], aiHand = [], playerTraps = [], aiTraps = [] } = {}) {
  const s = match(1);
  s.whoseTurn = 'player'; s.status = 'active'; s.turn = 10; s.player.turns = 5; s.ai.turns = 5; s.player.playedThisTurn = 0;
  s.player.mana = mana; s.ai.hp = aiHp; s.player.hp = playerHp;
  const mk = (cardId, extra = {}) => {
    const def = cards.cardDef(cardId), stats = engine.minionStats(def, 0), keywords = [...(def.keywords ?? [])];
    return { iid: s.nextIid++, cardId, level: 0, attack: stats.attack, health: stats.health, maxHealth: stats.health, keywords, silenced: false,
      shield: keywords.includes('shield'), frozen: false, stealth: keywords.includes('stealth'), poisonEffects: [], attacksLeft: (extra.keywords ?? keywords).includes('windfury') ? 2 : 1, attacksUsed: 0, summonedTurn: 1,
      position: 'attack', canSwitch: true, ...extra };
  };
  s.player.board = playerBoard.map(x => typeof x === 'string' ? mk(x) : mk(x.id, x));
  s.ai.board = aiBoard.map(x => typeof x === 'string' ? mk(x) : mk(x.id, x));
  s.player.hand = hand.map(cardId => ({ iid: s.nextIid++, cardId, level: 0 }));
  s.ai.hand = aiHand.map(cardId => ({ iid: s.nextIid++, cardId, level: 0 }));
  s.player.traps = playerTraps.map(cardId => ({ iid: s.nextIid++, cardId, level: 0, setTurn: 1 }));
  s.ai.traps = aiTraps.map(cardId => ({ iid: s.nextIid++, cardId, level: 0, setTurn: 1 }));
  if (playerDeck.length) s.player.deck = playerDeck.map(cardId => ({ iid: s.nextIid++, cardId, level: 0 }));
  for (const side of ['player', 'ai']) {
    s[side].phase = 'formation';
    const occupied = new Set();
    for (const creature of s[side].board) {
      const lane = creature.position === 'defense' ? 'frontline' : 'backline';
      const slot = s[side].formation.slots.find(x => x.lane === lane && !occupied.has(x.id)) ?? s[side].formation.slots.find(x => !occupied.has(x.id));
      creature.slotId = slot.id; occupied.add(slot.id);
    }
  }
  s.log = [];
  return s;
}
const m = (iid) => `m:${iid}`;
const play = (s, index, targetId, pos) => engine.apply(s, 'player', { type: 'play', handIndex: index, ...(targetId ? { targetId } : {}), ...(pos ? { position: pos } : {}) });
const hit = (s, attackerIid, targetId) => engine.apply(s, 'player', { type: 'attack', attackerIid, targetId });
const flip = (s, iid) => engine.apply(s, 'player', { type: 'position', iid });
const end = (s, side = 'player') => engine.apply(s, side, { type: 'endTurn' });

test('card set integrity: 129 collectible cards (incl. 13 traps), themes, effects, tokens, art files, packs', () => {
  const collectible = cards.COLLECTIBLE_CARDS;
  assert.equal(collectible.length, 129);
  assert(cards.CARDS.every(card => card.cost >= 1 && card.cost <= 10), 'every released card uses a 1-10 mana cost');
  same(cards.CARDS.filter(card => card.type === 'minion' && card.rarity === 'legendary' && card.cost === 10).map(card => card.id), ['c048', 'c110'], 'only the two top legendary minions cost 10');
  assert.equal(cards.CARDS.some(card => card.text.includes('Chắn')), false, 'card text no longer exposes the retired Chắn label');
  assert.equal(cards.CARDS.some(card => card.keywords?.includes('taunt')), false, 'new cards no longer carry the retired taunt keyword');
  const byRarity = r => collectible.filter(c => c.rarity === r).length;
  same([byRarity('common'), byRarity('rare'), byRarity('epic'), byRarity('legendary')], [59, 38, 22, 10]);
  assert.equal(collectible.filter(c => c.type === 'trap').length, 13);
  for (const theme of cards.THEMES) assert(collectible.filter(c => c.theme === theme).length >= 18, `${theme} has a real pool`);
  assert.equal(new Set(cards.CARDS.map(c => c.id)).size, cards.CARDS.length, 'unique ids');
  const artDir = path.resolve(__dirname, '../../../frontend/public/card-art');
  for (const card of cards.CARDS) {
    assert.match(card.id, /^[ct]\d{3}$/);
    assert(card.name.length > 0 && typeof card.text === 'string', card.id);
    if (card.keywords?.length || card.effects?.length || card.onDeath?.length || card.onTurnStart?.length || card.onTurnEnd?.length) assert(card.text.length > 0, card.id);
    assert(cards.THEMES.includes(card.theme), `${card.id} theme`);
    assert(card.cost >= 1 && card.cost <= 10, card.id);
    assert(fs.existsSync(path.join(artDir, `${card.art}.svg`)), `${card.id}: art ${card.art}.svg exists`);
    if (card.type === 'minion') assert(Number.isInteger(card.attack) && Number.isInteger(card.health) && card.health >= 1, card.id);
    else assert(card.effects?.length && !card.onDeath && !card.onTurnEnd && !card.onTurnStart && !card.keywords, `${card.id} spell/trap shape`);
    if (card.type === 'trap') { assert(card.trigger, `${card.id} trap trigger`); assert(!cards.effectTargets(card.effects).some(cards.isChosenTarget), `${card.id}: traps cannot choose`); assert(card.text.startsWith('Bẫy.'), `${card.id} trap text`); }
    else assert(!card.trigger && !cards.effectTargets(card.effects).includes('trigger'), `${card.id}: only traps use trigger`);
    const chosen = cards.effectTargets(card.effects).filter(cards.isChosenTarget);
    assert(new Set(chosen).size <= 1, `${card.id}: one chosen target kind per card`);
    for (const list of [card.onDeath, card.onTurnEnd, card.onTurnStart]) assert(!cards.effectTargets(list).some(cards.isChosenTarget), `${card.id}: triggers cannot choose`);
    for (const effect of [...(card.effects ?? []), ...(card.onDeath ?? []), ...(card.onTurnEnd ?? []), ...(card.onTurnStart ?? [])]) {
      assert(cards.EFFECT_KINDS.includes(effect.k), `${card.id}: effect ${effect.k}`);
      if (effect.k === 'summon' || effect.k === 'transform') assert(cards.CARD_BY_ID.get(effect.cardId)?.token, `${card.id} uses a token`);
    }
    if (card.targetFilter) assert(chosen.length === 1 || card.type === 'trap', `${card.id}: filter needs a chosen target or a trap`);
    if (card.token) assert(!collectible.includes(card));
  }
  const used = new Set(cards.CARDS.flatMap(c => [...(c.effects ?? []), ...(c.onDeath ?? []), ...(c.onTurnEnd ?? []), ...(c.onTurnStart ?? [])].map(e => e.k)));
  for (const kind of cards.EFFECT_KINDS.filter(k => k !== 'gainMana')) assert(used.has(kind), `effect ${kind} appears on some card`);
  assert.equal(decks.STARTER_DECK_CARDS.length, rules.RULES.deckSize);
  assert(decks.STARTER_DECK_CARDS.some(id => cards.cardDef(id).type === 'trap'), 'starter deck teaches traps');
  for (const difficulty of rules.DIFFICULTIES) {
    assert(decks.AI_DECKS[difficulty].decks.length >= 3, `${difficulty} has several decks`);
    for (const d of decks.AI_DECKS[difficulty].decks) {
      assert.equal(d.cards.length, rules.RULES.deckSize, d.name);
      const counts = new Map(); for (const id of d.cards) counts.set(id, (counts.get(id) ?? 0) + 1);
      for (const [id, n] of counts) { const def = cards.cardDef(id); assert(!def.token && n <= cards.MAX_COPIES_IN_DECK[def.rarity], `${d.name} ${id}`); }
      for (const [rarity, cap] of Object.entries(cards.MAX_RARITY_IN_DECK)) assert(d.cards.filter(id => cards.cardDef(id).rarity === rarity).length <= cap, `${d.name}: AI decks follow the ${rarity} cap`);
    }
  }
  for (const pack of packs.PACKS) {
    assert.equal(pack.slots.length, 5, pack.id);
    for (const slot of pack.slots) assert.equal(Object.values(slot).reduce((a, b) => a + b, 0), 1000, `${pack.id} slot sums to 1000‰`);
    assert(fs.existsSync(path.join(artDir, `${pack.art}.svg`)), `${pack.id} wrapper art`);
    assert(pack.price10 < pack.price * 10, `${pack.id} bundle discount`);
  }
  same(packs.PACKS[3].slots[3], { common: 865, epic: 130, legendary: 5 });
  same(packs.PACKS[4].slots[4], { common: 595, epic: 400, legendary: 5 });
});

test('level scaling: rarer cards gain more per level; spells with numbers grow every number; the rest get cheaper', () => {
  same(rules.minionBonus(0, 'common'), { attack: 0, health: 0 });
  same(rules.minionBonus(2, 'common'), { attack: 2, health: 4 });
  same(rules.minionBonus(2, 'rare'), { attack: 4, health: 6 });
  same(rules.minionBonus(1, 'epic'), { attack: 5, health: 5 });
  same(rules.minionBonus(2, 'epic'), { attack: 10, health: 10 });
  same(rules.minionBonus(3, 'epic'), { attack: 15, health: 15 });
  same(rules.minionBonus(1, 'legendary'), { attack: 10, health: 10 });
  same(rules.minionBonus(2, 'legendary'), { attack: 20, health: 20 });
  same(rules.minionBonus(3, 'legendary'), { attack: 30, health: 30 });
  same(rules.minionBonus(11, 'common'), { attack: 22, health: 36 }, 'capped at +10 with the high-level spike');
  same(rules.LEVEL_BONUS.spell, {
    common: [2, 2, 2, 2, 2, 2, 6, 6, 6, 6],
    rare: [3, 3, 3, 3, 3, 3, 8, 8, 8, 8],
    epic: [4, 4, 4, 4, 4, 4, 10, 10, 10, 10],
    legendary: [5, 5, 5, 5, 5, 5, 12, 12, 12, 12],
  }, 'spell upgrade values stay independent from minion stats');
  same([0, 1, 2, 5, 6, 7, 8, 9, 10].map(l => rules.spellBonus(l, 'rare')), [0, 3, 6, 15, 18, 26, 34, 42, 50]);
  same(rules.minionBonus(7, 'common'), { attack: 10, health: 18 }, 'common gets +4/+6 at +7');
  same(rules.minionBonus(10, 'rare'), { attack: 36, health: 50 }, 'rare gets +6/+8 from +7 through +10');
  same(rules.minionBonus(8, 'epic'), { attack: 40, health: 40 }, 'epic gains +5/+5 at every level');
  same(rules.minionBonus(8, 'legendary'), { attack: 80, health: 80 }, 'legendary gains +10/+10 at every level');
  same(rules.minionBonus(10, 'epic'), { attack: 50, health: 50 });
  same(rules.minionBonus(10, 'legendary'), { attack: 100, health: 100 });
  const per = rules.minionBonus(4, def('c013').rarity);
  same(engine.minionStats(def('c013'), 4), { attack: atk('c013') + per.attack, health: hp('c013') + per.health });
  // every collectible card has exactly one way to grow
  const kinds = { stats: 0, numbers: 0, cost: 0 };
  for (const card of cards.COLLECTIBLE_CARDS) kinds[rules.upgradeKind(card)]++;
  assert.equal(kinds.stats, cards.COLLECTIBLE_CARDS.filter(c => c.type === 'minion').length);
  assert(kinds.numbers > 0 && kinds.cost > 0);
  assert.equal(rules.upgradeKind(def('c017')), 'numbers'); assert.equal(rules.upgradeKind(def('c022')), 'cost'); assert.equal(rules.upgradeKind(def('c057')), 'numbers', 'a debuff counts as a number');
  same([0, 4, 5, 7, 8, 9, 10, 11].map(l => rules.cardCost(def('c022'), l)), [3, 3, 2, 2, 1, 1, 0, 0]);
  // Upgrade levels are clamped at both ends.  This keeps callers that receive
  // stale or malformed levels from gaining an extra mana discount or bonus.
  assert.equal(rules.RULES.maxLevel, 10);
  same(rules.LEVEL_BONUS.cheaperAt, [5, 8, 10], 'numberless cards get three one-mana discounts');
  same([rules.cardCost(def('c022'), -3), rules.cardCost(def('c022'), 99)], [3, 0], 'cost reduction clamps levels to 0..maxLevel');
  same([rules.spellBonus(-1, 'rare'), rules.spellBonus(99, 'rare')], [0, 50], 'spell scaling clamps levels to 0..maxLevel');
  assert.equal(rules.cardCost(def('c113'), 10), 0, 'never below 0');
  assert.equal(rules.cardCost(def('c017'), 10), def('c017').cost, 'number spells keep their cost');
  assert.equal(rules.cardCost(def('c013'), 10), def('c013').cost, 'minions keep their cost');
});
test('cheaper spells: legal moves and the mana bill use the level cost; debuffs grow with level', () => {
  const s = position({ hand: ['c022'], aiBoard: ['c001'], mana: 2 });
  assert(!engine.legalMoves(s, 'player').playable.includes(0), 'at +0 it costs 3');
  assert.throws(() => play(s, 0), /mana/);
  s.player.hand[0].level = 4;
  assert(!engine.legalMoves(s, 'player').playable.includes(0), 'at +4 it still costs 3');
  s.player.hand[0].level = 5;
  assert(engine.legalMoves(s, 'player').playable.includes(0), 'at +5 it costs 2');
  play(s, 0); assert.equal(s.player.mana, 0); assert.equal(s.ai.board[0].frozen, true);
  const d = position({ hand: ['c057'], aiBoard: ['c013'] });
  d.player.hand[0].level = 3;
  play(d, 0, m(d.ai.board[0].iid));
  assert.equal(d.ai.board[0].attack, atk('c013') + def('c057').effects[0].attack - rules.spellBonus(3, def('c057').rarity), 'a debuff at +3 grows by the level bonus');
});
test('balance overrides flow through level scaling, summon tokens and sales', () => {
  const s = position({ hand: ['c049', 'c022'], mana: 5 });
  s.balance = { version: 1, overrides: { c049: { cost: 4, attack: 20 }, c022: { cost: 2 }, t002: { cost: 8, attack: 7, health: 49 } } };
  s.player.hand[0].level = 2;
  s.player.hand[1].level = 5;
  play(s, 0);
  const [minion, token] = s.player.board;
  same([minion.attack, minion.health], [22, hp('c049') + 4]);
  same([token.cardId, token.attack, token.health], ['t002', 7, 49]);
  assert.equal(s.player.mana, 1);
  assert(engine.legalMoves(s, 'player').playable.includes(0), 'spell discounts apply on top of the effective base cost');
  play(s, 0);
  assert.equal(s.player.mana, 0);
  engine.apply(s, 'player', { type: 'sell', iid: token.iid });
  assert.equal(s.player.mana, 4, 'selling the token refunds half of its overridden cost');
  assert.equal(def('t002').attack, 12, 'the compiled catalog stays intact');
});

test('AI prioritizes the effective costs and uses the same effective minion stats', () => {
  const s = position({ aiHand: ['c003', 'c001'] });
  s.whoseTurn = 'ai';
  s.ai.mana = 3;
  s.balance = { version: 1, overrides: { c001: { cost: 3, attack: 0, health: 70 }, c003: { cost: 1 } } };
  runAiTurn(s);
  assert.equal(s.ai.board.length, 1);
  same([s.ai.board[0].cardId, s.ai.board[0].attack, s.ai.board[0].health], ['c001', 0, 70]);
  assert.equal(s.ai.mana, 0);
});

test('setup: opening hands, first player, mana, 250 hp', () => {
  const s = match(42);
  const second = s.first === 'player' ? 'ai' : 'player';
  assert.equal(s[s.first].hand.length, 3 + 1, 'first player drew the turn card');
  assert.equal(s[second].hand.length, 4);
  assert.equal(s[s.first].mana, 3);
  assert.equal(s.player.hp, 250); assert.equal(s.turn, 1);
  assert.equal(s.player.stats.drawn + s.ai.stats.drawn, 1, 'opening hands do not count toward draw quests');
});

test('mana thresholds are inclusive, apply once at turn start and retain the pool', () => {
  for (const [pool, expected] of [[0, 3], [3, 3], [4, 4], [7, 4], [8, 5], [11, 5], [12, 6], [15, 6], [16, 7], [17, 7], [100, 7]]) {
    const s = position({ mana: pool });
    s.whoseTurn = 'ai'; s.ai.mana = 0; s.player.mana = pool;
    end(s, 'ai');
    assert.equal(s.player.mana, pool + expected, `pool ${pool}`);
    assert.equal(s.log.find(event => event.t === 'mana').amount, expected);
  }
  const s = position({ mana: 3, playerBoard: ['c048'] });
  engine.apply(s, 'player', { type: 'sell', iid: s.player.board[0].iid });
  assert.equal(s.player.mana, 8, 'crossing two thresholds by selling only adds the refund');
  assert(!s.log.some(event => event.t === 'mana'));
  end(s); end(s, 'ai');
  assert.equal(s.player.mana, 13, 'the carried pool gets exactly the highest qualifying bonus');
});

test('determinism: same seed, same match', () => {
  same(match(7), match(7));
  notSame(match(7).player.deck.map(x => x.cardId), match(8).player.deck.map(x => x.cardId));
});

test('play: mana, board limit, hand index, combo counter, summon position', () => {
  const s = position({ hand: ['c013', 'c001', 'c001'], mana: 3 });
  assert.throws(() => play(s, 0), /Không đủ mana/);
  play(s, 1);
  assert.equal(s.player.mana, 2); assert.equal(s.player.board[0].position, 'attack'); assert.equal(s.player.playedThisTurn, 1);
  assert.equal(s.player.board[0].attacksLeft, 0, 'summoned minions wait a turn'); assert.equal(s.player.board[0].canSwitch, false, 'no position change on the summon turn');
  play(s, 1, undefined, 'defense');
  assert.equal(s.player.board[1].position, 'defense');
  assert.throws(() => play(s, 5), /không còn trên tay/);
  const full = position({ playerBoard: ['c001', 'c001', 'c001', 'c001', 'c001'], hand: ['c001'] });
  assert.throws(() => play(full, 0), /Sân đã đầy/);
  same(engine.legalMoves(full, 'player').playable, []);
});

test('formation targeting: frontline first, backline can be bypassed, stealth cannot be targeted', () => {
  const s = position({ playerBoard: [{ id: 'c013', attack: 80 }], aiBoard: ['c002', 'c001'] });
  const [att] = s.player.board, [taunt, rat] = s.ai.board;
  same(engine.legalMoves(s, 'player').attackers[att.iid], [m(taunt.iid), m(rat.iid), 'h:ai']);
  hit(s, att.iid, m(taunt.iid));
  assert.equal(s.ai.board.length, 1, 'the selected backline target can still be attacked'); assert.equal(att.health, hp('c013'), 'a lethal strike prevents counterattack');
  const bypass = position({ playerBoard: ['c013'], aiBoard: ['c001'] });
  hit(bypass, bypass.player.board[0].iid, 'h:ai');
  assert.equal(bypass.ai.hp, HP - atk('c013'), 'a backline can be bypassed for a direct attack');
  const tauntBackline = position({ playerBoard: ['c013'], aiBoard: ['c002'] });
  same(engine.legalMoves(tauntBackline, 'player').attackers[tauntBackline.player.board[0].iid], [m(tauntBackline.ai.board[0].iid), 'h:ai'], 'the legacy taunt label does not block a direct attack from the backline');
  const t = position({ playerBoard: ['c013'], aiBoard: ['c001'] });
  same(engine.legalMoves(t, 'player').attackers[t.player.board[0].iid], [m(t.ai.board[0].iid), 'h:ai'], 'backline alone does not shield the hero');
  t.ai.board[0].slotId = 'front-1'; t.ai.board[0].position = 'defense';
  same(engine.legalMoves(t, 'player').attackers[t.player.board[0].iid], [m(t.ai.board[0].iid)], 'frontline blocks the hero');
  const layered = position({ playerBoard: ['c013'], aiBoard: [{ id: 'c001', slotId: 'front-1', position: 'defense' }, { id: 'c002', slotId: 'back-1', position: 'attack' }] });
  same(engine.legalMoves(layered, 'player').attackers[layered.player.board[0].iid], [m(layered.ai.board[0].iid)], 'frontline must be targeted before backline targets');
  const st = position({ playerBoard: ['c013'], aiBoard: ['c015'] });
  same(engine.legalMoves(st, 'player').attackers[st.player.board[0].iid], ['h:ai'], 'a stealth-only board is invisible: the hero is open');
  const open = position({ playerBoard: ['c013'] });
  same(engine.legalMoves(open, 'player').attackers[open.player.board[0].iid], ['h:ai']);
  hit(open, open.player.board[0].iid, 'h:ai');
  assert.equal(open.ai.hp, HP - atk('c013')); assert.equal(open.player.stats.damageDealt, atk('c013'));
});

test('battle: a defender counters only after surviving the strike, with no hero overflow', () => {
  for (const attack of [20, 60]) {
    const s = position({ playerBoard: [{ id: 'c001', attack, health: 30 }], aiBoard: [{ id: 'c001', attack: 90, health: 20 }] });
    hit(s, s.player.board[0].iid, m(s.ai.board[0].iid));
    assert.equal(s.ai.board.length, 0);
    assert.equal(s.player.board[0].health, 30, 'a lethal strike prevents counterattack');
    assert.equal(s.log.find(event => event.t === 'damage').amount, 20, 'overkill is capped at the health lost');
    assert.equal(s.player.hp, HP); assert.equal(s.ai.hp, HP);
  }
  for (const defenseAttack of [7, 25]) {
    const s = position({ playerBoard: [{ id: 'c001', attack: 12, health: 20 }], aiBoard: [{ id: 'c001', attack: defenseAttack, health: 50 }] });
    const [attacker] = s.player.board, [defender] = s.ai.board;
    hit(s, attacker.iid, m(defender.iid));
    assert.equal(defender.health, 38);
    assert.equal(attacker.health, Math.max(0, 20 - defenseAttack));
    same(s.log.filter(event => event.t === 'damage').map(event => [event.iids[0], event.amount]), [[defender.iid, 12], [attacker.iid, Math.min(20, defenseAttack)]]);
    assert.equal(s.player.hp, HP); assert.equal(s.ai.hp, HP);
    assert.equal(s.player.board.length, defenseAttack < 20 ? 1 : 0);
  }
});

test('battle: defense position takes half damage from weaker attacks and strikes back at the attacker', () => {
  const wall = position({ playerBoard: [{ id: 'c013', attack: 30, health: 40 }], aiBoard: [{ id: 'c018', attack: 10, health: 50, position: 'defense' }] });
  hit(wall, wall.player.board[0].iid, m(wall.ai.board[0].iid));
  assert.equal(wall.ai.board[0].health, 35, 'the wall takes half the weaker attack');
  assert.equal(wall.player.board[0].health, 30, 'the attacker loses health equal to the wall attack');
  const [strike, counter] = wall.log.filter(event => event.t === 'damage');
  same(strike.source, { side: 'player', cardId: 'c013', iid: wall.player.board[0].iid, via: 'attack' });
  same(strike.target, { kind: 'minion', side: 'ai', cardId: 'c018', iid: wall.ai.board[0].iid });
  same(counter.source, { side: 'ai', cardId: 'c018', iid: wall.ai.board[0].iid, via: 'counter' });
  same(counter.target, { kind: 'minion', side: 'player', cardId: 'c013', iid: wall.player.board[0].iid });
  assert.equal(wall.player.hp, HP, 'the attacking hero is not hurt'); assert.equal(wall.ai.hp, HP);
  const crushed = position({ playerBoard: [{ id: 'c001', attack: 20, health: 10 }], aiBoard: [{ id: 'c018', attack: 15, health: 50, position: 'defense' }] });
  hit(crushed, crushed.player.board[0].iid, m(crushed.ai.board[0].iid));
  assert.equal(crushed.player.board.length, 0, 'a wall counter can kill the attacker'); assert.equal(crushed.ai.board[0].health, 40);
  const guarded = position({ playerBoard: [{ id: 'c001', attack: 20, health: 30 }], aiBoard: [{ id: 'c018', attack: 10, health: 50, shield: true, position: 'defense' }] });
  hit(guarded, guarded.player.board[0].iid, m(guarded.ai.board[0].iid));
  assert.equal(guarded.ai.board[0].health, 50, 'shield eats the half strike'); assert.equal(guarded.player.board[0].health, 20, 'a shielded wall still strikes back');
  const breach = position({ playerBoard: [{ id: 'c045', attack: 51 }], aiBoard: [{ id: 'c018', health: 50, position: 'defense' }] });
  hit(breach, breach.player.board[0].iid, m(breach.ai.board[0].iid));
  assert.equal(breach.ai.board.length, 0, 'the wall is destroyed'); assert.equal(breach.ai.hp, HP, 'no excess through a wall'); assert.equal(breach.player.hp, HP);
  assert.equal(breach.player.board[0].health, hp('c045'), 'a broken wall does not strike back');
  const shielded = position({ playerBoard: ['c045'], aiBoard: [{ id: 'c033', shield: true, position: 'defense' }] });
  hit(shielded, shielded.player.board[0].iid, m(shielded.ai.board[0].iid));
  assert.equal(shielded.ai.board[0].shield, false); assert.equal(shielded.ai.board[0].health, hp('c033'), 'shield eats the blow');
  const tie = position({ playerBoard: [{ id: 'c001', attack: 10, health: 20 }], aiBoard: [{ id: 'c018', attack: 4, health: 10, position: 'defense' }] });
  hit(tie, tie.player.board[0].iid, m(tie.ai.board[0].iid));
  assert.equal(tie.ai.board[0].health, 5, 'an equal attack does not break the wall and only chips it');
  assert.equal(tie.player.board[0].health, 16, 'an equal attack still draws the wall counter');
  assert.equal(tie.player.hp, HP);
});

test('formation slots stay fixed and minions can be sold for half mana', () => {
  const s = position({ playerBoard: [{ id: 'c018', slotId: 'front-1', position: 'defense' }], mana: 5 });
  const minion = s.player.board[0];
  same(engine.legalMoves(s, 'player').sellable, [minion.iid]);
  engine.apply(s, 'player', { type: 'sell', iid: minion.iid });
  assert.equal(s.player.board.length, 0);
  assert.equal(s.player.mana, 5 + Math.floor(def('c018').cost / 2), 'selling a minion refunds half its mana, rounded down');
  assert.equal(s.log.at(-1).t, 'sell');
});

test('Lao, Xông and their combination obey the targeting matrix and summon readiness', () => {
  const s = position({ hand: ['c003', 'c036'], mana: 30, aiBoard: [{ id: 'c001', position: 'defense' }, 'c002', 'c015'] });
  const [front, back, hidden] = s.ai.board;
  play(s, 0); play(s, 0);
  const [rush, charge] = s.player.board;
  same(engine.legalMoves(s, 'player').attackers[rush.iid], [m(front.iid), 'h:ai']);
  assert.throws(() => hit(s, rush.iid, m(back.iid)), /Mục tiêu/);
  assert.throws(() => hit(s, charge.iid, m(back.iid)), /lượt sau/);
  const heroHp = s.ai.hp;
  hit(s, rush.iid, 'h:ai');
  assert.equal(s.ai.hp, heroHp - rush.attack);
  end(s); end(s, 'ai');
  same(engine.legalMoves(s, 'player').attackers[rush.iid], [m(front.iid)], 'after its summon turn Xông must break the frontline like anyone else');
  assert.throws(() => hit(s, rush.iid, 'h:ai'), /Xông chỉ đánh thẳng tướng trong lượt vào sân/);
  same(engine.legalMoves(s, 'player').attackers[charge.iid], [m(front.iid), m(back.iid)]);
  assert.throws(() => hit(s, charge.iid, 'h:ai'), /Hàng thủ còn sinh vật/);
  front.stealth = true;
  same(engine.legalMoves(s, 'player').attackers[rush.iid], [m(back.iid), 'h:ai']);
  same(engine.legalMoves(s, 'player').attackers[charge.iid], [m(back.iid), 'h:ai'], 'Lao reaches the hero when no visible frontline remains');
  hit(s, charge.iid, 'h:ai');
  assert.equal(s.ai.hp, heroHp - rush.attack - charge.attack);
  assert.throws(() => hit(s, rush.iid, m(hidden.iid)), /Mục tiêu/);
  front.stealth = false;
  rush.keywords.push('charge');
  same(engine.legalMoves(s, 'player').attackers[rush.iid], [m(front.iid), m(back.iid)], 'Xông + Lao after the summon turn: both rows, no hero while the frontline stands');
  front.stealth = true;
  same(engine.legalMoves(s, 'player').attackers[rush.iid], [m(back.iid), 'h:ai'], 'Xông + Lao reaches the hero once the frontline is gone');
  front.stealth = false;

  const fresh = position({ hand: ['c003'], mana: 30, aiBoard: [{ id: 'c001', position: 'defense' }, 'c002'] });
  play(fresh, 0);
  const both = fresh.player.board[0];
  both.keywords.push('charge');
  same(engine.legalMoves(fresh, 'player').attackers[both.iid], [m(fresh.ai.board[0].iid), m(fresh.ai.board[1].iid), 'h:ai'], 'Xông + Lao on its summon turn: both rows and the hero');
});

test('adding Lao does not grant an attack and copies become ready only through Xông', () => {
  const state = position({ hand: ['c001', 'c050', 'c075', 'c075'], playerBoard: [{ id: 'c003', poisonEffects: [{ stacks: 1 }] }], aiBoard: ['c002'], mana: 30 });
  play(state, 0);
  const ordinary = state.player.board[1];
  play(state, 0, m(ordinary.iid));
  same(ordinary.keywords, ['charge']);
  assert.equal(ordinary.attacksLeft, 0);
  play(state, 0, m(ordinary.iid));
  assert.equal(state.player.board[2].attacksLeft, 0, 'the Lao copy also waits');
  play(state, 0, m(state.player.board[0].iid));
  const rushCopy = state.player.board[3];
  assert.equal(rushCopy.attacksLeft, 1, 'the Xông copy is ready');
  same(rushCopy.poisonEffects, []);
  hit(state, rushCopy.iid, 'h:ai');

  const sails = def('c050'), original = sails.effects;
  try {
    sails.effects = [{ k: 'grant', target: 'chosenFriendlyMinion', keyword: 'rush' }];
    const grant = position({ hand: ['c001', 'c050', 'c072', 'c050', 'c050', 'c050'], mana: 30 });
    play(grant, 0);
    const minion = grant.player.board[0];
    play(grant, 0, m(minion.iid));
    assert.equal(minion.attacksLeft, 1);
    play(grant, 0, m(minion.iid));
    assert.equal(minion.attacksLeft, 0, 'silencing a new Xông creature makes it wait for its next turn');
    play(grant, 0, m(minion.iid));
    hit(grant, minion.iid, 'h:ai');
    play(grant, 0, m(minion.iid));
    assert.equal(minion.attacksLeft, 0, 'regranting Xông cannot restore an attack already used');
    sails.effects = [{ k: 'grant', target: 'chosenFriendlyMinion', keyword: 'windfury' }];
    play(grant, 0, m(minion.iid));
    assert.equal(minion.attacksLeft, 1, 'Song kích adds one attack after the first has been used');
  } finally { sails.effects = original; }
});

test('windfury grants two attacks and regular stealth drops on attack', () => {
  const w = position({ playerBoard: ['c051'] });
  const fish = w.player.board[0];
  hit(w, fish.iid, 'h:ai'); hit(w, fish.iid, 'h:ai');
  assert.equal(w.ai.hp, HP - 2 * atk('c051'), 'windfury attacks twice');
  assert.throws(() => hit(w, fish.iid, 'h:ai'), /đã tấn công/);
  const t = position({ playerBoard: ['c015'] });
  hit(t, t.player.board[0].iid, 'h:ai');
  assert.equal(t.player.board[0].stealth, false);
});

test('shields block each direction independently before strike keywords apply', () => {
  const s = position({ playerHp: 100, playerBoard: [{ id: 'c001', attack: 20, health: 25, keywords: ['lifesteal', 'poison'] }],
    aiBoard: [{ id: 'c001', attack: 8, health: 10, shield: true, keywords: ['poison'] }] });
  const [attacker] = s.player.board, [defender] = s.ai.board;
  hit(s, attacker.iid, m(defender.iid));
  assert.equal(defender.shield, false); assert.equal(defender.health, 10);
  assert.equal(attacker.health, 17, 'a shield keeps the defender alive to counter');
  assert.equal(s.player.hp, 100); assert.equal(s.player.stats.healed, 0);
  same(defender.poisonEffects, []);
  same(attacker.poisonEffects, [{ sourceIid: defender.iid, stacks: 1 }]);

  const counter = position({ playerBoard: [{ id: 'c001', attack: 4, shield: true }], aiBoard: [{ id: 'c001', attack: 8, health: 10, keywords: ['poison'] }] });
  hit(counter, counter.player.board[0].iid, m(counter.ai.board[0].iid));
  assert.equal(counter.ai.board[0].health, 6);
  assert.equal(counter.player.board[0].shield, false);
  assert.equal(counter.player.board[0].health, hp('c001'));
  same(counter.player.board[0].poisonEffects, []);
});

test('lifesteal heals 70% of actual attack damage, rounded down and capped by missing health', () => {
  for (const [damage, healed] of [[1, 0], [2, 1], [3, 2], [10, 7]]) {
    const s = position({ playerBoard: [{ id: 'c029', attack: damage }], playerHp: 100 });
    hit(s, s.player.board[0].iid, 'h:ai');
    assert.equal(s.player.hp, 100 + healed);
    assert.equal(s.player.stats.healed, healed);
  }
  const hero = position({ playerBoard: [{ id: 'c029', attack: 90 }], aiHp: 3, playerHp: 100 });
  hit(hero, hero.player.board[0].iid, 'h:ai');
  assert.equal(hero.ai.hp, 0); assert.equal(hero.player.hp, 102);
  for (const stance of ['attack', 'defense']) {
    const s = position({ playerBoard: [{ id: 'c029', attack: 90 }], aiBoard: [{ id: 'c001', health: 10, position: stance }], playerHp: HP - 4 });
    hit(s, s.player.board[0].iid, m(s.ai.board[0].iid));
    assert.equal(s.player.stats.damageDealt, 10);
    assert.equal(s.player.hp, HP); assert.equal(s.player.stats.healed, 4);
  }
  const wall = position({ playerBoard: [{ id: 'c029', attack: 20 }], aiBoard: [{ id: 'c001', health: 30, position: 'defense' }], playerHp: 100 });
  hit(wall, wall.player.board[0].iid, m(wall.ai.board[0].iid));
  assert.equal(wall.player.stats.healed, 7, 'heal is based on the halved damage to the wall');
  assert.equal(wall.player.hp, 107, 'an unbroken wall no longer hurts the attacking hero');
  assert.equal(wall.player.board[0]?.health ?? 0, Math.max(0, hp('c029') - atk('c001')), 'the wall strikes back at the attacker instead');
  const drainWall = position({ aiHp: 100, playerBoard: [{ id: 'c001', attack: 20, health: 30 }], aiBoard: [{ id: 'c029', attack: 10, health: 50, position: 'defense' }] });
  hit(drainWall, drainWall.player.board[0].iid, m(drainWall.ai.board[0].iid));
  assert.equal(drainWall.ai.hp, 107, 'a lifesteal wall heals from its strike back');

  const retort = position({ aiHp: 100, playerBoard: [{ id: 'c001', attack: 3, health: 3 }], aiBoard: [{ id: 'c029', attack: 10, health: 20 }] });
  hit(retort, retort.player.board[0].iid, m(retort.ai.board[0].iid));
  assert.equal(retort.ai.hp, 102, 'a surviving lifesteal defender can heal from the counterattack');
});

test('poison stacks per source and target, then ticks once at the infected side’s start', () => {
  const s = position({ playerHp: 100, playerBoard: [
    { id: 'c001', attack: 2, keywords: ['poison', 'lifesteal', 'windfury'] },
    { id: 'c001', attack: 2, keywords: ['poison'] },
  ], aiBoard: [{ id: 'c001', attack: 0, health: 30 }] });
  const [first, second] = s.player.board, [defender] = s.ai.board;
  hit(s, first.iid, 'h:ai'); hit(s, first.iid, 'h:ai'); hit(s, second.iid, 'h:ai');
  same(s.ai.heroPoisonEffects, [{ sourceIid: first.iid, stacks: 2 }, { sourceIid: second.iid, stacks: 1 }]);
  same(s.log.filter(event => event.t === 'poison').map(event => event.poisonStacks), [1, 2, 3]);
  assert.equal(s.ai.hp, HP - 6);
  end(s);
  assert.equal(s.ai.hp, HP - 21);
  assert.equal(s.player.hp, 102, 'only the attacks heal, even with lifesteal on a poison source');
  const tick = s.log.find(event => event.t === 'damage' && event.cause === 'poison');
  same([tick.hero, tick.amount, tick.poisonStacks], ['ai', 15, 3]);
  assert(s.log.findIndex(event => event.t === 'turn') < s.log.indexOf(tick));
  end(s, 'ai');
  assert.equal(s.ai.hp, HP - 21, 'no tick during the other side’s start');

  hit(s, first.iid, m(defender.iid));
  same(defender.poisonEffects, [{ sourceIid: first.iid, stacks: 1 }]);
  assert.equal(defender.health, 28);
  end(s);
  assert.equal(defender.health, 23, 'the independent minion stack ticks for 5');
});

test('poison is removed on source death, sale or transformation and retains other sources', () => {
  for (const departure of ['death', 'sell', 'transform']) {
    const s = position({ hand: ['c093'], playerBoard: [
      { id: 'c001', attack: 3, health: 2, keywords: ['poison', 'windfury'] },
      { id: 'c001', attack: 4, keywords: ['poison'] },
    ],
      aiBoard: [{ id: 'c001', attack: 8, health: 10 }] });
    const [source, survivor] = s.player.board, [defender] = s.ai.board;
    s.ai.heroPoisonEffects = [{ stacks: 2 }];
    hit(s, survivor.iid, 'h:ai');
    hit(s, source.iid, 'h:ai');
    if (departure === 'death') hit(s, source.iid, m(defender.iid));
    if (departure === 'sell') engine.apply(s, 'player', { type: 'sell', iid: source.iid });
    if (departure === 'transform') play(s, 0, m(source.iid));
    same(s.ai.heroPoisonEffects, [{ stacks: 2 }, { sourceIid: survivor.iid, stacks: 1 }], departure);
    same(defender.poisonEffects, [], departure);
    assert.equal(s.log.filter(event => event.t === 'poison' && event.hero === 'ai').at(-1).poisonStacks, 3);
    end(s);
    assert.equal(s.ai.hp, HP - 22, 'the remaining minion and source-less stacks still tick');
  }
});

test('a shield absorbs one poison tick and subsequent ticks can kill minions and the hero', () => {
  const s = position({ aiBoard: [{ id: 'c001', health: 5, shield: true, poisonEffects: [{ stacks: 1 }] }] });
  const [defender] = s.ai.board;
  end(s);
  assert.equal(defender.health, 5);
  assert.equal(defender.shield, false);
  same(defender.poisonEffects, [{ stacks: 1 }]);
  end(s, 'ai'); end(s);
  assert.equal(s.ai.board.length, 0);
  const poisonedEvents = s.log.filter(event => event.cause === 'poison');
  same(poisonedEvents.map(event => [event.t, event.poisonStacks]), [['shield', 1], ['damage', 1], ['death', null]]);

  const lethal = position({ aiHp: 3 });
  lethal.ai.heroPoisonEffects = [{ stacks: 2 }];
  end(lethal);
  assert.equal(lethal.ai.hp, 0);
  assert.equal(lethal.status, 'won'); assert.equal(lethal.endReason, 'hp');
  same(lethal.ai.heroPoisonEffects, []);
  same(lethal.log.slice(-2).map(event => [event.t, event.cause, event.amount]), [['damage', 'poison', 3], ['end', 'poison', null]]);
});

test('spells: targets required, chosenAny includes heroes, aoe hits stealth, level and spell power scale damage only', () => {
  const s = position({ hand: ['c004', 'c024', 'c012'], aiBoard: ['c015', 'c013'] });
  same(engine.legalMoves(s, 'player').targets[0], [m(s.ai.board[1].iid), 'h:player', 'h:ai'], 'stealth minion is not a choice');
  assert.throws(() => play(s, 0), /chọn một mục tiêu/);
  play(s, 0, 'h:ai'); assert.equal(s.ai.hp, HP - n('c004'));
  play(s, 0); assert.equal(s.ai.board[0].health, hp('c015') - n('c024'), 'stealth minion hit by aoe'); assert.equal(s.ai.board[1].health, hp('c013') - n('c024'));
  play(s, 0, m(s.ai.board[1].iid)); assert.equal(s.ai.board[1].frozen, true); assert.equal(s.ai.board[1].canSwitch, false);
  const none = position({ hand: ['c032'] });
  same(engine.legalMoves(none, 'player').playable, [], 'destroy with no enemy minion is unplayable');
  const lvl = position({ hand: ['c004', 'c005'], playerBoard: ['c067', 'c067'], playerHp: 100 });
  lvl.player.hand[0].level = 5; lvl.player.hand[1].level = 5;
  play(lvl, 0, 'h:ai'); assert.equal(lvl.ai.hp, HP - (n('c004') + rules.spellBonus(5, def('c004').rarity) + 2 * SCALE), 'a +5 spell adds 5 x its rarity bonus, two spell power minions add one SCALE each');
  play(lvl, 0); assert.equal(lvl.player.hp, 100 + n('c005') + rules.spellBonus(5, def('c005').rarity), 'heal scales with level but not with spell power');
});

test('battlecries, deathrattles, summons, tokens and board cap', () => {
  const s = position({ hand: ['c038', 'c040', 'c043'], playerBoard: ['c001', 'c001'], mana: 30 });
  play(s, 0);
  const buff = def('c038').effects[0];
  same(s.player.board.slice(0, 2).map(x => [x.attack, x.health]), [[atk('c001') + buff.attack, hp('c001') + buff.health], [atk('c001') + buff.attack, hp('c001') + buff.health]], 'others buffed');
  play(s, 0);
  assert.equal(s.player.board.length, 5); assert.equal(s.player.board[4].cardId, 't001');
  same(engine.legalMoves(s, 'player').playable, [], 'board full');
  const d = position({ playerBoard: ['c035'], aiBoard: ['c013'], playerDeck: ['c001'] });
  hit(d, d.player.board[0].iid, m(d.ai.board[0].iid));
  assert.equal(d.player.board.length, 0); assert.equal(d.player.hand.length, 1, 'deathrattle drew');
  const r = position({ hand: ['c058'] });
  assert.equal(def('c058').cost, 4, 'Bầy chuột costs 4 mana');
  play(r, 0); same(r.player.board.map(x => x.cardId), ['t003', 't003']);
  const e = position({ playerBoard: ['c069'], aiBoard: ['c013'] });
  hit(e, e.player.board[0].iid, m(e.ai.board[0].iid));
  assert.equal(e.ai.hp, HP - def('c069').onDeath[0].n, 'Than đỏ deathrattle hit the enemy hero');
  assert.equal(e.player.hp, HP, 'the ember died counterattacked without excess damage to its owner');
});

test('grant, silence, conditions and target filters', () => {
  const s = position({ hand: ['c001', 'c050'] });
  play(s, 0);
  const rat = s.player.board[0];
  play(s, 0, m(rat.iid));
  same(rat.keywords, ['charge']); assert.equal(rat.attacksLeft, 0);
  const q = position({ hand: ['c072'], aiBoard: [{ id: 'c085', shield: true }] });
  const guard = q.ai.board[0];
  play(q, 0, m(guard.iid));
  same(guard.keywords, []); assert.equal(guard.shield, false); assert.equal(guard.silenced, true);
  const z = position({ hand: ['c072'], aiBoard: ['c069'], playerBoard: ['c013'] });
  play(z, 0, m(z.ai.board[0].iid));
  hit(z, z.player.board[0].iid, m(z.ai.board[0].iid));
  assert.equal(z.player.hp, HP, 'silenced deathrattle did not fire');
  const c = position({ hand: ['c066', 'c059'], playerDeck: ['c001'] });
  play(c, 0, 'h:ai'); play(c, 0);
  assert.equal(c.player.hand[0].cardId, 'c001', 'Combo draws after a prior card');
  const g = position({ hand: ['c085', 'c085'], mana: 10 });
  play(g, 0); assert.equal(g.player.board[0].shield, true); play(g, 0); assert.equal(g.player.board[1].shield, true, 'each guardian receives its own shield');
  const f = position({ hand: ['c092', 'c082'], aiBoard: [{ id: 'c023', health: 50 }, 'c013', 'c001'] });
  same(engine.legalMoves(f, 'player').targets[0], [m(f.ai.board[0].iid)], 'only the damaged minion');
  same(engine.legalMoves(f, 'player').targets[1], f.ai.board.filter(minion => minion.health <= def('c082').targetFilter.maxHealth).map(minion => m(minion.iid)), 'only minions within the current-health threshold');
});

test('transform, swapStats, summonCopy, split damage, discard', () => {
  const t = position({ hand: ['c093', 'c110'], aiBoard: ['c013', { id: 'c023', position: 'defense' }], mana: 14 });
  play(t, 0, m(t.ai.board[0].iid));
  assert.equal(t.ai.board[0].cardId, 't005'); assert.equal(t.ai.board[0].position, 'attack', 'keeps its slot and position');
  const mistQueen = t.player.hand[0], original = t.ai.board[1];
  play(t, 0);
  assert(t.ai.board.every(x => x.cardId === 't005')); assert.equal(t.ai.board[1].position, 'defense');
  const transform = t.log.findLast(event => event.t === 'transform');
  same(transform.source, { side: 'player', cardId: 'c110', iid: mistQueen.iid, via: 'enter' });
  same(transform.target, { kind: 'minion', side: 'ai', cardId: 'c023', iid: original.iid });
  assert.equal(transform.cardId, 't005');
  const w = position({ hand: ['c074', 'c074'], aiBoard: [{ id: 'c021' }], playerBoard: ['c010'] });
  play(w, 0, m(w.ai.board[0].iid)); same([w.ai.board[0].attack, w.ai.board[0].health], [hp('c021'), atk('c021')]);
  play(w, 0, m(w.player.board[0].iid)); assert.equal(w.player.board.length, 0, '0-attack boat swapped to 0 health dies');
  const c = position({ hand: ['c075', 'c103'], playerBoard: [{ id: 'c013', attack: 70, health: 90, maxHealth: 90, keywords: [] }],
    aiBoard: [{ id: 'c033', shield: true }], mana: 9 });
  play(c, 0, m(c.player.board[0].iid));
  same([c.player.board[1].attack, c.player.board[1].health, c.player.board[1].keywords], [70, 90, []]);
  play(c, 0, m(c.ai.board[0].iid));
  assert.equal(c.player.board[3].cardId, 'c033'); assert.equal(c.player.board[3].shield, true);
  const r = position({ hand: ['c068'], aiBoard: ['c001', 'c001'] });
  play(r, 0);
  const dealt = (HP - r.ai.hp) + r.ai.board.reduce((sum, x) => sum + (hp('c001') - x.health), 0) + (2 - r.ai.board.length) * hp('c001');
  assert.equal(dealt, n('c068'), 'split damage landed on enemies only'); assert.equal(r.player.hp, HP);
  const d = position({ hand: ['c054'], aiHand: ['c001', 'c002', 'c003'] });
  play(d, 0); assert.equal(d.ai.hand.length, 2);
});

test('end-of-turn triggers run before the turn passes and stop when the match ends', () => {
  const s = position({ playerBoard: ['c083'], aiHp: def('c083').onTurnEnd[0].n });
  end(s);
  assert.equal(s.status, 'won', 'Tay ném dao finished the enemy at end of turn');
  const q = position({ playerBoard: ['c095', 'c094', 'c071'], aiBoard: ['c013'] });
  end(q);
  assert(q.player.board.some(x => x.cardId === 't002'), 'captain summoned a sailor');
  assert.equal(q.ai.board[0].frozen, true); assert.equal(q.player.board[2].attack, atk('c071') + def('c071').onTurnEnd[0].attack, 'forge grew');
  assert.equal(q.whoseTurn, 'ai');
});

test('traps: set face-down (cost, max 2), hidden from the enemy, fire once during the enemy turn, cancel attacks', () => {
  const s = position({ hand: ['c111', 'c111', 'c112'], mana: 8 });
  play(s, 0); play(s, 0);
  assert.equal(s.player.traps.length, 2); assert.equal(s.player.mana, 6);
  same(engine.legalMoves(s, 'player').playable, [], 'third trap exceeds the limit');
  assert.throws(() => play(s, 0), /tối đa 2/);
  const v = matchView(s);
  assert.equal(v.player.traps.length, 2); assert.equal(v.ai.trapCount, 0);
  // Enemy attack trap: the pit damages the attacker; the attacker dies and the attack is cancelled.
  assert(hp('c008') <= n('c111'), 'the attacking cat dies to the pit');
  const pit = position({ playerTraps: ['c111'], aiBoard: ['c008'], playerBoard: ['c010'] });
  pit.whoseTurn = 'ai';
  engine.apply(pit, 'ai', { type: 'attack', attackerIid: pit.ai.board[0].iid, targetId: m(pit.player.board[0].iid) });
  assert.equal(pit.ai.board.length, 0, 'the cat died to the trap'); assert.equal(pit.player.board[0].health, hp('c010'), 'the attack never landed');
  assert.equal(pit.player.traps.length, 0, 'a trap fires once'); assert(pit.log.some(e => e.t === 'trap' && e.cardId === 'c111')); assert(pit.log.some(e => e.t === 'cancel'));
  assert.equal(pit.player.stats.trapsFired, 1);
  // Freeze trap on summon, filtered destroy trap, spell trap and revenge trap.
  const net = position({ playerTraps: ['c112', 'c116'], aiHand: ['c001', 'c045'] });
  net.whoseTurn = 'ai'; net.ai.mana = 10;
  engine.apply(net, 'ai', { type: 'play', handIndex: 0 });
  assert.equal(net.ai.board[0].frozen, true, 'the net froze the rat'); assert.equal(net.player.traps.length, 1, `the pitfall waits for a ${def('c116').targetFilter.minAttack}+ attack monster`);
  engine.apply(net, 'ai', { type: 'play', handIndex: 0 });
  assert.equal(net.ai.board.length, 1, 'the dragon fell into the pit'); assert.equal(net.player.traps.length, 0);
  const bell = position({ playerTraps: ['c113'], aiHand: ['c004'], playerDeck: ['c001'] });
  bell.whoseTurn = 'ai'; bell.ai.mana = 5;
  engine.apply(bell, 'ai', { type: 'play', handIndex: 0, targetId: 'h:player' });
  assert.equal(bell.player.hand.length, 1, 'the alarm drew a card when the enemy cast a spell'); assert.equal(bell.player.hp, HP - n('c004'));
  const ghost = position({ playerTraps: ['c121'], playerBoard: ['c001'], aiBoard: ['c013'] });
  ghost.whoseTurn = 'ai';
  engine.apply(ghost, 'ai', { type: 'attack', attackerIid: ghost.ai.board[0].iid, targetId: m(ghost.player.board[0].iid) });
  assert(ghost.player.board.some(x => x.cardId === 't006'), 'revenge summoned a ghost after the rat died on the enemy turn');
  // Your own trap never fires on your own actions, and the AI never learns which trap you set.
  const own = position({ playerTraps: ['c113'], hand: ['c004'], playerDeck: ['c001'] });
  play(own, 0, 'h:ai'); assert.equal(own.player.hand.length, 0); assert.equal(own.player.traps.length, 1);
  const hidden = position({ aiHand: ['c111'] }); hidden.whoseTurn = 'ai'; hidden.ai.mana = 3;
  engine.apply(hidden, 'ai', { type: 'play', handIndex: 0 });
  const setEvent = hidden.log.find(e => e.t === 'set');
  assert.equal(setEvent.cardId, undefined, 'the set event hides the AI trap identity'); assert.equal(matchView(hidden).ai.trapCount, 1);
  // Legendary trap: everything attacking turns into toads (the attacker included) and the attack is cancelled.
  const toads = position({ playerTraps: ['c122'], aiBoard: ['c045', 'c013'], playerBoard: ['c010'] });
  toads.whoseTurn = 'ai';
  engine.apply(toads, 'ai', { type: 'attack', attackerIid: toads.ai.board[0].iid, targetId: m(toads.player.board[0].iid) });
  assert(toads.ai.board.every(x => x.cardId === 't005')); assert.equal(toads.player.board[0].health, hp('c010'));
});

test('turn flow: mana growth, frozen thaw, unlimited hand, fatigue, turn limit, win/loss/draw/concede', () => {
  const s = position({ playerBoard: [{ id: 'c013', frozen: true, attacksLeft: 0, canSwitch: false }], mana: 3 });
  s.player.mana = 3; s.ai.mana = 3; s.ai.deck = []; s.ai.hand = [];
  end(s);
  assert.equal(s.player.board[0].frozen, false); assert.equal(s.whoseTurn, 'ai'); assert.equal(s.ai.mana, 6);
  assert.equal(s.ai.fatigue, 1); assert.equal(s.ai.hp, HP - 1 * SCALE, 'fatigue is scaled too');
  end(s, 'ai');
  assert.equal(s.player.board[0].attacksLeft, 1); assert.equal(s.player.board[0].canSwitch, true);
  const t = position({ aiHp: 50, playerHp: 90 }); t.player.turns = 30; t.ai.turns = 29;
  end(t); end(t, 'ai'); assert.equal(t.status, 'won'); assert.equal(t.endReason, 'turnLimit');
  const w = position({ playerBoard: ['c013'], aiHp: atk('c013') }); // exactly lethal
  hit(w, w.player.board[0].iid, 'h:ai'); assert.equal(w.status, 'won');
  assert.throws(() => end(w), /đã kết thúc/);
  const c = position({}); engine.apply(c, 'player', { type: 'concede' }); assert.equal(c.status, 'conceded');
  const l = position({ hand: ['c044'], aiBoard: ['c001'], playerHp: n('c044', 1) }); // the curse's self damage is exactly lethal
  play(l, 0, m(l.ai.board[0].iid)); assert.equal(l.status, 'lost', 'self damage can lose the game');
});

test('drawing with a full legacy-sized hand keeps the card', () => {
  const s = position({ aiHand: ['c001', 'c002', 'c003', 'c004', 'c005', 'c006', 'c007'] });
  s.ai.deck = [{ iid: s.nextIid++, cardId: 'c008', level: 0 }];
  s.whoseTurn = 'player';
  end(s, 'player');
  assert.equal(s.ai.hand.length, 8);
  assert.equal(s.ai.hand.at(-1).cardId, 'c008');
  assert.equal(s.log.some(event => event.t === 'burn'), false);
});

test('view hides the AI hand, deck order and trap identities', () => {
  const s = match(3);
  s.ai.traps.push({ iid: 999, cardId: 'c122', level: 0, setTurn: 1 });
  const v = matchView(s);
  assert.equal(v.ai.hand, undefined); assert.equal(typeof v.ai.handCount, 'number');
  assert.equal(v.player.deck, undefined); assert.equal(v.ai.deck, undefined); assert.equal(v.ai.traps, undefined); assert.equal(v.ai.trapCount, 1);
  assert.equal(JSON.stringify(v).includes('c122'), false, 'the legendary trap id never leaves the server');
  same(Object.keys(v.legal), ['playable', 'targets', 'attackers', 'positions', 'slots', 'sellable']);
});

test('pvp perspective exposes only the caller hand and remaps hero targets', () => {
  const s = match(31);
  s.player.hand = [{ iid: 900, cardId: 'c001', level: 0 }];
  s.ai.hand = [{ iid: 901, cardId: 'c002', level: 0 }];
  const a = matchViewForSide(s, 'player');
  const b = matchViewForSide(s, 'ai');
  assert.deepEqual(a.player.hand.map(card => card.iid), [900]);
  assert.deepEqual(b.player.hand.map(card => card.iid), [901]);
  assert.equal(a.ai.handCount, 1);
  assert.equal(b.ai.handCount, 1);
  assert.equal(a.ai.hand, undefined);
  assert.equal(b.ai.hand, undefined);
  assert.equal(a.legal.targets[0], undefined);
});

function randomLegal(state, r) {
  const legal = engine.legalMoves(state, 'player');
  const options = [];
  for (const index of legal.playable) {
    const targets = legal.targets[index];
    const position = rng.nextInt(r, 3) === 0 ? 'defense' : 'attack';
    if (targets) options.push({ type: 'play', handIndex: index, targetId: targets[rng.nextInt(r, targets.length)], position });
    else options.push({ type: 'play', handIndex: index, position });
  }
  for (const [iid, targets] of Object.entries(legal.attackers)) options.push({ type: 'attack', attackerIid: Number(iid), targetId: targets[rng.nextInt(r, targets.length)] });
  for (const iid of legal.positions) if (rng.nextInt(r, 4) === 0) options.push({ type: 'position', iid });
  if (!options.length || rng.nextInt(r, 8) === 0) return { type: 'endTurn' };
  return options[rng.nextInt(r, options.length)];
}
function invariants(s) {
  const iids = new Set([...s.player.board, ...s.ai.board].map(minion => minion.iid));
  const checkPoison = effects => effects.forEach(effect => {
    assert(Number.isSafeInteger(effect.stacks) && effect.stacks > 0, 'poison stacks are positive integers');
    assert(effect.sourceIid === undefined || iids.has(effect.sourceIid), 'poison source is still on the board');
  });
  for (const side of ['player', 'ai']) {
    const x = s[side];
    const baseSlots = new Set(x.formation.slots.map(slot => slot.id));
    assert(x.board.filter(minion => baseSlots.has(minion.slotId)).length <= rules.RULES.boardMax, 'base board bounds');
    assert(new Set(x.board.map(minion => minion.slotId)).size === x.board.length, 'every creature occupies a unique slot');
    assert(x.traps.length <= rules.RULES.trapMax, 'trap bounds');
    assert(Number.isSafeInteger(x.mana) && x.mana >= 0, 'unbounded mana');
    assert(x.hp >= 0, 'hero health is nonnegative');
    checkPoison(x.heroPoisonEffects);
    for (const mm of x.board) {
      assert(mm.health > 0, 'dead minion on board'); assert(mm.attack >= 0); assert(['attack', 'defense'].includes(mm.position));
      checkPoison(mm.poisonEffects);
    }
  }
  assert(s.turn <= 61, 'turn bound');
}

test('fuzz: 1500 seeded matches with every card in the pool, random player vs AI', () => {
  const started = Date.now();
  const results = { won: 0, lost: 0, draw: 0 };
  let trapsFired = 0;
  const pool = cards.COLLECTIBLE_CARDS.map(c => c.id);
  const aiDecks = rules.DIFFICULTIES.flatMap(d => decks.AI_DECKS[d].decks.map(x => ({ difficulty: d, level: decks.AI_DECKS[d].level, cards: x.cards })));
  for (let seed = 1; seed <= 1500; seed++) {
    const r = { rng: seed * 7919 };
    const ai = aiDecks[seed % aiDecks.length];
    const ids = Array.from({ length: 20 }, () => pool[rng.nextInt(r, pool.length)]);
    const s = match(seed, deck(ids, seed % 6), deck(ai.cards, ai.level), ai.difficulty);
    if (s.whoseTurn === 'ai') runAiTurn(s);
    let guard = 0;
    while (s.status === 'active' && guard++ < 2000) {
      engine.apply(s, 'player', randomLegal(s, r));
      invariants(s);
      if (s.status === 'active' && s.whoseTurn === 'ai') { runAiTurn(s); invariants(s); assert(s.status !== 'active' || s.whoseTurn === 'player', 'ai always hands the turn back'); }
    }
    assert.notEqual(s.status, 'active', `seed ${seed} did not finish`);
    results[s.status] = (results[s.status] ?? 0) + 1;
    trapsFired += s.player.stats.trapsFired + s.ai.stats.trapsFired;
  }
  assert(results.lost > results.won, `AI should beat a random player most of the time: ${JSON.stringify(results)}`);
  assert(trapsFired > 100, `traps fire in practice: ${trapsFired}`);
  assert(Date.now() - started < 40_000, 'fuzz stays fast');
});

test('ai vs ai: every deck finishes against every other deck', () => {
  const all = rules.DIFFICULTIES.flatMap(d => decks.AI_DECKS[d].decks.map(x => ({ ...x, difficulty: d, level: decks.AI_DECKS[d].level })));
  const wins = Object.fromEntries(all.map(d => [d.name, 0]));
  let seed = 100;
  for (const a of all) for (const b of all) {
    if (a === b) continue;
    for (let round = 0; round < 3; round++) {
      const s = match(seed++, deck(a.cards, a.level), deck(b.cards, b.level), 'hard');
      let guard = 0;
      while (s.status === 'active' && guard++ < 400) {
        if (s.whoseTurn === 'ai') runAiTurn(s);
        else {
          [s.player, s.ai] = [s.ai, s.player]; s.whoseTurn = 'ai';
          runAiTurn(s);
          [s.player, s.ai] = [s.ai, s.player]; s.whoseTurn = s.whoseTurn === 'player' ? 'ai' : 'player';
          if (s.status === 'won') s.status = 'lost'; else if (s.status === 'lost') s.status = 'won';
        }
      }
      assert.notEqual(s.status, 'active', `${a.name} vs ${b.name} did not finish`);
      if (s.status === 'won') wins[a.name]++; else if (s.status === 'lost') wins[b.name]++;
    }
  }
  assert(Object.values(wins).some(value => value > 0), `AI decks produce wins: ${JSON.stringify(wins)}`);
});

test('AI can use rush for lethal through a wall and charge to remove a backline poison source', () => {
  const rush = position({ aiHand: ['c003'], playerHp: atk('c003'), playerBoard: [{ id: 'c018', position: 'defense', slotId: 'front-1' }] });
  rush.whoseTurn = 'ai'; rush.ai.mana = def('c003').cost;
  runAiTurn(rush);
  assert.equal(rush.winner, 'ai');
  assert.equal(rush.player.board.length, 1);
  const leap = position({
    aiBoard: ['c036'],
    playerBoard: [
      { id: 'c018', position: 'defense', slotId: 'front-1', health: 90 },
      { id: 'c001', position: 'attack', slotId: 'back-1', attack: 20, health: 12 },
      { id: 'c028', position: 'attack', slotId: 'back-2', attack: 20, health: 12 },
    ],
  });
  leap.whoseTurn = 'ai'; leap.ai.mana = 0;
  const poisoner = leap.player.board[2].iid;
  leap.ai.heroPoisonEffects = [{ sourceIid: poisoner, stacks: 3 }];
  runAiTurn(leap);
  assert(!leap.player.board.some(m => m.iid === poisoner));
  assert.equal(leap.ai.heroPoisonEffects.length, 0);
  assert.equal(leap.player.hp, HP);
});

test('ai: lethal through an empty board, favorable trades, no suicide into walls, defense for fragile bodies, traps get set', () => {
  const s = position({ aiBoard: ['c013'], playerHp: atk('c013') }); // exactly lethal
  s.whoseTurn = 'ai'; s.ai.mana = 0; runAiTurn(s);
  assert.equal(s.status, 'lost', 'normal AI attacked the open hero for lethal');
  const t = position({ aiBoard: ['c013'], playerBoard: ['c008'] });
  t.player.board[0].slotId = 'front-1'; t.player.board[0].position = 'defense'; t.whoseTurn = 'ai'; t.ai.mana = 0; runAiTurn(t);
  assert.equal(t.player.board.length, 0, 'killed the glass-cannon cat'); assert.equal(t.player.hp, HP, 'no overflow through frontline defense');
  const wall = position({ aiBoard: ['c001'], playerBoard: [{ id: 'c018', position: 'defense' }] });
  wall.whoseTurn = 'ai'; wall.ai.mana = 0; runAiTurn(wall);
  assert.equal(wall.player.board[0].health, hp('c018'), 'the AI did not throw its rat into a wall with more health than its attack');
  const summon = position({ aiHand: ['c001'], playerBoard: ['c045'] });
  summon.whoseTurn = 'ai'; summon.ai.mana = 1; runAiTurn(summon);
  assert.equal(summon.ai.board[0].position, 'defense', 'a rat facing a dragon hides in defense');
  const trap = position({ aiHand: ['c111'], aiBoard: ['c013'] });
  trap.whoseTurn = 'ai'; trap.ai.mana = 3; runAiTurn(trap);
  assert.equal(trap.ai.traps.length, 1, 'the AI sets a trap with spare mana');
  const easy = position({ aiBoard: ['c013'], playerBoard: ['c008'] });
  easy.whoseTurn = 'ai'; easy.ai.mana = 0; easy.difficulty = 'easy'; runAiTurn(easy);
  assert.equal(easy.player.board.length, 1, 'backline does not block direct attacks');
  assert.equal(easy.player.hp, HP - atk('c013'));
});
