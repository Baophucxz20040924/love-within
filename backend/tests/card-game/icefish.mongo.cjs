'use strict';
// Câu Cá Băng end to end on a real MongoDB (plan/EMBER_ICEFISH.md): rounds, what each mark reveals, slips with no
// bet maximum, a boosted leaf, a boosted Cá Đỏ, a plain fish, settlement by the rules, "Đặt lại", history, the watch,
// the scheduler, taking a slip back and moving Ember between spots.
//
//   npm run build && node tests/card-game/icefish.mongo.cjs --private-mongo=mongodb://127.0.0.1:27555/icefish_test
//
// The database name must start with "icefish_test": the run drops it first. Never point this at a shared database.
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');

const arg = process.argv.find(item => item.startsWith('--private-mongo='));
const URI = arg?.slice('--private-mongo='.length);
if (!URI) throw new Error('Pass --private-mongo=mongodb://host:port/icefish_test...');
const dbName = new URL(URI).pathname.slice(1);
if (!/^icefish_test/.test(dbName)) throw new Error('The database name must start with icefish_test');

const root = path.resolve(__dirname, '../../dist');
const stub = (file, exports) => {
  const resolved = require.resolve(path.join(root, file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
// Rounds in turn: plain for the watch, a leaf boosted ×10, Cá Đỏ boosted ×5, Cá Xanh, Cá Cam, a leaf for the scheduler, plain.
const icefish = { enabled: true, bettingMs: 2000, minBet: 10, chips: [10, 50, 100], force: ['*', 'leaf/x10', 'red/x5', 'blue', 'orange', 'leaf', '*'] };
const env = new Proxy({ icefish }, { get: (target, key) => (key in target ? target[key] : {}) });
stub('config/env.js', { env, isProd: false });
stub('utils/logger.js', { logger: { info() {}, error() {}, debug() {}, warn() {} } });

const { icefishService: service } = require(path.join(root, 'services/icefish.service.js'));
const logic = require(path.join(root, 'services/icefish/logic.js'));
const { IcefishRound, ICEFISH_SECRET_FIELDS } = require(path.join(root, 'models/IcefishRound.js'));
const { IcefishBet } = require(path.join(root, 'models/IcefishBet.js'));
const { CardGamePlayer } = require(path.join(root, 'models/CardGamePlayer.js'));

const alice = new mongoose.Types.ObjectId();
const bob = new mongoose.Types.ObjectId();
const code = c => e => { assert.equal(e.code, c, e.message); return true; };
const player = id => CardGamePlayer.findById(id).lean();
const op = async id => ({ operationId: randomUUID(), expectedRevision: (await player(id)).revision });
const at = (base, ms) => new Date(base.getTime() + ms);
const stored = id => IcefishRound.findById(id).select(ICEFISH_SECRET_FIELDS).lean();

async function main() {
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 3000, autoIndex: true });
  assert.equal(mongoose.connection.name, dbName);
  await mongoose.connection.dropDatabase();
  await Promise.all([IcefishRound.init(), IcefishBet.init(), CardGamePlayer.init()]);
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
  await step('while betting is open nothing of the round shows; the watch answers at the boosts, then at the spin', async () => {
    const { round } = await service.state(alice, new Date());
    assert.equal(round.phase, 'betting');
    assert.deepEqual([round.boosts, round.spin, round.stopAt, round.resultAt, round.fishing, round.fairness.serverSeed], [null, null, null, null, null, null]);
    const signal = new AbortController().signal;
    const { round: boosted } = await service.watch(alice, round.id, signal);
    const late = Date.now() - Date.parse(round.revealAt);
    assert.ok(late >= 0 && late < 300, `answered ${late} ms after the boosts`);
    assert.equal(boosted.phase, 'boosts');
    assert.ok(logic.isLeaf(logic.WHEEL[boosted.boosts.leaf.segment]));
    assert.equal(boosted.spin, null, 'the stop waits for the spin');
    assert.equal(boosted.resultAt, null, 'the round length would tell a leaf from a fish');
    const { round: spun } = await service.watch(alice, round.id, signal);
    assert.ok(Date.now() - Date.parse(round.spinAt) < 300);
    assert.equal(spun.phase, 'spinning');
    assert.ok(spun.spin && spun.stopAt);
    assert.equal(Boolean(spun.resultAt), logic.isLeaf(spun.spin.outcome), 'a leaf round shows its result time with the stop, a fish round waits for the lake');
    assert.equal(spun.spin.outcome, logic.WHEEL[spun.spin.segment]);
    assert.equal(spun.fairness.serverSeed, null);
    last = { id: round.id, endsAt: new Date(Date.now() + 60 * 60_000 - 1) };
  });

  await step('slips debit at once; a leaf boosted ×10 pays 10 to 1, the other leaf loses; only the balance and the minimum limit a bet', async () => {
    const { round, opened } = await nextRound();
    const doc = await stored(round.id);
    const leaf = doc.script.outcome;
    assert.ok(logic.isLeaf(leaf));
    const other = leaf === 'leaf1' ? 'leaf2' : 'leaf1';
    const first = await service.placeBet(alice, await op(alice), round.id, { [leaf]: 100, red: 20, blue: 20, orange: 20 }, at(opened, 100));
    assert.equal(first.ember, 50_000 - 160);
    const big = await service.placeBet(alice, await op(alice), round.id, { [other]: 40_000 }, at(opened, 150));
    assert.equal(big.ember, 50_000 - 160 - 40_000, 'a 40 000 Ember chip on one spot is fine');
    await service.placeBet(bob, await op(bob), round.id, { [other]: 100 }, at(opened, 200));
    await assert.rejects(service.placeBet(bob, await op(bob), round.id, { leaf1: 6_000 }, at(opened, 250)), code('CARD_INSUFFICIENT_EMBER'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { shark: 10 }, at(opened, 300)), code('UNPROCESSABLE'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { red: 5 }, at(opened, 300)), code('UNPROCESSABLE'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { red: 10 }, doc.lockAt), code('ICEFISH_BET_LOCKED'));
    const replay = await op(alice);
    await service.placeBet(alice, replay, round.id, { red: 10 }, at(opened, 400));
    assert.equal((await service.placeBet(alice, replay, round.id, { red: 10 }, at(opened, 450))).ember, 50_000 - 40_170, 'the same operation debits once');
    await assert.rejects(service.placeBet(alice, replay, round.id, { red: 20 }, at(opened, 450)), code('CONFLICT'));
    // The marks.
    const before = await service.state(alice, new Date(doc.revealAt.getTime() - 1));
    assert.equal(before.round.boosts, null);
    const lit = await service.state(alice, doc.revealAt);
    assert.deepEqual(lit.round.boosts, { leaf: doc.script.leafBoost, fish: doc.script.fishBoost });
    assert.deepEqual(lit.round.boosts.leaf, { segment: doc.script.segment, multiplier: 10 }, 'the stop is boosted ×10');
    assert.equal(lit.round.spin, null);
    const spinning = await service.state(alice, doc.spinAt);
    assert.deepEqual(spinning.round.spin, { segment: doc.script.segment, offset: doc.script.offset, outcome: leaf });
    assert.equal(spinning.round.resultAt, doc.resultAt.toISOString());
    assert.equal(spinning.round.bonusAt, null);
    assert.equal((await player(alice)).ember, 50_000 - 40_170, 'nothing paid before the result');
    const done = await service.state(alice, doc.resultAt);
    assert.equal(done.round.phase, 'result');
    assert.equal(createHash('sha256').update(done.round.fairness.serverSeed).digest('hex'), doc.seedCommit);
    assert.equal((await player(alice)).ember, 50_000 - 40_170 + 100 * 11);
    await service.state(bob, at(doc.resultAt, 5));
    assert.equal((await player(bob)).ember, 4_900, 'the other leaf loses');
    await service.tick(at(doc.resultAt, 100));
    assert.equal((await player(alice)).ember, 50_000 - 40_170 + 100 * 11, 'not paid twice');
    await remember(round.id);
  });

  await step('Cá Đỏ boosted ×5: the fishing game shows when it starts; everyone on Cá Đỏ gets the fish times the boost', async () => {
    const { round, opened } = await nextRound();
    await service.placeBet(alice, await op(alice), round.id, { red: 100, blue: 10, orange: 10 }, at(opened, 100));
    await service.placeBet(bob, await op(bob), round.id, { red: 10, leaf1: 10 }, at(opened, 150));
    const doc = await stored(round.id);
    assert.equal(doc.script.outcome, 'red');
    assert.deepEqual(doc.script.fishBoost, { fish: 'red', multiplier: 5 });
    const spinning = await service.state(alice, doc.spinAt);
    assert.equal(spinning.round.fishing, null, 'the fish waits for the lake');
    assert.equal(spinning.round.bonusAt, doc.bonusAt.toISOString());
    assert.equal(spinning.round.resultAt, null, 'how long the reel takes would tell how big the fish is');
    const fishing = await service.state(alice, doc.bonusAt);
    assert.equal(fishing.round.phase, 'fishing');
    assert.deepEqual(fishing.round.fishing, doc.script.fishing);
    assert.equal(fishing.round.resultAt, doc.resultAt.toISOString());
    assert.equal(doc.script.fishing.multiplier, doc.script.fishing.value * 5);
    assert.equal(doc.resultAt.getTime() - doc.bonusAt.getTime(), logic.TIMING.lake + logic.TIMING.bite + logic.reelMs(doc.script.fishing) + logic.TIMING.catch);
    const multiple = doc.script.fishing.multiplier;
    const aliceBefore = (await player(alice)).ember;
    const bobBefore = (await player(bob)).ember;
    await service.state(bob, doc.resultAt);
    assert.equal((await player(alice)).ember, aliceBefore + 100 * (multiple + 1), 'the other fish lose');
    assert.equal((await player(bob)).ember, bobBefore + 10 * (multiple + 1), 'the same fish for Bob; his leaf lost');
    await remember(round.id);
  });

  await step('Cá Xanh and Cá Cam pay their fish to 1 (times a boost only when that fish drew it)', async () => {
    for (const fish of ['blue', 'orange']) {
      const { round, opened } = await nextRound();
      await service.placeBet(alice, await op(alice), round.id, { blue: 20, orange: 20, red: 20 }, at(opened, 100));
      const doc = await stored(round.id);
      assert.equal(doc.script.outcome, fish);
      const boost = doc.script.fishBoost?.fish === fish ? doc.script.fishBoost.multiplier : 1;
      assert.equal(doc.script.fishing.multiplier, doc.script.fishing.value * boost);
      const before = (await player(alice)).ember;
      await service.state(alice, doc.resultAt);
      assert.equal((await player(alice)).ember, before + 20 * (doc.script.fishing.multiplier + 1), fish);
      await remember(round.id);
    }
  });

  await step('"Đặt lại" knows the last round; a round nobody looks at is settled by the scheduler', async () => {
    const { round, opened } = await nextRound(bob);
    assert.deepEqual((await service.state(alice, at(opened, 10))).lastStakes, { blue: 20, orange: 20, red: 20 });
    await service.placeBet(bob, await op(bob), round.id, { leaf1: 30, leaf2: 30 }, at(opened, 100));
    const doc = await stored(round.id);
    assert.ok(logic.isLeaf(doc.script.outcome));
    const before = (await player(bob)).ember;
    await service.tick(doc.resultAt);
    assert.equal((await player(bob)).ember, before + 30 * (logic.landedBoost(doc.script) + 1));
    assert.equal((await stored(round.id)).phase, 'settled');
    await remember(round.id);
  });

  await step('history: the road lists the stops, boosts and multiples; the player sees their rounds', async () => {
    const history = await service.history(alice, at(last.endsAt, 1));
    const rows = history.rounds.slice(0, 5);
    assert.ok(logic.isLeaf(rows[0].outcome));
    assert.deepEqual(rows.slice(1, 4).map(row => row.outcome), ['orange', 'blue', 'red']);
    assert.ok(logic.isLeaf(rows[4].outcome));
    assert.deepEqual([rows[4].boost, rows[4].multiple], [10, 10]);
    assert.equal(rows[3].boost, 5);
    assert.ok(rows[3].multiple >= 50 && rows[3].multiple % 5 === 0);
    const mine = history.mine;
    assert.equal(mine.length, 4);
    assert.deepEqual(mine[0].stakes, { blue: 20, orange: 20, red: 20 });
    assert.ok(mine.every(row => row.settled));
  });

  await step('while betting is open a slip comes back with its Ember and Ember moves between spots; neither after the lock', async () => {
    const { round: next, opened } = await nextRound();
    const start = (await player(alice)).ember;
    const first = await service.placeBet(alice, await op(alice), next.id, { leaf1: 100, red: 20 }, at(opened, 100));
    const second = await service.placeBet(alice, await op(alice), next.id, { blue: 50 }, at(opened, 150));
    assert.equal(second.ember, start - 170);
    const back = await service.withdraw(alice, second.bet.id, at(opened, 200));
    assert.equal(back.ember, start - 120, 'the slip came back');
    await assert.rejects(service.withdraw(bob, first.bet.id, at(opened, 220)), code('NOT_FOUND'), 'only the owner takes a slip back');
    const moveOp = { operationId: randomUUID() };
    await service.move(alice, moveOp, next.id, { from: 'leaf1', to: 'leaf2', amount: 100 }, at(opened, 300));
    await service.move(alice, moveOp, next.id, { from: 'leaf1', to: 'leaf2', amount: 100 }, at(opened, 310));
    assert.deepEqual((await IcefishBet.findById(first.bet.id).lean()).stakes, { leaf1: 0, red: 20, leaf2: 100 }, 'moved once, even when sent twice');
    await service.move(alice, { operationId: randomUUID() }, next.id, { revert: moveOp.operationId }, at(opened, 312));
    assert.deepEqual((await IcefishBet.findById(first.bet.id).lean()).stakes, { leaf1: 100, red: 20, leaf2: 0 }, 'the move is undone');
    await assert.rejects(service.move(alice, { operationId: randomUUID() }, next.id, { from: 'red', to: 'blue', amount: 15 }, at(opened, 320)), code('UNPROCESSABLE'), 'would leave 5 on Cá Đỏ');
    await assert.rejects(service.withdraw(alice, first.bet.id, new Date(next.lockAt)), code('ICEFISH_BET_LOCKED'));
    await assert.rejects(service.move(alice, { operationId: randomUUID() }, next.id, { from: 'leaf1', to: 'blue', amount: 100 }, new Date(next.lockAt)), code('ICEFISH_BET_LOCKED'));
    const doc = await stored(next.id);
    await service.state(alice, doc.resultAt);
    assert.equal((await player(alice)).ember, start - 120 + logic.payoutFor({ leaf1: 100, red: 20 }, doc.script), 'paid by the rules after the undo');
  });

  console.log(`PASS ${results.length} Câu Cá Băng scenarios on MongoDB`);
}

main().then(() => mongoose.disconnect(), async error => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
