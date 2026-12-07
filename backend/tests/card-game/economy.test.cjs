'use strict';
// Packs, pity, upgrade odds, deck validation, daily quests and match rewards. Pure functions with an injected rng.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomInt } = require('node:crypto');
const { loader, sequenceRng } = require('./harness.cjs');

const plain = (v) => JSON.parse(JSON.stringify(v));
const same = (a, b, msg) => assert.deepEqual(plain(a), plain(b), msg);
const load = loader();
const cards = load('config/cardGame/cards.ts');
const cfg = load('config/cardGame/economy.ts');
const rules = load('config/cardGame/rules.ts');
const decks = load('config/cardGame/decks.ts');
const packs = load('config/cardGame/packs.ts');
const eco = load('services/cardGame/economy.ts');
const time = load('services/cardGame/time.ts');
const crypto = { int: n => (n <= 1 ? 0 : randomInt(n)) };

test('catalog prints the effective token stats on the cards that summon or transform it', () => {
  const updated = eco.catalog({ version: 3, overrides: { t002: { attack: 7, health: 19 }, t005: { health: 2 } } });
  const find = id => updated.cards.find(c => c.id === id);
  assert.match(find('c095').text, /Thủy thủ 7\/19/);
  assert.match(find('c093').text, /Cóc 10\/2/);
  assert.equal(find('t002').attack, 7);
  assert.equal(cards.cardDef('t002').attack, 12);
  assert.match(cards.cardDef('c095').text, /Thủy thủ 12\/12/);
});

function player(extra = {}) {
  return { _id: 'u', revision: 0, ruleVersion: 1, onboardedAt: '2026-01-01T00:00:00.000Z', ember: 10_000, collection: {}, packs: {}, decks: [], activeDeckId: null, packsSinceLegendary: 0,
    stats: { wins: 0, losses: 0, draws: 0, conceded: 0, packsOpened: 0, packsBought: 0, upgradesOk: 0, upgradesFail: 0, firstWin: { easy: false, normal: false, hard: false } },
    daily: { dayKey: '2026-01-01', loginClaimed: false, quests: [] }, match: null, receipts: [], ...extra };
}

/** Collection entry from [level, copies] pairs, e.g. at([0, 60]) = sixty +0 copies. */
const at = (...pairs) => { const byLevel = Array.from({ length: rules.RULES.maxLevel + 1 }, () => 0); for (const [level, n] of pairs) byLevel[level] += n; return { byLevel }; };
const byLevel = (p, id) => [...eco.entryOf(p, id).byLevel];
const copies = (p, id) => eco.copiesOf(eco.entryOf(p, id));
const best = (p, id) => { const b = eco.entryOf(p, id).byLevel; for (let l = b.length - 1; l >= 0; l--) if (b[l]) return l; return 0; };
test('pack slots follow the owner table: slot 4 = 86.5/13/0.5, slot 5 = 59.5/40/0.5, slots 1-3 common/rare; pity bounds droughts', () => {
  const p = player({ ember: 0 });
  eco.buyPacks(p, 'core', 1, true);
  assert.deepEqual(plain(p.packs), { core: 1 });
  const slotCounts = Array.from({ length: 5 }, () => ({ common: 0, rare: 0, epic: 0, legendary: 0 }));
  let maxDrought = 0, drought = 0;
  const N = 40_000;
  p.packs.core = N;
  for (let i = 0; i < N; i++) {
    const result = eco.openPack(p, 'core', crypto);
    assert.equal(result.cards.length, 5);
    result.cards.forEach((c, slot) => { slotCounts[slot][c.rarity]++; assert.equal(cards.cardDef(c.cardId).rarity, c.rarity); assert(!cards.cardDef(c.cardId).token); });
    if (result.cards.some(c => c.rarity === 'legendary')) drought = 0; else { drought++; maxDrought = Math.max(maxDrought, drought); }
  }
  assert.equal(p.packs.core, undefined, 'every pack consumed');
  assert.equal(p.stats.packsOpened, N);
  const pct = (slot, r) => (slotCounts[slot][r] / N) * 100;
  for (const slot of [0, 1, 2]) { assert(Math.abs(pct(slot, 'common') - 76) < 1, `slot ${slot + 1} common ${pct(slot, 'common')}`); assert.equal(slotCounts[slot].epic + slotCounts[slot].legendary, 0, 'early slots never roll epic/legendary'); }
  assert(Math.abs(pct(3, 'epic') - 13) < 0.6, `slot 4 epic ${pct(3, 'epic')}`);
  assert(Math.abs(pct(3, 'legendary') - 0.5) < 0.2, `slot 4 legendary ${pct(3, 'legendary')}`);
  assert.equal(slotCounts[3].rare, 0);
  // Slot 5 rolls legendary 0.5% naturally, and ~37% of 100-pack cycles end at the pity, which forces it:
  // the steady state is ~0.6% forced + 0.5% natural ≈ 1.1% of slot 5s, taken proportionally from the other rarities.
  assert(Math.abs(pct(4, 'epic') - 40) < 1.2, `slot 5 epic ${pct(4, 'epic')}`);
  assert(pct(4, 'legendary') > 0.85 && pct(4, 'legendary') < 1.35, `slot 5 legendary ${pct(4, 'legendary')}`);
  assert(maxDrought < packs.PACK_BY_ID.get('core').legendaryPity, `pity: longest drought ${maxDrought}`);
  const owned = Object.values(p.collection).reduce((sum, e) => sum + eco.copiesOf(e), 0);
  assert.equal(owned, N * 5, 'every card lands in the collection');
});

test('packs: buying stores unopened packs, theme packs only roll their faction, forced legendary at pity, duplicates, errors', () => {
  const p = player({ ember: 2200 + 230 });
  const bundle = eco.buyPacks(p, 'alley', 10);
  assert.deepEqual(plain(bundle), { packId: 'alley', count: 10, emberSpent: 2200, owned: 10 });
  eco.buyPacks(p, 'alley', 1);
  assert.equal(p.ember, 0); assert.equal(p.packs.alley, 11); assert.equal(p.stats.packsBought, 11);
  assert.throws(() => eco.buyPacks(p, 'alley', 1), e => e.code === 'CARD_INSUFFICIENT_EMBER');
  assert.throws(() => eco.buyPacks(p, 'nope', 1), e => e.code === 'NOT_FOUND');
  assert.throws(() => eco.buyPacks(player(), 'core', 3), e => e.code === 'BAD_REQUEST');
  assert.equal(Object.values(p.collection).length, 0, 'buying rolls nothing');
  for (let i = 0; i < 11; i++) for (const c of eco.openPack(p, 'alley', crypto).cards) assert.equal(cards.cardDef(c.cardId).theme, 'alley', 'theme pack pool');
  assert.throws(() => eco.openPack(p, 'alley', crypto), e => e.code === 'CARD_NO_PACK');
  assert.throws(() => eco.openPack(p, 'core', crypto), e => e.code === 'CARD_NO_PACK');
  const pity = player({ packsSinceLegendary: 99, packs: { core: 1 } });
  const forced = eco.openPack(pity, 'core', sequenceRng([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  assert.equal(forced.cards[4].rarity, 'legendary'); assert.equal(pity.packsSinceLegendary, 0); assert.equal(forced.remaining, 0);
  const q = player({ packs: { core: 2 } });
  const first = eco.openPack(q, 'core', sequenceRng([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])).cards;
  const second = eco.openPack(q, 'core', sequenceRng([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])).cards;
  assert.equal(first[0].wasDuplicate, false); assert.equal(second[0].cardId, first[0].cardId); assert.equal(second[0].wasDuplicate, true); assert(second[0].copies >= 2);
  for (const pack of packs.PACKS) {
    const pool = eco.packPool(pack);
    assert(pack.id === 'shape' ? pool.length === 7 : pool.length >= 18, `${pack.id} pool`);
  }
  assert.equal(eco.packPool(packs.PACK_BY_ID.get('core')).length, cards.COLLECTIBLE_CARDS.filter(card => card.set === cards.SET_VERSION).length);
});
test('random pack spins award unopened packs and charge 300 Ember after the daily free spin', () => {
  const p = player({ ember: 0 });
  const packId = 'shape';
  const packIndex = packs.PACKS.findIndex(pack => pack.id === packId);
  assert(packIndex >= 0);
  const free = eco.spinRandomPack(p, sequenceRng([999, packIndex]));
  assert.deepEqual(plain(free), { packId, count: 1, emberSpent: 0, owned: 1 });
  assert.equal(p.daily.freeSpinUsed, true);
  assert.equal(p.ember, 0, 'a legacy day without the flag grants a free spin at zero balance');
  p.ember = 299;
  assert.throws(() => eco.spinRandomPack(p, sequenceRng([0])), e => e.code === 'CARD_INSUFFICIENT_EMBER');
  assert.equal(p.ember, 299);
  assert.equal(p.packs[packId], 1);
  p.ember = 300;
  const paid = eco.spinRandomPack(p, sequenceRng([999, packIndex]));
  assert.deepEqual(plain(paid), { packId, count: 1, emberSpent: 300, owned: 2 });
  assert.equal(p.ember, 0);
  assert.deepEqual(plain(p.packs), { [packId]: 2 });
  assert.equal(p.stats.packsBought, 2);
});
test('shape pack is isolated to seven expansion cards and golden pool spans both sets', () => {
  const shape = packs.PACK_BY_ID.get('shape');
  const expansionIds = ['c123', 'c124', 'c125', 'c126', 'c127', 'c128', 'c129'];
  const shapeByTheme = { harbor: [], alley: [], lantern: ['c124', 'c125', 'c127'], ember: ['c123'], mist: ['c126', 'c128', 'c129'] };
  same(eco.packPool(shape).map(card => card.id), expansionIds);
  for (const pack of packs.PACKS.filter(pack => pack.id !== 'shape')) {
    const pool = eco.packPool(pack);
    if (pack.theme) {
      same(pool.filter(card => card.set === cards.SHAPE_PACK_SET_VERSION).map(card => card.id), shapeByTheme[pack.theme], `${pack.id} includes only its matching shape-v1 cards`);
      assert(pool.every(card => card.set === cards.SET_VERSION || (card.set === cards.SHAPE_PACK_SET_VERSION && card.theme === pack.theme)), `${pack.id} keeps faction shape cards only`);
    } else assert(pool.every(card => card.set === cards.SET_VERSION), `${pack.id} stays core-only`);
  }
  const p = player({ ember: 3350, packs: { shape: 0 } });
  assert.equal(eco.buyPacks(p, 'shape', 1).emberSpent, 350);
  assert.equal(eco.buyPacks(p, 'shape', 10).emberSpent, 3000);
  assert.equal(p.ember, 0);
  const opened = eco.openPack(p, 'shape', sequenceRng([0]), 10);
  assert.equal(opened.cards.length, 50);
  assert(opened.cards.every(card => expansionIds.includes(card.cardId)));
  assert.equal(opened.remaining, 1);
  const legendaries = eco.packPool(packs.GOLDEN_PACK).filter(card => card.rarity === 'legendary');
  assert(legendaries.some(card => card.set === cards.SET_VERSION));
  assert(legendaries.some(card => card.id === 'c129'));
});

test('golden pack is a five-card reward with three guaranteed legendaries', () => {
  const p = player({ ember: packs.RANDOM_PACK_PRICE });
  const result = eco.spinRandomPack(p, sequenceRng([39]));
  assert.equal(result.packId, packs.GOLDEN_PACK_ID);
  assert.deepEqual(plain(p.packs), { [packs.GOLDEN_PACK_ID]: 1 });
  const opened = eco.openPack(p, packs.GOLDEN_PACK_ID, sequenceRng([0, 0]));
  assert.equal(opened.cards.length, 5);
  assert(opened.cards.slice(0, 2).every(card => card.rarity === 'epic'));
  assert(opened.cards.slice(2).every(card => card.rarity === 'legendary'));
  assert.equal(opened.remaining, 0);
  assert.throws(() => eco.buyPacks(player({ ember: 10_000 }), packs.GOLDEN_PACK_ID, 1), e => e.code === 'CARD_RANDOM_ONLY_PACK');
  p.packs[packs.GOLDEN_PACK_ID] = 3;
  const batch = eco.openPack(p, packs.GOLDEN_PACK_ID, sequenceRng([0, 0]), 2);
  assert.equal(batch.count, 2);
  assert.equal(batch.cards.length, 10);
  assert(batch.cards.every((card, index) => index % 5 < 2 ? card.rarity === 'epic' : card.rarity === 'legendary'));
  assert.equal(batch.remaining, 1);
  assert.equal(p.packs[packs.GOLDEN_PACK_ID], 1);
  const boundary = player({ ember: packs.RANDOM_PACK_PRICE });
  const regular = eco.spinRandomPack(boundary, sequenceRng([40, 0]));
  assert.notEqual(regular.packId, packs.GOLDEN_PACK_ID, 'roll 40 is outside the 4% reward');
});
test('upgrade table: 10 FIFA-style steps, every step can miss, a miss can drop to any lower level, +1 misses fall to base, odds stay server-side', () => {
  const expected = [[1, 95], [2, 85], [3, 70], [4, 55], [5, 45], [6, 35], [7, 25], [8, 15], [9, 10], [10, 5]];
  assert.equal(cfg.UPGRADE_STEPS.length, rules.RULES.maxLevel);
  cfg.UPGRADE_STEPS.forEach((step, i) => {
    assert.equal(step.to, expected[i][0]); assert.equal(step.chance, expected[i][1]); assert.equal(step.ember, 0);
    assert.equal(step.drop.length, step.to, 'one weight per landing level 0 … current');
    assert(cfg.dropWeightTotal(step) > 0);
    for (const rarity of ['common', 'rare', 'epic', 'legendary']) assert.equal(step.copies[rarity], 1, 'every rarity feeds exactly one identical card');
    if (step.to >= 3) { assert(step.drop[0] > 0, 'can fall to base'); assert(step.drop[step.to - 1] > 0, 'can stay'); assert.equal(Math.max(...step.drop.slice(0, -1)), step.drop[step.to - 2], 'one step down is the most common drop'); assert(step.drop[step.to - 2] + step.drop[step.to - 1] >= cfg.dropWeightTotal(step) * 0.6, 'stay or one step down covers most misses'); }
  });
  assert.deepEqual([...cfg.UPGRADE_STEPS[1].drop], [100, 0], 'missing at +1 always drops to base');
  // public shape hides the odds
  const pub = cfg.publicUpgradeStep(cfg.UPGRADE_STEPS[2]);
  assert.deepEqual(Object.keys(pub).sort(), ['canStay', 'copies', 'ember', 'failFloor', 'to']);
  assert.equal(pub.failFloor, 0); assert.equal(pub.canStay, true);
  assert.equal(cfg.publicUpgradeStep(cfg.UPGRADE_STEPS[1]).canStay, false);
  assert.equal(cfg.publicUpgradeStep(cfg.UPGRADE_STEPS[0]).failFloor, 0);
  // failLanding walks the weights: +4 -> +5 weights [5,8,15,32,40]
  const s5 = cfg.UPGRADE_STEPS[4];
  assert.equal(cfg.failLanding(s5, 0), 0); assert.equal(cfg.failLanding(s5, 4), 0); assert.equal(cfg.failLanding(s5, 5), 1); assert.equal(cfg.failLanding(s5, 27), 2); assert.equal(cfg.failLanding(s5, 28), 3); assert.equal(cfg.failLanding(s5, 59), 3); assert.equal(cfg.failLanding(s5, 60), 4); assert.equal(cfg.failLanding(s5, 99), 4);

  // Merging ("ghép thẻ"): one main copy at some level + one +0 copy of the same card. Only the main copy moves.
  const p = player({ ember: 0, collection: { c001: at([0, 60]), c046: at([0, 3]) } });
  let q = eco.upgradeQuote(p, 'c001');
  assert.equal(q.chance, undefined); assert.equal(q.level, 0); assert.equal(q.nextLevel, 1); assert.equal(q.copiesNeeded, 1); assert.equal(q.emberNeeded, 0);
  assert.equal(q.materials, 59); assert.equal(q.failFloor, 0); assert.equal(q.canStay, true); assert.equal(q.canAfford, true);
  // +0 -> +1 misses on 95..99: the material is gone, the main copy stays at base
  let r = eco.upgradeCard(p, 'c001', 0, sequenceRng([95, 0]));
  assert.equal(r.success, false); assert.equal(r.level, 0); assert.equal(r.dropped, 0); assert.equal(copies(p, 'c001'), 59); same(r.byLevel.slice(0, 2), [59, 0]);
  r = eco.upgradeCard(p, 'c001', 0, sequenceRng([94]));
  assert.equal(r.success, true); assert.equal(r.level, 1); assert.equal(r.chance, 95); assert.equal(r.roll, 94); assert.equal(r.dropRoll, null);
  same(byLevel(p, 'c001').slice(0, 2), [57, 1], 'one copy is +1, the other 57 stay +0');
  assert.equal(eco.upgradeQuote(p, 'c001').level, 1, 'by default the bench picks the best copy that can merge');
  // +1 -> +2: a miss (roll 85) always falls back to base
  q = eco.upgradeQuote(p, 'c001', 1); assert.equal(q.failFloor, 0); assert.equal(q.canStay, false);
  r = eco.upgradeCard(p, 'c001', 1, sequenceRng([85, 50]));
  assert.equal(r.success, false); assert.equal(r.fromLevel, 1); assert.equal(r.level, 0); assert.equal(r.dropped, 1); same(byLevel(p, 'c001').slice(0, 2), [57, 0]);
  // climb one copy to +4 with lucky rolls, then miss three ways: stay, one step down, straight to base
  for (const from of [0, 1, 2, 3]) eco.upgradeCard(p, 'c001', from, sequenceRng([0]));
  assert.equal(best(p, 'c001'), 4); assert.equal(copies(p, 'c001'), 53);
  r = eco.upgradeCard(p, 'c001', 4, sequenceRng([99, 99])); assert.equal(r.success, false); assert.equal(r.level, 4); assert.equal(r.dropped, 0, 'weight 40 at the end = stays');
  r = eco.upgradeCard(p, 'c001', 4, sequenceRng([99, 40])); assert.equal(r.level, 3); assert.equal(r.dropped, 1);
  r = eco.upgradeCard(p, 'c001', 3, sequenceRng([99, 0])); assert.equal(r.level, 0); assert.equal(r.dropped, 3, 'from +3 straight to base');
  assert.equal(p.stats.upgradesFail, 5); assert.equal(p.stats.upgradesOk, 5);
  assert.equal(copies(p, 'c001'), 50, 'every attempt burns exactly one +0 copy');
  // a legendary with three copies: +0 eats +0, then +1 eats the last +0, then nothing is left to merge
  q = eco.upgradeQuote(p, 'c046'); assert.equal(q.copiesNeeded, 1); assert.equal(q.materials, 2); assert.equal(q.canAfford, true);
  eco.upgradeCard(p, 'c046', 0, sequenceRng([0])); eco.upgradeCard(p, 'c046', 1, sequenceRng([0]));
  same(byLevel(p, 'c046').slice(0, 3), [0, 0, 1]); assert.equal(copies(p, 'c046'), 1);
  q = eco.upgradeQuote(p, 'c046'); assert.equal(q.level, 2); assert.equal(q.materials, 0); assert.equal(q.canAfford, false); assert.match(q.reason, /\+0 làm nguyên liệu/);
  assert.throws(() => eco.upgradeCard(p, 'c046', 2, crypto), e => e.code === 'CARD_UPGRADE_BLOCKED');
  assert.match(eco.upgradeQuote(p, 'c046', 5).reason, /không có thẻ/);
  assert.throws(() => eco.upgradeCard(p, 'c046', 5, crypto), e => e.code === 'CARD_UPGRADE_BLOCKED');
  // not owned, token, max level
  assert.equal(eco.upgradeQuote(p, 'c002').canAfford, false);
  assert.throws(() => eco.upgradeQuote(p, 't001'), e => e.code === 'NOT_FOUND');
  p.collection.c013 = at([10, 1], [0, 49]);
  assert.equal(eco.upgradeQuote(p, 'c013', 10).nextLevel, null);
  assert.equal(eco.upgradeQuote(p, 'c013').level, 0, 'the default skips a maxed copy');
  assert.throws(() => eco.upgradeCard(p, 'c013', 10, crypto), e => e.code === 'CARD_UPGRADE_BLOCKED');
  // older stored shapes: pre-v5 shared one level across all copies (kept on every copy); the draft per-copy list
  same(eco.normalizeEntry({ copies: 3, level: 2, pity: 0 }).byLevel.slice(0, 3), [0, 0, 3]);
  same(eco.normalizeEntry({ levels: [2, 0, 0] }).byLevel.slice(0, 3), [2, 0, 1]);
  assert.equal(eco.collectionNeedsMigration({ c001: { copies: 1, level: 0 } }), true);
  assert.equal(eco.collectionNeedsMigration({ c001: at([0, 1]) }), false);
  same(Object.keys(eco.migrateCollection({ c001: { copies: 0, level: 0 }, c002: { copies: 1, level: 1 } })), ['c002'], 'empty entries are dropped');
  // The real rng: one +0 burns per attempt, only the main copy moves, levels stay in 0..10.
  const grind = player({ ember: 0, collection: { c001: at([0, 5000]) } });
  let reached8 = false;
  for (let i = 0; i < 4000; i++) {
    const main = eco.upgradeQuote(grind, 'c001').level;
    const before = byLevel(grind, 'c001');
    const res = eco.upgradeCard(grind, 'c001', main, crypto);
    const after = byLevel(grind, 'c001');
    assert.equal(copies(grind, 'c001'), 5000 - i - 1);
    if (res.success) assert.equal(res.level, main + 1); else assert(res.level <= main);
    after.forEach((n, l) => assert.equal(n - before[l], (l === 0 ? -1 : 0) + (l === main ? -1 : 0) + (l === res.level ? 1 : 0), `level ${l} after merging +${main}`));
    if (best(grind, 'c001') === 8) { reached8 = true; break; }
  }
  assert(reached8, '4000 identical cards are plenty to reach +8 at least once');
  const maxed = player({ ember: 0, collection: { c001: at([0, 11]) } });
  for (let from = 0; from < 10; from++) eco.upgradeCard(maxed, 'c001', from, sequenceRng([0]));
  assert.equal(best(maxed, 'c001'), 10, 'successful upgrades can reach +10');
});
test('merging never breaks a deck: one owned copy is enough, every +0 but the main copy is material, decks play your best level; the quest counts attempts', () => {
  const p = player({ collection: { c001: at([0, 2]) }, decks: [{ id: 'd', name: 'x', cardIds: ['c001', 'c001'], updatedAt: '' }] });
  p.daily.quests = [{ id: 'q-upgrade-1', progress: 0, target: 1, claimed: false }];
  let q = eco.upgradeQuote(p, 'c001');
  assert.equal(q.inDecks, undefined, 'decks no longer reserve copies');
  assert.equal(q.materials, 1); assert.equal(q.canAfford, true, 'two +0 copies: one main, one material, even though the deck runs two');
  const r = eco.upgradeCard(p, 'c001', 0, sequenceRng([0]));
  assert.equal(r.success, true); assert.equal(copies(p, 'c001'), 1); same(byLevel(p, 'c001').slice(0, 2), [0, 1]);
  same(eco.deckProblems(p, p.decks[0].cardIds).filter(x => !/20 lá/.test(x)), [], 'one +1 copy still backs both deck slots');
  same(eco.deckCards(p, ['c001', 'c001']), [{ cardId: 'c001', level: 1 }, { cardId: 'c001', level: 1 }], 'both deck slots play the best level');
  same(r.invalidDeckIds, []);
  assert.equal(p.daily.quests[0].progress, 1);
  q = eco.upgradeQuote(p, 'c001', 1); assert.equal(q.canAfford, false); assert.match(q.reason, /\+0 làm nguyên liệu/, 'the last copy is the main card, nothing to eat');
  assert.throws(() => eco.upgradeCard(p, 'c001', 1, sequenceRng([0])), e => e.code === 'CARD_UPGRADE_BLOCKED');
});
test('deck rules: 20 cards, owning one copy unlocks the copy limit, per-card limits, at most 4 epic and 2 legendary cards', () => {
  assert.deepEqual({ ...cards.MAX_COPIES_IN_DECK }, { common: 2, rare: 2, epic: 2, legendary: 1 });
  assert.deepEqual({ ...cards.MAX_RARITY_IN_DECK }, { epic: 4, legendary: 2 });
  const single = Object.fromEntries([...new Set(decks.STARTER_DECK_CARDS)].map(id => [id, at([0, 1])]));
  const p = player({ collection: single });
  same(eco.deckProblems(p, [...decks.STARTER_DECK_CARDS]), [], 'one copy of each starter card is enough for the pairs');
  assert.match(eco.deckProblems(p, decks.STARTER_DECK_CARDS.slice(0, 19))[0], /đúng 20 lá/);
  assert.match(eco.deckProblems(p, [...decks.STARTER_DECK_CARDS.slice(0, 18), 'c001', 'c001', 'c001'].slice(-20)).join(' '), /tối đa 2 lá/);
  assert.match(eco.deckProblems(p, [...decks.STARTER_DECK_CARDS.slice(0, 19), 'c030'])[0], /chưa có lá này/);
  assert.match(eco.deckProblems(p, [...decks.STARTER_DECK_CARDS.slice(0, 19), 't001'])[0], /không tồn tại/);
  // rarity caps, using whole-collection ownership
  const epics = cards.COLLECTIBLE_CARDS.filter(c => c.rarity === 'epic').slice(0, 3).map(c => c.id);
  const legends = cards.COLLECTIBLE_CARDS.filter(c => c.rarity === 'legendary').slice(0, 3).map(c => c.id);
  const rich = player({ collection: Object.fromEntries(cards.COLLECTIBLE_CARDS.map(c => [c.id, at([0, 1])])) });
  const filler = (n) => decks.STARTER_DECK_CARDS.slice(0, n);
  same(eco.deckProblems(rich, [...filler(14), epics[0], epics[0], epics[1], epics[1], legends[0], legends[1]]), [], '4 epic + 2 legendary is the maximum');
  assert.match(eco.deckProblems(rich, [...filler(15), epics[0], epics[0], epics[1], epics[1], epics[2]]).join(' '), /Tối đa 4 lá Sử thi/);
  assert.match(eco.deckProblems(rich, [...filler(17), legends[0], legends[1], legends[2]]).join(' '), /Tối đa 2 lá Huyền thoại/);
  assert.match(eco.deckProblems(rich, [...filler(18), legends[0], legends[0]]).join(' '), /tối đa 1 lá/);
  // every deck slot plays the best level you own
  p.collection.c001 = at([3, 1], [0, 1]);
  same(eco.deckCards(p, ['c001', 'c002', 'c001']), [{ cardId: 'c001', level: 3 }, { cardId: 'c002', level: 0 }, { cardId: 'c001', level: 3 }]);
});
test('daily: three distinct quests; a claimed quest is replaced by a new one, so quest Ember has no daily ceiling', () => {
  const daily = eco.newDaily('2026-01-02', crypto);
  assert.equal(daily.quests.length, cfg.REWARDS.questSlots);
  assert.equal(daily.quests.length, 3);
  assert.equal(new Set(daily.quests.map(q => q.id)).size, 3);
  for (const q of daily.quests) assert(cfg.QUEST_BY_ID.get(q.id) && q.target === cfg.QUEST_BY_ID.get(q.id).target);
  assert.equal(daily.freeSpinUsed, false);
  same(Object.keys(daily).sort(), ['dayKey', 'freeSpinUsed', 'loginClaimed', 'quests'], 'no daily income counters');
  const p = player();
  p.daily.quests = [{ id: 'q-spells-3', progress: 0, target: 3, claimed: false }, { id: 'q-win-1', progress: 0, target: 1, claimed: false }];
  eco.bumpQuest(p.daily, 'spellsPlayed', 2); eco.bumpQuest(p.daily, 'spellsPlayed', 5);
  assert.equal(p.daily.quests[0].progress, 3, 'capped at target');
  assert.throws(() => eco.claimQuest(p, 'q-win-1', crypto), e => e.code === 'CARD_QUEST_INCOMPLETE');
  assert.equal(eco.claimQuest(p, 'q-spells-3', sequenceRng([0])), cfg.REWARDS.quest);
  assert.equal(p.ember, 10_000 + 30);
  // The draw skips every id on the board, the claimed one included: the first spare in the pool is q-minions-5.
  same(p.daily.quests, [{ id: 'q-minions-5', progress: 0, target: 5, claimed: false }, { id: 'q-win-1', progress: 0, target: 1, claimed: false }]);
  assert.throws(() => eco.claimQuest(p, 'q-spells-3', crypto), e => e.code === 'NOT_FOUND', 'a retry of the claimed id finds nothing to pay');
  assert.throws(() => eco.claimQuest(p, 'q-nope', crypto), e => e.code === 'NOT_FOUND');
  let paid = 0;
  for (let i = 0; i < 50; i++) {
    const slot = i % 2, done = p.daily.quests[slot];
    done.progress = done.target;
    paid += eco.claimQuest(p, done.id, crypto);
    const fresh = p.daily.quests[slot];
    assert.notEqual(fresh.id, done.id); assert.equal(fresh.progress, 0); assert.equal(fresh.claimed, false);
    assert.equal(new Set(p.daily.quests.map(q => q.id)).size, 2, 'never two copies of one quest on the board');
  }
  assert.equal(paid, 50 * cfg.REWARDS.quest, 'fifty claims in one day, fifty payouts');
  assert.equal(p.ember, 10_000 + 51 * cfg.REWARDS.quest);
});

test('boards stored before the refill rule: claimed rows are swapped, unless the pool has no spare quest', () => {
  const legacy = { dayKey: '2026-01-01', loginClaimed: true, fullRewardWins: 3, lossRewards: 5,
    quests: [{ id: 'q-win-1', progress: 1, target: 1, claimed: true }, { id: 'q-pack-1', progress: 0, target: 1, claimed: false }] };
  assert.equal(eco.questsNeedRefill(legacy), true);
  eco.refillQuests(legacy, crypto);
  assert.equal(eco.questsNeedRefill(legacy), false);
  assert.notEqual(legacy.quests[0].id, 'q-win-1'); assert.notEqual(legacy.quests[0].id, 'q-pack-1');
  assert.equal(legacy.quests[0].claimed, false); assert.equal(legacy.quests[0].progress, 0);
  same(legacy.quests[1], { id: 'q-pack-1', progress: 0, target: 1, claimed: false }, 'open quests keep their progress');
  const full = { quests: cfg.QUEST_POOL.map((q, i) => ({ id: q.id, progress: q.target, target: q.target, claimed: i === 0 })) };
  assert.equal(eco.questsNeedRefill(full), false, 'no spare quest: settled() must not rewrite the player on every read');
  eco.refillQuests(full, crypto);
  assert.equal(full.quests[0].claimed, true);
});

test('match rewards: multipliers, no daily ceiling, first-win bonus, nothing for concede/expired, quest progress', () => {
  const stats = { spellsPlayed: 2, minionsPlayed: 3, damageDealt: 12, healed: 4, kills: 2, drawn: 5, tauntsPlayed: 1, trapsFired: 0 };
  const finished = (status, difficulty = 'normal') => ({ difficulty, status, player: { stats } });
  const p = player({ ember: 0 });
  p.daily.quests = [{ id: 'q-damage-20', progress: 0, target: 20, claimed: false }, { id: 'q-win-normal', progress: 0, target: 1, claimed: false }, { id: 'q-matches-2', progress: 0, target: 2, claimed: false }];
  let r = eco.settleMatch(p, finished('won'));
  same(r, { ember: 100, firstWinBonus: 100, outcome: 'won' });
  assert.equal(p.ember, 200); assert.equal(p.stats.wins, 1);
  same(p.daily.quests.map(q => q.progress), [12, 1, 1]);
  eco.settleMatch(p, finished('won', 'hard')); // 150 + 100 first hard win
  eco.settleMatch(p, finished('won', 'easy')); // 50 + 100
  assert.equal(p.ember, 200 + 250 + 150);
  for (let i = 0; i < 20; i++) same(eco.settleMatch(p, finished('won', 'hard')), { ember: 150, firstWinBonus: 0, outcome: 'won' }, 'every win pays the full rate');
  for (let i = 0; i < 20; i++) same(eco.settleMatch(p, finished('lost')), { ember: 10, firstWinBonus: 0, outcome: 'lost' }, 'every loss pays');
  assert.equal(p.ember, 600 + 20 * 150 + 20 * 10);
  assert.equal(p.stats.wins, 23); assert.equal(p.stats.losses, 20);
  same(Object.keys(p.daily).sort(), ['dayKey', 'loginClaimed', 'quests'], 'no income counters are written');
  assert.equal(eco.settleMatch(p, finished('conceded')).ember, 0);
  assert.equal(p.stats.conceded, 1);
  assert.equal(eco.settleMatch(p, finished('expired')).ember, 0);
  assert.equal(p.daily.quests[2].progress, 2, 'conceded/expired do not count as finished matches');
  const d = player({ ember: 0 });
  for (let i = 0; i < 10; i++) same(eco.settleMatch(d, finished('draw')), { ember: 10, firstWinBonus: 0, outcome: 'draw' });
  assert.equal(d.stats.draws, 10); assert.equal(d.ember, 100);
});

test('day keys follow Asia/Ho_Chi_Minh and idle matches expire after 30 minutes', () => {
  assert.equal(time.dayKey(Date.UTC(2026, 0, 1, 16, 59)), '2026-01-01');
  assert.equal(time.dayKey(Date.UTC(2026, 0, 1, 17, 0)), '2026-01-02');
  assert.equal(time.nextDayStart(Date.UTC(2026, 0, 1, 16, 59)), Date.UTC(2026, 0, 1, 17, 0));
  const match = { status: 'active', lastActionAt: new Date(Date.UTC(2026, 0, 1, 10, 0)).toISOString() };
  assert.equal(time.matchExpired(match, Date.UTC(2026, 0, 1, 10, 29)), false);
  assert.equal(time.matchExpired(match, Date.UTC(2026, 0, 1, 10, 30)), true);
  assert.equal(time.matchExpired({ ...match, status: 'won' }, Date.UTC(2026, 0, 2)), false);
  assert.equal(time.matchExpired({ ...match, lastActionAt: 'garbage' }), true, 'bad timestamps never extend a match');
});

test('spell & trap pack: spells and traps from every faction, every rarity reachable, pity still forces a legendary', () => {
  const pool = eco.packPool(packs.PACK_BY_ID.get('spelltrap'));
  assert(pool.length > 0 && pool.every(card => card.type === 'spell' || card.type === 'trap'), 'no minions in the pool');
  same([...new Set(pool.map(card => card.theme))].sort(), ['alley', 'ember', 'harbor', 'lantern', 'mist']);
  for (const rarity of cards.RARITIES) assert(pool.some(card => card.rarity === rarity), `${rarity} in the pool`);
  const p = player({ ember: 250 });
  eco.buyPacks(p, 'spelltrap', 1);
  assert.equal(p.ember, 0); assert.equal(p.packs.spelltrap, 1);
  p.packs.spelltrap = 50;
  for (let i = 0; i < 50; i++) for (const c of eco.openPack(p, 'spelltrap', crypto).cards) assert.notEqual(cards.cardDef(c.cardId).type, 'minion', 'opened card is a spell or trap');
  const pity = player({ packsSinceLegendary: 99, packs: { spelltrap: 1 } });
  const forced = eco.openPack(pity, 'spelltrap', sequenceRng([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  assert.equal(forced.cards[4].rarity, 'legendary'); assert.notEqual(cards.cardDef(forced.cards[4].cardId).type, 'minion');
});

test('catalog exposes cards, odds and rules without server-only state', () => {
  const c = eco.catalog();
  assert.equal(c.cards.length, cards.CARDS.length); assert.equal(c.setVersion, 'core-v10'); assert.equal(c.packVersion, 'packs-v8'); assert.equal(Object.keys(c.themes).length, 5); assert.equal(c.aiDecks.hard.length, 3); assert.equal(c.packs.length, 8); assert.equal(c.packs[0].poolSize, cards.COLLECTIBLE_CARDS.filter(card => card.set === cards.SET_VERSION).length); assert(c.trapTriggers.enemyAttack);
  assert.equal(c.upgradeSteps.length, rules.RULES.maxLevel);
  same(c.levelBonus, rules.LEVEL_BONUS);
  same(c.packs.map(pack => [pack.id, pack.price, pack.price10]), [['core', 200, 1950], ['spelltrap', 250, 2400], ['harbor', 230, 2200], ['alley', 230, 2200], ['lantern', 230, 2200], ['ember', 230, 2200], ['mist', 230, 2200], ['shape', 350, 3000]]);
  assert.equal(c.packs[1].poolSize, cards.COLLECTIBLE_CARDS.filter(card => card.set === cards.SET_VERSION && card.type !== 'minion').length);
  assert.equal(c.quests.length, 11);
  assert.equal(c.difficulties.hard.rewardMultiplier, 3);
  assert.equal(c.randomPackPrice, packs.RANDOM_PACK_PRICE);
  assert.equal(c.randomPack.id, packs.GOLDEN_PACK_ID);
  assert.equal(c.randomPack.randomOnly, true);
  assert.equal(c.randomPack.goldenOddsPerMille, undefined);
  assert.equal(c.randomPack.poolSize, cards.COLLECTIBLE_CARDS.filter(card => card.rarity === 'epic' || card.rarity === 'legendary').length);
  assert.equal(c.packs.at(-1).poolSize, 7);
});
