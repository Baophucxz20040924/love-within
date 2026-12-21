'use strict';

// Crazy Ember round scripts (plan/EMBER_WHEEL.md): the wheels, the multiplier slot, the four bonus games, payouts, timing.
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { test } = require('node:test');

function load() {
  const filename = path.resolve(__dirname, '../../src/services/crazy/logic.ts');
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require, console }, { filename });
  return mod.exports;
}

const logic = load();
const count = list => list.reduce((map, item) => map.set(item, (map.get(item) ?? 0) + 1), new Map());
const script = (outcome, n = 0) => logic.buildScript(`seed-${outcome}-${n}`, `round-${n}`, outcome);

test('the main wheel has 54 segments in the published mix, and no bonus game sits next to itself', () => {
  const counts = count(logic.WHEEL);
  assert.equal(logic.WHEEL.length, 54);
  assert.deepEqual(Object.fromEntries(counts), { 1: 21, 2: 13, 5: 7, 10: 4, coin: 4, chests: 2, pachinko: 2, crazy: 1 });
  logic.WHEEL.forEach((spot, index) => {
    if (spot !== '1') assert.notEqual(spot, logic.WHEEL[(index + 1) % 54], `segments ${index} and ${index + 1}`);
  });
  const big = count(logic.BIG_WHEEL);
  assert.equal(logic.BIG_WHEEL.length, 64);
  assert.equal(big.get('double'), 3);
  assert.equal(big.get('triple'), 1);
});

test('a script is fixed by the seed and the round id; the segment is the published draw', () => {
  const a = logic.buildScript('seed-x', 'round-1');
  assert.deepEqual(logic.buildScript('seed-x', 'round-1'), a);
  const limit = Math.floor(2 ** 32 / 54) * 54;
  let segment = -1;
  for (let n = 0; segment < 0; n++) {
    const value = createHmac('sha256', 'seed-x').update(`round-1:segment:${n}`).digest().readUInt32BE(0);
    if (value < limit) segment = value % 54;
  }
  assert.equal(a.segment, segment);
  assert.equal(a.outcome, logic.WHEEL[segment]);
  assert.ok(a.offset >= 0.15 && a.offset <= 0.85);
  assert.ok(logic.CRAZY_SPOTS.includes(a.top.spot) && logic.TOP_MULTIPLIERS.includes(a.top.multiplier));
});

test('segments come up about as often as the wheel has them; the multiplier slot lines up about one spin in three', () => {
  const seen = new Map();
  let hits = 0;
  const spins = 10_800;
  for (let i = 0; i < spins; i++) {
    const s = logic.buildScript('freq', `r${i}`);
    seen.set(s.outcome, (seen.get(s.outcome) ?? 0) + 1);
    if (s.top.hit) hits += 1;
  }
  for (const [spot, n] of count(logic.WHEEL)) {
    const expected = (spins * n) / 54;
    assert.ok(Math.abs((seen.get(spot) ?? 0) - expected) < Math.max(40, expected * 0.12), `${spot}: ${seen.get(spot)} vs ${expected}`);
  }
  assert.ok(Math.abs(hits / spins - 1 / 3) < 0.03, `slot hit rate ${hits / spins}`);
});

test('a forced segment (test runs) only picks among segments of that kind, and builds its bonus', () => {
  for (const kind of logic.CRAZY_SPOTS) {
    const s = script(kind);
    assert.equal(s.outcome, kind);
    assert.equal(logic.WHEEL[s.segment], kind);
  }
  assert.ok(script('coin').coin && !script('coin').pachinko);
  assert.ok(script('5').coin === undefined && script('5').chests === undefined);
});

test('Thác Than: every coal stays on the board, ×2 drops double the board, the last drop lands on a number', () => {
  for (let n = 0; n < 300; n++) {
    const p = script('pachinko', n).pachinko;
    assert.equal(p.slots.length, 16);
    assert.equal(p.slots.filter(slot => slot === 'double').length, 2);
    assert.ok(p.drops.length >= 1 && p.drops.length <= logic.MAX_DROPS);
    for (const drop of p.drops) {
      let x = drop.start;
      assert.equal(drop.steps.length, logic.PACHINKO_ROWS);
      for (const step of drop.steps) { x += step; assert.ok(x >= 0 && x <= 30, `x ${x}`); }
      assert.equal(x / 2, drop.slot);
    }
    p.drops.slice(0, -1).forEach(drop => assert.equal(p.slots[drop.slot], 'double'));
    const last = p.slots[p.drops.at(-1).slot];
    assert.equal(typeof last, 'number');
    assert.equal(p.factor, 2 ** (p.drops.length - 1));
    assert.equal(p.multiplier, last * p.factor);
  }
});

test('Lò Lửa Lớn: each flapper gets the number it lands on, times every ×2/×3 it met before', () => {
  for (let n = 0; n < 300; n++) {
    const b = script('crazy', n).bigWheel;
    assert.ok(b.spins.length >= 1 && b.spins.length <= logic.MAX_BIG_SPINS);
    for (const flapper of logic.FLAPPERS) {
      let factor = 1;
      let result = null;
      for (const spin of b.spins) {
        if (!(flapper in spin.landed)) continue;
        const segment = spin.landed[flapper];
        assert.equal(segment, logic.BIG_WHEEL[(spin.offset + logic.FLAP_OFFSET[flapper] + 64) % 64]);
        assert.equal(result, null, 'no landing after the flapper settled');
        if (typeof segment === 'number') result = segment * factor;
        else factor *= segment === 'double' ? 2 : 3;
      }
      assert.equal(b.results[flapper], result);
    }
  }
});

test('Săn Rương has 108 chests and default picks are fixed per player', () => {
  const c = script('chests').chests;
  assert.equal(c.grid.length, 108);
  assert.ok(c.grid.every(value => value >= 5));
  const pick = logic.defaultPick('s', 'r', 'chest', 'user-1');
  assert.equal(logic.defaultPick('s', 'r', 'chest', 'user-1'), pick);
  assert.ok(pick >= 0 && pick < 108);
  assert.ok(logic.defaultPick('s', 'r', 'flap', 'user-1') < 3);
});

test('payouts: numbers pay their number, the slot multiplies its spot, bonuses pay their multiplier, stake back on a win', () => {
  const base = { segment: 0, offset: 0.5, top: { spot: '2', multiplier: 10, hit: false } };
  const stakes = { 1: 0, 2: 0, 5: 0, 10: 0, coin: 0, chests: 0, pachinko: 0, crazy: 0 };
  const picks = { chest: 3, flap: 'purple' };
  assert.equal(logic.payoutFor({ ...stakes, 5: 100, 1: 50 }, { ...base, outcome: '5' }, picks), 600);
  assert.equal(logic.payoutFor({ ...stakes, 2: 100 }, { ...base, outcome: '2', top: { spot: '2', multiplier: 10, hit: true } }, picks), 100 * 21);
  assert.equal(logic.payoutFor({ ...stakes, 2: 100 }, { ...base, outcome: '2', top: { spot: '5', multiplier: 10, hit: true } }, picks), 300, 'the slot only boosts its own spot');
  assert.equal(logic.payoutFor({ ...stakes, coin: 10 }, { ...base, outcome: 'coin', coin: { red: 4, blue: 25, side: 'blue' } }, picks), 260);
  const grid = Array.from({ length: 108 }, (_, i) => (i === 3 ? 500 : 5));
  assert.equal(logic.payoutFor({ ...stakes, chests: 10 }, { ...base, outcome: 'chests', chests: { grid } }, picks), 5010);
  assert.equal(logic.payoutFor({ ...stakes, crazy: 10, 1: 50 }, { ...base, outcome: 'crazy', bigWheel: { spins: [], results: { blue: 10, gold: 20, purple: 2000 } } }, picks), 20010, 'no cap');
  assert.equal(logic.payoutFor({ ...stakes, 10: 100 }, { ...base, outcome: '1' }, picks), 0);
});

test('timing: numbers finish soon after the stop; bonuses add their own length; the picks come before the result', () => {
  const t = logic.TIMING;
  const number = logic.timeline(script('10'), 0, 10_000);
  assert.equal(number.bonusAt, null);
  assert.equal(number.stopAt, t.revealDelay + t.topSlot + t.spin);
  assert.equal(number.endsAt - number.resultAt, t.show);
  const pach = script('pachinko');
  assert.equal(logic.timeline(pach, 0, 10_000).resultAt, number.stopAt + t.bonusIntro + t.pachinkoIntro + pach.pachinko.drops.length * t.pachinkoDrop);
  const crazy = script('crazy');
  const marks = logic.timeline(crazy, 0, 10_000);
  assert.equal(marks.pickEndsAt, marks.bonusAt + 10_000);
  assert.equal(marks.resultAt, marks.pickEndsAt + crazy.bigWheel.spins.length * t.bigSpin);
});
