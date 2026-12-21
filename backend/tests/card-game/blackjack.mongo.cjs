'use strict';
// Ember Blackjack end to end on a real MongoDB (plan/EMBER_BLACKJACK.md §7): shared tables of 6 boxes.
// Alone at table 1: up to 3 boxes, bets (no maximum), "Chia luôn", blackjack, split, double, side bets, insurance
// and the peek, Ember moved once, stale and repeated moves, recovery by the job, the seed check.
// With others: friends see names and strangers do not, the betting clock, turns and their clock, two players at
// once, misses (3 dealt rounds without a bet), a full table opening table 2, away players losing their boxes,
// leaving mid-round, the last one out closing the table, numbers used again, the watch woken by a bet.
//
//   npm run build && node tests/card-game/blackjack.mongo.cjs --private-mongo=mongodb://127.0.0.1:27555/blackjack_test
//
// The database name must start with "blackjack_test": the run drops it first. Never point this at a shared database.
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');

const arg = process.argv.find(item => item.startsWith('--private-mongo='));
const URI = arg?.slice('--private-mongo='.length);
if (!URI) throw new Error('Pass --private-mongo=mongodb://host:port/blackjack_test...');
const dbName = new URL(URI).pathname.slice(1);
if (!/^blackjack_test/.test(dbName)) throw new Error('The database name must start with blackjack_test');

const root = path.resolve(__dirname, '../../dist');
const stub = (file, exports) => {
  const resolved = require.resolve(path.join(root, file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
const blackjack = {
  enabled: true, bettingMs: 3000, insuranceMs: 2000, turnMs: 3000, showMs: 1000, minBet: 10, chips: [10, 50, 100],
  tableSeats: 6, seatsPerPlayer: 3, awayMs: 30_000, missedRounds: 3, testShoe: [],
};
const env = new Proxy({ blackjack }, { get: (target, key) => (key in target ? target[key] : {}) });
stub('config/env.js', { env, isProd: false });
stub('utils/logger.js', { logger: { info() {}, error() {}, debug() {}, warn() {} } });

const { blackjackService: service } = require(path.join(root, 'services/blackjack.service.js'));
const logic = require(path.join(root, 'services/blackjack/logic.js'));
const { BlackjackRound, BLACKJACK_SECRET_FIELDS } = require(path.join(root, 'models/BlackjackRound.js'));
const { BlackjackBet } = require(path.join(root, 'models/BlackjackBet.js'));
const { BlackjackTable } = require(path.join(root, 'models/BlackjackTable.js'));
const { CardGamePlayer } = require(path.join(root, 'models/CardGamePlayer.js'));
const { Friendship } = require(path.join(root, 'models/Friendship.js'));
const { FriendBlock } = require(path.join(root, 'models/FriendSafety.js'));
const { User } = require(path.join(root, 'models/User.js'));
const { pairKeyOf } = require(path.join(root, 'repositories/friendship.repository.js'));

const NAMES = ['Alice', 'Bob', 'Carol', 'Dave', 'Erin', 'Frank'];
const [alice, bob, carol, dave, erin, frank] = NAMES.map(() => new mongoose.Types.ObjectId());
const START = 1_000_000;
const code = c => e => { assert.equal(e.code, c, `${e.code}: ${e.message}`); return true; };
const player = id => CardGamePlayer.findById(id).lean();
const ember = async id => (await player(id)).ember;
const op = async id => ({ operationId: randomUUID(), expectedRevision: (await player(id)).revision });
const later = (base, ms) => new Date(new Date(base).getTime() + ms);
const stored = id => BlackjackRound.findById(id).select(BLACKJACK_SECRET_FIELDS).lean();
/** When the next round may open: the result shows for SHOW_MS (read before the round is settled, so from resultAt). */
const endsOf = doc => later(doc.resultAt, blackjack.showMs);
const ranks = cards => cards.map(card => (card === null ? '?' : logic.RANK_LABELS[logic.rankOf(card)])).join(',');
/** The ranks that lead the shoe of the next round any table opens. */
const nextShoe = labels => blackjack.testShoe.push(labels.split(',').map(logic.parseRank));
const bet = async (user, state, seat, kind, amount, now) => service.placeBet(user, await op(user), state.table.id, { roundId: state.round.id, seat, kind, amount }, now);
const move = async (user, state, hand, action, now, operation) => service.move(user, operation ?? await op(user), state.table.id, { roundId: state.round.id, roundRevision: state.round.revision, hand, action }, now);
const seatedIds = async tableId => (await BlackjackTable.findById(tableId).lean()).seats.map(seat => [seat.index, String(seat.userId)]);

async function main() {
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 3000, autoIndex: true });
  assert.equal(mongoose.connection.name, dbName);
  await mongoose.connection.dropDatabase();
  await Promise.all([BlackjackRound.init(), BlackjackBet.init(), BlackjackTable.init(), CardGamePlayer.init(), Friendship.init(), FriendBlock.init(), User.init()]);
  for (const [index, id] of [alice, bob, carol, dave, erin, frank].entries()) {
    const name = NAMES[index];
    await User.collection.insertOne({ _id: id, email: `${name.toLowerCase()}@test.local`, passwordHash: 'x', displayName: name, friendsJoinedAt: new Date() });
    await CardGamePlayer.collection.insertOne({
      _id: id, revision: 0, ruleVersion: 1, onboardedAt: new Date().toISOString(), ember: START, packsSinceLegendary: 0,
      stats: { wins: 0, losses: 0, draws: 0 }, daily: {}, collection: {}, packs: {}, decks: [], receipts: [],
    });
  }
  // Alice and Bob are friends; nobody else is anybody's friend.
  await Friendship.collection.insertOne({ requesterId: alice, recipientId: bob, pairKey: pairKeyOf(alice, bob), status: 'accepted', acceptedAt: new Date(), createdAt: new Date(), updatedAt: new Date() });
  const results = [];
  const step = async (name, fn) => { await fn(); results.push(name); console.log('  ok  ' + name); };

  // ---- alone at table 1, fabricated time -------------------------------------------------------------------------
  let t = new Date(Date.now() + 60 * 60_000);
  let s;
  let tableId;
  await step('join: the first player opens table 1 in box 1; joining again keeps the box; the betting clock runs from the opening', async () => {
    // Box 1: A,K. Box 2: 8,8 (split: 3 and 2; double the first: 9; hit the second: K). Dealer 9 up, 7 hole, draws K.
    nextShoe('A,8,9,K,8,7,3,2,9,K,K');
    const joined = await service.join(alice, t);
    assert.equal(joined.number, 1);
    tableId = joined.tableId;
    assert.deepEqual(await service.join(alice, later(t, 10)), joined);
    s = await service.table(alice, tableId, later(t, 20));
    assert.deepEqual(s.table.mySeats, [0]);
    assert.equal(s.table.number, 1);
    assert.deepEqual([s.round.phase, s.round.bettingEndsAt, s.round.fairness.serverSeed], ['betting', later(t, blackjack.bettingMs).toISOString(), null]);
    assert.deepEqual([s.config.seats, s.config.seatsPerPlayer], [6, 3]);
    assert.equal(s.table.seats[0].player, s.me);
    assert.notEqual(s.me, String(alice), 'players show by an opaque key, not their user id');
    assert.equal(s.players[s.me].displayName, 'Alice');
  });

  await step('boxes: up to 3 per player; a box with no bet can be given up', async () => {
    s = await service.takeSeat(alice, tableId, 1, later(t, 30));
    s = await service.takeSeat(alice, tableId, 4, later(t, 40));
    assert.deepEqual(s.table.mySeats, [0, 1, 4]);
    await assert.rejects(service.takeSeat(alice, tableId, 2, later(t, 50)), code('BLACKJACK_SEAT_LIMIT'));
    s = await service.releaseSeat(alice, tableId, 4, later(t, 60));
    assert.deepEqual(s.table.mySeats, [0, 1]);
  });

  await step('bets debit at once and leave the clock alone; side bets need a main bet; only the player\'s boxes', async () => {
    s = await bet(alice, s, 0, 'main', 100, later(t, 100));
    assert.equal(s.bet.status, 'open');
    assert.equal(s.ember, START - 100);
    assert.equal(s.round.bettingEndsAt, later(t, blackjack.bettingMs).toISOString(), 'the clock ran from the opening, not from the bet');
    await assert.rejects(bet(alice, s, 1, 'pairs', 10, later(t, 110)), code('UNPROCESSABLE'), 'no side bet without a main bet');
    s = await bet(alice, s, 1, 'main', 50, later(t, 120));
    s = await bet(alice, s, 1, 'pairs', 10, later(t, 130));
    await assert.rejects(bet(alice, s, 2, 'main', 10, later(t, 140)), code('BLACKJACK_NOT_YOUR_SEAT'));
    await assert.rejects(bet(alice, s, 0, 'main', 5, later(t, 140)), code('UNPROCESSABLE'));
    assert.deepEqual(s.round.pot['1'], { main: 50, pairs: 10, plus3: 0, player: s.me });
    assert.equal(s.ember, START - 160);
  });

  let first;
  await step('"Chia luôn" alone deals at once; a blackjack is done; the hole card stays down; split, double, hit', async () => {
    s = await service.ready(alice, tableId, s.round.id, later(t, 1000));
    first = s.round.id;
    assert.equal(s.round.dealtAt, later(t, 1000).toISOString(), 'dealt when everyone seated was ready, not on the clock');
    assert.equal(s.round.phase, 'playing');
    assert.deepEqual(s.round.hands.map(hand => [hand.seat, ranks(hand.cards), hand.blackjack]), [[0, 'A,K', true], [1, '8,8', false]]);
    assert.equal(ranks(s.round.dealer.cards), '9,?', 'hole card face down');
    assert.equal(s.round.turn.hand, 1);
    assert.deepEqual(s.round.hands[1].actions, ['hit', 'stand', 'double', 'split']);
    s = await move(alice, s, 1, 'split', later(t, 4000));
    assert.deepEqual(s.round.hands.map(hand => [hand.id, ranks(hand.cards)]), [[0, 'A,K'], [1, '8,3'], [2, '8,2']]);
    assert.equal(s.ember, START - 160 - 50, 'the split debits one more main bet');
    s = await move(alice, s, 1, 'double', later(t, 5000));
    assert.equal(s.ember, START - 160 - 100, 'the double too');
    assert.equal(s.round.turn.hand, 2);
    s = await move(alice, s, 2, 'hit', later(t, 6000));
    s = await move(alice, s, 2, 'stand', later(t, 7000));
    assert.equal(s.round.phase, 'dealer');
    assert.equal(ranks(s.round.dealer.cards), '9,7,K', 'the dealer turns 16 over and draws to a bust');
    assert.deepEqual(s.round.hands.map(hand => hand.result), ['blackjack', 'win', 'win']);
    assert.equal(s.round.fairness.serverSeed, null, 'the seed waits for the settlement');
  });

  await step('nothing is paid before the result; then 3:2, 1:1 on the split and the double, the pair; once only', async () => {
    const doc = await stored(first);
    s = await service.table(alice, tableId, new Date(doc.resultAt.getTime() - 1));
    assert.equal(s.ember, START - 260, 'balance held until the result');
    s = await service.table(alice, tableId, doc.resultAt);
    assert.equal(s.round.phase, 'settled');
    const pairKind = logic.pairKind(doc.hands.find(hand => hand.seat === 1 && hand.splitFrom === null).first);
    const pairs = logic.sideReturn(10, logic.PAIR_PAYS[pairKind]);
    assert.equal(s.ember, START - 260 + 250 + 100 + 100 + 100 + pairs);
    await service.tick(later(doc.resultAt, 500));
    assert.equal(await ember(alice), START - 260 + 550 + pairs, 'not paid twice');
    assert.equal((await player(alice)).blackjackTickets.length, 0);
    // The next round: 10,9 against A up and K in the hole.
    nextShoe('10,A,9,K');
    s = await service.table(alice, tableId, endsOf(doc));
    assert.notEqual(s.round.id, first, 'the next round opens once the result has shown');
    assert.equal(s.last.id, first);
    assert.deepEqual(s.lastStakes, [{ main: 100, pairs: 0, plus3: 0 }, { main: 50, pairs: 10, plus3: 0 }], '"Đặt lại" knows the last round, box by box');
    t = endsOf(doc);
  });

  await step('the fairness check: the seed matches its hash and redoes every card dealt, in order', async () => {
    const { round } = await service.round(alice, first);
    assert.equal(createHash('sha256').update(round.fairness.serverSeed).digest('hex'), round.fairness.seedCommit);
    const doc = await stored(first);
    const shoe = logic.forceShoe(logic.shuffleShoe(round.fairness.serverSeed, first), doc.forced);
    assert.deepEqual(round.fairness.dealt, shoe.slice(0, doc.cursor));
    assert.equal(round.fairness.testShoe, true);
  });

  await step('no maximum bet; insurance under an ace, the dealer peeks and has blackjack; insurance pays 2:1', async () => {
    const cash = await ember(alice);
    s = await bet(alice, s, 0, 'main', 200_000, later(t, 100));
    s = await service.ready(alice, tableId, s.round.id, later(t, 200));
    assert.equal(s.round.phase, 'insurance');
    assert.equal(ranks(s.round.dealer.cards), 'A,?');
    assert.equal(s.round.hands[0].insuranceCost, 100_000);
    s = await move(alice, s, 0, 'insurance', later(t, 2000));
    assert.equal(s.round.phase, 'dealer');
    assert.deepEqual([s.round.peeked, s.round.dealer.blackjack, s.round.hands[0].result], [true, true, 'lose']);
    const doc = await stored(s.round.id);
    s = await service.table(alice, tableId, doc.resultAt);
    assert.equal(s.ember, cash - 200_000 - 100_000 + 300_000, 'the main bet lost, the insurance paid 2:1');
    nextShoe('6,10,5,7,9');
    s = await service.table(alice, tableId, endsOf(doc));
    t = endsOf(doc);
  });

  await step('a repeated move (same operationId) lands once and debits once; a stale screen gets 409', async () => {
    const cash = await ember(alice);
    s = await bet(alice, s, 0, 'main', 100, later(t, 100));
    s = await service.ready(alice, tableId, s.round.id, later(t, 200));
    const before = s;
    const operation = await op(alice);
    const once = await move(alice, before, 0, 'double', later(t, 3000), operation);
    const again = await move(alice, before, 0, 'double', later(t, 3100), operation);
    assert.equal(again.round.revision, once.round.revision);
    assert.equal(await BlackjackBet.countDocuments({ roundId: before.round.id, kind: 'double' }), 1);
    assert.equal(once.ember, cash - 200);
    await assert.rejects(move(alice, before, 0, 'stand', later(t, 3200)), code('BLACKJACK_STALE'));
    const doc = await stored(before.round.id);
    assert.equal(ranks(doc.hands[0].cards), '6,5,9');
    s = await service.table(alice, tableId, doc.resultAt);
    assert.equal(s.ember, cash - 200 + 400, '20 against 17, doubled');
    nextShoe('2,10,3,7,2,2');
    s = await service.table(alice, tableId, endsOf(doc));
    t = endsOf(doc);
  });

  await step('two moves at once on the same screen: one lands, the other gets 409', async () => {
    s = await bet(alice, s, 0, 'main', 100, later(t, 100));
    s = await service.ready(alice, tableId, s.round.id, later(t, 200));
    const outcomes = await Promise.allSettled([move(alice, s, 0, 'hit', later(t, 3000)), move(alice, s, 0, 'hit', later(t, 3000))]);
    assert.deepEqual(outcomes.map(item => item.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(outcomes.find(item => item.status === 'rejected').reason.code, 'BLACKJACK_STALE');
    assert.equal(ranks((await stored(s.round.id)).hands[0].cards), '2,3,2', 'one card, not two');
    s = await service.table(alice, tableId, later(t, 3500));
    s = await move(alice, s, 0, 'stand', later(t, 4000));
    const doc = await stored(s.round.id);
    nextShoe('10,9,7,8');
    s = await service.table(alice, tableId, endsOf(doc));
    t = endsOf(doc);
  });

  await step('a bet left half-done by a restart (debited, never counted) is refunded by the job', async () => {
    const cash = await ember(alice);
    const roundId = s.round.id;
    const stuck = await BlackjackBet.create({
      operationId: randomUUID(), fingerprint: 'x', expectedRevision: 0, roundRevision: null, userId: alice, tableId, roundId,
      seat: 1, hand: null, kind: 'main', amount: 70, status: 'pending', payout: 0,
    });
    await CardGamePlayer.updateOne({ _id: alice }, { $inc: { ember: -70, revision: 1 }, $push: { blackjackTickets: { betId: String(stuck._id), operationId: stuck.operationId, fingerprint: 'x', roundId, amount: 70, acceptedAt: new Date() } } });
    s = await bet(alice, s, 0, 'main', 10, later(t, 100));
    s = await service.ready(alice, tableId, s.round.id, later(t, 200));
    await service.tick(later(t, 300));
    const after = await BlackjackBet.findById(stuck._id).lean();
    assert.deepEqual([after.status, after.payout], ['cancelled', 70]);
    assert.equal(await ember(alice), cash - 10, 'the 70 came back; only the counted 10 is on the table');
    s = await move(alice, await service.table(alice, tableId, later(t, 400)), 0, 'stand', later(t, 1500));
    const doc = await stored(s.round.id);
    assert.equal(doc.hands[0].result, 'push', '17 against 17');
    // The next round: Alice 10,6 hits a 5; Bob 9,9 lets his clock run out; dealer 7,10.
    nextShoe('10,9,7,6,9,10,5');
    s = await service.table(alice, tableId, endsOf(doc));
    t = endsOf(doc);
  });

  // ---- with others -------------------------------------------------------------------------------------------------
  let aliceKey;
  let bobKey;
  let carolKey;
  await step('others join table 1 in the next free box; friends see each other\'s names, strangers do not', async () => {
    assert.deepEqual(await service.join(bob, later(t, 10)), { tableId, number: 1 });
    await service.join(carol, later(t, 20));
    s = await service.table(alice, tableId, later(t, 30));
    aliceKey = s.me;
    assert.deepEqual(s.table.seats.map(seat => Boolean(seat.player)), [true, true, true, true, false, false]);
    bobKey = s.table.seats[2].player;
    carolKey = s.table.seats[3].player;
    assert.equal(s.players[bobKey].displayName, 'Bob');
    assert.equal(s.players[carolKey], null, 'a stranger shows without a name');
    const seen = await service.table(carol, tableId, later(t, 40));
    assert.equal(seen.players[s.me], null);
    assert.ok(!JSON.stringify(seen).includes(String(alice)), 'no user id of another player reaches a stranger');
  });

  let mark;
  await step('"Chia luôn" waits for everyone seated: two ready, one without a bet, so the clock deals on its mark', async () => {
    await assert.rejects(service.ready(carol, tableId, s.round.id, later(t, 50)), code('UNPROCESSABLE'), 'ready needs a bet');
    s = await bet(alice, s, 0, 'main', 100, later(t, 100));
    mark = Date.parse(s.round.bettingEndsAt);
    await assert.rejects(bet(bob, s, 0, 'main', 50, later(t, 200)), code('BLACKJACK_NOT_YOUR_SEAT'));
    s = await bet(bob, s, 2, 'main', 50, later(t, 200));
    await service.ready(alice, tableId, s.round.id, later(t, 300));
    s = await service.ready(bob, tableId, s.round.id, later(t, 400));
    assert.equal(s.round.phase, 'betting', 'Carol sits there without a bet');
    assert.deepEqual(s.round.ready.sort(), [aliceKey, bobKey].sort());
    await assert.rejects(bet(bob, s, 2, 'main', 50, new Date(mark - 100)), code('BLACKJACK_BET_LOCKED'), 'the last call');
    await service.table(carol, tableId, later(t, 500));
    s = await service.table(bob, tableId, new Date(mark + 10));
    assert.equal(s.round.dealtAt, new Date(mark).toISOString(), 'dealt on the mark, not when someone looked');
    assert.deepEqual(s.round.hands.map(hand => [hand.seat, ranks(hand.cards)]), [[0, '10,6'], [2, '9,9']]);
    assert.deepEqual(s.round.hands[0].actions, [], 'Bob sees no moves on Alice\'s hand');
  });

  await step('only the hand\'s owner moves it, on its turn; two players at once: one lands; the clock stands Bob; both paid', async () => {
    await assert.rejects(move(bob, s, 0, 'hit', new Date(mark + 3000)), code('FORBIDDEN'));
    await assert.rejects(move(bob, s, 1, 'stand', new Date(mark + 3000)), code('BLACKJACK_NOT_YOUR_TURN'));
    const both = await Promise.allSettled([move(alice, s, 0, 'hit', new Date(mark + 3100)), move(bob, s, 1, 'hit', new Date(mark + 3100))]);
    assert.equal(both[0].status, 'fulfilled');
    assert.ok(['BLACKJACK_STALE', 'BLACKJACK_NOT_YOUR_TURN'].includes(both[1].reason.code), both[1].reason.code);
    s = await service.table(bob, tableId, new Date(mark + 3200));
    assert.equal(ranks(s.round.hands[0].cards), '10,6,5');
    assert.deepEqual(s.round.turn, { hand: 1, endsAt: new Date(mark + 3100 + blackjack.turnMs).toISOString() }, '21 stands by itself; Bob gets his full time');
    const [cashA, cashB] = [await ember(alice), await ember(bob)];
    const ends = Date.parse(s.round.turn.endsAt);
    s = await service.table(alice, tableId, new Date(ends + 5));
    const doc = await stored(s.round.id);
    assert.deepEqual(doc.log.filter(entry => entry.t === 'auto-stand').map(entry => [entry.hand, entry.at]), [[1, ends]]);
    assert.deepEqual(s.round.hands.map(hand => hand.result), ['win', 'win'], '21 and 18 against 17');
    await service.table(carol, tableId, doc.resultAt);
    assert.deepEqual([await ember(alice), await ember(bob)], [cashA + 200, cashB + 100]);
    // The next round: Alice 10,9; Bob 10,8; dealer A up, 6 in the hole (no blackjack).
    nextShoe('10,10,A,9,8,6');
    s = await service.table(bob, tableId, endsOf(doc));
    t = endsOf(doc);
  });

  await step('insurance answers from two players at once both land (no 409), then the peek; the clocks stand both', async () => {
    await service.table(carol, tableId, later(t, 10));
    s = await bet(alice, s, 0, 'main', 100, later(t, 100));
    s = await bet(bob, s, 2, 'main', 100, later(t, 200));
    const dealAt = Date.parse(s.round.bettingEndsAt);
    s = await service.table(alice, tableId, new Date(dealAt));
    assert.equal(s.round.phase, 'insurance');
    const answers = await Promise.allSettled([move(alice, s, 0, 'insurance', new Date(dealAt + 2500)), move(bob, s, 1, 'no-insurance', new Date(dealAt + 2500))]);
    assert.deepEqual(answers.map(item => item.status), ['fulfilled', 'fulfilled'], answers.map(item => item.reason?.message).join(' / '));
    s = await service.table(alice, tableId, new Date(dealAt + 2600));
    assert.deepEqual([s.round.phase, s.round.peeked, s.round.hands.map(hand => hand.insurance)], ['playing', true, ['taken', 'declined']]);
    const ends = Date.parse(s.round.turn.endsAt);
    await service.table(carol, tableId, new Date(ends + blackjack.turnMs + 10));
    const doc = await stored(s.round.id);
    assert.equal(doc.phase, 'dealer');
    await service.table(alice, tableId, doc.resultAt);
    // The next round: Alice alone bets, 10,7 against 9,8.
    nextShoe('10,9,7,8');
    s = await service.table(alice, tableId, endsOf(doc));
    t = endsOf(doc);
  });

  await step('a player seated through 3 dealt rounds without a bet loses their box when the next round opens', async () => {
    await service.table(carol, tableId, later(t, 10));
    await service.table(bob, tableId, later(t, 10));
    s = await bet(alice, s, 0, 'main', 10, later(t, 100));
    const dealAt = Date.parse(s.round.bettingEndsAt);
    s = await service.table(alice, tableId, new Date(dealAt));
    s = await move(alice, s, 0, 'stand', new Date(dealAt + 2000));
    const doc = await stored(s.round.id);
    assert.equal((await BlackjackTable.findById(tableId).lean()).misses[String(carol)], 2);
    // The next round: Alice 10,9 and Bob 10,9 against 7,10.
    nextShoe('10,10,7,9,9,10');
    s = await service.table(alice, tableId, endsOf(doc));
    assert.deepEqual(s.table.seats.map(seat => seat.player), [s.me, s.me, bobKey, null, null, null], 'Carol\'s box is free');
    const table = await BlackjackTable.findById(tableId).lean();
    assert.equal(table.misses[String(bob)], 1, 'Bob sat this one out too');
    assert.equal(table.misses[String(carol)], undefined);
    assert.deepEqual((await service.table(carol, tableId, endsOf(doc))).table.mySeats, []);
    t = endsOf(doc);
  });

  let table2;
  await step('a full table sends the next player to table 2; a player at another table cannot take a box here', async () => {
    await service.takeSeat(bob, tableId, 3, later(t, 10));
    await service.takeSeat(bob, tableId, 4, later(t, 20));
    assert.deepEqual(await service.join(dave, later(t, 30)), { tableId, number: 1 });
    assert.equal((await seatedIds(tableId)).length, 6, 'table 1 is full');
    const erinAt = await service.join(erin, later(t, 40));
    assert.equal(erinAt.number, 2);
    table2 = erinAt.tableId;
    assert.deepEqual(await service.join(carol, later(t, 50)), { tableId: table2, number: 2 });
    await assert.rejects(service.takeSeat(erin, tableId, 5, later(t, 60)), code('BLACKJACK_OTHER_TABLE'));
  });

  await step('a player not seen for 30 s loses their boxes; the next newcomer goes to table 1, those at table 2 stay', async () => {
    await service.table(alice, tableId, later(t, 20_000));
    await service.table(bob, tableId, later(t, 20_000));
    const idle = s.round.id;
    s = await service.table(alice, tableId, later(t, 31_000));
    assert.equal(s.table.seats[5].player, null, 'Dave was away for 30 s');
    // Nobody bet in all that time: the same round, its betting clock started over window after window.
    assert.deepEqual([s.round.id, s.round.phase, s.round.hands.length], [idle, 'betting', 0]);
    const ends = Date.parse(s.round.bettingEndsAt);
    assert.ok(ends > later(t, 31_000).getTime() && ends <= later(t, 31_000).getTime() + blackjack.bettingMs, 'a fresh window is running');
    assert.equal((ends - Date.parse(s.round.openAt)) % blackjack.bettingMs, 0, 'windows follow on from the opening');
    assert.deepEqual(await service.join(frank, later(t, 31_000)), { tableId, number: 1 }, 'table 1 has room again');
    assert.deepEqual((await seatedIds(table2)).map(([, id]) => id), [String(erin), String(carol)]);
    t = later(t, 31_000);
  });

  await step('leaving mid-round: the hand stands on its clock, the box stays held; the last one out closes the table', async () => {
    const cashA = await ember(alice);
    s = await service.table(alice, tableId, later(t, 50));
    s = await bet(alice, s, 0, 'main', 100, later(t, 100));
    s = await bet(bob, s, 2, 'main', 100, later(t, 200));
    const dealAt = Date.parse(s.round.bettingEndsAt);
    await service.table(frank, tableId, new Date(dealAt - 500));
    s = await service.table(alice, tableId, new Date(dealAt + 10));
    assert.equal(s.round.turn.hand, 0);
    await service.leave(alice, tableId, new Date(dealAt + 100));
    await assert.rejects(service.takeSeat(frank, tableId, 0, new Date(dealAt + 200)), code('BLACKJACK_SEAT_TAKEN'), 'Alice still has bets on that box');
    await service.leave(bob, tableId, new Date(dealAt + 300));
    await service.leave(frank, tableId, new Date(dealAt + 400));
    const closed = await BlackjackTable.findById(tableId).lean();
    assert.deepEqual([closed.status, closed.numberKey, closed.seats.length], ['closed', undefined, 0]);
    const doc = await stored(s.round.id);
    await service.tick(new Date(doc.turn.endsAt.getTime() + blackjack.turnMs * 2));
    const done = await stored(s.round.id);
    assert.equal(done.phase, 'settled');
    assert.deepEqual(done.log.filter(entry => entry.t === 'auto-stand').map(entry => entry.hand), [0, 1]);
    assert.equal(await ember(alice), cashA + 100, '19 against 17 pays even after leaving');
    // Table 2 empties too; the next player opens a new table 1.
    await service.leave(erin, table2, later(t, 60_000));
    await service.leave(carol, table2, later(t, 60_000));
    const fresh = await service.join(alice, later(t, 60_000));
    assert.equal(fresh.number, 1);
    assert.notEqual(fresh.tableId, tableId);
    await service.leave(alice, fresh.tableId, later(t, 60_100));
  });

  // ---- real time: the watch ---------------------------------------------------------------------------------------
  await step('the watch: Dave\'s held request answers as soon as Bob bets (woken, not polled)', async () => {
    const { tableId: live } = await service.join(bob);
    assert.equal((await service.join(dave)).tableId, live);
    const view = await service.table(dave, live);
    const controller = new AbortController();
    const watching = service.watch(dave, live, view.version, controller.signal);
    await new Promise(resolve => setTimeout(resolve, 300));
    const mine = await service.table(bob, live);
    const placedAt = Date.now();
    await service.placeBet(bob, await op(bob), live, { roundId: mine.round.id, seat: 0, kind: 'main', amount: 10 });
    const woke = await watching;
    const lag = Date.now() - placedAt;
    assert.ok(lag < 1_000, `answered ${lag} ms after the bet`);
    assert.notEqual(woke.version, view.version);
    assert.equal(woke.round.pot['0'].main, 10);
    assert.ok(woke.round.bettingEndsAt, 'and Dave sees the clock start');
    const quick = await service.watch(dave, live, view.version, new AbortController().signal);
    assert.notEqual(quick.version, view.version, 'an old version answers at once');
  });

  await step('ops: daily stats count rounds, hands, bets and Ember by kind', async () => {
    const stats = await service.dailyStats(7);
    assert.equal(stats.enabled, true);
    const total = stats.rows.reduce((sum, row) => sum + row.rounds, 0);
    assert.ok(total >= 9, `${total} rounds`);
    assert.ok(stats.rows.some(row => row.byKind.split && row.byKind.double && row.byKind.insurance && row.byKind.pairs));
  });

  console.log(`PASS ${results.length} Ember Blackjack scenarios on MongoDB`);
}

main().then(() => mongoose.disconnect(), async error => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
