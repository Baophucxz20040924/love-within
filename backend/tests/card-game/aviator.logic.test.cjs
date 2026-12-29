'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { test } = require('node:test');

function load() {
  const filename = path.resolve(__dirname, '../../src/services/aviator/logic.ts');
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(source, {
    module: mod,
    exports: mod.exports,
    require,
    console,
  }, { filename });
  return mod.exports;
}

test('Aviator crash point is deterministic and committed before reveal', () => {
  const logic = load();
  const seed = 'a'.repeat(64);
  assert.equal(logic.commitServerSeed(seed), logic.commitServerSeed(seed));
  assert.notEqual(logic.commitServerSeed(seed), logic.commitServerSeed('b'.repeat(64)));
  const first = logic.deriveCrashCents(seed, 'round-a', 0, 100, 1_000_000);
  const repeat = logic.deriveCrashCents(seed, 'round-a', 0, 100, 1_000_000);
  const otherRound = logic.deriveCrashCents(seed, 'round-b', 0, 100, 1_000_000);
  assert.equal(first, repeat);
  assert.notEqual(first, otherRound);
  assert(first >= 100 && first <= 1_000_000);
  const lowRoll = logic.deriveCrashCents('0'.repeat(64), 'round-low', 0, 100, 1_000_000);
  assert(lowRoll >= 100 && lowRoll < 1_000, `low roll should stay in a normal range, got ${lowRoll}`);
});

test('Aviator multiplier grows from 1.00x and never crosses the crash point', () => {
  const logic = load();
  const start = new Date('2026-12-14T00:00:00Z');
  assert.equal(logic.multiplierAt(start, start, 250), 100);
  assert(logic.multiplierAt(new Date(start.getTime() + 1000), start, 250) >= 100);
  assert.equal(logic.multiplierAt(new Date(start.getTime() + 60_000), start, 250), 250);
});

test('Aviator payout uses integer Ember rounding and has no cap', () => {
  const logic = load();
  assert.equal(logic.payoutFor(100, 159), 159);
  assert.equal(logic.payoutFor(3, 167), 5);
  assert.equal(logic.payoutFor(100, 20_000), 20_000);
  assert.equal(logic.payoutFor(46_487_467_575, 100_000), 46_487_467_575_000, 'billions at 1 000x are paid in full');
});
