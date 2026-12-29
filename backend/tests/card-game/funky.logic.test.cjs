'use strict';

// Funky Ember round scripts (plan/EMBER_FUNKY.md): the 64-segment wheel, stage lights, the four bonus games, payouts,
// timing, test forcing, the operator's steer.
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const path = require('node:path');
const { test } = require('node:test');
const { loadTs } = require('./tsLoad.cjs');

const logic = loadTs(path.resolve(__dirname, '../../src/services/funky/logic.ts'));
const seedOf = n => `funky-seed-${n}`;
const picks = (glass = 0, ladder = 0) => ({ glass, ladder });

test('the wheel has 64 segments: 1 ×28, twelve letters twice each, Quầy Lửa ×6, Vũ Trường ×3, Leo Thang ×2, VIP ×1', () => {
  assert.equal(logic.WHEEL.length, 64);
  const count = spot => logic.WHEEL.filter(item => item === spot).length;
  assert.equal(count('1'), 28);
  assert.deepEqual([...logic.LETTERS].sort(), ['A', 'B', 'E', 'F', 'G', 'K', 'L', 'N', 'O', 'T', 'U', 'W']);
  for (const letter of logic.LETTERS) assert.equal(count(letter), 2, letter);
  assert.deepEqual([count('bar'), count('disco'), count('ladder'), count('vip')], [6, 3, 2, 1]);
  assert.equal(logic.FUNKY_SPOTS.length, 17);
  assert.equal(new Set(logic.FUNKY_SPOTS).size, 17);
  for (let i = 0; i < 64; i++) {
    const [a, b] = [logic.WHEEL[i], logic.WHEEL[(i + 1) % 64]];
    assert.ok(!(logic.isBonus(a) && logic.isBonus(b)), `two bonus segments side by side at ${i}`);
  }
});

/** The published recipe for the stop and the lights, written out again without the service's code. */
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
  const weighted = (label, table) => {
    let roll = below(label, table.reduce((sum, [, weight]) => sum + weight, 0));
    for (const [value, weight] of table) { if (roll < weight) return value; roll -= weight; }
    return table[table.length - 1][0];
  };
  const segment = below('segment', 64);
  const count = weighted('lights', [[1, 30], [2, 35], [3, 25], [4, 10]]);
  const left = Array.from({ length: 64 }, (_, index) => index);
  const lights = [];
  for (let i = 0; i < count; i++) {
    const lit = left.splice(below('light-segment', left.length), 1)[0];
    lights.push({ segment: lit, multiplier: weighted('light-mult', [[2, 30], [3, 22], [5, 18], [7, 10], [10, 8], [15, 5], [20, 3], [25, 2], [50, 2]]) });
  }
  return { segment, lights };
}

test('a round is fixed by its seed and id and follows the published recipe; 1 to 4 lights on different segments', () => {
  const a = logic.buildScript(seedOf(1), 'round-a');
  assert.deepEqual(logic.buildScript(seedOf(1), 'round-a'), a);
  const counts = new Map();
  let landed = 0;
  for (let n = 0; n < 3000; n++) {
    const script = logic.buildScript(seedOf(n), `r${n}`);
    if (n < 200) {
      const replay = replayStop(seedOf(n), `r${n}`);
      assert.equal(script.segment, replay.segment);
      assert.deepEqual(script.lights, replay.lights);
    }
    assert.equal(script.outcome, logic.WHEEL[script.segment]);
    assert.ok(script.lights.length >= 1 && script.lights.length <= 4);
    assert.equal(new Set(script.lights.map(light => light.segment)).size, script.lights.length, 'lights on different segments');
    for (const light of script.lights) assert.ok(logic.LIGHT_MULTIPLIERS.includes(light.multiplier));
    counts.set(script.outcome, (counts.get(script.outcome) ?? 0) + 1);
    if (logic.landedLight(script) > 1) landed += 1;
  }
  assert.ok(Math.abs(counts.get('1') / 3000 - 28 / 64) < 0.04, `1 came up ${counts.get('1')} times`);
  assert.ok(landed > 60 && landed < 220, `${landed} of 3000 stops were lit (about 4 % expected)`);
});

test('1 pays 1 to 1 and a letter 25 to 1; a light on the stop multiplies; other spots lose', () => {
  const script = { segment: 2, offset: 0.5, outcome: 'F', lights: [{ segment: 50, multiplier: 10 }] };
  assert.equal(logic.winMultiple(script, 'F', picks()), 25, 'the other F segment is lit, not this one');
  assert.equal(logic.winMultiple(script, 'U', picks()), 0);
  assert.equal(logic.winMultiple(script, '1', picks()), 0);
  const lit = { ...script, lights: [{ segment: 2, multiplier: 10 }] };
  assert.equal(logic.winMultiple(lit, 'F', picks()), 250);
  assert.equal(logic.payoutFor({ F: 10, U: 10, 1: 20 }, lit, picks()), 10 * 251);
  const one = { segment: 1, offset: 0.5, outcome: '1', lights: [{ segment: 1, multiplier: 3 }] };
  assert.equal(logic.payoutFor({ 1: 100, bar: 50 }, one, picks()), 100 * 4);
  assert.equal(logic.stakeTotal({ 1: 100, bar: 50, W: 10 }), 160);
});

test('Quầy Lửa: three glasses of 2×–20×, sometimes one gets ×2 or ×3; each player is paid their glass, times a light', () => {
  let extras = 0;
  for (let n = 0; n < 600; n++) {
    const script = logic.buildScript(seedOf(n), `bar${n}`, { outcome: 'bar' });
    assert.equal(script.outcome, 'bar');
    const bar = script.bar;
    assert.equal(bar.glasses.length, 3);
    for (const value of bar.glasses) assert.ok(value >= 2 && value <= 20);
    if (bar.extra) {
      extras += 1;
      assert.ok([2, 3].includes(bar.extra.factor));
      assert.equal(bar.values[bar.extra.glass], bar.glasses[bar.extra.glass] * bar.extra.factor);
    } else assert.deepEqual(bar.values, bar.glasses);
    for (let glass = 0; glass < 3; glass++) assert.equal(logic.winMultiple(script, 'bar', picks(glass)), bar.values[glass] * logic.landedLight(script));
  }
  assert.ok(extras > 140 && extras < 260, `${extras} of 600 with an extra (about 200 expected)`);
  const lit = logic.buildScript(seedOf(9), 'bar-lit', { outcome: 'bar', light: 5 });
  assert.equal(logic.landedLight(lit), 5);
  assert.equal(logic.payoutFor({ bar: 10 }, lit, picks(1)), 10 * (lit.bar.values[1] * 5 + 1));
});

test('Leo Thang: always ends (four black balls, 45 balls or every ladder on top); rungs follow the balls', () => {
  let maxBalls = 0;
  for (let n = 0; n < 600; n++) {
    const { ladder } = logic.buildScript(seedOf(n), `ladder${n}`, { outcome: 'ladder' });
    const rungs = [0, 0, 0];
    let blacks = 0;
    for (const ball of ladder.balls) {
      if (ball === 'black') blacks += 1;
      else rungs[ball.color] = Math.min(19, rungs[ball.color] + ball.step);
    }
    assert.ok(blacks === 4 || ladder.balls.length === 45 || rungs.every(rung => rung === 19), `ended after ${ladder.balls.length} balls, ${blacks} black`);
    assert.ok(blacks <= 4);
    assert.deepEqual(ladder.rungs, rungs);
    assert.deepEqual(ladder.results, rungs.map(rung => logic.RUNGS[rung]));
    maxBalls = Math.max(maxBalls, ladder.balls.length);
    assert.equal(ladder.balls.filter(ball => ball === 'black').length, blacks);
    for (let color = 0; color < 3; color++) {
      const of = ball => ball !== 'black' && ball.color === color;
      assert.ok(ladder.balls.filter(ball => of(ball) && ball.step === 1).length <= 18);
      assert.ok(ladder.balls.filter(ball => of(ball) && ball.step === 2).length <= 8);
    }
  }
  assert.ok(maxBalls <= 45);
  assert.equal(logic.RUNGS.length, 20);
  assert.equal(logic.RUNGS[19], 1000);
});

test('Vũ Trường and VIP: the floor, five ×2 squares, a dance that leaves the floor within 40 steps, the total by the rules', () => {
  for (const [kind, squares] of [['disco', 37], ['vip', 63]]) {
    for (let n = 0; n < 400; n++) {
      const { disco } = logic.buildScript(seedOf(n), `${kind}${n}`, { outcome: kind });
      assert.equal(disco.squares.filter(square => square !== null).length, squares, `${kind} floor`);
      assert.equal(disco.squares.filter(square => square === 'double').length, 5);
      assert.equal(disco.squares[disco.start], 0, 'the dancer starts on the middle square');
      assert.ok(disco.steps.length >= 1 && disco.steps.length <= 40);
      const last = disco.steps[disco.steps.length - 1];
      assert.ok(last.to === null || disco.steps.length === 40, 'ends off the floor, or after 40 steps');
      assert.ok(disco.steps.slice(0, -1).every(step => step.to !== null), 'only the last step can leave the floor');
      // Replay the dance: arrows move one square; first visits count.
      const seen = new Set([disco.start]);
      let at = disco.start;
      let sum = 0;
      let doubles = 0;
      for (const step of disco.steps) {
        const [dx, dy] = { up: [0, -1], right: [1, 0], down: [0, 1], left: [-1, 0] }[logic.ARROWS[step.arrow]];
        const x = (at % disco.width) + dx;
        const y = Math.floor(at / disco.width) + dy;
        const inside = x >= 0 && x < disco.width && y >= 0 && y < disco.height && disco.squares[y * disco.width + x] !== null;
        assert.equal(step.to, inside ? y * disco.width + x : null);
        if (!inside) break;
        at = step.to;
        if (seen.has(at)) continue;
        seen.add(at);
        if (disco.squares[at] === 'double') doubles += 1; else sum += disco.squares[at];
      }
      assert.deepEqual([disco.sum, disco.doubles, disco.total], [sum, doubles, Math.max(1, sum) * 2 ** doubles]);
    }
  }
});

test('every round runs to its script: number, Quầy Lửa, Leo Thang and the dances', () => {
  const T = logic.TIMING;
  const number = logic.timeline({ outcome: '1' }, 10_000, 8_000);
  assert.deepEqual(number, { revealAt: 10_500, spinAt: 13_500, stopAt: 19_500, bonusAt: null, pickEndsAt: null, resultAt: 20_100, endsAt: 25_100 });
  const bar = logic.timeline({ outcome: 'bar', bar: {} }, 10_000, 8_000);
  assert.equal(bar.bonusAt, 19_500 + T.bonusIntro);
  assert.equal(bar.pickEndsAt, bar.bonusAt + 8_000);
  assert.equal(bar.resultAt, bar.pickEndsAt + T.barReveal);
  const ladder = logic.timeline({ outcome: 'ladder', ladder: { balls: new Array(30) } }, 10_000, 8_000);
  assert.equal(ladder.resultAt, ladder.pickEndsAt + T.ladderIntro + 30 * T.ladderBall + T.ladderOutro);
  const dance = logic.timeline({ outcome: 'vip', disco: { steps: new Array(12) } }, 10_000, 8_000);
  assert.equal(dance.pickEndsAt, null);
  assert.equal(dance.resultAt, dance.bonusAt + T.discoIntro + 12 * T.discoStep);
  assert.equal(dance.endsAt, dance.resultAt + T.show);
});

test('test runs can steer the stop and light it; everything else is refused', () => {
  assert.deepEqual(logic.parseForce('bar'), { outcome: 'bar' });
  assert.deepEqual(logic.parseForce('letter/x10'), { outcome: 'letter', light: 10 });
  assert.deepEqual(logic.parseForce('F/x50'), { outcome: 'F', light: 50 });
  for (const bad of ['*', '', 'Z', 'bar/x4', 'bar/5', 'chests']) assert.equal(logic.parseForce(bad), null, bad);
  for (let n = 0; n < 30; n++) {
    const letter = logic.buildScript(seedOf(n), `l${n}`, { outcome: 'letter', light: 7 });
    assert.ok(logic.isLetter(letter.outcome));
    assert.equal(logic.landedLight(letter), 7);
    assert.ok(letter.lights.length >= 1 && letter.lights.length <= 4);
  }
  assert.equal(logic.buildScript(seedOf(3), 'v', { outcome: 'vip' }).segment, 0);
});

/** The most these stakes can be paid, whichever glass or ladder is picked. */
const most = (stakes, script) => Math.max(...[0, 1, 2].map(pick => logic.payoutFor(stakes, script, picks(pick, pick))));
const on = (spots, stake) => Object.fromEntries(spots.map(spot => [spot, stake]));

test('steer: a script that misses the player stays as drawn; one that hits moves to a spot they left free, as often as the wheel has it', () => {
  const landed = new Map();
  let moved = 0;
  for (let n = 0; n < 4000; n++) {
    const drawn = logic.buildScript(seedOf(n), `s${n}`);
    // Every size and spread of a partial board: 1 to 16 spots, from the minimum to a billion.
    const spots = logic.FUNKY_SPOTS.filter((_, index) => (n * 7919 + index * 104729) % 17 < 1 + (n % 16));
    const stakes = on(spots, n % 3 === 0 ? 1e9 : 10);
    const script = logic.steeredScript(seedOf(n), `s${n}`, drawn, stakes, {});
    assert.equal(most(stakes, script), 0, `round ${n} pays the steered player`);
    assert.equal(script.outcome, logic.WHEEL[script.segment]);
    if (!stakes[drawn.outcome]) assert.equal(script, drawn, 'untouched');
    // The same board for the spread: only 1 and the bonus games left free (28 + 12 segments).
    const letters = on(logic.LETTERS, 10);
    const other = logic.steeredScript(seedOf(n), `s${n}`, logic.buildScript(seedOf(n), `s${n}`, { outcome: 'letter' }), letters, {});
    landed.set(other.outcome, (landed.get(other.outcome) ?? 0) + 1);
    moved += 1;
  }
  assert.deepEqual([...landed.keys()].sort(), ['1', 'bar', 'disco', 'ladder', 'vip']);
  assert.ok(Math.abs(landed.get('1') / moved - 28 / 40) < 0.04, `1 came up ${landed.get('1')} of ${moved} times`);
  assert.ok(Math.abs(landed.get('bar') / moved - 6 / 40) < 0.03, `Quầy Lửa came up ${landed.get('bar')} of ${moved} times`);
});

test('steer: with the whole board backed, the stop is the one that pays the player least, and they always lose Ember', () => {
  for (let n = 0; n < 60; n++) {
    const even = on(logic.FUNKY_SPOTS, 100);
    const script = logic.steeredScript(seedOf(n), `all${n}`, logic.buildScript(seedOf(n), `all${n}`), even, {});
    assert.equal(script.outcome, '1', 'the same stake everywhere: 1 pays least');
    assert.equal(most(even, script), 200, 'and no stage light on it');
    // A big stake on 1 makes another spot the cheapest (an unlit letter pays 2 600 here).
    const heavy = { ...even, 1: 100_000 };
    const away = logic.steeredScript(seedOf(n), `all${n}`, logic.buildScript(seedOf(n), `all${n}`), heavy, {});
    assert.ok(away.outcome !== '1' && most(heavy, away) <= 2_600, `${away.outcome} pays ${most(heavy, away)}`);
    // Any spread at all: never as much as they staked.
    const uneven = Object.fromEntries(logic.FUNKY_SPOTS.map((spot, index) => [spot, 10 + ((n * 31 + index * 17) % 97) * 1000]));
    const least = logic.steeredScript(seedOf(n), `all${n}`, logic.buildScript(seedOf(n), `all${n}`), uneven, {});
    assert.ok(most(uneven, least) < logic.stakeTotal(uneven), `pays ${most(uneven, least)} of ${logic.stakeTotal(uneven)}`);
  }
});

test('steer: nobody else can cash in on it: a steered round pays no more than was staked on it', () => {
  for (let n = 0; n < 170; n++) {
    // The steered player leaves one spot free and somebody else puts a fortune on it.
    const open = logic.FUNKY_SPOTS[n % 17];
    const targets = on(logic.FUNKY_SPOTS.filter(spot => spot !== open), 10);
    const others = { [open]: 1_000_000 };
    const drawn = logic.buildScript(seedOf(n), `duo${n}`);
    const script = logic.steeredScript(seedOf(n), `duo${n}`, drawn, targets, others);
    if (script === drawn && !targets[drawn.outcome]) continue; // an honest draw
    assert.ok(most(targets, script) + most(others, script) <= 1_000_160, `round ${n}: ${script.outcome} pays ${most(targets, script) + most(others, script)}`);
  }
  // Someone with a small stake still wins on the free spots.
  let wins = 0;
  for (let n = 0; n < 400; n++) {
    const script = logic.steeredScript(seedOf(n), `small${n}`, logic.buildScript(seedOf(n), `small${n}`, { outcome: 'letter' }), on(logic.LETTERS, 1_000), { 1: 100 });
    if (most({ 1: 100 }, script) > 0) wins += 1;
  }
  assert.ok(wins > 220 && wins < 340, `a small stake on 1 won ${wins} of 400 (about 280 expected)`);
});
