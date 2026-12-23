'use strict';
// Sàn Ember end to end on a real MongoDB (plan/EMBER_STOCK.md): rounds, the path shown point by point and never
// ahead of the clock, slips with no bet maximum, settlement by the formula, "Đặt lại", history, the watch, the
// scheduler, taking a slip back and moving Ember between Lên and Xuống.
//
//   npm run build && node tests/card-game/stock.mongo.cjs --private-mongo=mongodb://127.0.0.1:27555/stock_test
//
// The database name must start with "stock_test": the run drops it first. Never point this at a shared database.
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');

const arg = process.argv.find(item => item.startsWith('--private-mongo='));
const URI = arg?.slice('--private-mongo='.length);
if (!URI) throw new Error('Pass --private-mongo=mongodb://host:port/stock_test...');
const dbName = new URL(URI).pathname.slice(1);
if (!/^stock_test/.test(dbName)) throw new Error('The database name must start with stock_test');

const root = path.resolve(__dirname, '../../dist');
const stub = (file, exports) => {
  const resolved = require.resolve(path.join(root, file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
// Rounds in turn: a plain session for the watch, +18 %, −100 %, then +250 % (Lên capped at 2×) for the scheduler,
// then flat.
const stock = { enabled: true, bettingMs: 2000, sessionMs: 2000, minBet: 10, chips: [10, 50, 100], force: ['*', '+18', '-100', '+250', '0'] };
const env = new Proxy({ stock }, { get: (target, key) => (key in target ? target[key] : {}) });
stub('config/env.js', { env, isProd: false });
stub('utils/logger.js', { logger: { info() {}, error() {}, debug() {}, warn() {} } });

const { stockService: service } = require(path.join(root, 'services/stock.service.js'));
const logic = require(path.join(root, 'services/stock/logic.js'));
const { StockRound, STOCK_SECRET_FIELDS } = require(path.join(root, 'models/StockRound.js'));
const { StockBet } = require(path.join(root, 'models/StockBet.js'));
const { CardGamePlayer } = require(path.join(root, 'models/CardGamePlayer.js'));

const alice = new mongoose.Types.ObjectId();
const bob = new mongoose.Types.ObjectId();
const code = c => e => { assert.equal(e.code, c, e.message); return true; };
const player = id => CardGamePlayer.findById(id).lean();
const op = async id => ({ operationId: randomUUID(), expectedRevision: (await player(id)).revision });
const at = (base, ms) => new Date(base.getTime() + ms);
const stored = id => StockRound.findById(id).select(STOCK_SECRET_FIELDS).lean();

async function main() {
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 3000, autoIndex: true });
  assert.equal(mongoose.connection.name, dbName);
  await mongoose.connection.dropDatabase();
  await Promise.all([StockRound.init(), StockBet.init(), CardGamePlayer.init()]);
  for (const [id, ember] of [[alice, 50_000], [bob, 5_000]]) {
    await CardGamePlayer.collection.insertOne({
      _id: id, revision: 0, ruleVersion: 1, onboardedAt: new Date().toISOString(), ember, packsSinceLegendary: 0,
      stats: { wins: 0, losses: 0, draws: 0 }, daily: {}, collection: {}, packs: {}, decks: [], receipts: [],
    });
  }
  const results = [];
  const step = async (name, fn) => { await fn(); results.push(name); console.log('  ok  ' + name); };

  // ---- real time: the watch --------------------------------------------------------------------------------------
  await step('while betting is open nothing of the session shows; the watch answers at the opening, then with the points so far', async () => {
    const { round } = await service.state(alice, new Date());
    assert.equal(round.phase, 'betting');
    assert.deepEqual([round.tier, round.points, round.news, round.close, round.fairness.serverSeed], [null, [], null, null, null]);
    assert.ok(round.startAt && round.closeAt && round.endsAt, 'every round runs the same length, so its times are public');
    assert.equal(round.steps, 200);
    const signal = new AbortController().signal;
    const { round: opened } = await service.watch(alice, round.id, signal);
    const late = Date.now() - Date.parse(round.startAt);
    assert.ok(late >= 0 && late < 300, `answered ${late} ms after the opening`);
    assert.equal(opened.phase, 'trading');
    assert.ok(opened.tier, 'the mood shows from the opening');
    assert.equal(opened.points[0], 100_000);
    const doc = await stored(round.id);
    let seen = opened.points.length;
    let answers = 0;
    for (;;) {
      const sentAt = Date.now();
      const { round: live } = await service.watch(alice, round.id, signal);
      const answeredAt = Date.now();
      answers += 1;
      assert.ok(answeredAt - sentAt <= 700, 'about twice a second');
      assert.deepEqual(live.points, doc.script.path.slice(0, live.points.length));
      if (live.phase === 'closed') {
        assert.equal(live.points.length, 201);
        assert.equal(live.close, logic.closeOf(doc.script));
        assert.ok(live.fairness.serverSeed);
        break;
      }
      const allowed = logic.pointsAt(doc.startAt.getTime(), doc.sessionMs, answeredAt);
      assert.ok(live.points.length <= allowed, `${live.points.length} points shown, ${allowed} public`);
      assert.ok(live.points.length >= seen, 'never fewer than before');
      assert.equal(live.close, null);
      assert.equal(live.fairness.serverSeed, null);
      seen = live.points.length;
    }
    assert.ok(answers >= 3 && seen >= 100, `${answers} answers, ${seen} points seen during the session`);
  });

  // ---- fabricated time from here on ------------------------------------------------------------------------------
  const t0 = new Date(Date.now() + 60 * 60_000);
  let round;
  await step('slips on Lên and Xuống debit at once; no bet maximum, only the balance and the minimum', async () => {
    ({ round } = await service.state(alice, t0));
    const first = await service.placeBet(alice, await op(alice), round.id, { up: 1_000 }, at(t0, 100));
    assert.equal(first.bet.status, 'open');
    assert.equal(first.ember, 49_000);
    const big = await service.placeBet(alice, await op(alice), round.id, { up: 40_000, down: 500 }, at(t0, 150));
    assert.equal(big.ember, 49_000 - 40_500, 'a 40 000 Ember slip is fine, both sides at once too');
    await service.placeBet(bob, await op(bob), round.id, { down: 1_000 }, at(t0, 200));
    await assert.rejects(service.placeBet(bob, await op(bob), round.id, { up: 6_000 }, at(t0, 250)), code('CARD_INSUFFICIENT_EMBER'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { sideways: 10 }, at(t0, 300)), code('UNPROCESSABLE'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { up: 5 }, at(t0, 300)), code('UNPROCESSABLE'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { up: 10 }, at(t0, 2000)), code('STOCK_BET_LOCKED'));
    const replay = await op(alice);
    await service.placeBet(alice, replay, round.id, { down: 100 }, at(t0, 400));
    const again = await service.placeBet(alice, replay, round.id, { down: 100 }, at(t0, 450));
    assert.equal(again.ember, 49_000 - 40_500 - 100, 'the same operation debits once');
    await assert.rejects(service.placeBet(alice, replay, round.id, { down: 200 }, at(t0, 450)), code('CONFLICT'));
    assert.equal((await service.state(alice, at(t0, 500))).crowd.players, 2);
  });

  await step('the mood shows at the opening, the points as their time comes, the news on its point, the close and the seed at the close', async () => {
    const doc = await stored(round.id);
    assert.equal(doc.closeAt.getTime() - doc.startAt.getTime(), stock.sessionMs);
    assert.equal(doc.startAt.getTime() - doc.lockAt.getTime(), logic.TIMING.bell);
    const bell = await service.state(alice, new Date(doc.startAt.getTime() - 1));
    assert.equal(bell.round.phase, 'bell');
    assert.deepEqual([bell.round.tier, bell.round.points], [null, []]);
    const mid = await service.state(alice, at(doc.startAt, 1_000));
    assert.equal(mid.round.phase, 'trading');
    assert.equal(mid.round.tier, doc.script.tier);
    assert.equal(mid.round.points.length, 101, 'half the session: the open and 100 points');
    assert.deepEqual(mid.round.points, doc.script.path.slice(0, 101));
    assert.deepEqual(mid.round.news, doc.script.news && doc.script.news.step <= 100 ? doc.script.news : null, 'news only once its point is out');
    assert.equal(mid.round.close, null);
    const before = await service.state(alice, new Date(doc.closeAt.getTime() - 1));
    assert.equal(before.round.points.length, 200, 'the close waits for its mark');
    assert.equal(before.round.fairness.serverSeed, null);
    assert.equal((await player(alice)).ember, 49_000 - 40_500 - 100, 'nothing paid before the close');
  });

  await step('at the close the round pays by the formula: +18 % pays Lên 1.18×, Xuống 0.82×; once only', async () => {
    const doc = await stored(round.id);
    assert.equal(logic.closeOf(doc.script), 118_000);
    const view = await service.state(alice, doc.closeAt);
    assert.equal(view.round.phase, 'closed');
    assert.equal(view.round.close, 118_000);
    assert.deepEqual(view.round.news, doc.script.news, 'the news, if any, is out by the close');
    assert.equal(view.round.points.length, 201);
    assert.equal(createHash('sha256').update(view.round.fairness.serverSeed).digest('hex'), doc.seedCommit);
    const expected = 1_180 + (47_200 + 410) + 82;
    assert.equal((await player(alice)).ember, 49_000 - 40_500 - 100 + expected);
    assert.equal(view.bets.reduce((sum, bet) => sum + bet.payout, 0), expected);
    await service.state(bob, at(doc.closeAt, 10));
    assert.equal((await player(bob)).ember, 4_000 + 820);
    await service.tick(at(doc.closeAt, 100));
    assert.equal((await player(alice)).ember, 49_000 - 40_500 - 100 + expected, 'not paid twice');
    assert.equal((await player(alice)).stockTickets.length, 0);
    const winners = (await service.state(alice, at(doc.closeAt, 500))).crowd.winners;
    assert.ok(winners.some(row => row.me && row.net === expected - 41_600));
    round = { id: round.id, endsAt: doc.endsAt };
  });

  await step('"Đặt lại" knows the last round; a crash to nothing pays Xuống twice its stake and Lên nothing', async () => {
    const next = await service.state(alice, at(round.endsAt, 1));
    assert.notEqual(next.round.id, round.id);
    assert.deepEqual(next.lastStakes, { up: 41_000, down: 600 });
    const opened = new Date(next.round.openAt);
    await service.placeBet(alice, await op(alice), next.round.id, { up: 300, down: 200 }, at(opened, 100));
    const before = (await player(alice)).ember;
    const doc = await stored(next.round.id);
    assert.equal(logic.closeOf(doc.script), 0);
    await service.state(alice, doc.closeAt);
    assert.equal((await player(alice)).ember, before + 400);
    round = { id: next.round.id, endsAt: doc.endsAt };
  });

  await step('history: past sessions with their mood, range, close and small chart; the player sees their rounds', async () => {
    const history = await service.history(alice, at(round.endsAt, 1));
    const listed = history.rounds.find(item => item.id === round.id);
    assert.equal(listed.close, 0);
    assert.equal(listed.open, 100_000);
    assert.equal(listed.low, 0);
    assert.ok(listed.high >= 100_000);
    assert.equal(listed.spark.length, 21);
    assert.equal(listed.spark[20], 0);
    const mine = history.mine.find(item => item.roundId === round.id);
    assert.deepEqual(mine.stakes, { up: 300, down: 200 });
    assert.equal(mine.amount, 500);
    assert.equal(mine.payout, 400);
    assert.equal(mine.close, 0);
    assert.ok(mine.settled);
    assert.equal(history.mine.length, 2);
    const hidden = await service.history(alice, new Date(round.endsAt.getTime() - logic.TIMING.show - 1));
    assert.ok(!hidden.rounds.some(item => item.id === round.id), 'a session is listed from its close');
  });

  await step('a session nobody watches is settled by the scheduler; Lên is capped at 2×', async () => {
    const { round: lonely } = await service.state(bob, at(round.endsAt, 1));
    await service.placeBet(bob, await op(bob), lonely.id, { up: 100, down: 100 }, at(new Date(lonely.openAt), 100));
    const before = (await player(bob)).ember;
    const doc = await stored(lonely.id);
    assert.equal(logic.closeOf(doc.script), 350_000);
    await service.tick(doc.closeAt);
    assert.equal((await player(bob)).ember, before + 200, 'Lên 2×, Xuống nothing');
    assert.equal((await stored(lonely.id)).phase, 'settled');
    round = { id: lonely.id, endsAt: doc.endsAt };
  });

  await step('while betting is open a slip comes back with its Ember and Ember moves between Lên and Xuống; neither after the lock', async () => {
    const { round: next } = await service.state(alice, at(round.endsAt, 1));
    const opened = new Date(next.openAt);
    const start = (await player(alice)).ember;
    const first = await service.placeBet(alice, await op(alice), next.id, { up: 100, down: 20 }, at(opened, 100));
    const second = await service.placeBet(alice, await op(alice), next.id, { down: 50 }, at(opened, 150));
    assert.equal(second.ember, start - 170);
    const back = await service.withdraw(alice, second.bet.id, at(opened, 200));
    assert.equal(back.ember, start - 120, 'the slip came back');
    assert.equal(back.bets.find(bet => bet.id === second.bet.id).status, 'cancelled');
    assert.equal((await service.withdraw(alice, second.bet.id, at(opened, 210))).ember, start - 120, 'taking it back again changes nothing');
    await assert.rejects(service.withdraw(bob, first.bet.id, at(opened, 220)), code('NOT_FOUND'), 'only the owner takes a slip back');
    const moveOp = { operationId: randomUUID() };
    const moved = await service.move(alice, moveOp, next.id, { from: 'up', to: 'down', amount: 100 }, at(opened, 300));
    assert.equal(moved.ember, start - 120, 'a move changes no balance');
    await service.move(alice, moveOp, next.id, { from: 'up', to: 'down', amount: 100 }, at(opened, 310));
    assert.deepEqual((await StockBet.findById(first.bet.id).lean()).stakes, { up: 0, down: 120 }, 'moved once, even when sent twice');
    const undoOp = { operationId: randomUUID() };
    await service.move(alice, undoOp, next.id, { revert: moveOp.operationId }, at(opened, 312));
    await service.move(alice, undoOp, next.id, { revert: moveOp.operationId }, at(opened, 313));
    assert.deepEqual((await StockBet.findById(first.bet.id).lean()).stakes, { up: 100, down: 20 }, 'the move is undone, once');
    await assert.rejects(service.move(alice, { operationId: randomUUID() }, next.id, { from: 'up', to: 'down', amount: 95 }, at(opened, 320)), code('UNPROCESSABLE'), 'would leave 5 on Lên');
    await assert.rejects(service.move(alice, { operationId: randomUUID() }, next.id, { from: 'up', to: 'sideways', amount: 10 }, at(opened, 330)), code('UNPROCESSABLE'));
    await assert.rejects(service.withdraw(alice, first.bet.id, new Date(next.lockAt)), code('STOCK_BET_LOCKED'));
    await assert.rejects(service.move(alice, { operationId: randomUUID() }, next.id, { from: 'up', to: 'down', amount: 100 }, new Date(next.lockAt)), code('STOCK_BET_LOCKED'));
    const doc = await stored(next.id);
    assert.equal(logic.closeOf(doc.script), 100_000);
    await service.state(alice, doc.closeAt);
    assert.equal((await player(alice)).ember, start, 'a flat close gives both sides their stake back; the slip taken back pays nothing');
  });

  console.log(`PASS ${results.length} Sàn Ember scenarios on MongoDB`);
}

main().then(() => mongoose.disconnect(), async error => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
