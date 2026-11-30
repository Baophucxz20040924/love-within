'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader } = require('./harness.cjs');
const load = loader();
const f = load('services/cardGame/engine/formation.ts');
const engine = load('services/cardGame/engine/engine.ts');
const decks = load('config/cardGame/decks.ts');
const input = () => ({ deckName: 'T', cards: decks.STARTER_DECK_CARDS.map(cardId => ({ cardId, level: 0 })) });
const match = () => engine.createMatch({ id: 'test', difficulty: 'normal', seed: 12, now: '2026-11-29T00:00:00.000Z', player: input(), ai: input() });

test('formation validates five unique slots, both lanes, row/lane and bounds', () => {
  const valid = f.cloneFormation(f.DEFAULT_FORMATION);
  assert.equal(valid.slots.length, 5);
  for (const change of [x => x.slots.pop(), x => x.slots[1].id = x.slots[0].id, x => x.slots[1].row = 0, x => x.slots[1].column = 99, x => x.slots.forEach((s,i) => { s.lane='backline'; s.row=1; s.column=i; })]) {
    const bad = structuredClone(valid); change(bad); assert.throws(() => f.validateFormation(bad), /Formation/);
  }
  valid.slots[0].column = 4;
  assert.notEqual(f.DEFAULT_FORMATION.slots[0].column, 4);
});

test('explicit placement derives stance, rejects occupied slot without spending', () => {
  const s = match(); s.whoseTurn='player'; s.player.phase='formation'; s.player.mana=30;
  s.player.hand=[{ iid:101, cardId:'c001', level:0 },{ iid:102, cardId:'c001', level:0 }];
  engine.apply(s,'player',{ type:'play', handIndex:0, slotId:'front-1' });
  assert.equal(s.player.board[0].position,'defense');
  assert.equal(s.player.phase,'main');
  const before=JSON.stringify(s);
  assert.throws(() => engine.apply(s,'player',{type:'play', handIndex:0, slotId:'front-1'}), /ô trống/);
  assert.equal(JSON.stringify(s),before);
});

test('mana effects never truncate an accumulated pool above ten', () => {
  const cards = load('config/cardGame/cards.ts');
  // Exercise the primitive even though the current collectible set has no gainMana spell.
  const manaCard = cards.cardDef('c004');
  const original = manaCard.effects;
  manaCard.effects = [{ k: 'gainMana', n: 2 }];
  const s=match(); s.whoseTurn='player'; s.player.mana=30;
  s.player.hand=[{iid:101,cardId:manaCard.id,level:0}];
  const gain=manaCard.effects.filter(e => e.k==='gainMana').reduce((n,e)=>n+e.n,0);
  try {
    engine.apply(s,'player',{type:'play',handIndex:0});
    assert.equal(s.player.mana,30-manaCard.cost+gain);
  } finally { manaCard.effects = original; }
});
