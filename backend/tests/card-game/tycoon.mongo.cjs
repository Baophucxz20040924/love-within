'use strict';
// Tỷ Phú Ember end to end on a real MongoDB (plan/EMBER_TYCOON.md): rounds, what each mark reveals, slips with no
// bet maximum, a number, a Cơ Hội cash card, a multiplier with a respin onto 4 Lượt, a respin onto Cơ Hội again,
// 2 Lượt, settlement by the rules, "Đặt lại", history, the watch, the scheduler, taking a slip back and moving Ember.
//
//   npm run build && node tests/card-game/tycoon.mongo.cjs --private-mongo=mongodb://127.0.0.1:27555/tycoon_test
//
// The database name must start with "tycoon_test": the run drops it first. Never point this at a shared database.
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');

const arg = process.argv.find(item => item.startsWith('--private-mongo='));
const URI = arg?.slice('--private-mongo='.length);
if (!URI) throw new Error('Pass --private-mongo=mongodb://host:port/tycoon_test...');
const dbName = new URL(URI).pathname.slice(1);
if (!/^tycoon_test/.test(dbName)) throw new Error('The database name must start with tycoon_test');

const root = path.resolve(__dirname, '../../dist');
const stub = (file, exports) => {
  const resolved = require.resolve(path.join(root, file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
// Rounds in turn: a number for the watch, 10, a cash card ×3, ×5 then 4 Lượt, ×2 then Cơ Hội again, 2 Lượt for the scheduler, plain.
const tycoon = { enabled: true, bettingMs: 2000, minBet: 10, chips: [10, 50, 100], force: ['number', '10', 'chance/cash3', 'chance/x5/roll4', 'chance/x2/chance', 'roll2', '*'] };
const env = new Proxy({ tycoon }, { get: (target, key) => (key in target ? target[key] : {}) });
stub('config/env.js', { env, isProd: false });
stub('utils/logger.js', { logger: { info() {}, error() {}, debug() {}, warn() {} } });

const { tycoonService: service } = require(path.join(root, 'services/tycoon.service.js'));
const logic = require(path.join(root, 'services/tycoon/logic.js'));
const { TycoonRound, TYCOON_SECRET_FIELDS } = require(path.join(root, 'models/TycoonRound.js'));
const { TycoonBet } = require(path.join(root, 'models/TycoonBet.js'));
const { CardGamePlayer } = require(path.join(root, 'models/CardGamePlayer.js'));

const alice = new mongoose.Types.ObjectId();
const bob = new mongoose.Types.ObjectId();
const code = c => e => { assert.equal(e.code, c, e.message); return true; };
const player = id => CardGamePlayer.findById(id).lean();
const op = async id => ({ operationId: randomUUID(), expectedRevision: (await player(id)).revision });
const at = (base, ms) => new Date(base.getTime() + ms);
const stored = id => TycoonRound.findById(id).select(TYCOON_SECRET_FIELDS).lean();

async function main() {
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 3000, autoIndex: true });
  assert.equal(mongoose.connection.name, dbName);
  await mongoose.connection.dropDatabase();
  await Promise.all([TycoonRound.init(), TycoonBet.init(), CardGamePlayer.init()]);
  for (const [id, ember] of [[alice, 50_000], [bob, 5_000]]) {
    await CardGamePlayer.collection.insertOne({
      _id: id, revision: 0, ruleVersion: 1, onboardedAt: new Date().toISOString(), ember, packsSinceLegendary: 0,
      stats: { wins: 0, losses: 0, draws: 0 }, daily: {}, collection: {}, packs: {}, decks: [], receipts: [],
    });
  }
  const results = [];
  const step = async (name, fn) => { await fn(); results.push(name); console.log('  ok  ' + name); };
  /** A fresh round after the last one ended, with the time it opened. */
  let last = null;
  const nextRound = async (who = alice) => {
    const when = last ? at(last.endsAt, 1) : new Date(Date.now() + 60 * 60_000);
    const { round } = await service.state(who, when);
    assert.ok(!last || round.id !== last.id);
    return { round, opened: new Date(round.openAt) };
  };
  const remember = async id => { const doc = await stored(id); last = { id, endsAt: doc.endsAt }; return doc; };

  // ---- real time: the watch --------------------------------------------------------------------------------------
  await step('while betting is open nothing of the round shows; the watch answers when the wheel starts', async () => {
    const { round } = await service.state(alice, new Date());
    assert.equal(round.phase, 'betting');
    assert.deepEqual([round.spins, round.cards, round.stopAt, round.resultAt, round.board, round.fairness.serverSeed], [[], [], null, null, null, null]);
    const signal = new AbortController().signal;
    const { round: spun } = await service.watch(alice, round.id, signal);
    const late = Date.now() - Date.parse(round.spinAt);
    assert.ok(late >= 0 && late < 300, `answered ${late} ms after the spin`);
    assert.equal(spun.phase, 'spinning');
    assert.equal(spun.spins.length, 1);
    assert.ok(logic.isNumber(spun.spins[0].outcome));
    assert.equal(spun.spins[0].outcome, logic.WHEEL[spun.spins[0].segment]);
    assert.ok(spun.stopAt && spun.resultAt, 'a number gives nothing away');
    assert.equal(spun.fairness.serverSeed, null);
    last = { id: round.id, endsAt: new Date(Date.now() + 60 * 60_000 - 1) };
  });

  await step('slips debit at once; 10 pays 10 to 1 and the rest lose; only the balance and the minimum limit a bet', async () => {
    const { round, opened } = await nextRound();
    const doc = await stored(round.id);
    assert.equal(doc.script.outcome, '10');
    const first = await service.placeBet(alice, await op(alice), round.id, { 10: 100, 1: 50, roll2: 20 }, at(opened, 100));
    assert.equal(first.ember, 50_000 - 170);
    const big = await service.placeBet(alice, await op(alice), round.id, { 2: 40_000 }, at(opened, 150));
    assert.equal(big.ember, 50_000 - 170 - 40_000, 'a 40 000 Ember chip on one spot is fine');
    await service.placeBet(bob, await op(bob), round.id, { 5: 100 }, at(opened, 200));
    await assert.rejects(service.placeBet(bob, await op(bob), round.id, { 1: 6_000 }, at(opened, 250)), code('CARD_INSUFFICIENT_EMBER'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { chance: 10 }, at(opened, 300)), code('UNPROCESSABLE'), 'Cơ Hội takes no bets');
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { 1: 5 }, at(opened, 300)), code('UNPROCESSABLE'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { 1: 10 }, doc.lockAt), code('TYCOON_BET_LOCKED'));
    const replay = await op(alice);
    await service.placeBet(alice, replay, round.id, { roll4: 10 }, at(opened, 400));
    assert.equal((await service.placeBet(alice, replay, round.id, { roll4: 10 }, at(opened, 450))).ember, 50_000 - 40_180, 'the same operation debits once');
    await assert.rejects(service.placeBet(alice, replay, round.id, { roll4: 20 }, at(opened, 450)), code('CONFLICT'));
    const before = await service.state(alice, new Date(doc.spinAt.getTime() - 1));
    assert.equal(before.round.phase, 'locked');
    assert.deepEqual(before.round.spins, []);
    const spinning = await service.state(alice, doc.spinAt);
    assert.deepEqual(spinning.round.spins, doc.script.spins);
    assert.equal(spinning.round.resultAt, doc.resultAt.toISOString());
    assert.equal((await player(alice)).ember, 50_000 - 40_180, 'nothing paid before the result');
    const done = await service.state(alice, doc.resultAt);
    assert.equal(done.round.phase, 'result');
    assert.equal(createHash('sha256').update(done.round.fairness.serverSeed).digest('hex'), doc.seedCommit);
    assert.equal((await player(alice)).ember, 50_000 - 40_180 + 100 * 11);
    await service.state(bob, at(doc.resultAt, 5));
    assert.equal((await player(bob)).ember, 4_900, '5 loses');
    await service.tick(at(doc.resultAt, 100));
    assert.equal((await player(alice)).ember, 50_000 - 40_180 + 100 * 11, 'not paid twice');
    await remember(round.id);
  });

  await step('Cơ Hội cash ×3: the card shows when it turns over; every slip gets its whole stake × 3', async () => {
    const { round, opened } = await nextRound();
    await service.placeBet(alice, await op(alice), round.id, { 1: 100, 10: 20 }, at(opened, 100));
    await service.placeBet(alice, await op(alice), round.id, { roll2: 30 }, at(opened, 120));
    await service.placeBet(bob, await op(bob), round.id, { 5: 10 }, at(opened, 150));
    const doc = await stored(round.id);
    assert.deepEqual(doc.script.cards, [{ kind: 'cash', value: 3 }]);
    const spinning = await service.state(alice, doc.spinAt);
    assert.equal(spinning.round.spins[0].outcome, 'chance');
    assert.deepEqual(spinning.round.cards, [], 'the card waits');
    assert.equal(spinning.round.chanceAt, doc.chanceAt.toISOString());
    assert.equal(spinning.round.resultAt, null, 'the result time would tell a cash card from a multiplier');
    const card = await service.state(alice, doc.chanceAt);
    assert.equal(card.round.phase, 'chance');
    assert.deepEqual(card.round.cards, [{ kind: 'cash', value: 3 }]);
    assert.equal(card.round.resultAt, doc.resultAt.toISOString());
    assert.equal(card.round.respinAt, null);
    const aliceBefore = (await player(alice)).ember;
    const bobBefore = (await player(bob)).ember;
    await service.state(alice, doc.resultAt);
    assert.equal((await player(alice)).ember, aliceBefore + 150 * 3);
    assert.equal((await player(bob)).ember, bobBefore + 30);
    await remember(round.id);
  });

  await step('Cơ Hội ×5 then 4 Lượt: the respin and the board show on their marks; 4 Lượt pays its total × 5', async () => {
    const { round, opened } = await nextRound();
    await service.placeBet(alice, await op(alice), round.id, { roll4: 10, roll2: 10, 10: 10 }, at(opened, 100));
    await service.placeBet(bob, await op(bob), round.id, { roll4: 20 }, at(opened, 150));
    const doc = await stored(round.id);
    assert.deepEqual(doc.script.spins.map(spin => spin.outcome), ['chance', 'roll4']);
    const card = await service.state(alice, doc.chanceAt);
    assert.deepEqual(card.round.cards, [{ kind: 'multiplier', value: 5 }]);
    assert.equal(card.round.respinAt, doc.respinAt.toISOString());
    assert.equal(card.round.spins.length, 1, 'the respin\'s stop waits');
    assert.equal(card.round.resultAt, null);
    assert.equal(card.round.bonusAt, null);
    const respin = await service.state(alice, doc.respinAt);
    assert.equal(respin.round.phase, 'spinning');
    assert.deepEqual(respin.round.spins, doc.script.spins);
    assert.equal(respin.round.bonusAt, doc.bonusAt.toISOString());
    assert.equal(respin.round.resultAt, null, 'how long the board game runs would show');
    assert.equal(respin.round.board, null);
    const boarded = await service.state(alice, doc.bonusAt);
    assert.equal(boarded.round.phase, 'bonus');
    assert.deepEqual(boarded.round.board, doc.script.board);
    assert.equal(boarded.round.resultAt, doc.resultAt.toISOString());
    assert.equal(doc.resultAt.getTime() - doc.bonusAt.getTime(), logic.boardMs(doc.script.board));
    const multiple = doc.script.board.total * 5;
    const aliceBefore = (await player(alice)).ember;
    const bobBefore = (await player(bob)).ember;
    await service.state(bob, doc.resultAt);
    assert.equal((await player(alice)).ember, aliceBefore + 10 * (multiple + 1), '2 Lượt and 10 lose');
    assert.equal((await player(bob)).ember, bobBefore + 20 * (multiple + 1));
    await remember(round.id);
  });

  await step('Cơ Hội ×2 then Cơ Hội again: a cash card times the multiplier', async () => {
    const { round, opened } = await nextRound();
    await service.placeBet(alice, await op(alice), round.id, { 2: 50, roll4: 10 }, at(opened, 100));
    const doc = await stored(round.id);
    assert.deepEqual(doc.script.spins.map(spin => spin.outcome), ['chance', 'chance']);
    const cash = doc.script.cards[1].value;
    assert.equal(doc.script.cards[1].kind, 'cash');
    const respin = await service.state(alice, doc.respinAt);
    assert.equal(respin.round.chance2At, doc.chance2At.toISOString());
    assert.equal(respin.round.resultAt, doc.resultAt.toISOString(), 'a second card always lasts the same');
    assert.equal(respin.round.cards.length, 1);
    const second = await service.state(alice, doc.chance2At);
    assert.deepEqual(second.round.cards, doc.script.cards);
    const before = (await player(alice)).ember;
    await service.state(alice, doc.resultAt);
    assert.equal((await player(alice)).ember, before + 60 * cash * 2);
    await remember(round.id);
  });

  await step('"Đặt lại" knows the last round; 2 Lượt nobody looks at is settled by the scheduler', async () => {
    const { round, opened } = await nextRound(bob);
    assert.deepEqual((await service.state(alice, at(opened, 10))).lastStakes, { 2: 50, roll4: 10 });
    await service.placeBet(bob, await op(bob), round.id, { roll2: 30, 1: 10 }, at(opened, 100));
    const doc = await stored(round.id);
    assert.equal(doc.script.outcome, 'roll2');
    const before = (await player(bob)).ember;
    await service.tick(doc.resultAt);
    assert.equal((await player(bob)).ember, before + 30 * (doc.script.board.total + 1));
    assert.equal((await stored(round.id)).phase, 'settled');
    await remember(round.id);
  });

  await step('history: the road lists the stops, cards and multiples; the player sees their rounds', async () => {
    const history = await service.history(alice, at(last.endsAt, 1));
    const rows = history.rounds.slice(0, 5);
    assert.deepEqual(rows.map(row => row.outcome), ['roll2', 'chance', 'roll4', 'chance', '10']);
    assert.deepEqual(rows.map(row => row.first), ['roll2', 'chance', 'chance', 'chance', '10']);
    assert.deepEqual([rows[3].cash, rows[3].multiplier, rows[3].multiple], [3, 1, 3]);
    assert.equal(rows[2].multiplier, 5);
    assert.equal(rows[2].multiple % 5, 0);
    assert.equal(rows[1].multiple, rows[1].cash * 2);
    assert.equal(rows[4].multiple, 10);
    const mine = history.mine;
    assert.equal(mine.length, 4);
    assert.deepEqual(mine[0].stakes, { 2: 50, roll4: 10 });
    assert.ok(mine.every(row => row.settled));
  });

  await step('while betting is open a slip comes back with its Ember and Ember moves between spots; neither after the lock', async () => {
    const { round: next, opened } = await nextRound();
    const start = (await player(alice)).ember;
    const first = await service.placeBet(alice, await op(alice), next.id, { 1: 100, roll2: 20 }, at(opened, 100));
    const second = await service.placeBet(alice, await op(alice), next.id, { 10: 50 }, at(opened, 150));
    assert.equal(second.ember, start - 170);
    const back = await service.withdraw(alice, second.bet.id, at(opened, 200));
    assert.equal(back.ember, start - 120, 'the slip came back');
    await assert.rejects(service.withdraw(bob, first.bet.id, at(opened, 220)), code('NOT_FOUND'), 'only the owner takes a slip back');
    const moveOp = { operationId: randomUUID() };
    await service.move(alice, moveOp, next.id, { from: '1', to: '5', amount: 100 }, at(opened, 300));
    await service.move(alice, moveOp, next.id, { from: '1', to: '5', amount: 100 }, at(opened, 310));
    assert.deepEqual((await TycoonBet.findById(first.bet.id).lean()).stakes, { 1: 0, roll2: 20, 5: 100 }, 'moved once, even when sent twice');
    await service.move(alice, { operationId: randomUUID() }, next.id, { revert: moveOp.operationId }, at(opened, 312));
    assert.deepEqual((await TycoonBet.findById(first.bet.id).lean()).stakes, { 1: 100, roll2: 20, 5: 0 }, 'the move is undone');
    await assert.rejects(service.move(alice, { operationId: randomUUID() }, next.id, { from: 'roll2', to: 'roll4', amount: 15 }, at(opened, 320)), code('UNPROCESSABLE'), 'would leave 5 on 2 Lượt');
    await assert.rejects(service.withdraw(alice, first.bet.id, new Date(next.lockAt)), code('TYCOON_BET_LOCKED'));
    await assert.rejects(service.move(alice, { operationId: randomUUID() }, next.id, { from: '1', to: '2', amount: 100 }, new Date(next.lockAt)), code('TYCOON_BET_LOCKED'));
    const doc = await stored(next.id);
    await service.state(alice, doc.resultAt);
    assert.equal((await player(alice)).ember, start - 120 + logic.payoutFor({ 1: 100, roll2: 20 }, doc.script), 'paid by the rules after the undo');
  });

  console.log(`PASS ${results.length} Tỷ Phú Ember scenarios on MongoDB`);
}

main().then(() => mongoose.disconnect(), async error => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
