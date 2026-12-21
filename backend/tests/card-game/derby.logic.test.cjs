'use strict';

// Derby Lửa card logic (plan/EMBER_DERBY.md): the deal, the winner and what a slip pays back.
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { test } = require('node:test');

function load() {
  const filename = path.resolve(__dirname, '../../src/services/derby/logic.ts');
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require, console }, { filename });
  return mod.exports;
}

const logic = load();

test('a deal is fixed by the seed and the round id, and anyone can recompute it', () => {
  const seed = 'f'.repeat(64);
  const first = logic.dealRound(seed, 'round-a');
  assert.deepEqual(logic.dealRound(seed, 'round-a'), first);
  assert.notDeepEqual([0, 1, 2, 3, 4, 5].map(n => logic.dealRound(seed, `round-${n}`).home), [0, 1, 2, 3, 4, 5].map(() => first.home), 'rounds differ');
  // The published recipe: HMAC-SHA256(seed, "roundId:side:attempt"), first 32 bits, values past the last whole 13 drawn again.
  const limit = Math.floor(2 ** 32 / 13) * 13;
  const recompute = (side) => {
    for (let attempt = 0; ; attempt++) {
      const value = createHmac('sha256', seed).update(`round-a:${side}:${attempt}`).digest().readUInt32BE(0);
      if (value < limit) return value % 13;
    }
  };
  assert.equal(first.home, recompute('home'));
  assert.equal(first.away, recompute('away'));
  assert.equal(first.winner, logic.winnerOf(first.home, first.away));
});

test('every rank comes up about as often, and draws about one round in thirteen', () => {
  const counts = new Array(13).fill(0);
  let draws = 0;
  const rounds = 26_000;
  for (let i = 0; i < rounds; i++) {
    const deal = logic.dealRound('seed-' + (i % 7), `r${i}`);
    counts[deal.home] += 1;
    counts[deal.away] += 1;
    if (deal.winner === 'draw') draws += 1;
  }
  const expected = (rounds * 2) / 13;
  for (const count of counts) assert.ok(Math.abs(count - expected) < expected * 0.06, `rank count ${count} far from ${expected}`);
  assert.ok(Math.abs(draws / rounds - 1 / 13) < 0.006, `draw rate ${draws / rounds}`);
});

test('the higher card wins; equal cards are a draw', () => {
  assert.equal(logic.winnerOf(12, 0), 'home');
  assert.equal(logic.winnerOf(3, 9), 'away');
  assert.equal(logic.winnerOf(5, 5), 'draw');
  assert.deepEqual([...logic.RANK_LABELS], ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']);
});

test('payouts: winning side 1:1, Hòa 11:1, and half back on Nhà/Khách when it is a Hòa', () => {
  const stakes = { home: 100, draw: 10, away: 0 };
  assert.equal(logic.payoutFor(stakes, 'home'), 200);
  assert.equal(logic.payoutFor(stakes, 'away'), 0);
  assert.equal(logic.payoutFor(stakes, 'draw'), 10 * 12 + 50);
  assert.equal(logic.payoutFor({ home: 0, draw: 0, away: 55 }, 'draw'), 27, 'half rounded down');
  assert.equal(logic.payoutFor({ home: 0, draw: 50, away: 0 }, 'home'), 0);
  assert.equal(logic.stakeTotal(stakes), 110);
});
