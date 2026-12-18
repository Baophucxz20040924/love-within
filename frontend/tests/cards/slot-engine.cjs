'use strict';
// The browser copy of the Ember Slot engine must produce byte-for-byte the same script as the server engine for the
// same seed, client seed, nonce and bet, including when it recomputes a spin with Web Crypto HMAC blocks.
// Usage: node --test frontend/tests/cards/slot-engine.cjs  (no browser, no API)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { webcrypto } = require('node:crypto');
const ts = require(path.resolve(__dirname, '../../node_modules/typescript'));

const frontendSrc = path.resolve(__dirname, '../../src');
const backendSrc = path.resolve(__dirname, '../../../backend/src');

function loadModule(filename, resolver, sandbox = {}) {
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(code, { module: mod, exports: mod.exports, require: resolver, console, TextEncoder, Uint8Array, crypto: webcrypto, ...sandbox }, { filename });
  return mod.exports;
}

const backendCache = new Map();
function backend(relative) {
  if (backendCache.has(relative)) return backendCache.get(relative);
  const filename = path.resolve(backendSrc, relative);
  const exports = loadModule(filename, name => {
    if (name === 'node:crypto') return require('node:crypto');
    const key = path.relative(backendSrc, path.resolve(path.dirname(filename), name)).replaceAll('\\', '/').replace(/\.js$/, '.ts');
    return backend(key);
  });
  backendCache.set(relative, exports);
  return exports;
}

const serverRng = backend('services/slot/rng.ts');
const serverEngine = backend('services/slot/engine.ts');
const serverMath = backend('services/slot/mathV1.ts');
const serverTables = backend('services/slot/math.ts');
const browserEngine = loadModule(path.resolve(frontendSrc, 'features/cards/slotEngine.ts'), () => ({}));
/** v1 golden vectors run on the v1 table; the current table (v2) gets the same cross-checks below. */
const V1 = serverMath.MATH_V1;
const CURRENT = serverTables.CURRENT_MATH;
const math = JSON.parse(JSON.stringify(serverTables.describeTable(V1)));
const currentMath = JSON.parse(JSON.stringify(serverTables.describeTable(CURRENT)));
const plain = value => JSON.parse(JSON.stringify(value));
const SEED = 'a'.repeat(64);

/** Browser-side stream fed by the server's HMAC blocks, to isolate the engine from the crypto. */
function browserStreamFromServerBlocks(nonce, blocks = 64) {
  const list = [];
  for (let cursor = 0; cursor < blocks; cursor++) list.push(new Uint8Array(serverRng.seedBlock(SEED, 'golden', nonce, cursor)));
  return browserEngine.blockStream(list);
}

test('the browser knows every published math hash', () => {
  for (const table of Object.values(serverTables.MATH_TABLES)) assert.equal(browserEngine.KNOWN_MATH_HASHES[table.version], table.hash, table.version);
  assert.equal(math.hash, serverMath.MATH_HASH);
  assert.equal(currentMath.version, 'ember-slot-v3');
  assert.equal(currentMath.maxWinMultiplier, 0);
});

test('engines agree on the current table over a thousand nonces and every bet level', () => {
  for (let nonce = 0; nonce < 1000; nonce++) {
    const bet = [10, 20, 50, 100, 200, 500, 1000, 2000][nonce % 8];
    const expected = serverEngine.spin(serverRng.seedStream(SEED, 'golden', nonce), bet, CURRENT);
    const actual = browserEngine.spin(currentMath, browserStreamFromServerBlocks(nonce), bet);
    assert.deepEqual(plain(actual), plain(expected), `v2 nonce ${nonce} bet ${bet}`);
  }
});

test('engines agree on every golden nonce, including cascades, Wilds and a free spin feature', () => {
  for (const nonce of [0, 1, 2, 3, 17, 403]) {
    const expected = serverEngine.spin(serverRng.seedStream(SEED, 'golden', nonce), 10, V1);
    const actual = browserEngine.spin(math, browserStreamFromServerBlocks(nonce), 10);
    assert.deepEqual(plain(actual), plain(expected), `nonce ${nonce}`);
  }
  const chain = browserEngine.spin(math, browserStreamFromServerBlocks(2), 10);
  assert.equal(chain.totalWin, 652);
  assert.deepEqual(plain(chain.base.steps.map(step => step.multiplier)), [1, 2, 4, 8, 16, 32]);
  const feature = browserEngine.spin(math, browserStreamFromServerBlocks(403), 10);
  assert.equal(feature.free.length, 10);
});

test('engines agree over a thousand consecutive nonces and other bets', async () => {
  for (let nonce = 0; nonce < 1000; nonce++) {
    const bet = [10, 20, 50, 100, 200][nonce % 5];
    const expected = serverEngine.spin(serverRng.seedStream(SEED, 'golden', nonce), bet, V1);
    const actual = browserEngine.spin(math, browserStreamFromServerBlocks(nonce), bet);
    assert.deepEqual(plain(actual), plain(expected), `nonce ${nonce} bet ${bet}`);
  }
});

test('replaySpin recomputes a spin with Web Crypto HMAC and matches the server, growing the block budget as needed', async () => {
  for (const nonce of [0, 2, 403]) {
    const expected = serverEngine.spin(serverRng.seedStream(SEED, 'golden', nonce), 10, V1);
    const actual = await browserEngine.replaySpin(math, SEED, 'golden', nonce, 10);
    assert.deepEqual(plain(actual), plain(expected), `v1 nonce ${nonce}`);
    const expectedV2 = serverEngine.spin(serverRng.seedStream(SEED, 'golden', nonce), 10, CURRENT);
    assert.deepEqual(plain(await browserEngine.replaySpin(currentMath, SEED, 'golden', nonce, 10)), plain(expectedV2), `v2 nonce ${nonce}`);
    assert.deepEqual(plain(actual), plain(expected), `nonce ${nonce}`);
    assert(browserEngine.sameScript(actual, plain(expected)));
  }
  const block = await browserEngine.hmacBlock(SEED, 'golden', 7, 3);
  assert.deepEqual(Array.from(block), Array.from(serverRng.seedBlock(SEED, 'golden', 7, 3)));
  assert.equal(await browserEngine.sha256Hex(SEED), serverRng.commitServerSeed(SEED));
});

test('a stream that runs dry reports it instead of producing a wrong script', () => {
  const tiny = browserEngine.blockStream([new Uint8Array(serverRng.seedBlock(SEED, 'golden', 403, 0))]);
  assert.throws(() => browserEngine.spin(math, tiny, 10), error => error.name === 'NeedMoreBlocks');
});
