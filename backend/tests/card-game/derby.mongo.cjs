'use strict';
// Derby Lửa end to end on a real MongoDB (plan/EMBER_DERBY.md): rounds, slips, the reveal watch, settlement, refunds.
//
//   npm run build && node tests/card-game/derby.mongo.cjs --private-mongo=mongodb://127.0.0.1:27555/derby_test
//
// The database name must start with "derby_test": the run drops it first. Never point this at a shared database.
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');

const arg = process.argv.find(item => item.startsWith('--private-mongo='));
const URI = arg?.slice('--private-mongo='.length);
if (!URI) throw new Error('Pass --private-mongo=mongodb://host:port/derby_test...');
const dbName = new URL(URI).pathname.slice(1);
if (!/^derby_test/.test(dbName)) throw new Error('The database name must start with derby_test');

const root = path.resolve(__dirname, '../../dist');
const stub = (file, exports) => {
  const resolved = require.resolve(path.join(root, file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
const derby = { enabled: true, bettingMs: 2000, lockMs: 500, showMs: 4000, minBet: 10, chips: [10, 50, 100, 500, 1000, 5000] };
// Only Derby settings are read on these paths; anything else a module touches at load gets an empty object.
const env = new Proxy({ derby }, { get: (target, key) => (key in target ? target[key] : {}) });
stub('config/env.js', { env, isProd: false });
stub('utils/logger.js', { logger: { info() {}, error() {}, debug() {}, warn() {} } });

const { derbyService: service } = require(path.join(root, 'services/derby.service.js'));
const logic = require(path.join(root, 'services/derby/logic.js'));
const { DerbyRound, DERBY_SECRET_FIELDS } = require(path.join(root, 'models/DerbyRound.js'));
const { DerbyBet } = require(path.join(root, 'models/DerbyBet.js'));
const { CardGamePlayer } = require(path.join(root, 'models/CardGamePlayer.js'));

const alice = new mongoose.Types.ObjectId();
const bob = new mongoose.Types.ObjectId();
const carol = new mongoose.Types.ObjectId();
const CAROL_EMBER = 46_487_467_575;
const code = c => e => { assert.equal(e.code, c, e.message); return true; };
const player = id => CardGamePlayer.findById(id).lean();
const op = async (id, extra) => ({ operationId: randomUUID(), expectedRevision: (await player(id)).revision, ...extra });
const at = (base, ms) => new Date(base.getTime() + ms);

async function main() {
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 3000, autoIndex: true });
  assert.equal(mongoose.connection.name, dbName);
  await mongoose.connection.dropDatabase();
  await Promise.all([DerbyRound.init(), DerbyBet.init(), CardGamePlayer.init()]);
  for (const id of [alice, bob, carol]) {
    await CardGamePlayer.collection.insertOne({
      _id: id, revision: 0, ruleVersion: 1, onboardedAt: new Date().toISOString(), ember: id === carol ? CAROL_EMBER : 1000, packsSinceLegendary: 0,
      stats: { wins: 0, losses: 0, draws: 0 }, daily: {}, collection: {}, packs: {}, decks: [], receipts: [],
    });
  }
  const results = [];
  const step = async (name, fn) => { await fn(); results.push(name); console.log('  ok  ' + name); };

  // ---- real time: the reveal watch ----------------------------------------------------------------------------
  await step('the reveal watch answers at the reveal, never before, with the cards the seed deals', async () => {
    const { round } = await service.state(alice, new Date());
    assert.equal(round.phase, 'betting');
    assert.equal(round.result, null, 'no cards before the reveal');
    assert.equal(round.fairness.serverSeed, null, 'no seed before the reveal');
    const answer = await service.reveal(alice, round.id, new AbortController().signal);
    const answeredAt = Date.now();
    assert.ok(answeredAt >= Date.parse(round.revealAt), `answered ${Date.parse(round.revealAt) - answeredAt} ms early`);
    assert.ok(answeredAt - Date.parse(round.revealAt) < 300, 'answered late');
    assert.equal(answer.revealed, true);
    const seed = answer.round.fairness.serverSeed;
    assert.equal(createHash('sha256').update(seed).digest('hex'), round.fairness.seedCommit, 'the seed matches the hash shown before betting');
    const deal = logic.dealRound(seed, round.id);
    assert.deepEqual(answer.round.result, { home: deal.home, away: deal.away, winner: deal.winner });
  });

  await step('a watch the client drops ends at once; a fifth open watch is refused', async () => {
    const realNow = new Date(Date.now() + 10 * 60_000);
    // A round far enough out that none of these watches can end by itself.
    await DerbyRound.updateMany({ activeKey: 'active' }, { $unset: { activeKey: 1 } });
    const fresh = await DerbyRound.create({
      phase: 'betting', activeKey: 'active', openAt: realNow, lockAt: at(realNow, 2000), revealAt: at(realNow, 2500), endsAt: at(realNow, 6500),
      seedCommit: 'x', serverSeed: 'y', algorithm: logic.DERBY_ALGORITHM, homeRank: 1, awayRank: 2, winner: 'away',
    });
    const dropped = new AbortController();
    const started = Date.now();
    setTimeout(() => dropped.abort(), 100);
    assert.deepEqual(await service.reveal(alice, String(fresh._id), dropped.signal), { revealed: false, round: null });
    assert.ok(Date.now() - started < 1000, 'the dropped watch ended at once');
    const held = Array.from({ length: 4 }, () => new AbortController());
    const watches = held.map(c => service.reveal(alice, String(fresh._id), c.signal));
    await new Promise(resolve => setTimeout(resolve, 300)); // all four are waiting before the fifth asks
    await assert.rejects(service.reveal(alice, String(fresh._id), new AbortController().signal), code('DERBY_WATCH_LIMIT'));
    held.forEach(c => c.abort());
    await Promise.all(watches);
    await DerbyRound.deleteOne({ _id: fresh._id });
  });

  // ---- fabricated time from here on ---------------------------------------------------------------------------
  const t0 = new Date(Date.now() + 60 * 60_000);
  let round;
  let aliceHome;
  await step('a new round opens once the last one has ended, with fixed betting, lock and reveal times', async () => {
    ({ round } = await service.state(alice, t0));
    assert.equal(round.openAt, t0.toISOString());
    assert.equal(Date.parse(round.lockAt) - t0.getTime(), 2000);
    assert.equal(Date.parse(round.revealAt) - t0.getTime(), 2500);
    assert.equal(Date.parse(round.endsAt) - t0.getTime(), 6500);
    assert.equal((await service.state(bob, at(t0, 1000))).round.id, round.id, 'everyone shares it');
    assert.equal(await DerbyRound.countDocuments({ activeKey: 'active' }), 1);
  });

  await step('slips debit at once; Nhà and Hòa together are fine, Nhà and Khách are not', async () => {
    const first = await service.placeBet(alice, await op(alice), round.id, { home: 100 }, at(t0, 100));
    aliceHome = first.bet;
    assert.equal(first.bet.status, 'open');
    assert.equal(first.ember, 900);
    await service.placeBet(alice, await op(alice), round.id, { draw: 10 }, at(t0, 200));
    assert.equal((await player(alice)).ember, 890);
    assert.equal((await player(alice)).derbyTickets.length, 2);
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { away: 50 }, at(t0, 300)), code('DERBY_BOTH_SIDES'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { home: 50, away: 50 }, at(t0, 300)), code('DERBY_BOTH_SIDES'));
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { home: 5 }, at(t0, 300)), code('UNPROCESSABLE'));
    const state = await service.state(alice, at(t0, 400));
    assert.equal(state.bets.length, 2);
    assert.equal(state.crowd.players, 1);
  });

  await step('a repeated operation id is charged once; the same id with other stakes is refused', async () => {
    const body = await op(bob);
    const first = await service.placeBet(bob, body, round.id, { away: 200 }, at(t0, 500));
    const again = await service.placeBet(bob, body, round.id, { away: 200 }, at(t0, 600));
    assert.equal(first.bet.id, again.bet.id);
    assert.equal((await player(bob)).ember, 800);
    await assert.rejects(service.placeBet(bob, body, round.id, { away: 300 }, at(t0, 700)), code('CONFLICT'));
    await assert.rejects(service.placeBet(bob, { operationId: randomUUID(), expectedRevision: 0 }, round.id, { draw: 10 }, at(t0, 700)), code('CONFLICT'));
  });

  await step('betting closes at lockAt; the cards stay hidden until revealAt', async () => {
    await assert.rejects(service.placeBet(alice, await op(alice), round.id, { draw: 10 }, at(t0, 2000)), code('DERBY_BET_LOCKED'));
    const lockedView = await service.state(alice, at(t0, 2100));
    assert.equal(lockedView.round.phase, 'locked');
    assert.equal(lockedView.round.result, null);
    assert.equal(lockedView.round.fairness.serverSeed, null);
    assert.equal((await player(alice)).ember, 890, 'nothing paid before the reveal');
  });

  let deal;
  await step('the reveal settles every slip by the rules, once', async () => {
    // A slip whose debit landed but which never got marked open (a crash mid-request): refunded at settlement.
    const stuck = await DerbyBet.create({ operationId: randomUUID(), fingerprint: 'stuck', expectedRevision: 99, userId: alice, roundId: round.id, stakes: { home: 0, draw: 20, away: 0 }, amount: 20, status: 'pending', payout: 0 });
    await CardGamePlayer.updateOne({ _id: alice }, { $inc: { ember: -20, revision: 1 }, $push: { derbyTickets: { betId: String(stuck._id), operationId: stuck.operationId, fingerprint: 'stuck', roundId: round.id, amount: 20, acceptedAt: new Date() } } });
    const view = await service.state(alice, at(t0, 2500));
    assert.equal(view.round.phase, 'revealed');
    const stored = await DerbyRound.findById(round.id).select(DERBY_SECRET_FIELDS).lean();
    deal = logic.dealRound(stored.serverSeed, round.id);
    assert.deepEqual(view.round.result, { home: deal.home, away: deal.away, winner: deal.winner });
    const alicePaid = logic.payoutFor({ home: 100, draw: 10, away: 0 }, deal.winner);
    const bobPaid = logic.payoutFor({ home: 0, draw: 0, away: 200 }, deal.winner);
    assert.equal((await player(alice)).ember, 890 + alicePaid, 'Alice paid by the rules, the stuck slip refunded');
    assert.equal((await DerbyBet.findById(stuck._id)).status, 'cancelled');
    await service.state(bob, at(t0, 2600));
    assert.equal((await player(bob)).ember, 800 + bobPaid);
    assert.deepEqual([(await player(alice)).derbyTickets, (await player(bob)).derbyTickets].map(list => list.length), [0, 0], 'every ticket consumed');
    // Asking again, or the scheduler, pays nothing more.
    await service.state(alice, at(t0, 3000));
    await service.tick(at(t0, 3000));
    assert.equal((await player(alice)).ember, 890 + alicePaid);
    assert.equal((await player(bob)).ember, 800 + bobPaid);
    const crowd = (await service.state(alice, at(t0, 3100))).crowd;
    assert.equal(crowd.players, 2);
    const expectedWinners = [alicePaid - 110, bobPaid - 200].filter(net => net > 0).length;
    assert.equal(crowd.winners.length, expectedWinners);
    assert.ok(crowd.winners.every(row => row.me ? row.player !== null : row.player === null), 'only the viewer is named (no friends here)');
  });

  await step('the next round opens after endsAt, and "Đặt lại" knows the last stakes', async () => {
    const next = await service.state(alice, at(t0, 6600));
    assert.notEqual(next.round.id, round.id);
    assert.equal(next.round.phase, 'betting');
    assert.deepEqual(next.lastStakes, { home: 100, draw: 10, away: 0 });
    assert.equal((await DerbyRound.findById(round.id)).activeKey, undefined);
  });

  await step('history: the road shows the settled round, and the player sees their own round and what it paid', async () => {
    const history = await service.history(alice, at(t0, 6700));
    const listed = history.rounds.find(item => item.id === round.id);
    assert.ok(listed && listed.result.winner === deal.winner && listed.fairness.serverSeed);
    const mine = history.mine.find(item => item.roundId === round.id);
    assert.deepEqual(mine.stakes, { home: 100, draw: 10, away: 0 });
    assert.equal(mine.amount, 110);
    assert.equal(mine.payout, logic.payoutFor({ home: 100, draw: 10, away: 0 }, deal.winner));
    assert.equal(mine.settled, true);
    assert.equal(aliceHome.amount, 100);
  });

  let lonelyEnds;
  await step('a round nobody looks at is settled by the scheduler', async () => {
    const { round: lonely } = await service.state(bob, at(t0, 6800));
    await service.placeBet(bob, await op(bob), lonely.id, { draw: 50 }, at(t0, 6900));
    const before = (await player(bob)).ember;
    await service.tick(at(t0, 6800 + 2600));
    const stored = await DerbyRound.findById(lonely.id).select(DERBY_SECRET_FIELDS).lean();
    assert.equal(stored.phase, 'settled');
    assert.equal((await player(bob)).ember, before + logic.payoutFor({ home: 0, draw: 50, away: 0 }, stored.winner));
    lonelyEnds = stored.endsAt;
  });

  await step('while betting is open a slip comes back with its Ember and Ember moves between sides; Nhà and Khách still never together', async () => {
    const { round: next } = await service.state(alice, new Date(lonelyEnds.getTime() + 1));
    const opened = new Date(next.openAt);
    const start = (await player(alice)).ember;
    await service.placeBet(alice, await op(alice), next.id, { home: 60 }, at(opened, 100));
    const second = await service.placeBet(alice, await op(alice), next.id, { draw: 20 }, at(opened, 150));
    assert.equal((await service.withdraw(alice, second.bet.id, at(opened, 200))).ember, start - 60);
    await assert.rejects(service.placeBet(alice, await op(alice), next.id, { draw: 30 }, at(opened, 250)).then(() => service.move(alice, { operationId: randomUUID() }, next.id, { from: 'draw', to: 'away', amount: 30 }, at(opened, 260))), code('DERBY_BOTH_SIDES'));
    const moved = await service.move(alice, { operationId: randomUUID() }, next.id, { from: 'home', to: 'away', amount: 60 }, at(opened, 300));
    assert.equal(moved.ember, start - 90, 'a move changes no balance');
    const open = await DerbyBet.find({ userId: alice, roundId: next.id, status: 'open' }).lean();
    const totals = open.reduce((sum, slip) => ({ home: sum.home + slip.stakes.home, draw: sum.draw + slip.stakes.draw, away: sum.away + slip.stakes.away }), { home: 0, draw: 0, away: 0 });
    assert.deepEqual(totals, { home: 0, draw: 30, away: 60 });
    await assert.rejects(service.withdraw(alice, open[0]._id.toString(), new Date(next.lockAt)), code('DERBY_BET_LOCKED'));
    const stored = await DerbyRound.findById(next.id).select(DERBY_SECRET_FIELDS).lean();
    await service.state(alice, new Date(stored.revealAt.getTime() + 10));
    assert.equal((await player(alice)).ember, start - 90 + logic.payoutFor({ home: 0, draw: 30, away: 60 }, stored.winner));
  });

  await step('no bet limit: billions are taken and paid in full, and only the balance stops a slip', async () => {
    const last = await DerbyRound.findOne().sort({ endsAt: -1 }).lean();
    const { round: next } = await service.state(carol, at(last.endsAt, 1));
    const opened = new Date(next.openAt);
    const stakes = { home: 46_000_000_000, draw: 487_000_001, away: 0 };
    const left = CAROL_EMBER - stakes.home - stakes.draw;
    assert.equal((await service.placeBet(carol, await op(carol), next.id, stakes, at(opened, 100))).ember, left);
    await assert.rejects(service.placeBet(carol, await op(carol), next.id, { draw: left + 1 }, at(opened, 200)), code('CARD_INSUFFICIENT_EMBER'));
    // Two amounts that are whole numbers each but not together.
    await assert.rejects(service.placeBet(carol, await op(carol), next.id, { home: Number.MAX_SAFE_INTEGER, draw: 10 }, at(opened, 300)), code('UNPROCESSABLE'));
    const stored = await DerbyRound.findById(next.id).select(DERBY_SECRET_FIELDS).lean();
    await service.state(carol, at(stored.revealAt, 10));
    assert.equal((await player(carol)).ember, left + logic.payoutFor(stakes, stored.winner));
  });

  console.log(`PASS ${results.length} Derby Lửa scenarios on MongoDB`);
}

main().then(() => mongoose.disconnect(), async error => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
