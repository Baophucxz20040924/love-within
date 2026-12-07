'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader } = require('./harness.cjs');

const load = loader();
const { apply, createMatch, legalMoves } = load('services/cardGame/engine/engine.ts');
const { matchView } = load('services/cardGame/engine/view.ts');
const { cardDef } = load('config/cardGame/cards.ts');
const { STARTER_DECK_CARDS } = load('config/cardGame/decks.ts');

function match(formation) {
  const deck = { deckName: 'Test', cards: STARTER_DECK_CARDS.map(cardId => ({ cardId, level: 0 })) };
  const state = createMatch({ id: 'workbook-effects', difficulty: 'normal', seed: 12, now: '2026-12-02T00:00:00Z', player: { ...deck, formation }, ai: deck });
  state.whoseTurn = 'player';
  state.player.mana = state.ai.mana = 100;
  state.player.hand = [];
  state.ai.hand = [];
  state.log = [];
  return state;
}

const addCard = (state, side, cardId, level = 0) => state[side].hand.push({ iid: state.nextIid++, cardId, level });
function play(state, cardId, options = {}) {
  const side = state.whoseTurn;
  addCard(state, side, cardId);
  apply(state, side, { type: 'play', handIndex: state[side].hand.length - 1, ...options });
  return state[side].board.at(-1);
}
const end = state => apply(state, state.whoseTurn, { type: 'endTurn' });

test('filtered draws take the next matching card, leaving other cards and fatigue alone', () => {
  const state = match();
  state.player.deck = ['c111', 'c110', 'c001'].map(cardId => ({ iid: state.nextIid++, cardId, level: 0 }));
  play(state, 'c020');
  assert.equal(state.player.hand[0].cardId, 'c111');
  play(state, 'c052');
  assert.equal(state.player.hand[1].cardId, 'c110');
  assert.equal(state.player.deck[0].cardId, 'c001');
  play(state, 'c020');
  assert.equal(state.player.hand.length, 2);
  assert.equal(state.player.fatigue, 0);
});

test('temporary frontline slots protect the hero and preserve legal plays into base slots', () => {
  const state = match();
  const guard = play(state, 'c001', { slotId: 'front-1' });
  play(state, 'c058');
  assert.equal(state.player.formation.slots.length, 5);
  const tokens = state.player.board.filter(minion => minion.cardId === 't003');
  assert.equal(tokens.length, 2);
  assert(tokens.every(minion => minion.position === 'defense' && minion.slotId === `temp:${minion.iid}`));
  const slots = matchView(state).player.formation.slots;
  assert.equal(slots.filter(slot => slot.temporary).length, 2);
  assert.equal(new Set(slots.filter(slot => slot.lane === 'frontline').map(slot => slot.column)).size, 3);
  for (let index = 0; index < 4; index++) {
    addCard(state, 'player', 'c001');
    assert(legalMoves(state, 'player').playable.includes(0));
    apply(state, 'player', { type: 'play', handIndex: 0 });
  }
  apply(state, 'player', { type: 'sell', iid: guard.iid });
  end(state);
  const attacker = play(state, 'c003');
  assert.equal(legalMoves(state, 'ai').attackers[attacker.iid].includes(`m:${tokens[0].iid}`), true);
  apply(state, 'ai', { type: 'attack', attackerIid: attacker.iid, targetId: `m:${tokens[0].iid}` });
  assert.equal(matchView(state).player.formation.slots.some(slot => slot.id === tokens[0].slotId), false);
});

test('summons fill regular frontline slots left to right regardless of saved slot order', () => {
  const formation = { presetName: 'Unsorted', slots: [
    { id: 'front-3', lane: 'frontline', row: 0, column: 4 },
    { id: 'front-2', lane: 'frontline', row: 0, column: 1 },
    { id: 'back-1', lane: 'backline', row: 1, column: 0 },
    { id: 'front-1', lane: 'frontline', row: 0, column: 0 },
    { id: 'back-2', lane: 'backline', row: 1, column: 2 },
  ] };
  const state = match(formation);
  play(state, 'c058');
  play(state, 'c088');
  assert.equal(state.player.board[0].slotId, 'front-1');
  assert.equal(state.player.board[1].slotId, 'front-2');
  assert.equal(state.player.board[2].slotId, 'front-3');
  const temp = matchView(state).player.formation.slots.find(slot => slot.temporary);
  assert.equal(temp.column, 5);
  assert.equal(temp.id, state.player.board[3].slotId);
});

test('Rồng lửa than only damages on entry and Hỏa Long Than Hồng damages on entry and each owning turn', () => {
  const state = match();
  end(state);
  const victim = play(state, 'c023');
  end(state);
  const before = victim.health;
  play(state, 'c045');
  assert.equal(victim.health, before - 17);
  end(state);
  assert.equal(victim.health, before - 17, 'Rồng lửa than no longer repeats at turn start');
  end(state);
  assert.equal(victim.health, before - 17, 'Rồng lửa than stays entry-only on later turns');

  const empowered = match();
  end(empowered);
  const empoweredVictim = play(empowered, 'c023');
  end(empowered);
  const empoweredBefore = empoweredVictim.health;
  play(empowered, 'c109');
  assert.equal(empoweredVictim.health, empoweredBefore - 30);
  end(empowered);
  assert.equal(empoweredVictim.health, empoweredBefore - 30);
  end(empowered);
  assert.equal(empoweredVictim.health, empoweredBefore - 60, 'Hỏa Long Than Hồng repeats at the next owning turn');
});

test('Khuôn Nguyên Hình copies a board minion into hand and charges its normal mana cost later', () => {
  const state = match();
  end(state);
  const enemy = play(state, 'c023');
  end(state);
  addCard(state, 'player', 'c129');
  apply(state, 'player', { type: 'play', handIndex: state.player.hand.length - 1, targetId: `m:${enemy.iid}` });
  const copy = state.player.hand.at(-1);
  assert.deepEqual(copy && { cardId: copy.cardId, level: copy.level }, { cardId: 'c023', level: 0 });
  assert.notEqual(copy?.iid, enemy.iid);
  const manaBefore = state.player.mana;
  apply(state, 'player', { type: 'play', handIndex: state.player.hand.length - 1 });
  assert.equal(state.player.mana, manaBefore - cardDef('c023').cost);
  assert.equal(state.player.board.at(-1)?.cardId, 'c023');
});

test('Giữ Hình blocks one hostile transform and Thợ Đúc Người counts its summon round', () => {
  const state = match();
  end(state);
  play(state, 'c110');
  end(state);
  const protectedMinion = play(state, 'c023');
  play(state, 'c001');
  addCard(state, 'player', 'c125');
  apply(state, 'player', { type: 'play', handIndex: state.player.hand.length - 1, targetId: `m:${protectedMinion.iid}` });
  end(state);
  addCard(state, 'ai', 'c110');
  apply(state, 'ai', { type: 'play', handIndex: state.ai.hand.length - 1 });
  assert.equal(state.player.board.some(minion => minion.iid === protectedMinion.iid && minion.cardId === 'c023'), true);
  assert.equal(state.player.board.some(minion => minion.cardId === 't005'), true);

  const forgeState = match();
  end(forgeState);
  const target = play(forgeState, 'c023');
  end(forgeState);
  const forge = play(forgeState, 'c128');
  forge.silenced = true;
  end(forgeState); end(forgeState);
  end(forgeState); end(forgeState);
  assert.equal(target.shapeMarkRounds, 3, 'the summon turn counts toward the first three-round mark');
  end(forgeState); end(forgeState);
  assert.equal(target.shapeMarkRounds, 2);
  end(forgeState); end(forgeState);
  assert.equal(target.shapeMarkRounds, 1);
  end(forgeState); end(forgeState);
  assert.equal(forgeState.ai.board.some(minion => minion.iid === target.iid), false);
  assert.equal(forgeState.player.board.some(minion => minion.iid === forge.iid), true);
});

test('Dao lam ticks at the target side’s turn start, logs its duration and expires', () => {
  const state = match();
  const before = state.ai.hp;
  play(state, 'c055', { targetId: 'h:ai' });
  assert.equal(state.ai.hp, before);
  const initial = state.log.find(event => event.t === 'info' && event.cause === 'timedDamage');
  assert.equal(initial.source.cardId, 'c055');
  assert.equal(initial.source.via, 'play');
  for (let turn = 1; turn <= 3; turn++) {
    end(state);
    assert.equal(state.ai.hp, before - turn * 10);
    const tick = state.log.findLast(event => event.t === 'damage' && event.cause === 'timedDamage');
    assert.equal(tick.turnsRemaining, 3 - turn);
    assert.equal(tick.source.iid, initial.source.iid);
    assert.equal(tick.target.side, 'ai');
    end(state);
    assert.equal(state.ai.hp, before - turn * 10);
  }
  end(state);
  assert.equal(state.ai.hp, before - 30);
  assert.equal(state.timedDamage.length, 0);
});

test('Dao lam can kill before the target side draws its turn card', () => {
  const state = match();
  state.ai.hp = 10;
  const deck = state.ai.deck.length;
  play(state, 'c055', { targetId: 'h:ai' });
  end(state);
  assert.equal(state.status, 'won');
  assert.equal(state.ai.deck.length, deck);
  assert.equal(state.log.at(-1).cause, 'timedDamage');
});

test('split damage is apportioned once across minions in formation order and the enemy hero', () => {
  const state = match();
  end(state);
  const right = play(state, 'c001', { slotId: 'back-4' });
  const front = play(state, 'c001', { slotId: 'front-1' });
  const left = play(state, 'c001', { slotId: 'back-1' });
  end(state);
  const heroHp = state.ai.hp;
  play(state, 'c068');
  assert.equal(front.health, front.maxHealth - 9);
  assert.equal(right.health, right.maxHealth - 8);
  assert.equal(left.health, left.maxHealth - 8);
  assert.equal(state.ai.hp, heroHp - 8);
});

test('c118 selects one unshielded frontline minion before damage', () => {
  const state = match();
  const back = play(state, 'c001', { slotId: 'back-1' });
  const front = play(state, 'c010', { slotId: 'front-1' });
  play(state, 'c118');
  end(state);
  const attacker = play(state, 'c003');
  apply(state, 'ai', { type: 'attack', attackerIid: attacker.iid, targetId: `m:${front.iid}` });
  const shieldEvents = state.log.filter(event => event.t === 'shield');
  assert.equal(shieldEvents.length, 2);
  assert.equal(shieldEvents[0].iids[0], front.iid);
  assert.equal(shieldEvents[0].shield, true);
  assert.equal(shieldEvents[1].shield, false);
  assert.equal(front.health, front.maxHealth);
  assert.equal(back.shield, false);
});

test('c118 breaks ties left-to-right and uses an unshielded backline when needed', () => {
  const formation = { presetName: 'Two fronts', slots: [
    { id: 'front-2', lane: 'frontline', row: 0, column: 2 },
    { id: 'front-1', lane: 'frontline', row: 0, column: 0 },
    { id: 'back-1', lane: 'backline', row: 1, column: 0 },
    { id: 'back-2', lane: 'backline', row: 1, column: 1 },
    { id: 'back-3', lane: 'backline', row: 1, column: 2 },
  ] };
  const state = match(formation);
  const right = play(state, 'c010', { slotId: 'front-2' });
  const left = play(state, 'c010', { slotId: 'front-1' });
  const back = play(state, 'c001', { slotId: 'back-1' });
  play(state, 'c118');
  play(state, 'c118');
  end(state);
  const attacker = play(state, 'c003');
  apply(state, 'ai', { type: 'attack', attackerIid: attacker.iid, targetId: 'h:player' });
  assert.equal(left.shield, true);
  assert.equal(right.shield, false);
  assert.equal(back.shield, false);
  right.shield = true;
  const second = play(state, 'c003');
  apply(state, 'ai', { type: 'attack', attackerIid: second.iid, targetId: 'h:player' });
  assert.equal(back.shield, true);
  assert.equal(state.player.traps.length, 0);
});

test('c118 is consumed without a grant even if no ally can receive a shield', () => {
  for (const board of [[], ['c085']]) {
    const state = match();
    for (const cardId of board) play(state, cardId, { slotId: 'front-1' });
    play(state, 'c118');
    end(state);
    const attacker = play(state, 'c003');
    state.log = [];
    apply(state, 'ai', { type: 'attack', attackerIid: attacker.iid, targetId: 'h:player' });
    assert.equal(state.player.traps.length, 0);
    assert.equal(state.log.some(event => event.t === 'shield' && event.shield), false);
  }
});

test('c117 respects the upgraded mana cost and copies the attacker', () => {
  for (const [level, cost] of [[0, 5], [5, 4], [7, 4], [8, 3], [10, 2]]) {
    const state = match();
    addCard(state, 'player', 'c117', level);
    state.player.mana = cost - 1;
    assert.throws(() => apply(state, 'player', { type: 'play', handIndex: 0 }), /mana/);
    state.player.mana = cost;
    apply(state, 'player', { type: 'play', handIndex: 0 });
    assert.equal(state.player.mana, 0);
    end(state);
    const attacker = play(state, 'c003');
    apply(state, 'ai', { type: 'attack', attackerIid: attacker.iid, targetId: 'h:player' });
    const [copy] = state.player.board;
    assert.equal(copy.cardId, attacker.cardId);
    assert.equal(copy.attack, attacker.attack);
    assert.equal(copy.health, attacker.health);
    assert.notEqual(copy.iid, attacker.iid);
  }
});

test('Vua Hem stays immune while stealthed and hides from selected enemy targets', () => {
  const state = match();
  const king = play(state, 'c107');
  end(state);
  end(state);
  apply(state, 'player', { type: 'attack', attackerIid: king.iid, targetId: 'h:ai' });
  assert.equal(king.stealth, true);
  end(state);
  addCard(state, 'ai', 'c004');
  const legal = legalMoves(state, 'ai');
  const index = state.ai.hand.findIndex(card => card.cardId === 'c004');
  assert(!legal.targets[index].includes(`m:${king.iid}`));
  addCard(state, 'ai', 'c032');
  const destroyIndex = state.ai.hand.findIndex(card => card.cardId === 'c032');
  assert.equal(legalMoves(state, 'ai').playable.includes(destroyIndex), false, 'destroy spells cannot select Vua Hem');
  assert.equal(state.player.board.some(minion => minion.iid === king.iid), true);
  assert.equal(cardDef('c107').onTurnEnd, undefined);
  play(state, 'c024');
  assert.equal(king.health, 1, 'area damage cannot hurt Vua Hem while stealthed');
  play(state, 'c068');
  assert.equal(king.health, 1, 'split damage cannot target Vua Hem while stealthed');
  end(state);
  end(state);
  play(state, 'c045');
  assert.equal(king.health, 1, 'Rong lua than cannot hurt Vua Hem while stealthed');
  end(state);
  end(state);
  play(state, 'c109');
  assert.equal(king.health, 1, 'Hỏa Long Than Hồng cannot hurt Vua Hẻm while stealthed on entry');
  end(state);
  end(state);
  assert.equal(king.health, 1, 'Hỏa Long Than Hồng cannot hurt Vua Hẻm while stealthed at turn start');

  const effects = match();
  const protectedKing = play(effects, 'c107');
  end(effects);
  play(effects, 'c104');
  assert.equal(protectedKing.stealth, true, 'mass silence cannot remove Vua Hem stealth');
  end(effects);
  end(effects);
  play(effects, 'c110');
  assert.equal(effects.player.board.some(minion => minion.cardId === 'c107'), true, 'mass transform cannot replace Vua Hem');

  const silence = match();
  const silenceKing = play(silence, 'c107');
  silenceKing.stealth = false;
  end(silence);
  addCard(silence, 'ai', 'c072');
  const silenceIndex = silence.ai.hand.findIndex(card => card.cardId === 'c072');
  apply(silence, 'ai', { type: 'play', handIndex: silenceIndex, targetId: `m:${silenceKing.iid}` });
  assert.equal(silenceKing.silenced, false, 'Sương sớm cannot silence Vua Hem');
  assert.equal(silenceKing.keywords.includes('stealth'), true, 'Vua Hem keeps its stealth keyword');
});

test('c048 buffs the other allies on entry and all allies at the end of each owning turn', () => {
  const state = match();
  const ally = play(state, 'c001');
  const baseAttack = ally.attack, baseHealth = ally.health;
  const keeper = play(state, 'c048');
  const keeperDef = cardDef('c048');
  assert.equal(ally.attack, baseAttack + 23);
  assert.equal(ally.health, baseHealth + 22);
  assert.equal(keeper.attack, keeperDef.attack);
  const entryBuff = state.log.findLast(event => event.t === 'buff');
  assert.equal(entryBuff.source.cardId, 'c048');
  assert.equal(entryBuff.source.iid, keeper.iid);
  assert.equal(entryBuff.source.via, 'enter');
  assert.equal(entryBuff.target.cardId, 'c001');
  for (let turn = 1; turn <= 2; turn++) {
    end(state);
    const turnBuff = state.log.findLast(event => event.t === 'buff');
    assert.equal(turnBuff.source.via, 'turnEnd');
    assert.equal(turnBuff.source.iid, keeper.iid);
    assert.equal(turnBuff.target.iid, keeper.iid);
    assert.equal(keeper.attack, keeperDef.attack + 8 * turn);
    assert.equal(keeper.health, keeperDef.health + 7 * turn);
    assert.equal(ally.attack, baseAttack + 23 + 8 * turn);
    assert.equal(ally.health, baseHealth + 22 + 7 * turn);
    end(state);
    assert.equal(keeper.attack, keeperDef.attack + 8 * turn);
  }
});

test('the former shield cards enter unshielded, and Thuyen giay only changes flavor', () => {
  const state = match();
  for (const cardId of ['c033', 'c039']) {
    const minion = play(state, cardId);
    assert.equal(minion.shield, false);
    assert.equal(minion.keywords.includes('shield'), false);
    assert.equal(cardDef(cardId).text, '');
  }
  const paperBoat = cardDef('c010');
  assert.equal(paperBoat.text, 'Phòng thủ eco.');
  assert.equal(paperBoat.effects, undefined);
});

test('c081 debuffs all enemy minions on entry without a combo or selected target', () => {
  const state = match();
  end(state);
  const rat = play(state, 'c001');
  const boat = play(state, 'c010');
  const sniper = play(state, 'c015');
  const player = state.player.hp, opponent = state.ai.hp;
  const ratAttack = rat.attack, sniperAttack = sniper.attack;
  end(state);
  play(state, 'c081');
  assert.equal(rat.attack, ratAttack - 5);
  assert.equal(boat.attack, 0);
  assert.equal(sniper.attack, sniperAttack - 5);
  assert.equal(state.player.hp, player);
  assert.equal(state.ai.hp, opponent);
});

test('c105 swaps current attack and health then subtracts seven from both', () => {
  const state = match();
  end(state);
  const target = play(state, 'c013');
  target.attack = 22;
  target.health = 17;
  end(state);
  play(state, 'c105');
  end(state);
  assert.equal(target.attack, 10);
  assert.equal(target.health, 15);
  assert.equal(target.maxHealth, 15);
  const event = state.log.findLast(entry => entry.t === 'swap');
  assert.equal(event.attack, 10);
  assert.equal(event.health, 15);
  end(state);
  target.attack = 7;
  end(state);
  assert(!state.ai.board.includes(target), 'swapped health can reach zero and kill the target');
});

test('lane effects use frontline and backline independently', () => {
  const state = match();
  const ownFront = play(state, 'c010', { slotId: 'front-1' });
  const ownBack = play(state, 'c001', { slotId: 'back-1' });
  end(state);
  const enemyFront = play(state, 'c010', { slotId: 'front-1' });
  const enemyBack = play(state, 'c001', { slotId: 'back-1' });
  end(state);
  state.player.hp = state.player.maxHp - 50;
  play(state, 'c084');
  assert.equal(state.player.hp, state.player.maxHp - 20);
  assert.equal(ownFront.stealth, false);
  assert.equal(ownBack.stealth, true);
  play(state, 'c096');
  assert.equal(enemyFront.frozen, false);
  assert.equal(enemyBack.frozen, true);
  assert.equal(ownFront.attack, 11);
  assert.equal(ownBack.attack, cardDef('c001').attack + 11);
  assert.equal(ownBack.keywords.includes('charge'), false);
});

test('minion-only spells restrict sides and use actual current HP for Thuoc chuot', () => {
  const state = match();
  const ally = play(state, 'c013');
  end(state);
  const eligible = play(state, 'c023');
  const healthy = play(state, 'c023');
  eligible.health = 40;
  healthy.health = 41;
  end(state);
  state.player.hand = [];
  for (const id of ['c034', 'c062', 'c082']) addCard(state, 'player', id);
  const legal = legalMoves(state, 'player');
  assert.deepEqual([...legal.targets[0]], [`m:${ally.iid}`, `m:${eligible.iid}`, `m:${healthy.iid}`]);
  assert.deepEqual([...legal.targets[1]], [`m:${ally.iid}`]);
  assert.deepEqual([...legal.targets[2]], [`m:${eligible.iid}`]);
});

test('catalog encodes the workbook damage, healing, buffs, grants and tokens', () => {
  const read = (id, key = 'effects') => cardDef(id)[key] === undefined ? undefined : JSON.parse(JSON.stringify(cardDef(id)[key]));
  const byCard = {
    c024: [{ k: 'damage', target: 'allEnemyMinions', n: 8 }],
    c045: [{ k: 'damage', target: 'allEnemyMinions', n: 17 }],
    c034: [{ k: 'damage', target: 'chosenMinion', n: 46 }],
    c037: [{ k: 'heal', target: 'friendlyHero', n: 30 }, { k: 'heal', target: 'allFriendlyMinions', n: 8 }],
    c057: [{ k: 'buff', target: 'chosenEnemyMinion', attack: -20, health: 0 }],
    c061: [{ k: 'buff', target: 'allFriendlyMinions', attack: 0, health: 8 }],
    c062: [{ k: 'heal', target: 'chosenFriendlyMinion', n: 31 }],
    c064: [{ k: 'buff', target: 'allFriendlyMinions', attack: 0, health: 18 }],
    c066: [{ k: 'damage', target: 'chosenAny', n: 21 }],
    c086: [{ k: 'buff', target: 'chosenFriendlyMinion', attack: 18, health: 14 }],
    c092: [{ k: 'damage', target: 'chosenEnemyMinion', n: 22 }],
    c093: [{ k: 'transform', target: 'chosenMinion', cardId: 't005' }],
    c098: [{ k: 'grant', target: 'chosenFriendlyMinion', keyword: 'poison' }],
    c109: [{ k: 'damage', target: 'allEnemyMinions', n: 30 }],
    c110: [{ k: 'transform', target: 'allEnemyMinions', cardId: 't005' }],
  };
  for (const [id, effects] of Object.entries(byCard)) assert.deepEqual(read(id), effects, id);
  for (const [id, key, token, count] of [
    ['c043', 'effects', 't002', 2], ['c049', 'effects', 't002', 1], ['c058', 'effects', 't003', 2],
    ['c088', 'effects', 't004', 2], ['c095', 'onTurnEnd', 't002', 1], ['c097', 'onDeath', 't003', 2],
  ]) {
    assert.deepEqual(read(id, key), [{ k: 'summon', cardId: token, count, lane: 'frontline', allowTemporarySlot: true }], id);
  }
  assert.deepEqual(read('c063', 'onTurnEnd'), [{ k: 'heal', target: 'friendlyHero', n: 17 }]);
  assert.deepEqual(read('c083', 'onTurnEnd'), [{ k: 'damage', target: 'enemyHero', n: 8 }]);
  assert.deepEqual(read('c045', 'onTurnStart'), undefined);
  assert.deepEqual(read('c109', 'onTurnStart'), [{ k: 'damage', target: 'allEnemyMinions', n: 30 }]);
  assert.deepEqual([cardDef('t005').attack, cardDef('t005').health], [10, 10]);
  assert.deepEqual([cardDef('t001').attack, cardDef('t001').health], [34, 36]);
  assert.deepEqual([cardDef('t006').attack, cardDef('t006').health], [26, 24]);
});
