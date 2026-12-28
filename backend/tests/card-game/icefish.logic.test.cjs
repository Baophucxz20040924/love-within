'use strict';

// Câu Cá Băng round scripts (plan/EMBER_ICEFISH.md): the 53-segment wheel, the leaf and fish boosts, the fishing game,
// payouts, timing, test forcing.
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const path = require('node:path');
const { test } = require('node:test');
const { loadTs } = require('./tsLoad.cjs');

const logic = loadTs(path.resolve(__dirname, '../../src/services/icefish/logic.ts'));
const seedOf = n => `icefish-seed-${n}`;

test('the wheel has 53 segments: Lá 1 x23, Lá 2 x23, Cá Xanh x4, Cá Cam x2, Cá Đỏ x1, fish never side by side', () => {
  assert.equal(logic.WHEEL.length, 53);
  const count = spot => logic.WHEEL.filter(item => item === spot).length;
  assert.deepEqual(logic.ICEFISH_SPOTS.map(count), [23, 23, 4, 2, 1]);
  assert.equal(logic.WHEEL[0], 'red', 'Cá Đỏ at the top');
  for (let i = 0; i < 53; i++) {
    const [a, b] = [logic.WHEEL[i], logic.WHEEL[(i + 1) % 53]];
    assert.ok(!(logic.isFish(a) && logic.isFish(b)), `two fish side by side at ${i}`);
  }
  const fishAt = logic.WHEEL.map((spot, index) => (logic.isFish(spot) ? index : -1)).filter(index => index >= 0);
  const gaps = fishAt.map((index, k) => ((fishAt[(k + 1) % fishAt.length] - index + 53) % 53) - 1);
  assert.ok(gaps.every(gap => gap === 6 || gap === 7), `fish spread evenly: ${gaps}`);
});

/** The published recipe for the stop and the boosts, written out again without the service's code. */
function replay(seed, roundId) {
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
  const weighted = (label, table) => {
    let roll = below(label, table.reduce((sum, [, weight]) => sum + weight, 0));
    for (const [value, weight] of table) { if (roll < weight) return value; roll -= weight; }
    return table[table.length - 1][0];
  };
  const segment = below('segment', 53);
  below('segment-offset', 1000);
  const leaves = logic.WHEEL.map((spot, index) => (logic.isLeaf(spot) ? index : -1)).filter(index => index >= 0);
  const leafBoost = { segment: leaves[below('leaf-boost-segment', leaves.length)], multiplier: weighted('leaf-boost', [[3, 35], [4, 25], [5, 20], [7, 12], [10, 8]]) };
  const fishBoost = below('fish-boost', 2) === 0
    ? { fish: ['blue', 'orange', 'red'][below('fish-boost-fish', 3)], multiplier: weighted('fish-boost-mult', [[2, 30], [3, 25], [4, 15], [5, 12], [6, 7], [7, 5], [8, 4], [10, 2]]) }
    : null;
  return { segment, leafBoost, fishBoost };
}

test('a round is fixed by its seed and the stop and boosts follow the published recipe', () => {
  for (let n = 0; n < 200; n++) {
    const script = logic.buildScript(seedOf(n), `round-${n}`);
    assert.deepEqual(logic.buildScript(seedOf(n), `round-${n}`), script);
    const again = replay(seedOf(n), `round-${n}`);
    assert.equal(script.segment, again.segment);
    assert.deepEqual(script.leafBoost, again.leafBoost);
    assert.deepEqual(script.fishBoost, again.fishBoost);
    assert.equal(script.outcome, logic.WHEEL[script.segment]);
    assert.ok(script.offset >= 0.15 && script.offset <= 0.85);
  }
});

test('one leaf segment is boosted every round; about half the rounds boost every segment of one fish', () => {
  let fishBoosted = 0;
  const boostedFish = new Set();
  for (let n = 0; n < 2000; n++) {
    const { leafBoost, fishBoost } = logic.buildScript(seedOf(n), `boost-${n}`);
    assert.ok(logic.isLeaf(logic.WHEEL[leafBoost.segment]), 'the leaf boost sits on a leaf');
    assert.ok(logic.LEAF_BOOSTS.includes(leafBoost.multiplier));
    if (fishBoost) {
      fishBoosted += 1;
      boostedFish.add(fishBoost.fish);
      assert.ok(logic.FISH_BOOSTS.includes(fishBoost.multiplier));
    }
  }
  assert.ok(fishBoosted > 850 && fishBoosted < 1150, `${fishBoosted} of 2000 rounds boosted a fish`);
  assert.deepEqual([...boostedFish].sort(), ['blue', 'orange', 'red']);
});

test('a fish opens the fishing game: five fish from its table, one bites, worth its value times the boost', () => {
  const seen = { blue: 0, orange: 0, red: 0 };
  for (let n = 0; n < 3000; n++) {
    const script = logic.buildScript(seedOf(n), `fish-${n}`);
    if (!logic.isFish(script.outcome)) { assert.equal(script.fishing, undefined); continue; }
    const { fishing } = script;
    seen[script.outcome] += 1;
    assert.equal(fishing.fish, script.outcome);
    assert.equal(fishing.school.length, logic.SCHOOL_SIZE);
    for (const value of fishing.school) assert.ok(logic.FISH_LADDERS[fishing.fish].includes(value), `${value} is a ${fishing.fish} value`);
    assert.equal(fishing.value, fishing.school[fishing.caught]);
    const boost = script.fishBoost?.fish === script.outcome ? script.fishBoost.multiplier : 1;
    assert.equal(fishing.boost, boost);
    assert.equal(fishing.multiplier, fishing.value * boost);
    assert.equal(logic.landedBoost(script), boost);
    const [low, high] = { blue: [3, 100], orange: [4, 200], red: [10, 500] }[fishing.fish];
    assert.ok(fishing.value >= low && fishing.value <= high);
    assert.ok(fishing.multiplier <= 5000, 'at most 500 x 10');
    assert.ok(fishing.reach >= 0.55 && fishing.reach <= 0.9);
  }
  // 4, 2 and 1 segments of 53.
  assert.ok(seen.blue > seen.orange && seen.orange > seen.red && seen.red > 20, JSON.stringify(seen));
});

test('payouts: a leaf pays 1 to 1, its boost to 1 on the boosted segment; a fish pays its multiplier to 1; stakes come back with a win', () => {
  const leaf = { segment: 1, offset: 0.5, outcome: 'leaf1', leafBoost: { segment: 3, multiplier: 7 }, fishBoost: null };
  assert.equal(logic.payoutFor({ leaf1: 100, leaf2: 50, red: 10 }, leaf), 200);
  assert.equal(logic.payoutFor({ leaf2: 100 }, leaf), 0);
  const boosted = { ...leaf, segment: 3 };
  assert.equal(logic.winMultiple(boosted, 'leaf1'), 7);
  assert.equal(logic.payoutFor({ leaf1: 100 }, boosted), 800);
  const fish = {
    segment: 0, offset: 0.5, outcome: 'red', leafBoost: { segment: 3, multiplier: 5 }, fishBoost: { fish: 'red', multiplier: 10 },
    fishing: { fish: 'red', boost: 10, school: [10, 500, 20, 15, 30], caught: 1, value: 500, multiplier: 5000, reach: 0.7 },
  };
  assert.equal(logic.payoutFor({ red: 10, blue: 10, leaf1: 10 }, fish), 10 * 5001);
  assert.equal(logic.winMultiple(fish, 'blue'), 0);
  assert.equal(logic.stakeTotal({ leaf1: 1, leaf2: 2, blue: 3, orange: 4, red: 5 }), 15);
});

test('timing: a leaf round has a fixed length, a fish round lasts its reel', () => {
  const T = logic.TIMING;
  const leaf = logic.timeline({ outcome: 'leaf2' }, 1_000);
  assert.deepEqual(leaf, {
    revealAt: 1_000 + T.revealDelay, spinAt: 1_000 + T.revealDelay + T.boosts, stopAt: 1_000 + T.revealDelay + T.boosts + T.spin, bonusAt: null,
    resultAt: 1_000 + T.revealDelay + T.boosts + T.spin + T.leafResult, endsAt: 1_000 + T.revealDelay + T.boosts + T.spin + T.leafResult + T.show,
  });
  for (const multiplier of [3, 30, 100]) {
    const fishing = { fish: 'blue', boost: 1, multiplier };
    const fish = logic.timeline({ outcome: 'blue', fishing }, 1_000);
    assert.equal(fish.bonusAt, fish.stopAt + T.bonusIntro);
    assert.equal(fish.resultAt, fish.bonusAt + T.lake + T.bite + logic.reelMs(fishing) + T.catch);
    assert.equal(fish.endsAt, fish.resultAt + T.bonusShow);
  }
});

test('helpers: the rod lands a small fish; each cut calls the next helper and makes the reel longer', () => {
  assert.deepEqual([...logic.HELPER_CUTS], [8, 20, 45, 100, 250]);
  assert.deepEqual([3, 7, 8, 19, 20, 44, 45, 99, 100, 249, 250, 5000].map(logic.helperTier), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  const T = logic.TIMING;
  const step = T.helperArrive + T.helperReel;
  // A Cá Xanh starts with the rod; a Cá Đỏ (10x at least) with the big rod; a Cá Đỏ boosted x10 (100x at least) with the robot.
  assert.deepEqual([logic.firstHelper({ fish: 'blue', boost: 1 }), logic.firstHelper({ fish: 'red', boost: 1 }), logic.firstHelper({ fish: 'red', boost: 10 })], [0, 1, 4]);
  assert.equal(logic.reelMs({ fish: 'blue', boost: 1, multiplier: 7 }), T.reelFirst);
  assert.equal(logic.reelMs({ fish: 'blue', boost: 1, multiplier: 60 }), T.reelFirst + 3 * step);
  assert.equal(logic.reelMs({ fish: 'red', boost: 1, multiplier: 500 }), T.reelFirst + 4 * step);
  assert.equal(logic.reelMs({ fish: 'red', boost: 10, multiplier: 5000 }), T.reelFirst + step);
});

test('test forcing: a kind of segment and a boost on the stop; bad items are refused', () => {
  assert.deepEqual(logic.parseForce('leaf/x10'), { outcome: 'leaf', boost: 10 });
  assert.deepEqual(logic.parseForce('red/x5'), { outcome: 'red', boost: 5 });
  assert.deepEqual(logic.parseForce('orange'), { outcome: 'orange' });
  assert.deepEqual(logic.parseForce('red/x10/=500'), { outcome: 'red', boost: 10, value: 500 });
  assert.deepEqual(logic.parseForce('blue/=100'), { outcome: 'blue', value: 100 });
  for (const bad of ['*', 'shark', 'leaf/x2', 'red/x9', 'blue/5', 'blue/=7', 'leaf/=5', 'red/x5/x5', '']) assert.equal(logic.parseForce(bad), null, bad);
  for (let n = 0; n < 50; n++) {
    const leaf = logic.buildScript(seedOf(n), `f-${n}`, { outcome: 'leaf', boost: 10 });
    assert.ok(logic.isLeaf(leaf.outcome));
    assert.deepEqual(leaf.leafBoost, { segment: leaf.segment, multiplier: 10 });
    assert.equal(logic.winMultiple(leaf, leaf.outcome), 10);
    const red = logic.buildScript(seedOf(n), `r-${n}`, { outcome: 'red', boost: 5 });
    assert.equal(red.outcome, 'red');
    assert.deepEqual(red.fishBoost, { fish: 'red', multiplier: 5 });
    assert.equal(red.fishing.multiplier, red.fishing.value * 5);
    assert.equal(logic.buildScript(seedOf(n), `o-${n}`, { outcome: 'orange' }).outcome, 'orange');
    const ufo = logic.buildScript(seedOf(n), `u-${n}`, { outcome: 'red', boost: 10, value: 500 });
    assert.deepEqual([ufo.fishing.value, ufo.fishing.multiplier, ufo.fishing.school[ufo.fishing.caught]], [500, 5000, 500]);
  }
});
