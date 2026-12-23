'use strict';
// Funky Ember end to end on a real MongoDB (plan/EMBER_FUNKY.md): rounds, what each mark reveals, slips with no bet
// maximum, a lit letter, the glass and ladder picks (only for players on that game, only in the window, the seed's
// choice for anyone who did not pick), the dance, settlement by the rules, "Đặt lại", history, the watch, the
// scheduler, taking a slip back and moving Ember between spots.
//
//   npm run build && node tests/card-game/funky.mongo.cjs --private-mongo=mongodb://127.0.0.1:27555/funky_test
//
// The database name must start with "funky_test": the run drops it first. Never point this at a shared database.
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');

const arg = process.argv.find(item => item.startsWith('--private-mongo='));
const URI = arg?.slice('--private-mongo='.length);
if (!URI) throw new Error('Pass --private-mongo=mongodb://host:port/funky_test...');
const dbName = new URL(URI).pathname.slice(1);
if (!/^funky_test/.test(dbName)) throw new Error('The database name must start with funky_test');

const root = path.resolve(__dirname, '../../dist');
const stub = (file, exports) => {
  const resolved = require.resolve(path.join(root, file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
// Rounds in turn: plain for the watch, a letter lit ×10, Quầy Lửa, Leo Thang, Vũ Trường, 1 for the scheduler, plain.
const funky = { enabled: true, bettingMs: 2000, pickMs: 4000, minBet: 10, chips: [10, 50, 100], force: ['*', 'letter/x10', 'bar', 'ladder', 'disco', '1', '*'] };
const env = new Proxy({ funky }, { get: (target, key) => (key in target ? target[key] : {}) });
stub('config/env.js', { env, isProd: false });
stub('utils/logger.js', { logger: { info() {}, error() {}, debug() {}, warn() {} } });

const { funkyService: service } = require(path.join(root, 'services/funky.service.js'));
const logic = require(path.join(root, 'services/funky/logic.js'));
const { FunkyRound, FUNKY_SECRET_FIELDS } = require(path.join(root, 'models/FunkyRound.js'));
const { FunkyBet } = require(path.join(root, 'models/FunkyBet.js'));
const { FunkyPick } = require(path.join(root, 'models/FunkyPick.js'));
const { CardGamePlayer } = require(path.join(root, 'models/CardGamePlayer.js'));

const alice = new mongoose.Types.ObjectId();
const bob = new mongoose.Types.ObjectId();
const carol = new mongoose.Types.ObjectId();
const code = c => e => { assert.equal(e.code, c, e.message); return true; };
const player = id => CardGamePlayer.findById(id).lean();
const op = async id => ({ operationId: randomUUID(), expectedRevision: (await player(id)).revision });
const at = (base, ms) => new Date(base.getTime() + ms);
const stored = id => FunkyRound.findById(id).select(FUNKY_SECRET_FIELDS).lean();

async function main() {
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 3000, autoIndex: true });
  assert.equal(mongoose.connection.name, dbName);
  await mongoose.connection.dropDatabase();
  await Promise.all([FunkyRound.init(), FunkyBet.init(), FunkyPick.init(), CardGamePlayer.init()]);
  for (const [id, ember] of [[alice, 50_000], [bob, 5_000], [carol, 5_000]]) {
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
  await step('while betting is open nothing of the round shows; the watch answers at the lights, then at the spin', async () => {
    const { round } = await service.state(alice, new Date());
    assert.equal(round.phase, 'betting');
    assert.deepEqual([round.lights, round.spin, round.stopAt, round.resultAt, round.bonus, round.fairness.serverSeed], [null, null, null, null, null, null]);
    const signal = new AbortController().signal;
    const { round: lit } = await service.watch(alice, round.id, signal);
    const late = Date.now() - Date.parse(round.revealAt);
    assert.ok(late >= 0 && late < 300, `answered ${late} ms after the lights`);
    assert.equal(lit.phase, 'lights');
    assert.ok(lit.lights.length >= 1 && lit.lights.length <= 4);
    assert.equal(lit.spin, null, 'the stop waits for the spin');
    const { round: spun } = await service.watch(alice, round.id, signal);
    assert.ok(Date.now() - Date.parse(round.spinAt) < 300);
    assert.equal(spun.phase, 'spinning');
    assert.ok(spun.spin && spun.stopAt);
    assert.equal(spun.spin.outcome, logic.WHEEL[spun.spin.segment]);
    assert.equal(spun.fairness.serverSeed, null);
    last = { id: round.id, endsAt: (await stored(round.id)).endsAt };
    last.endsAt = new Date(Date.now() + 60 * 60_000 - 1);
  });

  await step('slips on many spots debit at once; a lit letter pays 25 × 10 to 1; only the balance and the minimum limit a bet', async () => {
    const { round, opened } = await nextRound();
    const doc = await stored(round.id);
    const letter = doc.script.outcome;
    assert.ok(logic.isLetter(letter));
    const other = logic.LETTERS.find(item => item !== letter);
    const first = await service.placeBet(alice, await op(alice), round.id, { [letter]: 100, 1: 50, bar: 20 }, at(opened, 100));
    assert.equal(first.ember, 50_000 - 170);
    const big = await service.placeBet(alice, await op(alice), round.id, { [other]: 40_000 }, at(opened, 150));
    assert.equal(big.ember, 50_000 - 170 - 40_000, 'a 40 000 Ember chip on one spot is fine');
    await service.placeBet(bob, await op(bob), round.id, { [other]: 100 }, at(opened, 200));
    await assert.rejects(service.placeBet(bob, await op(bob), round.id, { 1: 6_000 }, at(opened, 250)), code('CARD_INSUFFICIENT_EMBER'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { Z: 10 }, at(opened, 300)), code('UNPROCESSABLE'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { 1: 5 }, at(opened, 300)), code('UNPROCESSABLE'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { 1: 10 }, doc.lockAt), code('FUNKY_BET_LOCKED'));
    const replay = await op(alice);
    await service.placeBet(alice, replay, round.id, { vip: 10 }, at(opened, 400));
    assert.equal((await service.placeBet(alice, replay, round.id, { vip: 10 }, at(opened, 450))).ember, 50_000 - 40_180, 'the same operation debits once');
    await assert.rejects(service.placeBet(alice, replay, round.id, { vip: 20 }, at(opened, 450)), code('CONFLICT'));
    // The marks.
    const before = await service.state(alice, new Date(doc.revealAt.getTime() - 1));
    assert.equal(before.round.lights, null);
    const lit = await service.state(alice, doc.revealAt);
    assert.deepEqual(lit.round.lights, doc.script.lights);
    assert.ok(lit.round.lights.some(light => light.segment === doc.script.segment && light.multiplier === 10), 'the stop is lit ×10');
    assert.equal(lit.round.spin, null);
    assert.equal(lit.round.resultAt, null);
    const spinning = await service.state(alice, doc.spinAt);
    assert.deepEqual(spinning.round.spin, { segment: doc.script.segment, offset: doc.script.offset, outcome: letter });
    assert.equal(spinning.round.resultAt, doc.resultAt.toISOString(), 'a letter: the result time gives nothing away');
    assert.equal((await player(alice)).ember, 50_000 - 40_180, 'nothing paid before the result');
    const done = await service.state(alice, doc.resultAt);
    assert.equal(done.round.phase, 'result');
    assert.equal(createHash('sha256').update(done.round.fairness.serverSeed).digest('hex'), doc.seedCommit);
    assert.equal((await player(alice)).ember, 50_000 - 40_180 + 100 * 251);
    await service.state(bob, at(doc.resultAt, 5));
    assert.equal((await player(bob)).ember, 4_900, 'the other letter loses');
    await service.tick(at(doc.resultAt, 100));
    assert.equal((await player(alice)).ember, 50_000 - 40_180 + 100 * 251, 'not paid twice');
    await remember(round.id);
  });

  await step('Quầy Lửa: picks only for players on it and only in the window; the glasses show when it closes; each is paid their glass', async () => {
    const { round, opened } = await nextRound();
    await service.placeBet(alice, await op(alice), round.id, { bar: 100 }, at(opened, 100));
    await service.placeBet(bob, await op(bob), round.id, { bar: 50, 1: 10 }, at(opened, 150));
    await service.placeBet(carol, await op(carol), round.id, { 1: 10 }, at(opened, 160));
    const doc = await stored(round.id);
    assert.equal(doc.script.outcome, 'bar');
    await assert.rejects(service.pick(alice, round.id, 'glass', 2, doc.stopAt), code('FUNKY_PICK_CLOSED'), 'not before the game starts');
    await assert.rejects(service.pick(alice, round.id, 'ladder', 2, doc.bonusAt), code('FUNKY_PICK_CLOSED'), 'no ladder in Quầy Lửa');
    await assert.rejects(service.pick(carol, round.id, 'glass', 1, doc.bonusAt), code('FUNKY_NOT_IN_BONUS'));
    const picked = await service.pick(alice, round.id, 'glass', 2, at(doc.bonusAt, 10));
    assert.deepEqual(picked.picks, { glass: 2, ladder: null });
    await service.pick(alice, round.id, 'glass', 1, at(doc.bonusAt, 20));
    await service.pick(alice, round.id, 'glass', 2, at(doc.bonusAt, 30));
    await assert.rejects(service.pick(alice, round.id, 'glass', 0, doc.pickEndsAt), code('FUNKY_PICK_CLOSED'));
    const choosing = await service.state(alice, at(doc.bonusAt, 40));
    assert.equal(choosing.round.phase, 'bonus');
    assert.deepEqual(choosing.round.bonus, { bar: null }, 'the glasses stay hidden while players choose');
    assert.equal(choosing.round.resultAt, doc.resultAt.toISOString());
    const closed = await service.state(bob, doc.pickEndsAt);
    assert.deepEqual(closed.round.bonus.bar, doc.script.bar);
    const bobGlass = logic.defaultPick(doc.serverSeed, round.id, 'glass', String(bob));
    assert.equal(closed.picks.glass, bobGlass, 'the seed chose for Bob');
    const light = logic.landedLight(doc.script);
    const aliceBefore = (await player(alice)).ember;
    const bobBefore = (await player(bob)).ember;
    await service.state(alice, doc.resultAt);
    assert.equal((await player(alice)).ember, aliceBefore + 100 * (doc.script.bar.values[2] * light + 1));
    assert.equal((await player(bob)).ember, bobBefore + 50 * (doc.script.bar.values[bobGlass] * light + 1), 'Bob paid on the seed\'s glass; his 1 lost');
    await remember(round.id);
  });

  await step('Leo Thang: the balls and the result time stay hidden until the picks close; each is paid their ladder\'s rung', async () => {
    const { round, opened } = await nextRound();
    await service.placeBet(alice, await op(alice), round.id, { ladder: 10 }, at(opened, 100));
    await service.placeBet(bob, await op(bob), round.id, { ladder: 10 }, at(opened, 120));
    const doc = await stored(round.id);
    assert.equal(doc.script.outcome, 'ladder');
    const spinning = await service.state(alice, doc.spinAt);
    assert.equal(spinning.round.resultAt, null, 'how long the balls run would show');
    assert.ok(spinning.round.pickEndsAt);
    await service.pick(alice, round.id, 'ladder', 0, doc.bonusAt);
    await assert.rejects(service.pick(alice, round.id, 'glass', 0, doc.bonusAt), code('FUNKY_PICK_CLOSED'));
    const choosing = await service.state(alice, at(doc.bonusAt, 100));
    assert.deepEqual(choosing.round.bonus, { ladder: null });
    const closed = await service.state(alice, doc.pickEndsAt);
    assert.deepEqual(closed.round.bonus.ladder, doc.script.ladder);
    assert.equal(closed.round.resultAt, doc.resultAt.toISOString());
    const light = logic.landedLight(doc.script);
    const before = (await player(alice)).ember;
    const bobBefore = (await player(bob)).ember;
    await service.tick(doc.resultAt);
    assert.equal((await player(alice)).ember, before + 10 * (doc.script.ladder.results[0] * light + 1));
    const bobLadder = logic.defaultPick(doc.serverSeed, round.id, 'ladder', String(bob));
    assert.equal((await player(bob)).ember, bobBefore + 10 * (doc.script.ladder.results[bobLadder] * light + 1));
    await remember(round.id);
  });

  await step('Vũ Trường: the floor and the dance show when it starts; everyone on it gets the same total', async () => {
    const { round, opened } = await nextRound();
    await service.placeBet(alice, await op(alice), round.id, { disco: 20 }, at(opened, 100));
    await service.placeBet(bob, await op(bob), round.id, { disco: 10, vip: 10 }, at(opened, 120));
    const doc = await stored(round.id);
    assert.equal(doc.script.outcome, 'disco');
    const spinning = await service.state(alice, doc.spinAt);
    assert.deepEqual(spinning.round.bonus, { disco: null });
    assert.equal(spinning.round.resultAt, null, 'how long the dance runs would show');
    assert.equal(spinning.round.pickEndsAt, null);
    await assert.rejects(service.pick(alice, round.id, 'glass', 0, doc.bonusAt), code('FUNKY_PICK_CLOSED'));
    const dancing = await service.state(alice, doc.bonusAt);
    assert.deepEqual(dancing.round.bonus.disco, doc.script.disco);
    assert.equal(dancing.round.resultAt, doc.resultAt.toISOString());
    assert.equal(doc.resultAt.getTime() - doc.bonusAt.getTime(), logic.TIMING.discoIntro + doc.script.disco.steps.length * logic.TIMING.discoStep);
    const multiple = doc.script.disco.total * logic.landedLight(doc.script);
    const before = (await player(alice)).ember;
    const bobBefore = (await player(bob)).ember;
    await service.state(bob, doc.resultAt);
    assert.equal((await player(alice)).ember, before + 20 * (multiple + 1));
    assert.equal((await player(bob)).ember, bobBefore + 10 * (multiple + 1), 'the same total; VIP lost');
    await remember(round.id);
  });

  await step('"Đặt lại" knows the last round; a round nobody looks at is settled by the scheduler', async () => {
    const { round, opened } = await nextRound(bob);
    assert.deepEqual((await service.state(alice, at(opened, 10))).lastStakes, { disco: 20 });
    await service.placeBet(bob, await op(bob), round.id, { 1: 30 }, at(opened, 100));
    const doc = await stored(round.id);
    assert.equal(doc.script.outcome, '1');
    const before = (await player(bob)).ember;
    await service.tick(doc.resultAt);
    assert.equal((await player(bob)).ember, before + 30 * (logic.landedLight(doc.script) + 1));
    assert.equal((await stored(round.id)).phase, 'settled');
    await remember(round.id);
  });

  await step('history: the road lists the stops, lights and best multipliers; the player sees their rounds', async () => {
    const history = await service.history(alice, at(last.endsAt, 1));
    const outcomes = history.rounds.slice(0, 5).map(row => row.outcome);
    assert.equal(outcomes[0], '1');
    assert.equal(outcomes[1], 'disco');
    assert.equal(outcomes[2], 'ladder');
    assert.equal(outcomes[3], 'bar');
    assert.ok(logic.isLetter(outcomes[4]));
    assert.equal(history.rounds[4].light, 10);
    assert.equal(history.rounds[4].best, 250);
    const mine = history.mine;
    assert.equal(mine.length, 4);
    assert.deepEqual(mine[0].stakes, { disco: 20 });
    assert.ok(mine.every(row => row.settled));
  });

  await step('while betting is open a slip comes back with its Ember and Ember moves between spots; neither after the lock', async () => {
    const { round: next, opened } = await nextRound();
    const start = (await player(alice)).ember;
    const first = await service.placeBet(alice, await op(alice), next.id, { 1: 100, F: 20 }, at(opened, 100));
    const second = await service.placeBet(alice, await op(alice), next.id, { vip: 50 }, at(opened, 150));
    assert.equal(second.ember, start - 170);
    const back = await service.withdraw(alice, second.bet.id, at(opened, 200));
    assert.equal(back.ember, start - 120, 'the slip came back');
    await assert.rejects(service.withdraw(bob, first.bet.id, at(opened, 220)), code('NOT_FOUND'), 'only the owner takes a slip back');
    const moveOp = { operationId: randomUUID() };
    await service.move(alice, moveOp, next.id, { from: '1', to: 'bar', amount: 100 }, at(opened, 300));
    await service.move(alice, moveOp, next.id, { from: '1', to: 'bar', amount: 100 }, at(opened, 310));
    assert.deepEqual((await FunkyBet.findById(first.bet.id).lean()).stakes, { 1: 0, F: 20, bar: 100 }, 'moved once, even when sent twice');
    await service.move(alice, { operationId: randomUUID() }, next.id, { revert: moveOp.operationId }, at(opened, 312));
    assert.deepEqual((await FunkyBet.findById(first.bet.id).lean()).stakes, { 1: 100, F: 20, bar: 0 }, 'the move is undone');
    await assert.rejects(service.move(alice, { operationId: randomUUID() }, next.id, { from: 'F', to: 'U', amount: 15 }, at(opened, 320)), code('UNPROCESSABLE'), 'would leave 5 on F');
    await assert.rejects(service.withdraw(alice, first.bet.id, new Date(next.lockAt)), code('FUNKY_BET_LOCKED'));
    await assert.rejects(service.move(alice, { operationId: randomUUID() }, next.id, { from: '1', to: 'U', amount: 100 }, new Date(next.lockAt)), code('FUNKY_BET_LOCKED'));
    const doc = await stored(next.id);
    await service.state(alice, doc.resultAt);
    const picks = { glass: logic.defaultPick(doc.serverSeed, next.id, 'glass', String(alice)), ladder: logic.defaultPick(doc.serverSeed, next.id, 'ladder', String(alice)) };
    assert.equal((await player(alice)).ember, start - 120 + logic.payoutFor({ 1: 100, F: 20 }, doc.script, picks), 'paid by the rules after the undo');
  });

  console.log(`PASS ${results.length} Funky Ember scenarios on MongoDB`);
}

main().then(() => mongoose.disconnect(), async error => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
