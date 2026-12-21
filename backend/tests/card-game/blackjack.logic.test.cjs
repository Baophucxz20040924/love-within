'use strict';

// Ember Blackjack rules (plan/EMBER_BLACKJACK.md §3, §5.1): the shoe from the seed, hand values, the dealer, the
// round engine (insurance, peek, double, split, timers) and every payout.
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const path = require('node:path');
const { test } = require('node:test');
const { loadTs } = require('./tsLoad.cjs');

const logic = loadTs(path.resolve(__dirname, '../../src/services/blackjack/logic.ts'));
const { act, deal, newPlay, runClock, handValue, isBlackjack, mainReturn } = logic;

/** A card by rank label and suit index (0 ♠, 1 ♥, 2 ♦, 3 ♣), from the given deck. */
const card = (label, suit = 0, deck = 0) => deck * 52 + logic.parseRank(label) * 4 + suit;
/** A shoe whose first cards have these ranks, in this order (the rest of the 416 follow). */
const shoeOf = labels => logic.forceShoe(Array.from({ length: logic.SHOE_SIZE }, (_, i) => i), labels.split(',').map(logic.parseRank));
const ranks = cards => cards.map(item => logic.RANK_LABELS[logic.rankOf(item)]).join(',');
const friends = { turnMs: 12_000, insuranceMs: 8_000 };
const seat = (index, stake = 100, userId = 'u1') => ({ seat: index, userId, stake });
const by = { by: 'u1' };
/** The first deal for these seats with this shoe (deal order: each seat, dealer, each seat, dealer). */
function start(labels, seats = [seat(0)], clock = friends, at = 0) {
  const play = newPlay();
  const shoe = shoeOf(labels);
  deal(play, seats, shoe, at, clock);
  return { play, shoe };
}

test('the shoe: 416 cards, each of the 52 exactly 8 times, rebuilt from the seed by the published recipe', () => {
  const shoe = logic.shuffleShoe('seed-a', 'round-1');
  assert.equal(shoe.length, 416);
  assert.equal(new Set(shoe).size, 416);
  const faces = new Map();
  for (const item of shoe) faces.set(item % 52, (faces.get(item % 52) ?? 0) + 1);
  assert.equal(faces.size, 52);
  assert.ok([...faces.values()].every(count => count === 8));
  assert.deepEqual(logic.shuffleShoe('seed-a', 'round-1'), shoe, 'same seed and round, same shoe');
  assert.notDeepEqual(logic.shuffleShoe('seed-b', 'round-1'), shoe);
  assert.notDeepEqual(logic.shuffleShoe('seed-a', 'round-2'), shoe);
  // The recipe, written out: HMAC-SHA256(seed, "round:shoe:n"), first 32 bits, rejection below the last whole multiple.
  let n = 0;
  const below = size => {
    const limit = Math.floor(2 ** 32 / size) * size;
    for (;;) {
      const value = createHmac('sha256', 'seed-a').update(`round-1:shoe:${n++}`).digest().readUInt32BE(0);
      if (value < limit) return value % size;
    }
  };
  const mine = Array.from({ length: 416 }, (_, i) => i);
  for (let i = 415; i > 0; i--) { const j = below(i + 1); [mine[i], mine[j]] = [mine[j], mine[i]]; }
  assert.deepEqual(mine, shoe);
});

test('a forced shoe (test runs) puts the listed ranks first and keeps every card once', () => {
  const shoe = logic.forceShoe(logic.shuffleShoe('seed', 'r'), [0, 12, 0, 9].concat(Array(40).fill(0)));
  assert.equal(new Set(shoe).size, 416);
  assert.equal(ranks(shoe.slice(0, 4)), 'A,K,A,10');
  assert.equal(shoe.slice(0, 40).filter(item => logic.rankOf(item) === 0).length, 32, 'only 32 aces in 8 decks: the list stops there');
});

test('hand values: soft and hard totals, blackjack only on two first cards of an unsplit hand', () => {
  const v = labels => handValue(labels.split(',').map(label => card(label)));
  assert.deepEqual(v('A,6'), { total: 17, soft: true });
  assert.deepEqual(v('A,6,10'), { total: 17, soft: false });
  assert.deepEqual(v('A,A'), { total: 12, soft: true });
  assert.deepEqual(v('A,A,9'), { total: 21, soft: true });
  assert.deepEqual(v('K,Q,A'), { total: 21, soft: false });
  assert.deepEqual(v('K,Q,5'), { total: 25, soft: false });
  assert.equal(isBlackjack([card('A'), card('K')], false), true);
  assert.equal(isBlackjack([card('10'), card('A')], false), true);
  assert.equal(isBlackjack([card('A'), card('K')], true), false, 'not after a split');
  assert.equal(isBlackjack([card('7'), card('7'), card('7')], false), false);
});

test('the dealer stands on every 17, soft 17 included, and draws on 16', () => {
  // Seat 10,9 (19); dealer 6 up, A hole: soft 17, stands.
  let { play, shoe } = start('10,6,9,A');
  act(play, 0, 'stand', 5_000, shoe, friends, by);
  assert.equal(play.phase, 'dealer');
  assert.equal(ranks(play.dealer), '6,A');
  assert.equal(play.hands[0].result, 'win');
  // Dealer 10 up, 6 hole: 16, draws a 5 to 21.
  ({ play, shoe } = start('10,10,9,6,5'));
  act(play, 0, 'stand', 5_000, shoe, friends, by);
  assert.equal(ranks(play.dealer), '10,6,5');
  assert.equal(play.hands[0].result, 'lose');
  assert.equal(play.resultAt, 5_000 + logic.TIMING.holeFlip + logic.TIMING.dealerCard + logic.TIMING.resultPad);
});

test('the first deal goes seat by seat then the dealer, twice; the turns start once the cards are out', () => {
  const { play } = start('2,3,4,5,6,7', [seat(4, 100, 'b'), seat(1, 100, 'a')]);
  assert.deepEqual(play.hands.map(hand => [hand.seat, ranks(hand.cards)]), [[1, '2,5'], [4, '3,6']]);
  assert.equal(ranks(play.dealer), '4,7');
  assert.equal(play.cursor, 6);
  assert.equal(play.decideAt, 6 * logic.TIMING.dealCard + logic.TIMING.dealPad);
  assert.equal(play.phase, 'playing');
  assert.deepEqual(play.turn, { hand: 0, endsAt: play.decideAt + friends.turnMs });
  assert.equal(play.peeked, false, 'no peek under a 4');
});

test('a player blackjack is done at once and pays 3:2 rounded down; against a dealer blackjack it is a push', () => {
  let { play, shoe } = start('A,9,K,7');
  assert.equal(play.phase, 'dealer', 'the only hand is done: the dealer plays at once');
  assert.equal(play.hands[0].result, 'blackjack');
  assert.equal(mainReturn(100, 'blackjack'), 250);
  assert.equal(mainReturn(15, 'blackjack'), 15 + 22, 'rounded down to the Ember');
  assert.equal(mainReturn(10, 'win'), 20);
  assert.equal(mainReturn(10, 'push'), 10);
  assert.equal(mainReturn(10, 'lose'), 0);
  assert.equal(mainReturn(10, 'bust'), 0);
  // Dealer K up, A hole: peek, blackjack: the round ends before any turn.
  ({ play, shoe } = start('A,9,K,K,7,A', [seat(0, 100, 'a'), seat(1, 100, 'b')]));
  assert.equal(play.peeked, true);
  assert.equal(play.phase, 'dealer');
  assert.deepEqual(play.hands.map(hand => hand.result), ['push', 'lose']);
  assert.equal(play.log.filter(entry => entry.t === 'hit' || entry.t === 'stand').length, 0);
  void shoe;
});

test('insurance under an ace: everyone answers, then the peek; it pays 2:1 when the dealer has blackjack', () => {
  // Seats: 10,9 and 8,8; dealer A up, K hole.
  let { play, shoe } = start('10,8,A,9,8,K', [seat(0, 100, 'a'), seat(1, 50, 'b')]);
  assert.equal(play.phase, 'insurance');
  assert.equal(play.insuranceEndsAt, play.decideAt + friends.insuranceMs);
  assert.deepEqual(logic.allowedActions(play, 0), ['insurance', 'no-insurance']);
  act(play, 0, 'insurance', 2_800, shoe, friends, { by: 'a' });
  assert.equal(play.phase, 'insurance', 'waits for every seat');
  act(play, 1, 'no-insurance', 2_900, shoe, friends, { by: 'b' });
  assert.equal(play.phase, 'dealer');
  assert.deepEqual(play.hands.map(hand => [hand.insurance, hand.result]), [['taken', 'lose'], ['declined', 'lose']]);
  assert.equal(logic.insuranceCost(play.hands[0]), 50);
  assert.equal(logic.insuranceReturn(50, play.dealer), 150);
  // Without a dealer blackjack the insurance is lost and the turns start.
  ({ play, shoe } = start('10,A,9,5'));
  act(play, 0, 'insurance', 3_000, shoe, friends, by);
  assert.equal(play.phase, 'playing');
  assert.equal(play.peeked, true);
  assert.equal(logic.insuranceReturn(50, play.dealer), 0);
});

test('nobody answers insurance: declined at the mark, then the first turn gets its full time', () => {
  const { play, shoe } = start('10,A,9,5');
  const mark = play.insuranceEndsAt;
  assert.equal(runClock(play, mark - 1, shoe, friends), false);
  assert.equal(runClock(play, mark, shoe, friends), true);
  assert.equal(play.hands[0].insurance, 'declined');
  assert.deepEqual(play.turn, { hand: 0, endsAt: mark + friends.turnMs });
  assert.equal(play.log.at(-2).t, 'auto-decline');
});

test('hit, bust, and 21 ends the hand', () => {
  let { play, shoe } = start('10,9,5,7,K');
  act(play, 0, 'hit', 4_000, shoe, friends, by);
  assert.equal(ranks(play.hands[0].cards), '10,5,K');
  assert.equal(play.hands[0].done, true);
  assert.equal(play.hands[0].result, 'bust');
  ({ play, shoe } = start('10,9,5,7,6'));
  act(play, 0, 'hit', 4_000, shoe, friends, by);
  assert.equal(handValue(play.hands[0].cards).total, 21);
  assert.equal(play.phase, 'dealer', '21 stands by itself');
  assert.equal(play.hands[0].result, 'win');
});

test('double: one card, the stake twice over, the hand ends; allowed after a split too', () => {
  const { play, shoe } = start('6,10,5,7,9');
  assert.ok(logic.allowedActions(play, 0).includes('double'));
  act(play, 0, 'double', 4_000, shoe, friends, by);
  assert.deepEqual([play.hands[0].stake, play.hands[0].doubled, play.hands[0].done], [200, true, true]);
  assert.equal(ranks(play.hands[0].cards), '6,5,9');
  assert.equal(play.hands[0].result, 'win', '20 against 17');
});

test('split: a new hand right after, a card to each, played in order; once only; doubles after it', () => {
  // Seat 8,8 (two seats: the second must wait); dealer 10 up, 7 hole. Then 3 to hand A, 2 to hand B, …
  const { play, shoe } = start('8,4,10,8,K,7,3,2,9,10', [seat(0), seat(1, 100, 'u2')]);
  assert.ok(logic.allowedActions(play, 0).includes('split'));
  act(play, 0, 'split', 4_000, shoe, friends, by);
  assert.deepEqual(play.hands.map(hand => [hand.id, hand.seat, ranks(hand.cards)]), [[0, 0, '8,3'], [2, 0, '8,2'], [1, 1, '4,K']]);
  assert.deepEqual([play.hands[1].splitFrom, play.hands[1].base, play.hands[1].stake], [0, 100, 100]);
  assert.ok(!logic.allowedActions(play, 0).includes('split'), 'split once');
  assert.equal(play.turn.hand, 0);
  act(play, 0, 'double', 5_000, shoe, friends, by);
  assert.equal(ranks(play.hands[0].cards), '8,3,9');
  assert.equal(play.turn.hand, 2, 'the split hand plays next');
  assert.ok(!logic.allowedActions(play, 2).includes('split'));
  act(play, 2, 'stand', 6_000, shoe, friends, by);
  assert.equal(play.turn.hand, 1, 'then the next seat');
  assert.throws(() => act(play, 0, 'hit', 6_100, shoe, friends, by), error => error.code === 'BLACKJACK_NOT_YOUR_TURN');
  act(play, 1, 'stand', 7_000, shoe, friends, { by: 'u2' });
  assert.deepEqual(play.hands.map(hand => hand.result), ['win', 'lose', 'lose'], '20 and 10 and 14 against 17');
});

test('split aces take one card each and stop; a two-card 21 after a split is not a blackjack', () => {
  const { play, shoe } = start('A,9,A,8,K,5');
  act(play, 0, 'split', 4_000, shoe, friends, by);
  assert.deepEqual(play.hands.map(hand => [ranks(hand.cards), hand.done, hand.splitAces]), [['A,K', true, true], ['A,5', true, true]]);
  assert.equal(play.phase, 'dealer');
  assert.deepEqual(play.hands.map(hand => hand.result), ['win', 'lose'], '21 (not blackjack) and 16 against 17');
  assert.equal(mainReturn(100, play.hands[0].result), 200, 'pays 1:1');
});

test('timers: a hand stands when its time is up and the next gets its full time; a player with two seats plays them in turn', () => {
  const { play, shoe } = start('10,9,6,7,9,8', [seat(0, 100, 'a'), seat(1, 100, 'b')]);
  const first = play.turn.endsAt;
  runClock(play, first + 500, shoe, friends);
  assert.equal(play.hands[0].done, true);
  assert.deepEqual(play.turn, { hand: 1, endsAt: first + friends.turnMs });
  runClock(play, first + friends.turnMs, shoe, friends);
  assert.equal(play.phase, 'dealer');
  assert.deepEqual(play.log.filter(entry => entry.t === 'auto-stand').map(entry => entry.at), [first, first + friends.turnMs]);
  const two = start('10,9,6,7,9,8', [seat(0, 100, 'me'), seat(2, 50, 'me')]);
  assert.deepEqual(two.play.hands.map(hand => [hand.seat, hand.userId, hand.stake]), [[0, 'me', 100], [2, 'me', 50]]);
  act(two.play, 0, 'stand', 4_000, two.shoe, friends, { by: 'me' });
  assert.equal(two.play.turn.hand, 1, 'the same player\'s next seat');
});
test('Perfect Pairs and 21+3 read the first two cards (and the dealer up card for 21+3)', () => {
  assert.equal(logic.pairKind([card('8', 0), card('8', 0, 3)]), 'perfect');
  assert.equal(logic.pairKind([card('8', 1), card('8', 2)]), 'coloured');
  assert.equal(logic.pairKind([card('8', 0), card('8', 1)]), 'mixed');
  assert.equal(logic.pairKind([card('8', 0), card('9', 0)]), null);
  assert.equal(logic.sideReturn(10, logic.PAIR_PAYS.mixed), 60);
  assert.equal(logic.sideReturn(10, logic.PAIR_PAYS.coloured), 130);
  assert.equal(logic.sideReturn(10, logic.PAIR_PAYS.perfect), 260);
  const p3 = (a, b, up) => logic.plus3Kind([a, b], up);
  assert.equal(p3(card('7', 2), card('7', 2, 1), card('7', 2, 2)), 'suited-trips');
  assert.equal(p3(card('9', 1), card('10', 1), card('J', 1)), 'straight-flush');
  assert.equal(p3(card('7', 0), card('7', 1), card('7', 2)), 'trips');
  assert.equal(p3(card('A', 0), card('2', 1), card('3', 2)), 'straight', 'ace low');
  assert.equal(p3(card('Q', 0), card('K', 1), card('A', 2)), 'straight', 'ace high');
  assert.equal(p3(card('K', 0), card('A', 1), card('2', 2)), null, 'no wrap-around');
  assert.equal(p3(card('2', 3), card('9', 3), card('K', 3)), 'flush');
  assert.equal(p3(card('2', 3), card('9', 2), card('K', 3)), null);
  assert.equal(logic.sideReturn(10, logic.PLUS3_PAYS['suited-trips']), 1010);
  assert.equal(logic.sideReturn(10, logic.PLUS3_PAYS.flush), 60);
  assert.equal(logic.sideReturn(10, null), 0);
});

test('rules guard the moves: no double on three cards, no split on unequal cards, nothing after the hand is done', () => {
  const { play, shoe } = start('9,8,7,10,2');
  assert.ok(!logic.allowedActions(play, 0).includes('split'));
  act(play, 0, 'hit', 4_000, shoe, friends, by);
  assert.deepEqual(logic.allowedActions(play, 0), ['hit', 'stand']);
  assert.throws(() => act(play, 0, 'double', 4_100, shoe, friends, by), error => error.code === 'BLACKJACK_ACTION_NOT_ALLOWED');
  act(play, 0, 'stand', 4_200, shoe, friends, by);
  assert.deepEqual(logic.allowedActions(play, 0), []);
  assert.throws(() => deal(play, [seat(0)], shoe, 0, friends), error => error.code === 'BLACKJACK_PHASE');
});
