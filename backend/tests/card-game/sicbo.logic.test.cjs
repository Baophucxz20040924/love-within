'use strict';

// Sicbo Ember round scripts (plan/EMBER_SICBO.md): the 50 spots, the base odds, lightning, payouts, timing, test forcing.
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const path = require('node:path');
const { test } = require('node:test');
const { loadTs } = require('./tsLoad.cjs');

const logic = loadTs(path.resolve(__dirname, '../../src/services/sicbo/logic.ts'));
const odds = (spot, dice, strikes = []) => logic.winOdds(spot, dice, strikes);

test('the board has 52 distinct spots; only Xỉu, Tài, Lẻ and Chẵn can never be struck', () => {
  assert.equal(logic.SICBO_SPOTS.length, 52);
  assert.equal(new Set(logic.SICBO_SPOTS).size, 52);
  assert.deepEqual(logic.SICBO_SPOTS.filter(spot => spot.startsWith('combo')), ['combo12', 'combo13', 'combo14', 'combo15', 'combo16', 'combo23', 'combo24', 'combo25', 'combo26', 'combo34', 'combo35', 'combo36', 'combo45', 'combo46', 'combo56']);
  assert.equal(logic.STRIKABLE.length, 48);
  for (const spot of ['small', 'big', 'odd', 'even']) assert.ok(!logic.STRIKABLE.includes(spot));
});

test('Xỉu, Tài, Lẻ and Chẵn pay 1 to 1 and all lose to a triple', () => {
  assert.equal(odds('small', [1, 2, 3]), 1);
  assert.equal(odds('small', [4, 4, 2]), 1, 'total 10 is Xỉu');
  assert.equal(odds('big', [4, 4, 2]), 0);
  assert.equal(odds('big', [5, 4, 2]), 1, 'total 11 is Tài');
  assert.equal(odds('odd', [5, 4, 2]), 1);
  assert.equal(odds('even', [5, 4, 2]), 0);
  for (const triple of [[1, 1, 1], [3, 3, 3], [6, 6, 6]]) {
    for (const spot of ['small', 'big', 'odd', 'even']) assert.equal(odds(spot, triple), 0, `${spot} on ${triple}`);
  }
});

test('totals, doubles, triples, any triple and pairs pay the base table', () => {
  const table = { 4: 50, 5: 20, 6: 15, 7: 12, 8: 8, 9: 6, 10: 6, 11: 6, 12: 6, 13: 8, 14: 12, 15: 15, 16: 20, 17: 50 };
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (let c = 1; c <= 6; c++) {
    const sum = a + b + c;
    for (let total = 4; total <= 17; total++) assert.equal(odds(`total${total}`, [a, b, c]), total === sum ? table[total] : 0);
  }
  assert.equal(odds('total3', [1, 1, 1]), 0, 'there is no total 3 spot');
  assert.equal(odds('double2', [2, 2, 5]), 8);
  assert.equal(odds('double2', [2, 2, 2]), 8, 'a triple also wins the double');
  assert.equal(odds('double2', [2, 5, 6]), 0);
  assert.equal(odds('triple4', [4, 4, 4]), 150);
  assert.equal(odds('triple4', [4, 4, 3]), 0);
  assert.equal(odds('anyTriple', [6, 6, 6]), 30);
  assert.equal(odds('anyTriple', [6, 6, 5]), 0);
  assert.equal(odds('combo25', [5, 2, 2]), 5);
  assert.equal(odds('combo25', [2, 2, 2]), 0, 'a pair needs both faces');
  assert.equal(odds('combo25', [5, 3, 1]), 0);
});

test('a single pays by how many dice show it', () => {
  assert.equal(odds('single3', [1, 2, 4]), 0);
  assert.equal(odds('single3', [3, 2, 4]), 1);
  assert.equal(odds('single3', [3, 3, 4]), 2);
  assert.equal(odds('single3', [3, 3, 3]), 3);
});

test('lightning raises a struck spot that wins, and nothing else', () => {
  const strikes = [
    { spot: 'total4', level: 3, odds: 499 },
    { spot: 'single2', level: 1, odds: 10, odds3: 60 },
    { spot: 'combo12', level: 0, odds: 8 },
  ];
  assert.equal(odds('total4', [1, 1, 2], strikes), 499);
  assert.equal(odds('total5', [1, 2, 2], strikes), 20, 'not struck');
  assert.equal(odds('total4', [1, 2, 2], strikes), 0, 'struck but lost');
  assert.equal(odds('single2', [2, 4, 5], strikes), 1, 'one die keeps 1 to 1');
  assert.equal(odds('single2', [2, 2, 5], strikes), 10);
  assert.equal(odds('single2', [2, 2, 2], strikes), 60);
  assert.equal(odds('combo12', [1, 2, 2], strikes), 8);
  assert.equal(odds('small', [1, 2, 2], strikes), 1);
});

test('a slip pays every winning spot, stakes included, with no cap', () => {
  const script = { dice: [1, 1, 2], strikes: [{ spot: 'total4', level: 3, odds: 499 }] };
  const stakes = { small: 100, big: 50, total4: 10, single1: 20, double1: 30, combo12: 40, triple1: 70 };
  // Xỉu 100×2 + total 4 10×500 + single 1 (two dice) 20×3 + double 1 30×9 + pair 1-2 40×6.
  assert.equal(logic.payoutFor(stakes, script), 200 + 5000 + 60 + 270 + 240);
  assert.equal(logic.stakeTotal(stakes), 320);
  assert.equal(logic.payoutFor({ triple6: 1_000_000 }, { dice: [6, 6, 6], strikes: [{ spot: 'triple6', level: 3, odds: 1999 }] }), 2_000_000_000);
});

test('a script is fixed by the seed and the round id; the dice are the published draw', () => {
  const a = logic.buildScript('seed-x', 'round-1');
  assert.deepEqual(logic.buildScript('seed-x', 'round-1'), a);
  assert.notDeepEqual(logic.buildScript('seed-y', 'round-1'), a);
  const dice = [];
  for (let n = 0; dice.length < 3; n++) {
    const value = createHmac('sha256', 'seed-x').update(`round-1:die:${n}`).digest().readUInt32BE(0);
    if (value < Math.floor(2 ** 32 / 6) * 6) dice.push((value % 6) + 1);
  }
  assert.deepEqual(a.dice, dice);
});

test('lightning strikes 2 to 5 different spots each round, never the even-money ones, at a level of its ladder', () => {
  const counts = new Map();
  const spots = new Map();
  for (let i = 0; i < 4000; i++) {
    const { strikes } = logic.buildScript('bolts', `r${i}`);
    counts.set(strikes.length, (counts.get(strikes.length) ?? 0) + 1);
    assert.equal(new Set(strikes.map(strike => strike.spot)).size, strikes.length);
    for (const strike of strikes) {
      assert.ok(logic.STRIKABLE.includes(strike.spot), strike.spot);
      const ladder = logic.ladderOf(strike.spot);
      assert.equal(strike.odds, ladder[strike.level]);
      assert.ok(strike.odds > logic.baseOdds(strike.spot) || strike.spot.startsWith('single'), `${strike.spot} ×${strike.odds} beats its base odds`);
      if (strike.spot.startsWith('single')) assert.equal(strike.odds3, logic.SINGLE_LADDER_THREE[strike.level]);
      spots.set(strike.spot, (spots.get(strike.spot) ?? 0) + 1);
    }
  }
  assert.deepEqual([...counts.keys()].sort(), [2, 3, 4, 5]);
  assert.ok(Math.abs(counts.get(3) / 4000 - 0.35) < 0.04, `three strikes ${counts.get(3)}`);
  assert.equal(spots.size, 48, 'every strikable spot gets struck sometimes');
});

test('each face comes up about one time in six', () => {
  const seen = [0, 0, 0, 0, 0, 0];
  const rounds = 20_000;
  for (let i = 0; i < rounds; i++) for (const face of logic.buildScript('faces', `r${i}`).dice) seen[face - 1] += 1;
  for (const n of seen) assert.ok(Math.abs(n / (rounds * 3) - 1 / 6) < 0.01, `face share ${n / (rounds * 3)}`);
});

test('test forcing: dice, a strike at its top level, or both', () => {
  assert.deepEqual(logic.parseForce('1-1-1'), { dice: [1, 1, 1] });
  assert.deepEqual(logic.parseForce('triple1'), { strike: 'triple1' });
  assert.deepEqual(logic.parseForce('2-3-6/combo23'), { dice: [2, 3, 6], strike: 'combo23' });
  assert.equal(logic.parseForce('7-1-1'), null);
  assert.equal(logic.parseForce('total3'), null);
  const forced = logic.buildScript('seed', 'round', { dice: [1, 1, 1], strike: 'triple1' });
  assert.deepEqual(forced.dice, [1, 1, 1]);
  assert.deepEqual(forced.strikes.find(strike => strike.spot === 'triple1'), { spot: 'triple1', level: 3, odds: 1999 });
  assert.equal(new Set(forced.strikes.map(strike => strike.spot)).size, forced.strikes.length);
  const plain = logic.buildScript('seed', 'round');
  assert.equal(forced.strikes.length, plain.strikes.length);
});

test('every round runs the same marks after betting closes; the bowl opens by itself after the peek window', () => {
  const t = logic.timeline(1_000_000, 15_000);
  assert.deepEqual(t, { revealAt: 1_000_500, rollAt: 1_003_500, landAt: 1_007_500, resultAt: 1_022_500, endsAt: 1_027_500 });
});
