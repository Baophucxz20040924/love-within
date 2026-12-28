'use strict';
// Aviator Ember 2 engine (Aviamasters 2 rules): numbers add, multipliers multiply, rockets halve, island pays and sea
// loses, the four boosters, Safe Landing, integer payouts, the technical ceiling and a bounded statistical check of
// the frozen ember-avia-v1 math. No DB.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { slotLoader, queuedStream } = require('./slot.harness.cjs');

const load = slotLoader();
const rng = load('services/slot/rng.ts');
const math = load('services/slot/avia/mathV1.ts');
const engine = load('services/slot/avia/engine.ts');
const registry = load('services/slot/avia/math.ts');
const games = slotLoader({ 'config/env.ts': { env: { slot: { enabled: true, betLevels: [10], mist: { enabled: true, betLevels: [20] }, avia: { enabled: true, betLevels: [10] } } } } })('services/slot/games.ts');
const V1 = math.AVIA_V1;
const plain = value => JSON.parse(JSON.stringify(value));
/** Values from the VM realm compared by structure. */
const deepEqual = (actual, expected, message) => assert.deepEqual(plain(actual), plain(expected), message);

// Kind indexes in AVIA_KINDS order; with equal weights draw k picks kind k.
const ROCKET = 0, ADD = 1, MUL = 2, LASER = 3, NITRO = 4, MAGNET = 5, BUOY = 6;
const NO_NEAR = 9_999, NEAR = 0, LAND = 0, MISS = 9_999, SAVE = 0, FAIL = 9_999;

/** A test table: equal kind and value weights, legs of `length` (the length draw is `length - min`). */
function table({ base = {}, buy = {} } = {}) {
  const rules = { kindWeights: [1, 1, 1, 1, 1, 1, 1], addWeights: [1, 1, 1, 1], mulWeights: [1, 1, 1, 1], leg: [1, 20], extraLeg: [1, 20], nearWeight: 5_000, nearMulWeight: 5_000, landWeight: 5_000, magnetSaveWeight: 5_000, maxLegs: 4 };
  return { ...V1, modes: { base: { ...V1.modes.base, ...rules, ...base }, buy: { ...V1.modes.buy, ...rules, ...buy } } };
}
const leg = length => length - 1;
/** Draws of one object: kind, value index for numbers and multipliers, then the near chance (and near kind and value). */
const add = (index, near = [NO_NEAR]) => [ADD, index, ...near];
const mul = (index, near = [NO_NEAR]) => [MUL, index, ...near];
const kind = (k, near = [NO_NEAR]) => [k, ...near];
const fly = (draws, { bet = 10, mode = 'base', t = table() } = {}) => engine.flyAvia(queuedStream(draws.flat()), bet, mode, t);

test('the published table: hash over the rules, both modes, no cap, 110% target recorded', () => {
  assert.equal(V1.version, 'ember-avia-v1');
  const { hash: _hash, ...withoutHash } = V1;
  assert.equal(V1.hash, math.hashOf(withoutHash));
  assert.equal(registry.CURRENT_AVIA, V1);
  assert.equal(registry.aviaTable('ember-avia-v1'), V1);
  assert.equal(registry.aviaTable('nope'), null);
  assert.equal(V1.maxWinMultiplier, 0, 'no win cap');
  deepEqual(plain(math.describeAvia(V1)), plain(V1));
  assert.equal(engine.stakeFor(V1, 20, 'base'), 20);
  assert.equal(engine.stakeFor(V1, 20, 'buy'), 1000, 'Safe Landing costs 50x');
  assert.ok(Math.abs(V1.stats.base.rtp - 1.1) < 0.002 && Math.abs(V1.stats.buy.rtp - 1.1) < 0.002);
  assert.equal(V1.modes.buy.kindWeights[MAGNET], 0, 'no Magnet in Safe Landing');
  assert.equal(V1.modes.buy.kindWeights[BUOY], 0, 'no Life Buoy in Safe Landing');
  const { stats: _stats, ...rules } = V1;
  const { hash: _h, ...rulesOnly } = rules;
  assert.equal(math.hashOf({ ...rulesOnly, stats: { base: {}, buy: {} } }), V1.hash, 'stats are not part of the hash');
});

test('the game is registered in the slot catalog but not in the slot lobby', () => {
  assert.ok(games.SLOT_GAME_IDS.includes('avia'));
  assert.ok(!games.SLOT_LOBBY_IDS.includes('avia'));
  deepEqual(plain(games.SLOT_GAMES.avia.modes), ['base', 'buy']);
  assert.equal(games.SLOT_GAMES.avia.current.maxWinMultiplier, 0);
});

test('numbers add, multipliers multiply, rockets halve; landing pays floor(bet x multiplier)', () => {
  // x1 +2 = x3, x3 x3 = x9, rocket x4.5, rocket x2.25, +1 = x3.25, land
  const flight = fly([leg(5), add(1), mul(1), kind(ROCKET), kind(ROCKET), add(0), LAND], { bet: 10 });
  deepEqual(flight.legs[0].events.map(e => e.m100), [300, 900, 450, 225, 325]);
  deepEqual(flight.legs[0].events.map(e => e.effect), ['collect', 'collect', 'hit', 'hit', 'collect']);
  assert.equal(flight.legs[0].end, 'island');
  assert.equal(flight.landed, true);
  assert.equal(flight.totalWin, 32, '10 x 3.25 rounds down');
  assert.equal(flight.maxMultiplier, 3.25);
  assert.equal(flight.stake, 10);
  assert.equal(flight.capped, false);
});

test('rockets halve down to x0.01, never to zero, and a landing below x1 pays its fraction', () => {
  const rockets = Array.from({ length: 9 }, () => kind(ROCKET));
  const flight = fly([leg(9), ...rockets, LAND], { bet: 100 });
  deepEqual(flight.legs[0].events.map(e => e.m100), [50, 25, 12, 6, 3, 1, 1, 1, 1]);
  assert.equal(flight.totalWin, 1);
  const small = fly([leg(1), kind(ROCKET), LAND], { bet: 10 });
  assert.equal(small.totalWin, 5, 'x0.5 of 10');
});

test('the sea loses everything, however high the counter', () => {
  const flight = fly([leg(2), add(3), mul(3), MISS]);
  assert.equal(flight.m100, 5500);
  assert.equal(flight.landed, false);
  assert.equal(flight.legs[0].end, 'sea');
  assert.equal(flight.totalWin, 0);
  assert.equal(flight.maxMultiplier, 0);
});

test('Laser shoots down the next two rockets; the third hits', () => {
  const flight = fly([leg(5), add(3), kind(LASER), kind(ROCKET), kind(ROCKET), kind(ROCKET), LAND]);
  deepEqual(flight.legs[0].events.map(e => e.effect), ['collect', 'collect', 'shot', 'shot', 'hit']);
  assert.equal(flight.m100, 550);
});

test('Nitro shields the next three objects from rockets and still collects numbers', () => {
  const flight = fly([leg(6), kind(NITRO), kind(ROCKET), add(0), kind(ROCKET), kind(ROCKET), kind(ROCKET), LAND]);
  deepEqual(flight.legs[0].events.map(e => e.effect), ['collect', 'shield', 'collect', 'shield', 'hit', 'hit']);
  assert.equal(flight.m100, 50, 'x1 +1 = x2, then two hits');
});

test('Nitro takes the rocket before a held Laser, so the Laser shot is kept', () => {
  const flight = fly([leg(4), kind(LASER), kind(NITRO), kind(ROCKET), kind(ROCKET), LAND]);
  deepEqual(flight.legs[0].events.map(e => e.effect), ['collect', 'collect', 'shield', 'shield']);
  const after = fly([leg(6), kind(LASER), kind(NITRO), kind(ROCKET), add(0), add(0), kind(ROCKET), LAND]);
  deepEqual(after.legs[0].events.map(e => e.effect), ['collect', 'collect', 'shield', 'collect', 'collect', 'shot']);
});

test('near objects are passed by, unless a Magnet pulls them in for the next three objects', () => {
  // near: [NEAR, near-kind draw (0 = multiplier since nearMulWeight 5000), value index]
  const nearMul = [NEAR, 0, 0];
  const nearAdd = [NEAR, MISS, 3];
  const without = fly([leg(2), add(0, nearMul), add(0, nearAdd), LAND]);
  deepEqual(without.legs[0].events.map(e => e.near && e.near.pulled), [false, false]);
  assert.equal(without.m100, 300);
  const flight = fly([leg(5), kind(MAGNET, nearAdd), add(0, nearMul), add(0, nearAdd), kind(ROCKET, nearAdd), add(0, nearAdd), LAND]);
  const events = flight.legs[0].events;
  deepEqual(events.map(e => e.near && e.near.kind), ['add', 'mul', 'add', 'add', 'add']);
  deepEqual(events.map(e => e.near.pulled), [false, true, true, true, false], 'the Magnet object itself does not pull');
  // x1 -> (+1, near x2) x4 -> (+1, near +10) x15 -> (rocket x7.5, near +10) x17.5 -> +1 x18.5
  deepEqual(events.map(e => e.m100), [100, 400, 1500, 1750, 1850]);
});

test('a held Magnet pulls a missed landing onto an island, once; a failed pull is spent', () => {
  const saved = fly([leg(2), kind(MAGNET), add(0), MISS, SAVE]);
  assert.equal(saved.legs[0].end, 'magnet');
  assert.equal(saved.landed, true);
  assert.equal(saved.totalWin, 20);
  const lost = fly([leg(2), kind(MAGNET), add(0), MISS, FAIL]);
  assert.equal(lost.legs[0].end, 'sea');
  assert.equal(lost.totalWin, 0);
});

test('a Life Buoy bounces the plane off the water into another leg; the Magnet acts first', () => {
  const bounce = fly([leg(2), kind(BUOY), add(1), MISS, leg(2), mul(0), add(0), LAND]);
  deepEqual(bounce.legs.map(l => l.end), ['buoy', 'island']);
  assert.equal(bounce.legs[1].events[0].m100, 600, 'the counter carries over');
  assert.equal(bounce.totalWin, 70);
  const both = fly([leg(3), kind(BUOY), kind(MAGNET), add(0), MISS, FAIL, leg(1), add(0), MISS]);
  deepEqual(both.legs.map(l => l.end), ['buoy', 'sea'], 'Magnet failed, Buoy bounced, then the sea');
  assert.equal(both.totalWin, 0);
});

test('buoys stack but the flight stops after maxLegs legs', () => {
  const t = table({ base: { maxLegs: 2 } });
  const flight = fly([leg(2), kind(BUOY), kind(BUOY), MISS, leg(1), add(0), MISS], { t });
  deepEqual(flight.legs.map(l => l.end), ['buoy', 'sea'], 'the second buoy cannot open a third leg');
});

test('Safe Landing debits 50x, always lands, on an island or on the water, and pays on the base bet', () => {
  const island = fly([leg(2), add(3), mul(0), LAND], { mode: 'buy', bet: 10 });
  assert.equal(island.stake, 500);
  assert.equal(island.legs[0].end, 'island');
  assert.equal(island.totalWin, 220);
  const water = fly([leg(2), kind(ROCKET), kind(ROCKET), MISS], { mode: 'buy', bet: 10 });
  assert.equal(water.legs[0].end, 'water');
  assert.equal(water.landed, true);
  assert.equal(water.totalWin, 2, 'x0.25 of 10');
});

test('the technical ceiling stops the flight and lands it; payouts stay exact integers there', () => {
  const t = { ...table(), techMaxM100: 5_000 };
  const flight = fly([leg(10), mul(3), mul(3), mul(3), add(0)], { t, bet: 1_000_000 });
  assert.equal(flight.legs[0].events.length, 3);
  assert.equal(flight.legs[0].end, 'max');
  assert.equal(flight.m100, 5_000);
  assert.equal(flight.totalWin, 50_000_000);
  const huge = engine.flyAvia(queuedStream([0]), 1_000_000, 'base', { ...table(), techMaxM100: V1.techMaxM100, modes: { ...table().modes, base: { ...table().modes.base, leg: [40, 40], kindWeights: [0, 0, 1, 0, 0, 0, 0], mulWeights: [0, 0, 0, 1], nearWeight: 0 } } });
  assert.equal(huge.legs[0].end, 'max');
  assert.ok(Number.isSafeInteger(huge.totalWin));
  assert.equal(huge.totalWin, (V1.techMaxM100 / 100) * 1_000_000);
});

test('a real seed stream is deterministic and every flight is well formed', () => {
  const a = engine.flyAvia(rng.seedStream('a'.repeat(64), 'golden', 7), 20, 'base', V1);
  const b = engine.flyAvia(rng.seedStream('a'.repeat(64), 'golden', 7), 20, 'base', V1);
  deepEqual(plain(a), plain(b));
  const stream = rng.simulationStream(99);
  for (let i = 0; i < 20_000; i++) {
    const mode = i % 5 === 0 ? 'buy' : 'base';
    const flight = engine.flyAvia(stream, 10, mode, V1);
    assert.ok(flight.legs.length >= 1 && flight.legs.length <= V1.modes[mode].maxLegs);
    const last = flight.legs.at(-1);
    assert.equal(flight.landed, last.end !== 'sea');
    for (const l of flight.legs.slice(0, -1)) assert.equal(l.end, 'buoy');
    if (mode === 'buy') assert.ok(['island', 'water', 'max'].includes(last.end));
    assert.ok(Number.isSafeInteger(flight.totalWin) && flight.totalWin >= 0);
    assert.ok(flight.m100 >= 1);
  }
});

test('statistical check of ember-avia-v1: about 110% in both modes, hit rate about 2.5 in base', () => {
  const stream = rng.simulationStream(2027);
  let staked = 0, won = 0, lands = 0;
  const N = 300_000;
  for (let i = 0; i < N; i++) {
    const flight = engine.flyAvia(stream, 10, 'base', V1);
    staked += flight.stake; won += flight.totalWin; if (flight.landed) lands++;
  }
  const rtp = won / staked;
  assert.ok(rtp > 1.07 && rtp < 1.13, `base RTP ${rtp}`);
  const hitRate = N / lands;
  assert.ok(hitRate > 2.4 && hitRate < 2.7, `hit rate ${hitRate}`);
  let buyStaked = 0, buyWon = 0;
  for (let i = 0; i < 100_000; i++) {
    const flight = engine.flyAvia(stream, 10, 'buy', V1);
    buyStaked += flight.stake; buyWon += flight.totalWin;
  }
  const buyRtp = buyWon / buyStaked;
  assert.ok(buyRtp > 0.95 && buyRtp < 1.3, `Safe Landing RTP ${buyRtp}`);
});
