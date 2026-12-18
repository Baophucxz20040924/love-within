'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load } = require('./load.cjs');

const { multipliersFromProbabilities, payoutFor, DEFAULT_PRICE_OPTIONS } = load('pricing');
const price = (probabilities, overrides = {}) => multipliersFromProbabilities(probabilities, { ...DEFAULT_PRICE_OPTIONS, ...overrides });

test('an even market pays 1.92 at the default 4% margin and 2.00 with no margin', () => {
  assert.deepEqual(price([0.5, 0.5]), [1.92, 1.92]);
  assert.deepEqual(price([0.5, 0.5], { margin: 0 }), [2, 2]);
});

test('matches the worked example in the plan: 0.675 / 0.325 gives 1.42 / 2.95', () => {
  assert.deepEqual(price([0.675, 0.325]), [1.42, 2.95]);
});

test('multipliers are floored to hundredths, never rounded up', () => {
  // 1 / (0.31 / 0.96) = 3.0967..., a round-to-nearest would give 3.10.
  assert.deepEqual(price([0.31, 0.69]), [3.09, 1.39]);
});

test('probabilities that do not add up are normalised, within a tolerance', () => {
  assert.deepEqual(price([0.52, 0.52], { margin: 0 }), [2, 2]);
  assert.equal(price([0.6, 0.6]), null, 'a book summing to 1.2 is not coherent');
  assert.equal(price([0.3, 0.3]), null, 'a book summing to 0.6 is not coherent');
});

test('a market is not offered when any outcome leaves the multiplier range', () => {
  assert.equal(price([0.97, 0.03]), null);
  assert.equal(price([0.94, 0.06]), null, 'the favourite falls under 1.05');
  assert.equal(price([0.05, 0.95]), null, 'the underdog is above 15');
  assert.notEqual(price([0.9, 0.1]), null);
});

test('rejects unusable probabilities', () => {
  for (const bad of [[0, 1], [1, 0], [NaN, 0.5], [-0.1, 1.1], [0.5]]) assert.equal(price(bad), null, JSON.stringify(bad));
});

test('a margin outside [0, 0.5) is a programming error', () => {
  // The module runs in its own vm context, so match the error by name rather than by class.
  assert.throws(() => price([0.5, 0.5], { margin: 0.6 }), { name: 'RangeError' });
  assert.throws(() => price([0.5, 0.5], { margin: -0.01 }), { name: 'RangeError' });
});

test('the margin always favours the house: expected return is below the stake', () => {
  for (const p of [0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9]) {
    const [a, b] = price([p, 1 - p]);
    assert.ok(p * a < 1 && (1 - p) * b < 1, `p=${p}`);
  }
});

test('payout matches the football ticket rule', () => {
  assert.equal(payoutFor(100, 1.59), 159);
  assert.equal(payoutFor(7, 1.33), 9);
  assert.equal(payoutFor(10, 1.05), 11);
  assert.equal(payoutFor(1, 1.42), 1);
});
