'use strict';
// Funky Ember end to end on a real MongoDB (plan/EMBER_FUNKY.md): rounds, what each mark reveals, slips with no bet
// maximum, a lit letter, the glass and ladder picks (only for players on that game, only in the window, the seed's
// choice for anyone who did not pick), the dance, settlement by the rules, "Đặt lại", history, the watch, the
// scheduler, taking a slip back and moving Ember between spots, the operator's steer with its command and admin endpoints.
//
//   npm run build && node tests/card-game/funky.mongo.cjs --private-mongo=mongodb://127.0.0.1:27555/funky_test
//
// The database name must start with "funky_test": the run drops it first. Never point this at a shared database.
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const express = require('express');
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
const jwt = { accessSecret: 'a'.repeat(40), refreshSecret: 'b'.repeat(40), accessTtl: '15m', refreshTtl: '30d' };
const env = new Proxy({ funky, jwt }, { get: (target, key) => (key in target ? target[key] : {}) });
stub('config/env.js', { env, isProd: false });
stub('utils/logger.js', { logger: { info() {}, error() {}, debug() {}, warn() {} } });

const { funkyService: service } = require(path.join(root, 'services/funky.service.js'));
const logic = require(path.join(root, 'services/funky/logic.js'));
const { FunkyRound, FUNKY_SECRET_FIELDS } = require(path.join(root, 'models/FunkyRound.js'));
const { FunkyBet } = require(path.join(root, 'models/FunkyBet.js'));
const { FunkyPick } = require(path.join(root, 'models/FunkyPick.js'));
const { FunkySteer } = require(path.join(root, 'models/FunkySteer.js'));
const { CardGameLog } = require(path.join(root, 'models/CardGameLog.js'));
const { CardGamePlayer } = require(path.join(root, 'models/CardGamePlayer.js'));
const { User } = require(path.join(root, 'models/User.js'));
const ops = require(path.join(root, 'services/opsFunkySteer.service.js'));
const { tokenService } = require(path.join(root, 'services/token.service.js'));
const { adminRouter } = require(path.join(root, 'routes/admin.routes.js'));
const { errorHandler } = require(path.join(root, 'middleware/errorHandler.js'));

const alice = new mongoose.Types.ObjectId();
const bob = new mongoose.Types.ObjectId();
const carol = new mongoose.Types.ObjectId();
const admin = new mongoose.Types.ObjectId();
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
    await remember(next.id);
  });

  // ---- the operator's steer ---------------------------------------------------------------------------------------
  await User.collection.insertMany([
    { _id: alice, email: 'alice.nguyen@test.local', displayName: 'Khánh An', friendsSearchName: 'khanh an', passwordHash: 'x' },
    { _id: bob, email: 'bob@test.local', displayName: 'Bob', friendsSearchName: 'bob', passwordHash: 'x' },
    { _id: carol, email: 'carol@test.local', displayName: 'bob', friendsSearchName: 'bob', passwordHash: 'x' },
    // Never opened the friends space, and goes by someone else's email.
    { email: 'dung@test.local', displayName: 'carol@test.local', friendsSearchName: null, passwordHash: 'x' },
    { _id: admin, email: 'admin@phucxz.com', displayName: 'Administrator', role: 'admin', passwordHash: 'x' },
  ]);
  const top = (id, ember) => CardGamePlayer.updateOne({ _id: id }, { $set: { ember }, $inc: { revision: 1 } }).exec();
  /** A round forced to stop on `outcome`, with these slips on it: [who, stakes]. */
  const roundWith = async (outcome, slips) => {
    funky.force = [outcome];
    const { round, opened } = await nextRound();
    const drawn = await stored(round.id);
    for (const [index, [who, stakes]] of slips.entries()) await service.placeBet(who, await op(who), round.id, stakes, at(opened, 100 + index * 10));
    return { id: round.id, drawn };
  };
  const played = async () => (await FunkySteer.findById(alice).lean()).played.length;
  /** The scheduler opened a round of its own: let the next one come after it. */
  const skipOpenRound = async () => remember(String((await FunkyRound.findOne({ activeKey: 'active' }).lean())._id));

  await step('steer: found by email or by a name only one account has; 10 to 15 rounds, drawn when not given', async () => {
    await assert.rejects(ops.setFunkySteer('nobody'), code('NOT_FOUND'));
    await assert.rejects(ops.setFunkySteer('Bob'), code('BAD_REQUEST'), 'two accounts are called Bob');
    for (const none of [' ', 'administrator', 'admin@phucxz.com', '@']) await assert.rejects(ops.setFunkySteer(none), code('NOT_FOUND'), none);
    for (const bad of [9, 16, 10.5, Number.NaN]) await assert.rejects(ops.setFunkySteer('bob@test.local', bad), code('BAD_REQUEST'), String(bad));
    assert.equal(await FunkySteer.countDocuments(), 0);
    const seen = new Set();
    for (let n = 0; n < 60; n++) seen.add((await ops.setFunkySteer('khanhan')).rounds);
    assert.deepEqual([...seen].sort((a, b) => a - b), [10, 11, 12, 13, 14, 15]);
    for (const who of ['ALICE.nguyen@test.local', 'alice.nguyen', 'Khánh An']) assert.equal(String((await ops.setFunkySteer(who, 10)).player.id), String(alice), who);
    assert.equal(String((await ops.setFunkySteer('carol@test.local', 10)).player.id), String(carol), 'an email is never taken for a name');
  });

  await step('steer: the stop moves off every spot the player backed, everyone sees the same round, others are paid by it, and it counts once', async () => {
    await top(alice, 5_000_000_000);
    await top(bob, 5_000);
    const { id, drawn } = await roundWith('F', [[alice, { F: 900_000_000, 1: 500 }], [alice, { F: 1_000_000_000 }], [bob, { F: 100, bar: 10, disco: 10, ladder: 10, vip: 10 }]]);
    const before = await service.state(alice, new Date(drawn.revealAt.getTime() - 1));
    assert.equal(before.round.fairness.algorithm, logic.FUNKY_ALGORITHM);
    assert.equal((await stored(id)).script.outcome, 'F', 'nothing changes before the lights');
    // Every screen asks at once when the lights come on.
    const seen = await Promise.all([alice, bob, carol, alice, bob, carol, alice, bob].map(who => service.state(who, drawn.revealAt)));
    const held = await stored(id);
    for (const view of seen) assert.deepEqual(view.round.lights, held.script.lights);
    assert.ok(!['F', '1'].includes(held.script.outcome), held.script.outcome);
    assert.equal(held.outcome, held.script.outcome);
    assert.deepEqual([held.lockAt, held.revealAt, held.spinAt, held.stopAt], [drawn.lockAt, drawn.revealAt, drawn.spinAt, drawn.stopAt]);
    const marks = logic.timeline(held.script, held.lockAt.getTime(), funky.pickMs);
    assert.deepEqual([held.bonusAt?.getTime() ?? null, held.pickEndsAt?.getTime() ?? null, held.resultAt.getTime(), held.endsAt.getTime()], [marks.bonusAt, marks.pickEndsAt, marks.resultAt, marks.endsAt]);
    assert.equal(await played(), 1, 'eight reads, one round');
    assert.equal((await service.state(bob, held.spinAt)).round.spin.outcome, held.script.outcome);
    const bobBefore = (await player(bob)).ember;
    const done = await service.state(alice, held.resultAt);
    assert.equal(done.ember, 5_000_000_000 - 1_900_000_500, 'everything staked is gone');
    assert.equal(done.round.fairness.algorithm, logic.FUNKY_STEERED_ALGORITHM, 'the round says it was steered');
    assert.equal(createHash('sha256').update(done.round.fairness.serverSeed).digest('hex'), drawn.seedCommit);
    const bobPicks = { glass: logic.defaultPick(held.serverSeed, id, 'glass', String(bob)), ladder: logic.defaultPick(held.serverSeed, id, 'ladder', String(bob)) };
    assert.equal((await player(bob)).ember, bobBefore + logic.payoutFor({ F: 100, bar: 10, disco: 10, ladder: 10, vip: 10 }, held.script, bobPicks), 'Bob is paid by the round everyone saw');
    await remember(id);
  });

  await step('steer: a round the player sits out is neither changed nor counted; one that misses them anyway counts and stays as drawn', async () => {
    const out = await roundWith('F', [[bob, { F: 100 }]]);
    const bobBefore = (await player(bob)).ember;
    await service.state(bob, out.drawn.revealAt);
    await service.state(bob, out.drawn.resultAt);
    assert.deepEqual((await stored(out.id)).script, out.drawn.script);
    assert.equal((await player(bob)).ember, bobBefore + 100 * (25 * logic.landedLight(out.drawn.script) + 1));
    assert.equal(await played(), 1);
    await remember(out.id);
    const miss = await roundWith('F', [[alice, { U: 1000 }]]);
    await service.state(alice, miss.drawn.resultAt);
    const doc = await stored(miss.id);
    assert.deepEqual(doc.script, miss.drawn.script);
    assert.equal(doc.algorithm, logic.FUNKY_ALGORITHM);
    assert.equal(await played(), 2);
    await remember(miss.id);
  });

  await step('steer: all 17 spots backed: the lowest one wins', async () => {
    const start = (await player(alice)).ember;
    const { id, drawn } = await roundWith('vip', [[alice, Object.fromEntries(logic.FUNKY_SPOTS.map(spot => [spot, 1000]))]]);
    const lit = await service.state(alice, drawn.revealAt);
    const held = await stored(id);
    assert.deepEqual(lit.round.lights, held.script.lights);
    assert.equal(held.script.outcome, '1');
    await service.state(alice, held.resultAt);
    assert.equal((await player(alice)).ember, start - 17_000 + 2_000);
    await remember(id);
  });

  await step('steer: a slip still being debited when the lights come on is avoided too', async () => {
    const { id, drawn } = await roundWith('F', [[alice, { F: 1000 }]]);
    await FunkyBet.updateOne({ roundId: id }, { $set: { status: 'pending' } });
    await service.state(bob, drawn.revealAt);
    await FunkyBet.updateOne({ roundId: id }, { $set: { status: 'open' } }); // the request that placed it finishes
    await service.state(alice, (await stored(id)).resultAt);
    assert.equal((await FunkyBet.findOne({ roundId: id }).lean()).payout, 0);
    await remember(id);
  });

  await step('steer: a round nobody watched is steered before the road or the scheduler shows or pays it', async () => {
    const first = await roundWith('bar', [[alice, { bar: 1000 }]]);
    const late = at(first.drawn.resultAt, 120_000);
    const road = (await service.history(bob, late)).rounds.find(row => row.id === first.id);
    const held = await stored(first.id);
    assert.notEqual(held.script.outcome, 'bar');
    assert.equal(road?.outcome, held.script.outcome);
    await service.tick(late);
    assert.equal((await FunkyBet.findOne({ roundId: first.id }).lean()).payout, 0);
    await skipOpenRound();
    const second = await roundWith('ladder', [[alice, { ladder: 1000 }]]);
    assert.equal(second.drawn.script.outcome, 'ladder');
    const later = at(second.drawn.lockAt, 180_000);
    await service.tick(later);
    assert.notEqual((await stored(second.id)).script.outcome, 'ladder');
    assert.equal((await FunkyBet.findOne({ roundId: second.id }).lean()).status, 'settled');
    assert.equal((await FunkyBet.findOne({ roundId: second.id }).lean()).payout, 0);
    await skipOpenRound();
  });

  await step('steer: it ends by itself after its rounds, then the player wins again; the list adds up what came back', async () => {
    for (let n = await played(); n < 10; n++) {
      const start = (await player(alice)).ember;
      const { id, drawn } = await roundWith(n % 2 ? 'letter' : '1', [[alice, { 1: 1000, ...Object.fromEntries(logic.LETTERS.map(spot => [spot, 10])) }]]);
      await service.state(alice, drawn.revealAt);
      const held = await stored(id);
      assert.ok(logic.isBonus(held.script.outcome));
      await service.state(alice, held.resultAt);
      assert.equal((await player(alice)).ember, start - 1120);
      await remember(id);
      assert.equal(await played(), n + 1);
    }
    const row = (await ops.listFunkySteers()).find(item => String(item.player?.id) === String(alice));
    const slips = await FunkyBet.find({ userId: alice, roundId: { $in: (await FunkySteer.findById(alice).lean()).played } }).lean();
    assert.deepEqual([row.status, row.played, row.rounds], ['done', 10, 10]);
    assert.equal(row.staked, slips.reduce((sum, slip) => sum + slip.amount, 0));
    assert.equal(row.paid, 2_000, 'only the round with the whole board backed paid');
    const start = (await player(alice)).ember;
    const { id, drawn } = await roundWith('F', [[alice, { F: 100 }]]);
    await service.state(alice, drawn.revealAt);
    await service.state(alice, drawn.resultAt);
    assert.equal((await player(alice)).ember, start + 100 * 25 * logic.landedLight(drawn.script), 'round 11 pays');
    await remember(id);
  });

  await step('steer: set while a round is open it starts with the next one; stopped, the open round is left alone; both are logged', async () => {
    const start = (await player(alice)).ember;
    const { id, drawn } = await roundWith('F', [[alice, { F: 100 }]]);
    await FunkySteer.replaceOne({ _id: alice }, { rounds: 10, played: [], createdAt: at(drawn.openAt, 50), stoppedAt: null });
    await service.state(alice, drawn.resultAt);
    assert.equal((await player(alice)).ember, start + 100 * 25 * logic.landedLight(drawn.script), 'the open round was not steered');
    await remember(id);
    await ops.setFunkySteer('khanhan', 12);
    const next = await roundWith('F', [[alice, { F: 100 }]]);
    assert.equal((await ops.stopFunkySteer('khanhan')).stopped, true);
    assert.equal((await ops.stopFunkySteer('khanhan')).stopped, false);
    const balance = (await player(alice)).ember;
    await service.state(alice, next.drawn.resultAt);
    assert.equal((await player(alice)).ember, balance + 100 * (25 * logic.landedLight(next.drawn.script) + 1));
    await remember(next.id);
    const logs = await CardGameLog.find({ userId: alice, 'payload.source': 'opsFunkySteer' }).sort({ createdAt: -1 }).limit(2).lean();
    assert.deepEqual(logs.map(row => row.payload.action), ['stop', 'set']);
  });

  await step('steer: in real time a watch opened during betting answers with the steered lights, then the steered stop', async () => {
    await FunkyRound.updateMany({ activeKey: 'active' }, { $unset: { activeKey: 1 } });
    await ops.setFunkySteer('khanhan', 10);
    funky.force = ['F'];
    const { round } = await service.state(alice, new Date());
    await service.placeBet(alice, await op(alice), round.id, { F: 100 });
    const signal = new AbortController().signal;
    const lit = await Promise.all([service.watch(alice, round.id, signal), service.watch(bob, round.id, signal)]);
    const held = await stored(round.id);
    assert.notEqual(held.script.outcome, 'F');
    for (const { round: view } of lit) assert.deepEqual([view.phase, view.lights, view.spin], ['lights', held.script.lights, null]);
    const { round: spun } = await service.watch(alice, round.id, signal);
    assert.deepEqual(spun.spin, { segment: held.script.segment, offset: held.script.offset, outcome: held.script.outcome });
    assert.deepEqual((await service.round(round.id)).round.spin, spun.spin);
  });

  await step('steer: the admin endpoints set, list and stop, only for the admin, and log who did it', async () => {
    const app = express().use(express.json()).use('/api/admin', adminRouter).use(errorHandler);
    const server = await new Promise(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
    const signedIn = tokenService.signAdmin(String(admin), 0).token;
    const call = async (method, route, body, token = signedIn) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/cards/funky-steers${route}`, {
        method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body),
      });
      return { status: response.status, ...await response.json() };
    };
    try {
      for (const token of [null, tokenService.signAccess(String(alice), 0), tokenService.signAdmin(String(alice), 0).token, tokenService.signAdmin(String(admin), 1).token]) {
        for (const [method, route, body] of [['GET', ''], ['POST', '', { email: 'bob@test.local' }], ['POST', '/stop', { email: 'alice.nguyen@test.local' }]]) {
          assert.equal((await call(method, route, body, token)).status, 401, `${method} ${route}`);
        }
      }
      assert.equal(await FunkySteer.countDocuments({ _id: bob }), 0);
      assert.equal((await FunkySteer.findById(alice).lean()).stoppedAt, null);

      const set = await call('POST', '', { email: ' BOB@test.local ', rounds: 12 });
      assert.equal(set.status, 200, set.error?.message);
      assert.deepEqual(set.data.limits, { min: 10, max: 15 });
      const { createdAt, ...row } = set.data.steers[0];
      assert.deepEqual(row, { player: { id: String(bob), email: 'bob@test.local', displayName: 'Bob' }, status: 'running', rounds: 12, played: 0, staked: 0, paid: 0 });
      assert.ok(Date.now() - Date.parse(createdAt) < 5_000);
      assert.deepEqual((await call('GET', '')).data, set.data);
      const drawn = (await call('POST', '', { email: 'bob@test.local' })).data.steers[0].rounds;
      assert.ok(drawn >= 10 && drawn <= 15, String(drawn));

      for (const rounds of [9, 16, 10.5, '12', null]) assert.equal((await call('POST', '', { email: 'bob@test.local', rounds })).status, 400, String(rounds));
      for (const [email, status] of [['Bob', 400], ['ghost@test.local', 404], ['admin@phucxz.com', 404]]) {
        assert.equal((await call('POST', '', { email })).status, status, email);
        assert.equal((await call('POST', '/stop', { email })).status, status, email);
      }
      assert.equal((await FunkySteer.findById(bob).lean()).rounds, drawn, 'a refused call changes nothing');

      for (const again of [false, true]) assert.equal((await call('POST', '/stop', { email: 'bob@test.local' })).data.steers[0].status, 'stopped', String(again));
      const logs = await CardGameLog.find({ userId: bob, 'payload.source': 'opsFunkySteer' }).sort({ createdAt: 1 }).lean();
      assert.deepEqual(logs.map(({ payload }) => [payload.action, payload.adminId]), [['set', String(admin)], ['set', String(admin)], ['stop', String(admin)]]);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  await step('steer: the command sets, lists and stops, and says what it could not do', async () => {
    const command = (...args) => new Promise(resolve => {
      const environment = { ...process.env, MONGODB_URI: URI, NODE_ENV: 'test', JWT_SECRET: 'a'.repeat(40), JWT_REFRESH_SECRET: 'b'.repeat(40) };
      execFile(process.execPath, [path.join(root, 'commands/funky-steer.js'), ...args], { env: environment, cwd: path.resolve(root, '..') }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout.trim(), err: stderr.trim() }));
    });
    const set = await command('set', 'khanhan', '12');
    assert.equal(set.code, 0, set.err);
    assert.match(set.out, new RegExp(`${dbName} tại .*\n.*Khánh An <alice\\.nguyen@test\\.local>.*12 vòng`));
    assert.equal((await FunkySteer.findById(alice).lean()).rounds, 12);
    assert.match((await command('list')).out, /Khánh An.*đang chạy, 0\/12 vòng/);
    assert.match((await command('stop', 'alice.nguyen@test.local')).out, /đã dừng né/);
    assert.match((await command('list')).out, /Khánh An.*đã dừng, 0\/12 vòng/);
    for (const [args, message] of [[['set', 'khanhan', '30'], /từ 10 đến 15/], [['set', 'ai đó'], /Không có tài khoản/], [[], /Cách dùng/], [['set'], /Cách dùng/]]) {
      const failed = await command(...args);
      assert.equal(failed.code, 1, args.join(' '));
      assert.match(failed.err, message);
    }
  });

  console.log(`PASS ${results.length} Funky Ember scenarios on MongoDB`);
}

main().then(() => mongoose.disconnect(), async error => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
