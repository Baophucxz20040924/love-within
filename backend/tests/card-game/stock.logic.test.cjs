'use strict';

// Sàn Ember price paths (plan/EMBER_STOCK.md): the published recipe, no lean up or down, the news, payouts, timing,
// test forcing.
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const path = require('node:path');
const { test } = require('node:test');
const { loadTs } = require('./tsLoad.cjs');

const logic = loadTs(path.resolve(__dirname, '../../src/services/stock/logic.ts'));
const seedOf = n => `stock-seed-${n}`;

/** The recipe as the fairness dialog states it, written out again without the service's code. */
function replay(seed, roundId) {
  const counters = new Map();
  const word = label => {
    const n = counters.get(label) ?? 0;
    counters.set(label, n + 1);
    return createHmac('sha256', seed).update(`${roundId}:${label}:${n}`).digest().readUInt32BE(0);
  };
  const below = (label, n) => {
    const limit = Math.floor(2 ** 32 / n) * n;
    for (;;) { const value = word(label); if (value < limit) return value % n; }
  };
  const tierRoll = below('vol', 100);
  const tier = tierRoll < 40 ? 'calm' : tierRoll < 80 ? 'lively' : 'storm';
  const sigma = { calm: 0.002, lively: 0.007, storm: 0.02 }[tier];
  const news = below('news', 6) === 0 ? { step: 20 + below('news-at', 171), pct: (below('news-sign', 2) === 1 ? 1 : -1) * (10 + below('news-size', 31)) } : null;
  const points = [100_000];
  let price = 100_000;
  for (let step = 1; step <= 200; step++) {
    let sum = 0;
    for (let i = 0; i < 4; i++) sum += word('step') / 2 ** 32;
    price = Math.max(1, Math.round(price * (1 + sigma * ((sum - 2) * Math.sqrt(3)))));
    if (news && step === news.step) price = Math.max(1, Math.round(price * (100 + news.pct) / 100));
    points.push(price);
  }
  return { tier, path: points, news };
}

test('a session is 201 whole-hundredth prices from 1 000,00, fixed by its seed and round, and follows the published recipe', () => {
  const a = logic.buildScript(seedOf(1), 'round-a');
  assert.equal(a.path.length, 201);
  assert.equal(a.path[0], 100_000);
  assert.ok(a.path.every(price => Number.isInteger(price) && price >= 1));
  assert.deepEqual(logic.buildScript(seedOf(1), 'round-a'), a, 'same seed and round, same session');
  assert.notDeepEqual(logic.buildScript(seedOf(1), 'round-b').path, a.path, 'another round, another session');
  for (let n = 0; n < 40; n++) assert.deepEqual(logic.buildScript(seedOf(n), `r${n}`), replay(seedOf(n), `r${n}`), `round ${n}`);
});

test('no lean up or down: closes average out near the open; the moods and the news come as often as the tables say', () => {
  const rounds = 1500;
  let sum = 0;
  let ups = 0;
  let newsCount = 0;
  const tiers = { calm: 0, lively: 0, storm: 0 };
  const spread = { calm: [], lively: [], storm: [] };
  for (let n = 0; n < rounds; n++) {
    const script = logic.buildScript(seedOf(n), `bias-${n}`);
    const change = logic.changePct(logic.closeOf(script));
    sum += change;
    if (change > 0) ups += 1;
    tiers[script.tier] += 1;
    if (!script.news) spread[script.tier].push(Math.abs(change));
    if (script.news) {
      newsCount += 1;
      assert.ok(script.news.step >= 20 && script.news.step <= 190, `news at ${script.news.step}`);
      assert.ok(Math.abs(script.news.pct) >= 10 && Math.abs(script.news.pct) <= 40, `news of ${script.news.pct} %`);
    }
  }
  const mean = sum / rounds;
  assert.ok(Math.abs(mean) < 2, `mean close ${mean.toFixed(2)} % from the open`);
  assert.ok(ups / rounds > 0.44 && ups / rounds < 0.56, `${ups} of ${rounds} closed up`);
  assert.ok(Math.abs(tiers.calm / rounds - 0.4) < 0.05 && Math.abs(tiers.lively / rounds - 0.4) < 0.05 && Math.abs(tiers.storm / rounds - 0.2) < 0.04, JSON.stringify(tiers));
  assert.ok(newsCount > 190 && newsCount < 310, `${newsCount} sessions with news (about 250 expected)`);
  const median = list => list.sort((x, y) => x - y)[Math.floor(list.length / 2)];
  assert.ok(median(spread.calm) < 3, `calm sessions move a few percent (median ${median(spread.calm).toFixed(2)} %)`);
  assert.ok(median(spread.storm) > median(spread.lively) && median(spread.lively) > median(spread.calm), 'storms move most');
});

test('Lên pays stake × close / open and Xuống stake × (2 − close / open), each between 0 and 2×, rounded down', () => {
  const pay = (side, stake, close) => logic.sidePayout(side, stake, close);
  assert.equal(pay('up', 1_000, 118_000), 1_180, '+18 %');
  assert.equal(pay('down', 1_000, 118_000), 820);
  assert.equal(pay('up', 1_000, 100_000), 1_000, 'flat: both sides get their stake back');
  assert.equal(pay('down', 1_000, 100_000), 1_000);
  assert.equal(pay('up', 100, 99_999), 99, 'rounded down to whole Ember');
  assert.equal(pay('down', 100, 99_999), 100);
  assert.equal(pay('up', 1_000, 250_000), 2_000, 'capped at 2×');
  assert.equal(pay('down', 1_000, 250_000), 0);
  assert.equal(pay('up', 1_000, 0), 0);
  assert.equal(pay('down', 1_000, 0), 2_000);
  assert.equal(pay('up', 1_000_000_000_000, 123_457), 1_234_570_000_000, 'exact for the largest slip');
  assert.equal(logic.payoutFor({ up: 300, down: 200 }, 90_000), 270 + 220);
  assert.equal(logic.payoutFor({}, 90_000), 0);
  assert.equal(logic.stakeTotal({ up: 300, down: 200 }), 500);
});

test('every round runs the same length; points become public one by one and all at the close', () => {
  const marks = logic.timeline(10_000, 20_000);
  assert.deepEqual(marks, { startAt: 11_000, closeAt: 31_000, endsAt: 35_000 });
  assert.equal(logic.pointsAt(11_000, 20_000, 10_999), 0);
  assert.equal(logic.pointsAt(11_000, 20_000, 11_000), 1, 'the open price at the opening');
  assert.equal(logic.pointsAt(11_000, 20_000, 11_099), 1);
  assert.equal(logic.pointsAt(11_000, 20_000, 11_100), 2, 'a point every 100 ms');
  assert.equal(logic.pointsAt(11_000, 20_000, 30_999), 200, 'the close waits for its mark');
  assert.equal(logic.pointsAt(11_000, 20_000, 31_000), 201);
  assert.equal(logic.pointsAt(11_000, 20_000, 99_000), 201);
  assert.deepEqual(logic.range([100_000, 98_000, 104_500, 101_000]), { low: 98_000, high: 104_500 });
});

test('test runs can set the close; everything else is refused', () => {
  assert.deepEqual(logic.parseForce('+25'), { pct: 25 });
  assert.deepEqual(logic.parseForce('-100'), { pct: -100 });
  assert.deepEqual(logic.parseForce('0'), { pct: 0 });
  assert.deepEqual(logic.parseForce('-12.5'), { pct: -12.5 });
  for (const bad of ['*', '', 'up', '-101', '+25%']) assert.equal(logic.parseForce(bad), null, bad);
  for (const [pct, close] of [[25, 125_000], [-100, 0], [0, 100_000], [-12.5, 87_500]]) {
    const script = logic.buildScript(seedOf(7), 'forced', { pct });
    assert.equal(script.path.length, 201);
    assert.equal(script.path[0], 100_000, 'still opens at 1 000');
    assert.equal(logic.closeOf(script), close);
    assert.ok(script.path.slice(0, 200).every(price => price >= 1));
  }
});
