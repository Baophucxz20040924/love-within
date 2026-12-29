'use strict';
// The default bet settings of every Ember game (config/env.ts): the 500 000 chip is on each table, no table or crash
// game carries a maximum any more, and the slot levels go on above the configured list.
const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { loadTs } = require('./tsLoad.cjs');

// The defaults themselves, whatever this machine has set: no .env file, no variable of the games.
const dotenv = require.resolve('dotenv');
require.cache[dotenv] = { id: dotenv, filename: dotenv, loaded: true, exports: { default: { config: () => ({ parsed: {} }) } } };

function loadEnv(settings = {}) {
  const saved = { ...process.env };
  for (const name of Object.keys(process.env)) if (/_(CHIPS|BET_LEVELS|MIN_BET)$/.test(name)) delete process.env[name];
  Object.assign(process.env, { MONGODB_URI: 'mongodb://127.0.0.1:1/never_opened', JWT_SECRET: 'x'.repeat(40), JWT_REFRESH_SECRET: 'y'.repeat(40), NODE_ENV: 'test' }, settings);
  try {
    return loadTs(path.resolve(__dirname, '../../src/config/env.ts')).env;
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
    Object.assign(process.env, saved);
  }
}

const TABLES = ['derby', 'crazy', 'blackjack', 'sicbo', 'stock', 'funky', 'icefish', 'tycoon', 'baccarat'];

test('every table offers the 500 000 chip, after the smaller ones', () => {
  const env = loadEnv();
  for (const table of TABLES) assert.deepEqual([...env[table].chips], [10, 50, 100, 500, 1000, 5000, 25_000, 100_000, 500_000], table);
});

test('no table and no crash game has a maximum bet, round stake or payout', () => {
  const env = loadEnv();
  for (const game of [...TABLES, 'aviator']) {
    assert.deepEqual(Object.keys(env[game]).filter(key => /^max(Bet|Round|Payout|Stake|Slip)/.test(key)), [], game);
  }
});

test('slot levels go on 1-2-5 above the configured ones, in steps each game can pay in whole Ember', () => {
  const { slot } = loadEnv();
  for (const [name, levels, first, step] of [
    ['forge', slot.betLevels, [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000], 10],
    ['mist', slot.mist.betLevels, [20, 40, 100, 200, 500, 1000, 2000, 5000, 10_000], 20],
    ['avia', slot.avia.betLevels, [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000], 10],
  ]) {
    assert.deepEqual(levels.slice(0, first.length), first, name);
    assert(levels.includes(500_000), name);
    assert.equal(levels.at(-1), 5_000_000_000_000_000, name);
    assert(levels.every((level, i) => Number.isSafeInteger(level) && level % step === 0 && (i === 0 || level > levels[i - 1])), name);
  }
});

test('a level list set by the operator keeps its own levels and goes on above them', () => {
  const { slot } = loadEnv({ SLOT_BET_LEVELS: '30,70' });
  assert.deepEqual(slot.betLevels.slice(0, 5), [30, 70, 100, 200, 500]);
});
