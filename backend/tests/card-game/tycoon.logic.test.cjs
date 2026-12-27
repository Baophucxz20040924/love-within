'use strict';

// Tỷ Phú Ember round scripts (plan/EMBER_TYCOON.md): the 54-segment wheel, Cơ Hội cards and the respin, the 40-square
// board games, payouts, timing, test forcing.
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const path = require('node:path');
const { test } = require('node:test');
const { loadTs } = require('./tsLoad.cjs');

const logic = loadTs(path.resolve(__dirname, '../../src/services/tycoon/logic.ts'));
const seedOf = n => `tycoon-seed-${n}`;

test('the wheel has 54 segments: 1 x22, 2 x15, 5 x7, 10 x4, Cơ Hội x2, 2 Lượt x3, 4 Lượt x1, the six specials every ninth segment', () => {
  assert.equal(logic.WHEEL.length, 54);
  const count = segment => logic.WHEEL.filter(item => item === segment).length;
  assert.deepEqual(['1', '2', '5', '10', 'chance', 'roll2', 'roll4'].map(count), [22, 15, 7, 4, 2, 3, 1]);
  const specials = logic.WHEEL.map((segment, index) => (logic.isNumber(segment) ? -1 : index)).filter(index => index >= 0);
  assert.deepEqual(specials, [0, 9, 18, 27, 36, 45]);
  assert.equal(logic.WHEEL[0], 'roll4');
  assert.deepEqual(logic.TYCOON_SPOTS, ['1', '2', '5', '10', 'roll2', 'roll4']);
});

test('the board has 40 squares: 22 places in 8 groups, 4 stations, 2 utilities, 3 Cơ Hội, 3 Khí Vận, 2 taxes, corners at 0/10/20/30', () => {
  assert.equal(logic.BOARD.length, 40);
  const kinds = {};
  for (const square of logic.BOARD) kinds[square.kind] = (kinds[square.kind] ?? 0) + 1;
  assert.deepEqual(kinds, { go: 1, prop: 22, chest: 3, tax: 2, station: 4, chance: 3, jail: 1, utility: 2, parking: 1, gotojail: 1 });
  assert.deepEqual([0, 10, 20, 30].map(index => logic.BOARD[index].kind), ['go', 'jail', 'parking', 'gotojail']);
  const groups = logic.BOARD.filter(square => square.kind === 'prop').map(square => square.group);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(group => groups.filter(item => item === group).length), [2, 3, 3, 3, 3, 3, 3, 2]);
  assert.deepEqual(groups, [...groups].sort((a, b) => a - b), 'groups go up round the board');
  for (const row of logic.GROUP_PRIZES) assert.deepEqual(row, [...row].sort((a, b) => a - b), 'more buildings, bigger prize');
});

/** The published recipe for the first stop, written out again without the service's code. */
function replayStop(seed, roundId) {
  const counters = new Map();
  const below = (label, n) => {
    const limit = Math.floor(2 ** 32 / n) * n;
    for (;;) {
      const k = counters.get(label) ?? 0;
      counters.set(label, k + 1);
      const value = createHmac('sha256', seed).update(`${roundId}:${label}:${k}`).digest().readUInt32BE(0);
      if (value < limit) return value % n;
    }
  };
  return below('segment', 54);
}

test('a round is fixed by its seed and its first stop follows the published recipe', () => {
  for (let n = 0; n < 200; n++) {
    const script = logic.buildScript(seedOf(n), `round-${n}`);
    assert.deepEqual(logic.buildScript(seedOf(n), `round-${n}`), script);
    assert.equal(script.spins[0].segment, replayStop(seedOf(n), `round-${n}`));
    for (const spin of script.spins) {
      assert.equal(spin.outcome, logic.WHEEL[spin.segment]);
      assert.ok(spin.offset >= 0.15 && spin.offset <= 0.85);
    }
    assert.equal(script.outcome, script.spins[script.spins.length - 1].outcome);
    assert.equal(Boolean(script.board), logic.isBonus(script.outcome));
  }
});

test('Cơ Hội: a cash card ends the round; a multiplier spins again; Cơ Hội again draws cash times the multiplier', () => {
  let cash = 0;
  let again = 0;
  for (let n = 0; n < 2000; n++) {
    const script = logic.buildScript(seedOf(n), `chance-${n}`, { outcome: 'chance' });
    assert.equal(script.spins[0].outcome, 'chance');
    const [first] = script.cards;
    if (first.kind === 'cash') {
      cash += 1;
      assert.ok(logic.CASH_VALUES.includes(first.value));
      assert.deepEqual([script.spins.length, script.cards.length, script.multiplier, script.cash], [1, 1, 1, first.value]);
      continue;
    }
    assert.ok(logic.MULTIPLIER_VALUES.includes(first.value));
    assert.equal(script.spins.length, 2, 'one respin, never more');
    assert.equal(script.multiplier, first.value);
    if (script.spins[1].outcome === 'chance') {
      again += 1;
      assert.equal(script.cards.length, 2);
      assert.equal(script.cards[1].kind, 'cash');
      assert.equal(script.cash, script.cards[1].value);
    } else {
      assert.equal(script.cards.length, 1);
      assert.equal(script.cash, null);
    }
  }
  assert.ok(cash > 760 && cash < 1040, `${cash} of 2000 cards were cash (45% expected)`);
  assert.ok(again > 20, 'a respin sometimes stops on Cơ Hội again');
});

test('the board games follow the rules: dice, doubles, jail, Xuất Phát doubling, at most 6 and 10 rolls', () => {
  const totals = { roll2: [], roll4: [] };
  for (let n = 0; n < 3000; n++) {
    for (const kind of ['roll2', 'roll4']) {
      const { board } = logic.buildScript(seedOf(n), `${kind}-${n}`, { outcome: kind });
      const { base, max } = logic.ROLLS[kind];
      assert.equal(board.kind, kind);
      assert.ok(board.rolls.length >= base && board.rolls.length <= max, `${board.rolls.length} rolls`);
      const extras = board.rolls.filter(roll => roll.extra).length;
      assert.equal(board.rolls.length, Math.min(max, base + extras), 'every extra roll is played, up to the most');
      board.houses.forEach((houses, index) => assert.equal(houses >= 0, logic.BOARD[index].kind === 'prop'));
      let at = 0;
      let factor = 1;
      let jailed = false;
      let sum = 0;
      for (const roll of board.rolls) {
        const [a, b] = roll.dice;
        assert.ok(a >= 1 && a <= 6 && b >= 1 && b <= 6);
        assert.equal(roll.from, at);
        const double = a === b;
        if (jailed && !double) {
          assert.deepEqual([roll.jail, roll.steps, roll.to, roll.prize, roll.extra], ['stay', 0, logic.JAIL, 0, false]);
          continue;
        }
        assert.equal(roll.jail, jailed ? 'out' : null);
        if (roll.extra) assert.ok(double && !jailed, 'only a double outside jail gives a roll');
        assert.equal(roll.steps, a + b);
        const landed = (at + a + b) % 40;
        const passes = Math.floor((at + a + b) / 40);
        assert.equal(roll.passedGo, passes);
        factor *= 2 ** passes;
        assert.equal(roll.factor, factor);
        jailed = landed === logic.GO_TO_JAIL;
        assert.equal(roll.jailed, jailed);
        at = jailed ? logic.JAIL : landed;
        assert.equal(roll.to, at);
        const kindHere = logic.BOARD[landed].kind;
        if (kindHere === 'chance' || kindHere === 'chest') {
          assert.ok(logic.CARD_SQUARE_VALUES.includes(roll.card));
          assert.equal(roll.prize, roll.card * factor);
        } else {
          assert.equal(roll.card, null);
          assert.equal(roll.prize, (jailed ? 0 : board.prizes[landed]) * factor);
        }
        if (['go', 'tax', 'jail', 'gotojail'].includes(kindHere)) assert.equal(roll.prize, 0, `${kindHere} pays nothing`);
        sum += roll.prize;
      }
      assert.equal(board.total, Math.max(1, sum));
      totals[kind].push(board.total);
    }
  }
  const mean = list => list.reduce((a, b) => a + b, 0) / list.length;
  assert.ok(mean(totals.roll2) > 12 && mean(totals.roll2) < 24, `2 Lượt averages ${mean(totals.roll2).toFixed(1)}`);
  assert.ok(mean(totals.roll4) > 35 && mean(totals.roll4) < 65, `4 Lượt averages ${mean(totals.roll4).toFixed(1)}`);
});

test('payouts: a number N pays N to 1, a board game its total to 1, both times the multiplier; a cash card pays the whole stake times the card', () => {
  const ten = { spins: [{ segment: 8, offset: 0.5, outcome: '10' }], cards: [], multiplier: 1, outcome: '10', cash: null };
  assert.equal(logic.payoutFor({ 10: 10, 1: 100, roll2: 5 }, ten), 110);
  assert.equal(logic.payoutFor({ 1: 100 }, ten), 0);
  const lit = { ...ten, spins: [{ segment: 18, offset: 0.5, outcome: 'chance' }, ten.spins[0]], cards: [{ kind: 'multiplier', value: 10 }], multiplier: 10 };
  assert.equal(logic.winMultiple(lit, '10'), 100);
  assert.equal(logic.payoutFor({ 10: 10 }, lit), 1010);
  const bonus = { spins: [{ segment: 0, offset: 0.5, outcome: 'roll4' }], cards: [], multiplier: 5, outcome: 'roll4', cash: null, board: { total: 40 } };
  assert.equal(logic.payoutFor({ roll4: 10, roll2: 10, 1: 10 }, bonus), 10 * 201);
  const cash = { spins: [{ segment: 18, offset: 0.5, outcome: 'chance' }], cards: [{ kind: 'cash', value: 3 }], multiplier: 1, outcome: 'chance', cash: 3 };
  assert.equal(logic.payoutFor({ 1: 100, 10: 20, roll2: 30 }, cash), 150 * 3);
  assert.equal(logic.winMultiple(cash, '1'), 0);
  const cashLit = { ...cash, cards: [{ kind: 'multiplier', value: 5 }, { kind: 'cash', value: 2 }], multiplier: 5, cash: 2 };
  assert.equal(logic.payoutFor({ 2: 10 }, cashLit), 100);
});

test('timing: each path has its marks, and a board game lasts its rolls', () => {
  const T = logic.TIMING;
  const number = logic.timeline(logic.buildScript('s', 'a', { outcome: 'number' }), 0);
  assert.deepEqual(number, { spinAt: T.spinDelay, stopAt: T.spinDelay + T.spin, chanceAt: null, respinAt: null, restopAt: null, chance2At: null, bonusAt: null, resultAt: T.spinDelay + T.spin + T.numberResult, endsAt: T.spinDelay + T.spin + T.numberResult + T.show });
  const cash = logic.timeline(logic.buildScript('s', 'b', { outcome: 'chance', card: { kind: 'cash', value: 2 } }), 0);
  assert.equal(cash.chanceAt, cash.stopAt + T.chanceIntro);
  assert.equal(cash.resultAt, cash.chanceAt + T.chanceReveal);
  assert.equal(cash.respinAt, null);
  const respin = logic.timeline(logic.buildScript('s', 'c', { outcome: 'chance', card: { kind: 'multiplier', value: 5 }, respin: 'number' }), 0);
  assert.equal(respin.respinAt, respin.chanceAt + T.chanceReveal + T.respinDelay);
  assert.equal(respin.restopAt, respin.respinAt + T.spin);
  assert.equal(respin.resultAt, respin.restopAt + T.numberResult);
  const twice = logic.timeline(logic.buildScript('s', 'd', { outcome: 'chance', card: { kind: 'multiplier', value: 2 }, respin: 'chance' }), 0);
  assert.equal(twice.chance2At, twice.restopAt + T.chanceIntro);
  assert.equal(twice.resultAt, twice.chance2At + T.chanceReveal);
  const boardScript = logic.buildScript('s', 'e', { outcome: 'chance', card: { kind: 'multiplier', value: 10 }, respin: 'roll2' });
  const bonus = logic.timeline(boardScript, 0);
  assert.equal(bonus.bonusAt, bonus.restopAt + T.bonusIntro);
  assert.equal(bonus.resultAt, bonus.bonusAt + logic.boardMs(boardScript.board));
  assert.equal(logic.boardMs(boardScript.board), T.build + boardScript.board.rolls.reduce((sum, roll) => sum + T.roll + roll.steps * T.step + T.land + (roll.jailed ? T.jail : 0), 0) + T.bonusOutro);
  const direct = logic.timeline(logic.buildScript('s', 'f', { outcome: 'roll4' }), 0);
  assert.equal(direct.bonusAt, direct.stopAt + T.bonusIntro);
});

test('test forcing: the first stop, a card and the respin; bad items are refused', () => {
  assert.deepEqual(logic.parseForce('10'), { outcome: '10' });
  assert.deepEqual(logic.parseForce('number'), { outcome: 'number' });
  assert.deepEqual(logic.parseForce('chance/cash3'), { outcome: 'chance', card: { kind: 'cash', value: 3 } });
  assert.deepEqual(logic.parseForce('chance/x5/roll4'), { outcome: 'chance', card: { kind: 'multiplier', value: 5 }, respin: 'roll4' });
  assert.deepEqual(logic.parseForce('chance/x2'), { outcome: 'chance', card: { kind: 'multiplier', value: 2 } });
  for (const bad of ['*', '3', 'roll3', 'chance/cash9', 'chance/x3', 'chance/x5/seven', '10/x2', 'chance/cash2/roll2', '']) assert.equal(logic.parseForce(bad), null, bad);
  for (let n = 0; n < 40; n++) {
    const forced = logic.buildScript(seedOf(n), `f-${n}`, logic.parseForce('chance/x5/roll4'));
    assert.deepEqual([forced.spins.map(spin => spin.outcome), forced.multiplier, forced.outcome, forced.cash], [['chance', 'roll4'], 5, 'roll4', null]);
    assert.ok(forced.board.total >= 1);
    assert.ok(logic.isNumber(logic.buildScript(seedOf(n), `g-${n}`, { outcome: 'number' }).outcome));
    assert.equal(logic.buildScript(seedOf(n), `h-${n}`, logic.parseForce('chance/cash4')).cash, 4);
  }
});
