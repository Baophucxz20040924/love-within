'use strict';
// Crazy Ember end to end on a real MongoDB (plan/EMBER_WHEEL.md): rounds, what each mark reveals, slips, bonus picks,
// settlement, the watch, the scheduler.
//
//   npm run build && node tests/card-game/crazy.mongo.cjs --private-mongo=mongodb://127.0.0.1:27555/crazy_test
//
// The database name must start with "crazy_test": the run drops it first. Never point this at a shared database.
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');

const arg = process.argv.find(item => item.startsWith('--private-mongo='));
const URI = arg?.slice('--private-mongo='.length);
if (!URI) throw new Error('Pass --private-mongo=mongodb://host:port/crazy_test...');
const dbName = new URL(URI).pathname.slice(1);
if (!/^crazy_test/.test(dbName)) throw new Error('The database name must start with crazy_test');

const root = path.resolve(__dirname, '../../dist');
const stub = (file, exports) => {
  const resolved = require.resolve(path.join(root, file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
// The wheel stops on these kinds in turn: a number for the watch, then each pick game, then a number.
const crazy = { enabled: true, bettingMs: 2000, pickMs: 3000, minBet: 10, chips: [10, 50, 100], forceOutcomes: ['5', 'chests', 'crazy', 'coin'] };
const env = new Proxy({ crazy }, { get: (target, key) => (key in target ? target[key] : {}) });
stub('config/env.js', { env, isProd: false });
stub('utils/logger.js', { logger: { info() {}, error() {}, debug() {}, warn() {} } });

const { crazyService: service } = require(path.join(root, 'services/crazy.service.js'));
const logic = require(path.join(root, 'services/crazy/logic.js'));
const { CrazyRound, CRAZY_SECRET_FIELDS } = require(path.join(root, 'models/CrazyRound.js'));
const { CrazyBet } = require(path.join(root, 'models/CrazyBet.js'));
const { CrazyPick } = require(path.join(root, 'models/CrazyPick.js'));
const { CardGamePlayer } = require(path.join(root, 'models/CardGamePlayer.js'));

const alice = new mongoose.Types.ObjectId();
const bob = new mongoose.Types.ObjectId();
const carol = new mongoose.Types.ObjectId();
const CAROL_EMBER = 46_487_467_575;
const code = c => e => { assert.equal(e.code, c, e.message); return true; };
const player = id => CardGamePlayer.findById(id).lean();
const op = async id => ({ operationId: randomUUID(), expectedRevision: (await player(id)).revision });
const at = (base, ms) => new Date(base.getTime() + ms);
const stored = id => CrazyRound.findById(id).select(CRAZY_SECRET_FIELDS).lean();

async function main() {
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 3000, autoIndex: true });
  assert.equal(mongoose.connection.name, dbName);
  await mongoose.connection.dropDatabase();
  await Promise.all([CrazyRound.init(), CrazyBet.init(), CrazyPick.init(), CardGamePlayer.init()]);
  for (const id of [alice, bob, carol]) {
    await CardGamePlayer.collection.insertOne({
      _id: id, revision: 0, ruleVersion: 1, onboardedAt: new Date().toISOString(), ember: id === carol ? CAROL_EMBER : 5000, packsSinceLegendary: 0,
      stats: { wins: 0, losses: 0, draws: 0 }, daily: {}, collection: {}, packs: {}, decks: [], receipts: [],
    });
  }
  const results = [];
  const step = async (name, fn) => { await fn(); results.push(name); console.log('  ok  ' + name); };

  // ---- real time: the watch --------------------------------------------------------------------------------------
  await step('nothing of the spin shows while betting is open; the watch answers at the reveal with it', async () => {
    const { round } = await service.state(alice, new Date());
    assert.equal(round.phase, 'betting');
    assert.equal(round.spin, null);
    assert.deepEqual([round.stopAt, round.bonusAt, round.resultAt, round.endsAt], [null, null, null, null], 'no later times: their length would give the segment away');
    assert.equal(round.fairness.serverSeed, null);
    const { round: revealed } = await service.watch(alice, round.id, new AbortController().signal);
    const late = Date.now() - Date.parse(round.revealAt);
    assert.ok(late >= 0 && late < 300, `answered ${late} ms after the reveal`);
    assert.equal(revealed.spin.outcome, '5');
    assert.ok(revealed.stopAt && revealed.resultAt && revealed.endsAt);
    assert.equal(revealed.fairness.serverSeed, null, 'the seed waits for the result');
  });

  // ---- fabricated time from here on ------------------------------------------------------------------------------
  const t0 = new Date(Date.now() + 60 * 60_000);
  let round;
  await step('slips on several spots debit at once', async () => {
    ({ round } = await service.state(alice, t0));
    const first = await service.placeBet(alice, await op(alice), round.id, { chests: 100, 5: 50 }, at(t0, 100));
    assert.equal(first.bet.status, 'open');
    assert.equal(first.ember, 4850);
    await service.placeBet(bob, await op(bob), round.id, { 1: 100 }, at(t0, 200));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { coin: 5 }, at(t0, 300)), code('UNPROCESSABLE'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { 10: 10 }, at(t0, 2000)), code('CRAZY_BET_LOCKED'));
    assert.equal((await service.state(alice, at(t0, 400))).crowd.players, 2);
  });

  await step('Săn Rương: only backers pick, inside the window; the chests stay covered until it closes', async () => {
    const doc = await stored(round.id);
    assert.equal(doc.outcome, 'chests');
    const bonusAt = doc.bonusAt.getTime();
    const pickEndsAt = doc.pickEndsAt.getTime();
    await assert.rejects(service.pick(alice, round.id, 'chest', 7, new Date(bonusAt - 1)), code('CRAZY_PICK_CLOSED'));
    const picking = await service.state(alice, new Date(bonusAt + 100));
    assert.equal(picking.round.phase, 'bonus');
    assert.deepEqual(picking.round.bonus, { chests: { grid: null } });
    assert.equal(picking.round.resultAt, null, 'no result time while picking');
    assert.deepEqual((await service.pick(alice, round.id, 'chest', 7, new Date(bonusAt + 200))).picks, { chest: 7, flap: null });
    await assert.rejects(service.pick(bob, round.id, 'chest', 3, new Date(bonusAt + 200)), code('CRAZY_NOT_IN_BONUS'));
    await assert.rejects(service.pick(alice, round.id, 'chest', 108, new Date(bonusAt + 200)), code('UNPROCESSABLE'));
    await assert.rejects(service.pick(alice, round.id, 'flap', 1, new Date(bonusAt + 200)), code('CRAZY_PICK_CLOSED'), 'not this game');
    await assert.rejects(service.pick(alice, round.id, 'chest', 8, new Date(pickEndsAt)), code('CRAZY_PICK_CLOSED'));
    const open = await service.state(alice, new Date(pickEndsAt + 10));
    assert.deepEqual(open.round.bonus.chests.grid, doc.script.chests.grid);
    assert.ok(open.round.resultAt);
  });

  await step('the result pays Alice by her chest (and the slot if it landed on Săn Rương); Bob loses; once only', async () => {
    const doc = await stored(round.id);
    const resultAt = doc.resultAt;
    const view = await service.state(alice, at(resultAt, 0));
    assert.equal(view.round.phase, 'result');
    assert.equal(createHash('sha256').update(view.round.fairness.serverSeed).digest('hex'), doc.seedCommit);
    const expected = logic.payoutFor({ 1: 0, 2: 0, 5: 50, 10: 0, coin: 0, chests: 100, pachinko: 0, crazy: 0 }, doc.script, { chest: 7, flap: 'gold' });
    const boost = doc.script.top.hit && doc.script.top.spot === 'chests' ? doc.script.top.multiplier : 1;
    assert.equal(expected, 100 * (doc.script.chests.grid[7] * boost + 1));
    assert.equal((await player(alice)).ember, 4850 + expected);
    await service.state(bob, at(resultAt, 10));
    assert.equal((await player(bob)).ember, 4900);
    await service.tick(at(resultAt, 100));
    assert.equal((await player(alice)).ember, 4850 + expected, 'not paid twice');
    assert.equal((await player(alice)).crazyTickets.length, 0);
    round = { ...round, endsAt: doc.endsAt };
  });

  await step('Lò Lửa Lớn: no pick means the seed picks; the spins stay hidden until the window closes', async () => {
    const next = await service.state(alice, at(round.endsAt, 1));
    assert.notEqual(next.round.id, round.id);
    assert.deepEqual(next.lastStakes, { 1: 0, 2: 0, 5: 50, 10: 0, coin: 0, chests: 100, pachinko: 0, crazy: 0 }, '"Đặt lại" knows the last round');
    const opened = new Date(next.round.openAt);
    await service.placeBet(alice, await op(alice), next.round.id, { crazy: 10 }, at(opened, 100));
    const before = (await player(alice)).ember;
    const doc = await stored(next.round.id);
    assert.equal(doc.outcome, 'crazy');
    const picking = await service.state(alice, new Date(doc.bonusAt.getTime() + 100));
    assert.deepEqual(picking.round.bonus, { bigWheel: null });
    assert.deepEqual(picking.picks, { chest: null, flap: null });
    const after = await service.state(alice, new Date(doc.pickEndsAt.getTime()));
    const flap = logic.FLAPPERS[logic.defaultPick(doc.serverSeed, next.round.id, 'flap', String(alice))];
    assert.equal(after.picks.flap, flap);
    assert.deepEqual(after.round.bonus.bigWheel, doc.script.bigWheel);
    await service.state(alice, doc.resultAt);
    const boost = doc.script.top.hit && doc.script.top.spot === 'crazy' ? doc.script.top.multiplier : 1;
    assert.equal((await player(alice)).ember, before + 10 * (doc.script.bigWheel.results[flap] * boost + 1));
    round = { id: next.round.id, endsAt: doc.endsAt };
  });

  await step('history: the road lists finished rounds with their best multiplier; the player sees their rounds', async () => {
    const history = await service.history(alice);
    const ids = history.rounds.map(item => item.id);
    assert.ok(ids.includes(round.id));
    const listed = history.rounds.find(item => item.id === round.id);
    assert.equal(listed.outcome, 'crazy');
    assert.ok(listed.best >= 10);
    assert.equal(history.mine.find(item => item.roundId === round.id).amount, 10);
  });

  await step('a round nobody looks at is settled by the scheduler', async () => {
    const { round: lonely } = await service.state(bob, at(round.endsAt, 1));
    await service.placeBet(bob, await op(bob), lonely.id, { coin: 20 }, at(new Date(lonely.openAt), 100));
    const before = (await player(bob)).ember;
    const doc = await stored(lonely.id);
    assert.equal(doc.outcome, 'coin');
    await service.tick(doc.resultAt);
    const boost = doc.script.top.hit && doc.script.top.spot === 'coin' ? doc.script.top.multiplier : 1;
    assert.equal((await player(bob)).ember, before + 20 * (doc.script.coin[doc.script.coin.side] * boost + 1));
    assert.equal((await stored(lonely.id)).phase, 'settled');
    round = { id: lonely.id, endsAt: doc.endsAt };
  });

  await step('while betting is open a slip comes back with its Ember and Ember moves between spots; neither after the lock', async () => {
    const { round: next } = await service.state(alice, at(round.endsAt, 1));
    const opened = new Date(next.openAt);
    const start = (await player(alice)).ember;
    await service.placeBet(alice, await op(alice), next.id, { 1: 50, 2: 20 }, at(opened, 100));
    const second = await service.placeBet(alice, await op(alice), next.id, { coin: 30 }, at(opened, 150));
    assert.equal((await service.withdraw(alice, second.bet.id, at(opened, 200))).ember, start - 70);
    const moved = await service.move(alice, { operationId: randomUUID() }, next.id, { from: '1', to: '5', amount: 50 }, at(opened, 300));
    assert.equal(moved.ember, start - 70, 'a move changes no balance');
    await assert.rejects(service.move(alice, { operationId: randomUUID() }, next.id, { from: '5', to: 'crazy', amount: 50 }, new Date(next.lockAt)), code('CRAZY_BET_LOCKED'));
    const doc = await stored(next.id);
    assert.equal(doc.outcome, '5');
    await service.state(alice, doc.resultAt);
    const stakes = { 1: 0, 2: 20, 5: 50, 10: 0, coin: 0, chests: 0, pachinko: 0, crazy: 0 };
    assert.equal((await player(alice)).ember, start - 70 + logic.payoutFor(stakes, doc.script, { chest: 0, flap: 'gold' }));
  });

  await step('no bet limit: billions are taken and paid in full, and only the balance stops a slip', async () => {
    const last = await CrazyRound.findOne().sort({ openAt: -1 }).select(CRAZY_SECRET_FIELDS).lean();
    const { round: next } = await service.state(carol, at(last.endsAt, 1));
    const opened = new Date(next.openAt);
    const left = CAROL_EMBER - 46_000_000_000 - 487_000_001;
    assert.equal((await service.placeBet(carol, await op(carol), next.id, { chests: 46_000_000_000, 1: 487_000_001 }, at(opened, 100))).ember, left);
    await assert.rejects(service.placeBet(carol, await op(carol), next.id, { 1: left + 1 }, at(opened, 200)), code('CARD_INSUFFICIENT_EMBER'));
    // Two amounts that are whole numbers each but not together.
    await assert.rejects(service.placeBet(carol, await op(carol), next.id, { 1: Number.MAX_SAFE_INTEGER, 2: 10 }, at(opened, 300)), code('UNPROCESSABLE'));
    const doc = await stored(next.id);
    assert.equal(doc.outcome, 'chests');
    await service.pick(carol, next.id, 'chest', 7, at(doc.bonusAt, 200));
    await service.state(carol, doc.resultAt);
    const boost = doc.script.top.hit && doc.script.top.spot === 'chests' ? doc.script.top.multiplier : 1;
    assert.equal((await player(carol)).ember, left + 46_000_000_000 * (doc.script.chests.grid[7] * boost + 1));
  });

  console.log(`PASS ${results.length} Crazy Ember scenarios on MongoDB`);
}

main().then(() => mongoose.disconnect(), async error => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
