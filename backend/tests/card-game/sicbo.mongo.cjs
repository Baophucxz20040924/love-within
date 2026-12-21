'use strict';
// Sicbo Ember end to end on a real MongoDB (plan/EMBER_SICBO.md): rounds, what each mark reveals, slips with no bet
// maximum, settlement by the rules, "Đặt lại", history, the watch, the scheduler.
//
//   npm run build && node tests/card-game/sicbo.mongo.cjs --private-mongo=mongodb://127.0.0.1:27555/sicbo_test
//
// The database name must start with "sicbo_test": the run drops it first. Never point this at a shared database.
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');

const arg = process.argv.find(item => item.startsWith('--private-mongo='));
const URI = arg?.slice('--private-mongo='.length);
if (!URI) throw new Error('Pass --private-mongo=mongodb://host:port/sicbo_test...');
const dbName = new URL(URI).pathname.slice(1);
if (!/^sicbo_test/.test(dbName)) throw new Error('The database name must start with sicbo_test');

const root = path.resolve(__dirname, '../../dist');
const stub = (file, exports) => {
  const resolved = require.resolve(path.join(root, file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
// Rounds in turn: plain dice for the watch, a struck triple, a struck total, then plain dice for the scheduler.
const sicbo = { enabled: true, bettingMs: 2000, peekMs: 3000, minBet: 10, chips: [10, 50, 100], force: ['2-3-6', '1-1-1/triple1', '4-5-6/total15', '3-3-5'] };
const env = new Proxy({ sicbo }, { get: (target, key) => (key in target ? target[key] : {}) });
stub('config/env.js', { env, isProd: false });
stub('utils/logger.js', { logger: { info() {}, error() {}, debug() {}, warn() {} } });

const { sicboService: service } = require(path.join(root, 'services/sicbo.service.js'));
const logic = require(path.join(root, 'services/sicbo/logic.js'));
const { SicboRound, SICBO_SECRET_FIELDS } = require(path.join(root, 'models/SicboRound.js'));
const { SicboBet } = require(path.join(root, 'models/SicboBet.js'));
const { CardGamePlayer } = require(path.join(root, 'models/CardGamePlayer.js'));

const alice = new mongoose.Types.ObjectId();
const bob = new mongoose.Types.ObjectId();
const code = c => e => { assert.equal(e.code, c, e.message); return true; };
const player = id => CardGamePlayer.findById(id).lean();
const op = async id => ({ operationId: randomUUID(), expectedRevision: (await player(id)).revision });
const at = (base, ms) => new Date(base.getTime() + ms);
const stored = id => SicboRound.findById(id).select(SICBO_SECRET_FIELDS).lean();

async function main() {
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 3000, autoIndex: true });
  assert.equal(mongoose.connection.name, dbName);
  await mongoose.connection.dropDatabase();
  await Promise.all([SicboRound.init(), SicboBet.init(), CardGamePlayer.init()]);
  for (const [id, ember] of [[alice, 50_000], [bob, 5_000]]) {
    await CardGamePlayer.collection.insertOne({
      _id: id, revision: 0, ruleVersion: 1, onboardedAt: new Date().toISOString(), ember, packsSinceLegendary: 0,
      stats: { wins: 0, losses: 0, draws: 0 }, daily: {}, collection: {}, packs: {}, decks: [], receipts: [],
    });
  }
  const results = [];
  const step = async (name, fn) => { await fn(); results.push(name); console.log('  ok  ' + name); };

  // ---- real time: the watch --------------------------------------------------------------------------------------
  await step('while betting is open nothing of the round shows but its times; the watch answers at the lightning with it', async () => {
    const { round } = await service.state(alice, new Date());
    assert.equal(round.phase, 'betting');
    assert.deepEqual([round.strikes, round.dice, round.fairness.serverSeed], [null, null, null]);
    assert.ok(round.revealAt && round.landAt && round.resultAt && round.endsAt, 'every round runs the same length, so its times are public');
    const { round: struck } = await service.watch(alice, round.id, new AbortController().signal);
    const late = Date.now() - Date.parse(round.revealAt);
    assert.ok(late >= 0 && late < 300, `answered ${late} ms after the lightning`);
    assert.equal(struck.phase, 'lightning');
    assert.ok(struck.strikes.length >= 2 && struck.strikes.length <= 5);
    assert.equal(struck.dice, null, 'the dice wait for their mark');
    assert.equal(struck.fairness.serverSeed, null);
  });

  // ---- fabricated time from here on ------------------------------------------------------------------------------
  const t0 = new Date(Date.now() + 60 * 60_000);
  let round;
  await step('slips on many spots debit at once; no bet maximum, only the balance and the minimum', async () => {
    ({ round } = await service.state(alice, t0));
    const first = await service.placeBet(alice, await op(alice), round.id, { small: 100, triple1: 10, anyTriple: 10, single1: 20 }, at(t0, 100));
    assert.equal(first.bet.status, 'open');
    assert.equal(first.ember, 50_000 - 140);
    const big = await service.placeBet(alice, await op(alice), round.id, { combo12: 40_000 }, at(t0, 150));
    assert.equal(big.ember, 50_000 - 140 - 40_000, 'a 40 000 Ember chip on one spot is fine');
    await service.placeBet(bob, await op(bob), round.id, { big: 100, total4: 50 }, at(t0, 200));
    await assert.rejects(service.placeBet(bob, await op(bob), round.id, { even: 6_000 }, at(t0, 250)), code('CARD_INSUFFICIENT_EMBER'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { total3: 10 }, at(t0, 300)), code('UNPROCESSABLE'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { odd: 5 }, at(t0, 300)), code('UNPROCESSABLE'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { odd: 10 }, at(t0, 2000)), code('SICBO_BET_LOCKED'));
    const replay = await op(alice);
    await service.placeBet(alice, replay, round.id, { double1: 10 }, at(t0, 400));
    const again = await service.placeBet(alice, replay, round.id, { double1: 10 }, at(t0, 450));
    assert.equal(again.ember, 50_000 - 140 - 40_000 - 10, 'the same operation debits once');
    await assert.rejects(service.placeBet(alice, replay, round.id, { double1: 20 }, at(t0, 450)), code('CONFLICT'));
    assert.equal((await service.state(alice, at(t0, 500))).crowd.players, 2);
  });

  await step('the lightning shows from its mark; the dice and the seed once the shaking stops under the bowl', async () => {
    const doc = await stored(round.id);
    assert.equal(doc.resultAt.getTime() - doc.landAt.getTime(), sicbo.peekMs, 'the bowl opens by itself after the peek window');
    const before = await service.state(alice, new Date(doc.revealAt.getTime() - 1));
    assert.equal(before.round.phase, 'locked');
    assert.equal(before.round.strikes, null);
    const lightning = await service.state(alice, doc.revealAt);
    assert.deepEqual(lightning.round.strikes, doc.script.strikes);
    assert.deepEqual(lightning.round.strikes.find(strike => strike.spot === 'triple1'), { spot: 'triple1', level: 3, odds: 1999 });
    assert.equal(lightning.round.dice, null);
    const rolling = await service.state(alice, new Date(doc.landAt.getTime() - 1));
    assert.equal(rolling.round.phase, 'rolling');
    assert.equal(rolling.round.dice, null);
    assert.equal(rolling.round.fairness.serverSeed, null);
    assert.equal((await player(alice)).ember, 50_000 - 140 - 40_000 - 10, 'nothing paid before the dice are known');
  });

  await step('under the bowl the round pays by the rules: the struck triple 1999 to 1, Xỉu loses to the triple; Bob loses; once only', async () => {
    const doc = await stored(round.id);
    const view = await service.state(alice, doc.landAt);
    assert.equal(view.round.phase, 'covered');
    assert.deepEqual(view.round.dice, [1, 1, 1]);
    assert.equal(createHash('sha256').update(view.round.fairness.serverSeed).digest('hex'), doc.seedCommit);
    assert.equal((await service.state(alice, doc.resultAt)).round.phase, 'result', 'the bowl opens by itself');
    const strikes = doc.script.strikes;
    const anyTriple = logic.winOdds('anyTriple', [1, 1, 1], strikes);
    const single1 = logic.winOdds('single1', [1, 1, 1], strikes);
    const double1 = logic.winOdds('double1', [1, 1, 1], strikes);
    assert.equal(logic.winOdds('small', [1, 1, 1], strikes), 0);
    assert.equal(logic.winOdds('combo12', [1, 1, 1], strikes), 0);
    const expected = 10 * 2000 + 10 * (anyTriple + 1) + 20 * (single1 + 1) + 10 * (double1 + 1);
    assert.equal((await player(alice)).ember, 50_000 - 140 - 40_000 - 10 + expected);
    const paid = view.bets.reduce((sum, bet) => sum + bet.payout, 0);
    assert.equal(paid, expected);
    await service.state(bob, at(doc.resultAt, 10));
    assert.equal((await player(bob)).ember, 4_850);
    await service.tick(at(doc.resultAt, 100));
    assert.equal((await player(alice)).ember, 50_000 - 140 - 40_000 - 10 + expected, 'not paid twice');
    assert.equal((await player(alice)).sicboTickets.length, 0);
    round = { id: round.id, endsAt: doc.endsAt };
  });

  await step('"Đặt lại" knows the last round; a struck total pays its raised odds', async () => {
    const next = await service.state(alice, at(round.endsAt, 1));
    assert.notEqual(next.round.id, round.id);
    assert.deepEqual(next.lastStakes, { small: 100, single1: 20, double1: 10, triple1: 10, anyTriple: 10, combo12: 40_000 });
    const opened = new Date(next.round.openAt);
    await service.placeBet(alice, await op(alice), next.round.id, { total15: 30, big: 50 }, at(opened, 100));
    const before = (await player(alice)).ember;
    const doc = await stored(next.round.id);
    assert.deepEqual(doc.script.dice, [4, 5, 6]);
    await service.state(alice, doc.landAt);
    assert.equal((await player(alice)).ember, before + 30 * 88 + 50 * 2, 'total 15 struck at 87 to 1, Tài 1 to 1');
    round = { id: next.round.id, endsAt: doc.endsAt };
  });

  await step('history: the road lists finished rounds with dice, total and strikes; the player sees their rounds', async () => {
    const history = await service.history(alice, at(round.endsAt, 1));
    const listed = history.rounds.find(item => item.id === round.id);
    assert.deepEqual(listed.dice, [4, 5, 6]);
    assert.equal(listed.total, 15);
    assert.ok(listed.strikes.some(strike => strike.spot === 'total15' && strike.odds === 87));
    const mine = history.mine.find(item => item.roundId === round.id);
    assert.deepEqual(mine.stakes, { big: 50, total15: 30 });
    assert.equal(mine.amount, 80);
    assert.equal(mine.payout, 30 * 88 + 50 * 2);
    assert.ok(mine.settled);
    assert.equal(history.mine.length, 2);
  });

  await step('a round nobody looks at is settled by the scheduler', async () => {
    const { round: lonely } = await service.state(bob, at(round.endsAt, 1));
    await service.placeBet(bob, await op(bob), lonely.id, { double3: 20, single5: 10 }, at(new Date(lonely.openAt), 100));
    const before = (await player(bob)).ember;
    const doc = await stored(lonely.id);
    assert.deepEqual(doc.script.dice, [3, 3, 5]);
    await service.tick(doc.landAt);
    const expected = logic.payoutFor({ double3: 20, single5: 10 }, doc.script);
    assert.ok(expected >= 20 * 9 + 10 * 2);
    assert.equal((await player(bob)).ember, before + expected);
    assert.equal((await stored(lonely.id)).phase, 'settled');
    round = { id: lonely.id, endsAt: doc.endsAt };
  });

  await step('while betting is open a slip comes back with its Ember and Ember moves between spots; neither after the lock', async () => {
    const { round: next } = await service.state(alice, at(round.endsAt, 1));
    const opened = new Date(next.openAt);
    const start = (await player(alice)).ember;
    const first = await service.placeBet(alice, await op(alice), next.id, { small: 100, total4: 20 }, at(opened, 100));
    const second = await service.placeBet(alice, await op(alice), next.id, { combo23: 50 }, at(opened, 150));
    assert.equal(second.ember, start - 170);
    const back = await service.withdraw(alice, second.bet.id, at(opened, 200));
    assert.equal(back.ember, start - 120, 'the slip came back');
    assert.equal(back.bets.find(bet => bet.id === second.bet.id).status, 'cancelled');
    assert.equal((await service.withdraw(alice, second.bet.id, at(opened, 210))).ember, start - 120, 'taking it back again changes nothing');
    await assert.rejects(service.withdraw(bob, first.bet.id, at(opened, 220)), code('NOT_FOUND'), 'only the owner takes a slip back');
    const moveOp = { operationId: randomUUID() };
    const moved = await service.move(alice, moveOp, next.id, { from: 'small', to: 'big', amount: 100 }, at(opened, 300));
    assert.equal(moved.ember, start - 120, 'a move changes no balance');
    await service.move(alice, moveOp, next.id, { from: 'small', to: 'big', amount: 100 }, at(opened, 310));
    const open = await SicboBet.find({ userId: alice, roundId: next.id, status: 'open' }).lean();
    const totals = {};
    for (const slip of open) for (const [spot, value] of Object.entries(slip.stakes)) if (value) totals[spot] = (totals[spot] ?? 0) + value;
    assert.deepEqual(totals, { big: 100, total4: 20 }, 'moved once, even when sent twice');
    // Undo the move exactly, then move it again (the round's result checks the second move).
    const undoOp = { operationId: randomUUID() };
    await service.move(alice, undoOp, next.id, { revert: moveOp.operationId }, at(opened, 312));
    await service.move(alice, undoOp, next.id, { revert: moveOp.operationId }, at(opened, 313));
    const reverted = await SicboBet.findById(first.bet.id).lean();
    assert.equal(reverted.stakes.small, 100, 'the move is undone on the slip it came from, once');
    assert.equal(reverted.stakes.big, 0);
    await service.move(alice, { operationId: randomUUID() }, next.id, { from: 'small', to: 'big', amount: 100 }, at(opened, 315));
    await assert.rejects(service.move(alice, { operationId: randomUUID() }, next.id, { from: 'total4', to: 'total5', amount: 15 }, at(opened, 320)), code('UNPROCESSABLE'), 'would leave 5 on Tổng 4');
    await assert.rejects(service.move(alice, { operationId: randomUUID() }, next.id, { from: 'small', to: 'odd', amount: 10 }, at(opened, 330)), code('UNPROCESSABLE'), 'nothing left on Xỉu');
    await assert.rejects(service.withdraw(alice, first.bet.id, new Date(next.lockAt)), code('SICBO_BET_LOCKED'));
    await assert.rejects(service.move(alice, { operationId: randomUUID() }, next.id, { from: 'big', to: 'small', amount: 100 }, new Date(next.lockAt)), code('SICBO_BET_LOCKED'));
    const doc = await stored(next.id);
    assert.deepEqual(doc.script.dice, [2, 3, 6]);
    await service.state(alice, doc.landAt);
    assert.equal((await player(alice)).ember, start - 120 + 200, 'Tài 100 pays 1 to 1 after the move; the slip taken back pays nothing');
    const mine = (await service.history(alice, doc.landAt)).mine.find(row => row.roundId === next.id);
    assert.deepEqual(mine.stakes, { big: 100, total4: 20 });
  });

  console.log(`PASS ${results.length} Sicbo Ember scenarios on MongoDB`);
}

main().then(() => mongoose.disconnect(), async error => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
