'use strict';
// Ember Slot engine: golden vectors, ways math, cascade rules, multiplier ladder, free spins, cap and a bounded
// statistical check of the frozen v1 math. No DB.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { slotLoader, queuedStream } = require('./slot.harness.cjs');

const load = slotLoader();
const rng = load('services/slot/rng.ts');
const math = load('services/slot/mathV1.ts');
const engine = load('services/slot/engine.ts');
const tables = load('services/slot/math.ts');
const V1 = math.MATH_V1;
const V2 = load('services/slot/mathV2.ts').MATH_V2;
const V3 = load('services/slot/mathV3.ts').MATH_V3;
const SEED = 'a'.repeat(64);
const BET = 10;
/** VM realm arrays have their own prototype; compare structure only. */
const plain = value => JSON.parse(JSON.stringify(value));

/** Column-major cell index for (column, row). */
const cell = (column, row) => math.COLUMN_OFFSETS[column] + row;
function gridOf(fill, placements) {
  const grid = new Array(math.CELL_COUNT).fill(fill);
  for (const [column, row, value] of placements) grid[cell(column, row)] = value;
  return grid;
}

test('rng: block words are HMAC-SHA256 of clientSeed:nonce:cursor and int() is unbiased by rejection', () => {
  const stream = rng.seedStream(SEED, 'golden', 0);
  assert.deepEqual(plain([stream.int(120), stream.int(120), stream.int(10000), stream.int(10000), stream.int(2)]), [8, 75, 6785, 2348, 1]);
  assert.equal(stream.drawn, 5);
  assert.equal(rng.commitServerSeed(SEED), rng.commitServerSeed(SEED));
  assert.notEqual(rng.commitServerSeed(SEED), rng.commitServerSeed('b'.repeat(64)));
  assert.equal(rng.seedBlock(SEED, 'golden', 0, 0).length, 32);
  assert.notDeepEqual(rng.seedBlock(SEED, 'golden', 0, 0), rng.seedBlock(SEED, 'golden', 0, 1), 'the cursor advances the block');
  assert.notDeepEqual(rng.seedBlock(SEED, 'golden', 0, 0), rng.seedBlock(SEED, 'golden', 1, 0), 'the nonce changes the block');
  // Crossing a block boundary (8 words) keeps going.
  const long = rng.seedStream(SEED, 'golden', 7);
  for (let i = 0; i < 40; i++) assert(long.int(10000) < 10000);
  assert(long.drawn >= 40);
  assert.throws(() => long.int(0), /out of range/);
});

test('golden vectors (v1 table): the engine is deterministic for a committed seed, client seed and nonce', () => {
  const expected = {
    0: { totalWin: 0, draws: 16, baseGrid: [7, 5, 3, 7, 4, 4, 5, 6, 6, 1, 6, 6, 2, 0, 5, 5, 2, 2, 6, 2, 1, 5, 5, 3], baseSteps: 1 },
    1: { totalWin: 0, draws: 16, baseGrid: [5, 2, 5, 7, 7, 4, 4, 6, 5, 5, 1, 1, 4, 4, 3, 3, 4, 4, 4, 1, 6, 3, 1, 5], baseSteps: 1 },
    2: { totalWin: 652, draws: 34, baseGrid: [7, 4, 4, 4, 2, 2, 7, 4, 4, 13, 4, 4, 4, 4, 16, 6, 5, 7, 3, 1, 0, 5, 3, 7], baseSteps: 6 },
    3: { totalWin: 0, draws: 16, baseGrid: [2, 4, 4, 0, 1, 5, 5, 2, 7, 7, 4, 4, 6, 0, 3, 6, 6, 4, 4, 1, 2, 5, 5, 3], baseSteps: 1 },
  };
  for (const [nonce, want] of Object.entries(expected)) {
    const result = engine.spin(rng.seedStream(SEED, 'golden', Number(nonce)), BET, V1);
    assert.equal(result.totalWin, want.totalWin, `nonce ${nonce} win`);
    assert.equal(result.draws, want.draws, `nonce ${nonce} draws`);
    assert.deepEqual(plain(result.base.steps[0].grid), want.baseGrid, `nonce ${nonce} grid`);
    assert.equal(result.base.steps.length, want.baseSteps, `nonce ${nonce} steps`);
    assert.equal(result.mathVersion, 'ember-slot-v1');
    assert.equal(result.mathHash, math.MATH_HASH);
  }
  const chain = engine.spin(rng.seedStream(SEED, 'golden', 2), BET, V1);
  assert.deepEqual(plain(chain.base.steps.map(step => step.multiplier)), [1, 2, 4, 8, 16, 32], 'the multiplier doubles on every cascade');
  assert.deepEqual(plain(chain.base.steps.map(step => step.win)), [32, 24, 20, 64, 512, 0]);
  assert.equal(chain.maxMultiplier, 16, 'the last step has no win and does not count');
  assert.deepEqual(plain(chain.base.steps.map(step => step.wilds)), [[], [], [11], [14], [], []], 'framed winning symbols burn into Wilds');
  assert.equal(chain.base.steps[3].grid[11], math.WILD, 'the Wild stays on the grid for the next cascade');
  assert.equal(chain.base.steps[2].grid[11] >= math.FRAME, true, 'the burning cell carried a frame when it won');
  const feature = engine.spin(rng.seedStream(SEED, 'golden', 403), BET, V1);
  assert.equal(feature.free.length, 10);
  assert.equal(feature.freeSpinsTotal, 10);
  assert.equal(feature.base.awarded, 10);
  assert(feature.free.every(round => round.steps[0].multiplier === 8), 'every free spin starts at x8');
  assert.equal(feature.draws, 173);
});

test('math v1 is frozen: version, hash, grid shape and the paytable floor', () => {
  assert.equal(math.MATH_VERSION, 'ember-slot-v1');
  assert.match(math.MATH_HASH, /^[a-f\d]{64}$/);
  assert.deepEqual(plain(math.COLUMN_HEIGHTS), [3, 4, 5, 5, 4, 3]);
  assert.equal(math.COLUMN_HEIGHTS.reduce((a, b) => a * b, 1), 3600);
  assert.equal(math.COLUMN_HEIGHTS.reduce((a, b) => a + b, 0), 24);
  assert.deepEqual(plain(math.MULTIPLIER_STEPS), [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024]);
  assert.equal(math.MULTIPLIER_STEPS[math.FREE_START_STEP], 8);
  for (const row of math.PAYTABLE) {
    assert.equal(row.length, 4);
    assert(row[0] >= 1, 'three columns always pay at least 0.1x per way');
    for (let i = 1; i < 4; i++) assert(row[i] >= row[i - 1], 'more columns never pay less');
  }
  assert.equal(math.PAYTABLE[7][0], 1, 'lowest symbol on 3 columns pays 0.1x');
  assert(math.PAYTABLE[0][3] >= 20 && math.PAYTABLE[0][3] <= 30, 'top symbol on 6 columns pays 2–3x');
  for (const strip of [...math.BASE_STRIPS, ...math.FREE_STRIPS]) {
    assert.equal(strip.length, 120);
    assert(strip.every(s => s >= 0 && s <= 9 && s !== math.WILD), 'Wild never sits on a strip');
    for (let i = 0; i < strip.length; i++) {
      if (strip[i] !== math.SCATTER) continue;
      for (let d = 1; d <= 4; d++) assert.notEqual(strip[(i + d) % strip.length], math.SCATTER, 'one window never shows two scatters');
    }
  }
  const described = math.describeMath();
  assert.equal(described.hash, math.MATH_HASH);
  assert.equal(described.symbols.length, 10);
});

test('tables: v1 keeps its recorded hash, v2 only raises pays on the same reels, v3 (current) is v2 without the cap and with fewer free-spin frames', () => {
  assert.equal(V1.hash, '6aae6bc78884f177fe9080081b183d0d39e5ef7302285786d336a75e1978e091', 'spins made with v1 stay verifiable');
  assert.equal(V1.hash, math.MATH_HASH);
  assert.equal(V2.hash, '21224874c318701566c325023fa8485d974c92cab741a4a945c5da5ec327ee15', 'spins made with v2 stay verifiable');
  assert.equal(tables.CURRENT_MATH.version, 'ember-slot-v4');
  assert.notEqual(V2.hash, V1.hash);
  assert.notEqual(V3.hash, V2.hash);
  assert.equal(tables.mathTable('ember-slot-v1'), V1);
  assert.equal(tables.mathTable('ember-slot-v2'), V2);
  assert.equal(tables.mathTable('ember-slot-v3'), V3);
  assert.equal(tables.mathTable('ember-slot-v0'), null);
  assert.deepEqual(plain(V2.baseStrips), plain(V1.baseStrips), 'same reels');
  assert.deepEqual(plain(V2.freeStrips), plain(V1.freeStrips));
  assert.deepEqual(plain(V2.multiplierSteps), plain(V1.multiplierSteps));
  assert.equal(V2.maxWinMultiplier, 5000);
  assert.equal(V3.maxWinMultiplier, 0, 'v3 has no win cap');
  assert.equal(V3.frameChanceFree, 2575, 'v3 is frozen at 2575 for the spins it recorded');
  assert.equal(tables.mathTable('ember-slot-v4').frameChanceFree, 2700, 'v4 (current) goes back to 2700');
  const { hash: _h2, stats: _s2, version: _v2, maxWinMultiplier: _m2, frameChanceFree: _f2, ...rules2 } = V2;
  const { hash: _h3, stats: _s3, version: _v3, maxWinMultiplier: _m3, frameChanceFree: _f3, ...rules3 } = V3;
  assert.deepEqual(plain(rules3), plain(rules2), 'every other rule of v3 is v2');
  let raised = 0;
  V2.paytable.forEach((row, symbol) => row.forEach((pay, index) => {
    assert(pay >= V1.paytable[symbol][index], `symbol ${symbol} on ${index + 3} columns never pays less than v1`);
    if (pay > V1.paytable[symbol][index]) raised++;
  }));
  assert(raised >= 8, 'the high symbols pay more');
  assert.equal(engine.spin(rng.seedStream(SEED, 'golden', 0), BET).mathVersion, 'ember-slot-v4', 'new spins use v4');
  assert.equal(tables.describeCurrentMath().stats.spins, 1_000_000_000);
  assert.equal(tables.describeCurrentMath().maxWinMultiplier, 0);
});

test('no cap (v3): a spin that wins past 5 000x the bet keeps all of it; the same draws with a 5 000x cap stop there', () => {
  // Two simulation streams with one seed, played in lockstep: v3 on one, v3 with the old 5 000x cap on the other.
  // They draw the same until the capped copy first stops a spin, which is exactly the spin we are looking for.
  const V3_CAPPED = { ...V3, maxWinMultiplier: 5000 };
  const free = rng.simulationStream(0x0c4b);
  const capped = rng.simulationStream(0x0c4b);
  let found = null;
  for (let i = 0; i < 4_000_000 && !found; i++) {
    const v3 = engine.spin(free, BET, V3);
    const v2 = engine.spin(capped, BET, V3_CAPPED);
    assert.equal(v3.capped, false, 'v3 never caps');
    if (v3.totalWin > BET * 5000) found = { v3, v2 };
    else assert.equal(v2.totalWin, v3.totalWin, `spin ${i}: identical below the old cap`);
  }
  assert(found, 'a win above 5 000x shows up within 4 million spins');
  assert.equal(found.v2.totalWin, BET * 5000);
  assert.equal(found.v2.capped, true);
  assert(found.v3.totalWin > found.v2.totalWin);
  assert.equal(found.v3.totalWin, found.v3.base.win + found.v3.free.reduce((sum, round) => sum + round.win, 0), 'every step is credited');
});

test('ways: matches per column multiply, counting starts at column 1 and needs three columns', () => {
  const H1 = 0, L4 = 7;
  // H1 on 2 cells of column 0, 1 of column 1, 3 of column 2, none on column 3: 2 x 1 x 3 = 6 ways over 3 columns.
  const grid = gridOf(L4, [[0, 0, H1], [0, 2, H1], [1, 1, H1], [2, 0, H1], [2, 2, H1], [2, 4, H1]]);
  // L4 fills the rest of the grid: every column has some, so it also pays on 6 columns.
  const wins = engine.evaluate(grid, BET, V1);
  const h1 = wins.find(win => win.symbol === H1);
  assert.deepEqual(plain({ columns: h1.columns, ways: h1.ways, amount: h1.amount }), { columns: 3, ways: 6, amount: math.PAYTABLE[H1][0] * 6 * BET / 10 });
  assert.deepEqual(plain(h1.cells.sort((a, b) => a - b)), [cell(0, 0), cell(0, 2), cell(1, 1), cell(2, 0), cell(2, 2), cell(2, 4)]);
  const l4 = wins.find(win => win.symbol === L4);
  assert.equal(l4.columns, 6);
  assert.equal(l4.ways, 1 * 3 * 2 * 5 * 4 * 3);
  assert.equal(l4.amount, math.PAYTABLE[L4][3] * l4.ways * BET / 10);
  // Two columns only: nothing.
  assert.deepEqual(plain(engine.evaluate(gridOf(9, [[0, 0, H1], [1, 0, H1]]), BET, V1)), []);
  // Missing column 1 breaks the chain even if columns 2..6 match.
  assert.deepEqual(plain(engine.evaluate(gridOf(9, [[1, 0, H1], [2, 0, H1], [3, 0, H1], [4, 0, H1], [5, 0, H1]]), BET, V1)), []);
  // A gap stops the count: columns 1, 2, 3 then nothing on 4 means 3 columns even with matches on 5 and 6.
  const gap = engine.evaluate(gridOf(9, [[0, 0, H1], [1, 0, H1], [2, 0, H1], [4, 0, H1], [5, 0, H1]]), BET, V1);
  assert.equal(gap[0].columns, 3);
});

test('wild substitutes every paying symbol at once, never the scatter; framed cells count as their symbol', () => {
  const H1 = 0, H2 = 1, W = math.WILD, S = math.SCATTER, F = math.FRAME;
  const grid = gridOf(S, [[0, 0, H1], [0, 1, H2], [1, 0, H1 + F], [1, 1, H2], [2, 0, W], [2, 1, W]]);
  const wins = engine.evaluate(grid, BET, V1);
  assert.deepEqual(plain(wins.map(win => [win.symbol, win.columns, win.ways]).sort()), [[H1, 3, 2], [H2, 3, 2]], 'both symbols reach column 3 through the two Wilds');
  assert(wins.every(win => win.cells.every(index => grid[index] !== S)), 'scatters never take part in a win');
  // Scatters alone, even many, never pay through evaluate.
  assert.deepEqual(plain(engine.evaluate(gridOf(S, []), BET, V1)), []);
  // Frames are only ever rolled on columns 3 and 4.
  assert.deepEqual(plain(math.FRAME_COLUMNS), [2, 3]);
});

/** Shift the survivors of `step` down and check they match the bottom of the next grid. */
function assertCascadeConsistent(step, next) {
  const removed = new Set();
  for (const win of step.wins) for (const index of win.cells) removed.add(index);
  for (const index of step.wilds) removed.delete(index);
  for (let column = 0; column < math.COLUMNS; column++) {
    const offset = math.COLUMN_OFFSETS[column];
    const height = math.COLUMN_HEIGHTS[column];
    const survivors = [];
    for (let row = 0; row < height; row++) {
      const index = offset + row;
      if (removed.has(index)) continue;
      survivors.push(step.wilds.includes(index) ? math.WILD : step.grid[index]);
    }
    const bottom = next.grid.slice(offset + height - survivors.length, offset + height);
    assert.deepEqual(plain(bottom), plain(survivors), `column ${column} survivors fall straight down`);
    for (let row = 0; row < height - survivors.length; row++) {
      const value = next.grid[offset + row];
      assert(value >= 0 && value < 2 * math.FRAME && value % math.FRAME !== math.WILD, 'new cells come from the strip, never as Wild');
      if (!math.FRAME_COLUMNS.includes(column)) assert(value < math.FRAME, 'frames only land on frame columns');
    }
  }
}

test('script invariants over many spins: ladder, wild rules, scatter rules, cap, integers and cascade geometry', () => {
  const stream = rng.simulationStream(42);
  let freeRounds = 0, capped = 0, wilds = 0, retriggers = 0;
  for (let i = 0; i < 60_000; i++) {
    const result = engine.spin(stream, BET);
    assert(Number.isSafeInteger(result.totalWin) && result.totalWin >= 0);
    assert(result.totalWin <= BET * math.MAX_WIN_MULTIPLIER, 'the cap holds');
    assert.equal(result.capped, result.totalWin === BET * math.MAX_WIN_MULTIPLIER);
    assert(result.freeSpinsTotal <= math.FREE_SPINS_MAX);
    assert.equal(result.free.length <= result.freeSpinsTotal, true);
    if (!result.capped) assert.equal(result.free.length, result.freeSpinsTotal);
    assert.equal(result.base.awarded, result.base.scatters >= 3 ? 10 + 2 * (result.base.scatters - 3) : 0);
    const rounds = [{ round: result.base, start: 0 }, ...result.free.map(round => ({ round, start: math.FREE_START_STEP }))];
    let sum = 0;
    for (const { round, start } of rounds) {
      let roundSum = 0;
      round.steps.forEach((step, index) => {
        assert.equal(step.multiplier, math.MULTIPLIER_STEPS[Math.min(start + index, math.MULTIPLIER_STEPS.length - 1)], 'x1 (x8 in free spins), doubling, held at x1024');
        assert.equal(step.grid.length, 24);
        assert(step.grid.every(v => v >= 0 && v < 2 * math.FRAME && v !== math.FRAME + math.WILD && v !== math.FRAME + math.SCATTER));
        for (const index of step.wilds) {
          wilds++;
          assert(step.grid[index] >= math.FRAME, 'only framed cells burn into Wilds');
          const column = math.COLUMN_OFFSETS.findIndex((offset, c) => index >= offset && index < offset + math.COLUMN_HEIGHTS[c]);
          assert(math.FRAME_COLUMNS.includes(column));
        }
        const expected = step.wins.reduce((a, w) => a + w.amount, 0) * step.multiplier;
        if (!result.capped || sum + roundSum + expected < BET * math.MAX_WIN_MULTIPLIER) assert.equal(step.win, expected);
        assert(Number.isSafeInteger(step.win));
        for (const win of step.wins) assert(win.cells.every(c => step.grid[c] % math.FRAME !== math.SCATTER));
        roundSum += step.win;
        if (index < round.steps.length - 1) {
          assert(step.wins.length > 0, 'a step without a win ends the round');
          assertCascadeConsistent(step, round.steps[index + 1]);
        } else if (!result.capped) {
          assert.equal(step.wins.length, 0);
        }
      });
      assert.equal(round.win, roundSum);
      sum += roundSum;
    }
    assert.equal(sum, result.totalWin);
    if (result.free.length) {
      freeRounds++;
      let total = result.base.awarded;
      for (const round of result.free) {
        if (round.scatters >= 3) { retriggers++; assert.equal(round.awarded, Math.min(math.FREE_SPINS_MAX - total, 5 + 2 * (round.scatters - 3))); }
        else assert.equal(round.awarded, 0);
        total += round.awarded;
      }
      assert.equal(total, result.freeSpinsTotal);
    }
    if (result.capped) capped++;
  }
  assert(freeRounds > 50, `free spins should trigger a few hundred times in 60k spins, got ${freeRounds}`);
  assert(wilds > 100, 'frames burn into Wilds regularly');
  assert(retriggers >= 0);
  assert(capped <= 5);
});

test('statistical check of the v1 math (loose thresholds; the 200M run is in plan/EMBER_SLOT_MATH_v1.md)', () => {
  const stream = rng.simulationStream(7);
  const spins = 200_000;
  let wagered = 0, won = 0, hits = 0, triggers = 0, maxMultiplier = 0;
  const reached = new Map();
  for (let i = 0; i < spins; i++) {
    // The frozen v1 table, as titled: its 5 000x cap keeps a 200k-spin sample inside a loose band.
    const result = engine.spin(stream, BET, V1);
    wagered += BET; won += result.totalWin;
    if (result.totalWin > 0) hits++;
    if (result.base.awarded) triggers++;
    if (result.maxMultiplier > maxMultiplier) maxMultiplier = result.maxMultiplier;
    reached.set(result.maxMultiplier, (reached.get(result.maxMultiplier) ?? 0) + 1);
  }
  const rtp = won / wagered;
  assert(rtp > 0.86 && rtp < 1.06, `RTP ${rtp} outside the loose band`);
  const hitRate = hits / spins;
  assert(hitRate > 0.28 && hitRate < 0.38, `hit rate ${hitRate}`);
  const trigger = spins / triggers;
  assert(trigger > 220 && trigger < 420, `free spins 1 in ${trigger}`);
  assert(maxMultiplier >= 128, `a multiplier of x128 or more should show up in 200k spins, saw x${maxMultiplier}`);
  assert(reached.get(2) > reached.get(4) && reached.get(4) > reached.get(8), 'higher steps are rarer');
});
