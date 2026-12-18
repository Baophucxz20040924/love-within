'use strict';
// Sương Đen engine (Gates of Olympus rules): pays anywhere from 8 of a kind, tumbles, Cầu Sương multipliers, free
// spins with a running total, Ante, bought features, the cap, integer payouts and a bounded statistical check of the
// frozen ember-mist-v1 math. No DB.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHash } = require('node:crypto');
const { slotLoader, queuedStream } = require('./slot.harness.cjs');

const load = slotLoader();
const rng = load('services/slot/rng.ts');
const math = load('services/slot/mist/mathV1.ts');
const engine = load('services/slot/mist/engine.ts');
const V1 = math.MIST_V1;
const V2 = load('services/slot/mist/mathV2.ts').MIST_V2;
const registry = load('services/slot/mist/math.ts');
const SEED = 'a'.repeat(64);
const BET = 20;
const plain = value => JSON.parse(JSON.stringify(value));
const { ORB, MIST_SCATTER: EYE } = engine;
const [CROWN, HOURGLASS, RING, CHALICE, RUBY, AMETHYST, TOPAZ, EMERALD, SAPPHIRE] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const ORB_SYMBOL = 10;

/**
 * A test table whose six strips show exactly `visible[column]` (top to bottom) at stop 0 and refill from
 * `refills[column]` in order. Orb values are drawn with equal weights, so draw k lands orbValues[k].
 */
function tableWith({ visible, refills = [], free, freeRefills = [], ante, paytable, maxWinMultiplier } = {}) {
  const strip = (cells, extra, column) => {
    const stripCells = cells.slice();
    // Refills come from stop - 1, stop - 2, …: store them at the end, reversed. Unspecified refills alternate two
    // symbols the tests never win with, so a tumble never runs away.
    const tail = (extra ?? []).slice();
    while (tail.length < 25) tail.push((column + tail.length) % 2 ? CROWN : RING);
    return stripCells.concat(tail.reverse());
  };
  const strips = (grid, extra) => Array.from({ length: 6 }, (_, column) => strip(grid[column], extra[column], column));
  const base = strips(visible, refills);
  return {
    ...V1,
    baseStrips: base,
    anteStrips: ante ? strips(ante, refills) : base,
    freeStrips: free ? strips(free, freeRefills) : base,
    orbWeightsBase: new Array(15).fill(1),
    orbWeightsFree: new Array(15).fill(1),
    buyScatterWeights: [1, 1, 1],
    ...(paytable ? { paytable } : {}),
    ...(maxWinMultiplier ? { maxWinMultiplier } : {}),
  };
}
/** Column-major grid from six columns of five cells. */
const columns = cols => cols.flat();
/**
 * Draws for one grid at stops 0: per column, the stop then that column's orb values (landing order, top to bottom),
 * then whatever the test queues after the grid (buy placement, later spins…).
 */
const landing = (orbs = {}) => Array.from({ length: 6 }, (_, column) => [0, ...(orbs[column] ?? [])]).flat();
const draws = (...rest) => queuedStream([...landing(), ...rest]);
const drawsWithOrbs = (orbs, ...rest) => queuedStream([...landing(orbs), ...rest]);
const FILL = [EMERALD, TOPAZ, AMETHYST, CHALICE, HOURGLASS];
/** Six columns of non-winning filler, each symbol at most 6 times across the grid; tests win with rubies, sapphires and crowns. */
const quiet = () => Array.from({ length: 6 }, () => FILL.slice());

test('table: the hash covers every rule and nothing else; paytable keeps the original ratios in percent of the bet', () => {
  const { hash, stats: _stats, ...rules } = V1;
  assert.equal(hash, createHash('sha256').update(JSON.stringify(rules)).digest('hex'));
  assert.equal(V1.version, 'ember-mist-v1');
  assert.deepEqual(plain(V1.paytable[CROWN]), [1000, 2500, 5000]);
  assert.deepEqual(plain(V1.paytable[SAPPHIRE]), [25, 75, 200]);
  assert.deepEqual(plain(V1.scatterPays), [300, 500, 10000]);
  assert.deepEqual(plain(V1.tiers), [8, 10, 12]);
  assert.equal(V1.anteCostPercent, 125);
  assert.equal(V1.buyCostPercent, 10000);
  assert.equal(V1.maxWinMultiplier, 5000);
  for (const strips of [V1.baseStrips, V1.anteStrips, V1.freeStrips]) {
    assert.equal(strips.length, 6);
    for (const strip of strips) {
      assert(strip.length >= 100);
      // One column window never shows two Mắt Sương.
      for (let i = 0; i < strip.length; i++) if (strip[i] === EYE) for (let d = 1; d <= 4; d++) assert.notEqual(strip[(i + d) % strip.length], EYE, 'scatters are at least 5 apart');
    }
  }
  const described = math.describeMist();
  assert.equal(described.hash, hash);
  assert.equal(described.strips.base.length, 6);
  assert(!('baseStrips' in described));
});

test('evaluate: counts anywhere on the grid, three tiers, payouts are integers for every bet level', () => {
  const grid = columns([
    [RUBY, SAPPHIRE, RUBY, EYE, RUBY], [RUBY, RUBY, CROWN, RUBY, ORB + 5], [SAPPHIRE, RUBY, RUBY, SAPPHIRE, CROWN],
    [CROWN, CROWN, SAPPHIRE, CROWN, CROWN], [CROWN, SAPPHIRE, CROWN, SAPPHIRE, SAPPHIRE], [SAPPHIRE, CROWN, SAPPHIRE, SAPPHIRE, CROWN],
  ]);
  const wins = engine.evaluate(grid, BET);
  assert.deepEqual(plain(wins.map(w => [w.symbol, w.count, w.amount])), [[CROWN, 10, 500], [RUBY, 8, 20], [SAPPHIRE, 10, 15]], '10 crowns 25×, 8 rubies 1×, 10 sapphires 0.75×; the eye and the orb count for nothing');
  for (const win of wins) assert.equal(win.cells.length, win.count);
  const twelve = columns([[SAPPHIRE, SAPPHIRE, SAPPHIRE, SAPPHIRE, SAPPHIRE], [SAPPHIRE, SAPPHIRE, SAPPHIRE, SAPPHIRE, SAPPHIRE], [SAPPHIRE, SAPPHIRE, EYE, EYE, EYE], [CROWN, CROWN, CROWN, CROWN, CROWN], [CROWN, CROWN, CROWN, CROWN, CROWN], [CROWN, CROWN, CROWN, CROWN, CROWN]]);
  assert.deepEqual(plain(engine.evaluate(twelve, BET).map(w => [w.symbol, w.count, w.amount])), [[CROWN, 15, 1000], [SAPPHIRE, 12, 40]], '12 and 15 of a kind both pay the top tier');
  assert.deepEqual(plain(engine.evaluate(new Array(30).fill(CROWN), 2000).map(w => w.amount)), [100_000], '30 crowns on the top bet pay 50×');
  assert.equal(engine.evaluate(columns(quiet()), BET).length, 0, 'six of a kind pays nothing');
  const seven = quiet(); seven[0][0] = TOPAZ; assert.equal(engine.evaluate(columns(seven), BET).length, 0, 'seven of a kind pays nothing');
  for (const bet of [20, 40, 100, 200, 500, 1000, 2000]) {
    for (const row of V1.paytable) for (const percent of row) assert(Number.isInteger((percent * bet) / 100), `${percent}% of ${bet}`);
    for (const percent of V1.scatterPays) assert(Number.isInteger((percent * bet) / 100));
    assert(Number.isInteger(engine.stakeFor(V1, bet, 'ante')));
  }
  assert.equal(engine.stakeFor(V1, 20, 'base'), 20);
  assert.equal(engine.stakeFor(V1, 20, 'ante'), 25);
  assert.equal(engine.stakeFor(V1, 20, 'buy'), 2000);
  assert.throws(() => engine.spinMist(draws(), 30), /multiple of 20/);
  assert.throws(() => engine.spinMist(draws(), 0), /multiple of 20/);
});

test('tumble: winners burst, Mắt Sương and Cầu Sương stay, cells fall and refill from the strip; orbs multiply the sequence', () => {
  // Column 0 holds a scatter and an orb above two rubies; 8 rubies win 1× (20), the orb (draw 3 → value 5) makes it 100.
  const visible = quiet();
  visible[0] = [EYE, ORB_SYMBOL, RUBY, RUBY, EMERALD];
  visible[1] = [RUBY, RUBY, TOPAZ, AMETHYST, CHALICE];
  visible[2] = [RUBY, RUBY, TOPAZ, AMETHYST, CHALICE];
  visible[3] = [RUBY, RUBY, TOPAZ, AMETHYST, CHALICE];
  const refills = [[CROWN, CROWN], [HOURGLASS, HOURGLASS], [RING, RING], [SAPPHIRE, SAPPHIRE]];
  const table = tableWith({ visible, refills });
  const result = engine.spinMist(drawsWithOrbs({ 0: [3] }), BET, 'base', table);
  const [first, second] = result.base.steps;
  assert.equal(first.grid[0], EYE);
  assert.equal(first.grid[1], ORB + 5, 'an orb cell carries its value');
  assert.deepEqual(plain(first.wins.map(w => [w.symbol, w.count, w.amount])), [[RUBY, 8, 20]]);
  assert.deepEqual(plain(second.grid.slice(0, 5)), [CROWN, CROWN, EYE, ORB + 5, EMERALD], 'two new cells enter from above; the eye and the orb fall but stay');
  assert.deepEqual(plain(second.grid.slice(5, 10)), [HOURGLASS, HOURGLASS, TOPAZ, AMETHYST, CHALICE]);
  assert.equal(result.base.steps.length, 2, 'the refilled grid has no win, so the sequence ends');
  assert.equal(result.base.rawWin, 20);
  assert.equal(result.base.orbSum, 5);
  assert.equal(result.base.multiplier, 5);
  assert.equal(result.base.win, 100);
  assert.equal(result.totalWin, 100);
  assert.equal(result.maxMultiplier, 5);
  assert.equal(result.freeSpinsTotal, 0);
  assert.equal(result.draws, 7, 'six stops and one orb value; refills of plain symbols draw nothing');
});

test('an orb without a win pays nothing and sets no multiplier; several orbs add up before multiplying', () => {
  const idle = quiet();
  idle[2] = [ORB_SYMBOL, ORB_SYMBOL, AMETHYST, CHALICE, HOURGLASS];
  const nothing = engine.spinMist(drawsWithOrbs({ 2: [14, 14] }), BET, 'base', tableWith({ visible: idle }));
  assert.equal(nothing.base.orbSum, 1000, 'two 500× orbs on the grid');
  assert.equal(nothing.base.multiplier, 1);
  assert.equal(nothing.totalWin, 0);
  assert.equal(nothing.maxMultiplier, 0);

  const visible = quiet();
  visible[0] = [ORB_SYMBOL, ORB_SYMBOL, SAPPHIRE, SAPPHIRE, SAPPHIRE];
  visible[1] = [SAPPHIRE, SAPPHIRE, SAPPHIRE, SAPPHIRE, SAPPHIRE];
  visible[2] = [ORB_SYMBOL, TOPAZ, AMETHYST, CHALICE, HOURGLASS];
  // Orb draws in landing order (column 0 rows 0–1, then column 2 row 0): 2×, 10×, 25×.
  const result = engine.spinMist(drawsWithOrbs({ 0: [0, 6], 2: [10] }), BET, 'base', tableWith({ visible }));
  assert.deepEqual(plain(result.base.steps[0].wins.map(w => [w.symbol, w.count, w.amount])), [[SAPPHIRE, 8, 5]]);
  assert.deepEqual(plain(result.base.orbs.map(o => o.value)), [2, 10, 25]);
  assert.equal(result.base.multiplier, 37);
  assert.equal(result.totalWin, 5 * 37);
});

test('scatters: 4, 5 and 6 Mắt Sương pay 3×, 5×, 100× and open 15 free spins', () => {
  const eyes = n => { const grid = quiet(); for (let c = 0; c < n; c++) grid[c][0] = EYE; return grid; };
  for (const [n, pay] of [[3, 0], [4, 60], [5, 100], [6, 2000]]) {
    const result = engine.spinMist(draws(), BET, 'base', tableWith({ visible: eyes(n), free: quiet() }));
    assert.equal(result.base.scatters, n);
    assert.equal(result.base.scatterPay, pay, `${n} eyes`);
    assert.equal(result.base.awarded, n >= 4 ? 15 : 0);
    assert.equal(result.free.length, n >= 4 ? 15 : 0);
    assert.equal(result.freeSpinsTotal, n >= 4 ? 15 : 0);
  }
});

test('free spins: the total multiplier grows only in winning sequences with orbs, multiplies those sequences, and never resets', () => {
  const trigger = quiet();
  for (let c = 0; c < 4; c++) trigger[c][0] = EYE;
  // Free strips: 8 sapphires win 5 Ember each spin; column 2 shows one orb on every spin.
  const free = quiet();
  free[0] = [SAPPHIRE, SAPPHIRE, SAPPHIRE, SAPPHIRE, SAPPHIRE];
  free[1] = [SAPPHIRE, SAPPHIRE, SAPPHIRE, EMERALD, TOPAZ];
  free[2] = [ORB_SYMBOL, TOPAZ, AMETHYST, CHALICE, HOURGLASS];
  const table = tableWith({ visible: trigger, free });
  // Base: 6 stops. Each free spin: the stops with column 2's orb value after its stop (index 0 → 2×, index 2 → 4×).
  const script = landing();
  for (let spin = 0; spin < 15; spin++) script.push(...landing({ 2: [spin % 2 === 0 ? 0 : 2] }));
  const result = engine.spinMist(queuedStream(script), BET, 'base', table);
  assert.equal(result.free.length, 15);
  let total = 0;
  result.free.forEach((round, index) => {
    total += index % 2 === 0 ? 2 : 4;
    assert.equal(round.rawWin, 5);
    assert.equal(round.totalMultiplier, total, `spin ${index} total`);
    assert.equal(round.multiplier, total);
    assert.equal(round.win, 5 * total);
  });
  assert.equal(result.base.win, 60, 'the trigger spin pays the 4-scatter 3×');
  assert.equal(result.totalWin, 60 + result.free.reduce((sum, round) => sum + round.win, 0));
  assert.equal(result.maxMultiplier, total);

  // A winning free spin without a new orb pays plain; a losing spin with orbs adds nothing.
  const noOrb = quiet();
  noOrb[0] = [SAPPHIRE, SAPPHIRE, SAPPHIRE, SAPPHIRE, SAPPHIRE];
  noOrb[1] = [SAPPHIRE, SAPPHIRE, SAPPHIRE, EMERALD, TOPAZ];
  const plainTable = tableWith({ visible: trigger, free: noOrb });
  const plainResult = engine.spinMist(draws(), BET, 'base', plainTable);
  for (const round of plainResult.free) { assert.equal(round.win, 5); assert.equal(round.multiplier, 1); assert.equal(round.totalMultiplier, 0); }
  const orbNoWin = quiet();
  orbNoWin[2] = [ORB_SYMBOL, TOPAZ, AMETHYST, CHALICE, HOURGLASS];
  const idleResult = engine.spinMist(draws(), BET, 'base', tableWith({ visible: trigger, free: orbNoWin }));
  for (const round of idleResult.free) { assert.equal(round.win, 0); assert.equal(round.totalMultiplier, 0); assert.equal(round.scatterPay, 0); }
});

test('free spins: 3 Mắt Sương add 5 spins, scatters pay nothing inside the feature, the feature stops at 100 spins', () => {
  const trigger = quiet();
  for (let c = 0; c < 4; c++) trigger[c][0] = EYE;
  const retrigger = quiet();
  for (let c = 0; c < 3; c++) retrigger[c][0] = EYE;
  const result = engine.spinMist(draws(), BET, 'base', tableWith({ visible: trigger, free: retrigger }));
  assert.equal(result.freeSpinsTotal, 100, 'every free spin retriggers, so the safety cap is reached');
  assert.equal(result.free.length, 100);
  assert.equal(result.free[0].awarded, 5);
  assert.equal(result.free.filter(round => round.awarded > 0).length, 17, '15 + 17 × 5 = 100');
  assert.equal(result.free[99].awarded, 0);
  assert.equal(result.free.reduce((sum, round) => sum + round.scatterPay, 0), 0);
  assert.equal(result.totalWin, 60);
});

test('buy: the first grid always shows at least 4 Mắt Sương on distinct columns, and the stake is 100× the bet', () => {
  // Buy draws: scatter count pick (index 2 → 6 eyes), then for each eye a column pick and a row.
  const result = engine.spinMist(draws(2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4), BET, 'buy', tableWith({ visible: quiet(), free: quiet() }));
  assert.equal(result.mode, 'buy');
  assert.equal(result.stake, 2000);
  assert.equal(result.base.scatters, 6);
  assert.deepEqual(plain(result.base.placedScatters), [0, 5, 10, 15, 20, 29], 'rows 0 of columns 0–4 and row 4 of column 5');
  assert.equal(result.base.scatterPay, 2000);
  assert.equal(result.free.length, 15);
  const four = engine.spinMist(draws(0, 0, 0, 0, 0, 0, 0, 0, 0), BET, 'buy', tableWith({ visible: quiet(), free: quiet() }));
  assert.equal(four.base.scatters, 4);
  assert.equal(four.base.scatterPay, 60);
  // A natural eye on a picked column is kept, not doubled.
  const natural = quiet();
  natural[0][3] = EYE;
  const kept = engine.spinMist(draws(0, 0, 0, 0, 0, 0, 0, 0, 0), BET, 'buy', tableWith({ visible: natural, free: quiet() }));
  assert.equal(kept.base.scatters, 4);
  assert.deepEqual(plain(kept.base.placedScatters), [5, 10, 15]);
  // Over the real strips every buy opens the feature.
  for (let nonce = 0; nonce < 300; nonce++) {
    const spin = engine.spinMist(rng.seedStream(SEED, 'buy', nonce), BET, 'buy');
    assert(spin.base.scatters >= 4);
    assert.equal(spin.free.length >= 15, true);
    assert.equal(spin.stake, 2000);
  }
});

test('ante: 1.25× stake, its own strips, no buy allowed by the table; base and ante draw the same way', () => {
  const ante = quiet();
  for (let c = 0; c < 4; c++) ante[c][0] = EYE;
  const table = tableWith({ visible: quiet(), ante, free: quiet() });
  const plainSpin = engine.spinMist(draws(), BET, 'base', table);
  const anteSpin = engine.spinMist(draws(), BET, 'ante', table);
  assert.equal(plainSpin.stake, 20);
  assert.equal(anteSpin.stake, 25);
  assert.equal(plainSpin.free.length, 0);
  assert.equal(anteSpin.free.length, 15, 'ante used the ante strips');
  assert.notDeepEqual(plain(V1.anteStrips), plain(V1.baseStrips));
  const count = strips => strips.reduce((sum, strip) => sum + strip.filter(s => s === EYE).length, 0);
  assert(count(V1.anteStrips) > count(V1.baseStrips), 'ante strips carry more Mắt Sương');
  assert(count(V1.freeStrips.map(s => s.filter(x => x === ORB_SYMBOL))) >= 0);
  const orbs = strips => strips.reduce((sum, strip) => sum + strip.filter(s => s === ORB_SYMBOL).length, 0);
  assert(orbs(V1.freeStrips) > orbs(V1.baseStrips), 'free spin strips carry more Cầu Sương');
});

test('cap: a spin stops crediting at maxWinMultiplier × bet, across free spins too', () => {
  const visible = quiet();
  visible[0] = [CROWN, CROWN, CROWN, CROWN, CROWN];
  visible[1] = [CROWN, CROWN, CROWN, CROWN, CROWN];
  visible[2] = [CROWN, CROWN, ORB_SYMBOL, EYE, EYE];
  visible[3] = [EYE, EYE, TOPAZ, AMETHYST, HOURGLASS];
  // 12 crowns pay 50× = 1000; orb draw 14 → 500× → 500 000, far over a 100× cap of 2 000.
  const table = tableWith({ visible, maxWinMultiplier: 100, free: quiet() });
  const result = engine.spinMist(drawsWithOrbs({ 2: [14] }), BET, 'base', table);
  assert.equal(result.base.rawWin, 1000);
  assert.equal(result.base.multiplier, 500);
  assert.equal(result.base.win, 2000);
  assert.equal(result.capped, true);
  assert.equal(result.totalWin, 2000);
  assert.equal(result.free.length, 0, 'nothing more is played once the cap is reached');
  assert.equal(result.base.awarded, 15, 'the feature was still awarded on paper');
});

test('no cap (ember-mist-v2, current): the same spin pays all of its 500 000 Ember and plays its free spins', () => {
  assert.equal(V2.maxWinMultiplier, 0);
  assert.equal(registry.CURRENT_MIST, V2);
  assert.equal(registry.mistTable('ember-mist-v1'), V1);
  assert.equal(registry.mistTable('ember-mist-v2'), V2);
  assert.equal(registry.mistTable('ember-mist-v0'), null);
  assert.notEqual(V2.hash, V1.hash);
  const { hash: _h1, stats: _s1, version: _v1, maxWinMultiplier: _m1, ...rules1 } = V1;
  const { hash: _h2, stats: _s2, version: _v2, maxWinMultiplier: _m2, ...rules2 } = V2;
  assert.deepEqual(plain(rules2), plain(rules1), 'every other rule of v2 is v1');
  const visible = quiet();
  visible[0] = [CROWN, CROWN, CROWN, CROWN, CROWN];
  visible[1] = [CROWN, CROWN, CROWN, CROWN, CROWN];
  visible[2] = [CROWN, CROWN, ORB_SYMBOL, EYE, EYE];
  visible[3] = [EYE, EYE, TOPAZ, AMETHYST, HOURGLASS];
  const table = { ...tableWith({ visible, free: quiet() }), maxWinMultiplier: 0 };
  const result = engine.spinMist(drawsWithOrbs({ 2: [14] }), BET, 'base', table);
  assert.equal(result.base.win, 500_000 + 60, '1 000 × 500 plus the 4-scatter 3× pay');
  assert.equal(result.capped, false);
  assert.equal(result.free.length, 15, 'the feature is played after a huge base win');
  assert.equal(result.totalWin, 500_060 + result.free.reduce((sum, round) => sum + round.win, 0));
  // Real v2 strips: wins above 5 000x the bet are paid in full.
  const stream = rng.simulationStream(0x4d15);
  let over = null;
  for (let i = 0; i < 40_000 && !over; i++) {
    const spin = engine.spinMist(stream, BET, 'buy', V2);
    assert.equal(spin.capped, false);
    if (spin.totalWin > BET * 5000) over = spin;
  }
  assert(over, 'a bought feature above 5 000x shows up within 40 000 buys');
  assert.equal(over.totalWin, over.base.win + over.free.reduce((sum, round) => sum + round.win, 0));
});

test('golden vectors: the frozen ember-mist-v1 table is deterministic for a committed seed, client seed, nonce and mode', () => {
  assert.equal(V1.hash, 'feaffdb83eda98063fed406e8fd2b8a32f364bc06d47b6bbf444e591f54a0c03');
  const expected = [
    ['base', 0, { totalWin: 0, draws: 6, steps: 1, scatters: 1, free: 0, orbs: [], grid: [1, 3, 9, 0, 3, 6, 6, 0, 5, 5, 6, 6, 8, 8, 4, 1, 4, 4, 4, 0, 2, 5, 5, 3, 4, 3, 1, 7, 7, 8] }],
    ['base', 2, { totalWin: 28, draws: 6, steps: 3, scatters: 1, free: 0, orbs: [], grid: [7, 3, 1, 7, 7, 6, 8, 8, 7, 7, 6, 7, 7, 5, 5, 6, 4, 6, 3, 1, 5, 9, 1, 3, 6, 6, 6, 2, 2, 7] }],
    ['base', 3, { totalWin: 0, draws: 7, steps: 1, scatters: 1, free: 0, orbs: [4], grid: [3, 1004, 8, 7, 7, 9, 8, 8, 2, 4, 0, 8, 0, 8, 7, 8, 8, 2, 2, 2, 3, 7, 4, 7, 7, 3, 1, 3, 0, 5] }],
    ['base', 4, { totalWin: 150, draws: 7, steps: 3, scatters: 1, free: 0, orbs: [3], grid: [1, 2, 2, 3, 1003, 0, 2, 1, 6, 2, 3, 1, 0, 6, 6, 4, 2, 3, 1, 2, 6, 6, 2, 6, 7, 6, 9, 3, 2, 3] }],
    ['ante', 0, { totalWin: 78, draws: 7, steps: 2, scatters: 1, free: 0, orbs: [6], grid: [8, 7, 7, 3, 4, 9, 6, 7, 7, 7, 5, 5, 8, 6, 6, 8, 8, 7, 7, 8, 7, 8, 1, 8, 8, 1, 6, 4, 4, 8] }],
    ['ante', 4, { totalWin: 23, draws: 6, steps: 3, scatters: 3, free: 0, orbs: [], grid: [9, 7, 6, 6, 5, 6, 9, 6, 7, 7, 0, 8, 8, 7, 7, 9, 1, 7, 7, 8, 3, 7, 4, 7, 7, 5, 3, 6, 0, 8] }],
    ['buy', 0, { totalWin: 2100, draws: 120, steps: 1, scatters: 4, free: 15, orbs: [], grid: [1, 3, 9, 0, 3, 6, 9, 0, 5, 5, 6, 9, 8, 8, 4, 1, 4, 4, 4, 0, 2, 5, 9, 3, 4, 3, 1, 7, 7, 8] }],
    ['buy', 3, { totalWin: 670, draws: 159, steps: 1, scatters: 4, free: 20, orbs: [4], grid: [3, 1004, 8, 7, 7, 9, 8, 8, 2, 4, 0, 8, 0, 9, 7, 8, 8, 2, 2, 9, 3, 7, 4, 7, 9, 3, 1, 3, 0, 5] }],
    ['buy', 5, { totalWin: 5748, draws: 165, steps: 1, scatters: 4, free: 20, orbs: [], grid: [4, 8, 8, 6, 6, 7, 7, 3, 1, 3, 7, 7, 8, 9, 1, 6, 6, 5, 5, 9, 9, 1, 3, 6, 0, 8, 2, 7, 4, 9] }],
  ];
  for (const [mode, nonce, want] of expected) {
    const result = engine.spinMist(rng.seedStream(SEED, 'golden', nonce), BET, mode);
    assert.equal(result.totalWin, want.totalWin, `${mode} ${nonce} win`);
    assert.equal(result.draws, want.draws, `${mode} ${nonce} draws`);
    assert.equal(result.base.steps.length, want.steps, `${mode} ${nonce} steps`);
    assert.equal(result.base.scatters, want.scatters, `${mode} ${nonce} scatters`);
    assert.equal(result.free.length, want.free, `${mode} ${nonce} free spins`);
    assert.deepEqual(plain(result.base.orbs.map(o => o.value)), want.orbs, `${mode} ${nonce} orbs`);
    assert.deepEqual(plain(result.base.steps[0].grid), want.grid, `${mode} ${nonce} grid`);
    assert.equal(result.mathHash, V1.hash);
  }
});

test('the real table: draw order is stops, orb values, then refills; the same seed always gives the same spin', () => {
  const a = engine.spinMist(rng.seedStream(SEED, 'golden', 7), BET);
  const b = engine.spinMist(rng.seedStream(SEED, 'golden', 7), BET);
  assert.deepEqual(plain(a), plain(b));
  assert.equal(a.game, 'mist');
  assert.equal(a.mathVersion, 'ember-mist-v1');
  assert.equal(a.mathHash, V1.hash);
  assert.equal(a.base.steps[0].grid.length, 30);
  assert(a.draws >= 6);
  const c = engine.spinMist(rng.seedStream(SEED, 'golden', 8), BET);
  assert.notDeepEqual(plain(a.base.steps[0].grid), plain(c.base.steps[0].grid));
});

test('statistics (bounded): 300 000 base spins of the current math land near the published RTP and hit rate', () => {
  const stream = rng.simulationStream(0x5eed);
  let staked = 0, won = 0, hits = 0, triggers = 0;
  const spins = 300_000;
  for (let i = 0; i < spins; i++) {
    const result = engine.spinMist(stream, BET, 'base', V2);
    staked += result.stake; won += result.totalWin;
    if (result.totalWin > 0) hits++;
    if (result.free.length) triggers++;
    assert(Number.isInteger(result.totalWin));
    assert.equal(result.capped, false);
  }
  const rtp = won / staked;
  assert(rtp > 0.86 && rtp < 1.08, `rtp ${rtp}`);
  const hitRate = hits / spins;
  assert(hitRate > 0.25 && hitRate < 0.29, `hit rate ${hitRate}`);
  const oneIn = spins / triggers;
  assert(oneIn > 300 && oneIn < 430, `trigger 1/${oneIn}`);
});
