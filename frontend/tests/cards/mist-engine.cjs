'use strict';
// The browser copy of the Sương Đen engine must produce the same script as the server engine for the same seed,
// client seed, nonce, bet and mode, including when it recomputes a spin with Web Crypto HMAC blocks.
// Usage: node --test frontend/tests/cards/mist-engine.cjs  (no browser, no API)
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
const serverEngine = backend('services/slot/mist/engine.ts');
const serverMath = backend('services/slot/mist/mathV1.ts');
const browserSlot = loadModule(path.resolve(frontendSrc, 'features/cards/slotEngine.ts'), () => ({}));
const browserEngine = loadModule(path.resolve(frontendSrc, 'features/cards/mistEngine.ts'), () => browserSlot);
const V1 = serverMath.MIST_V1;
const V2 = backend('services/slot/mist/mathV2.ts').MIST_V2;
const math = JSON.parse(JSON.stringify(serverMath.describeMist(V1)));
const currentMath = JSON.parse(JSON.stringify(serverMath.describeMist(V2)));
const plain = value => JSON.parse(JSON.stringify(value));
const SEED = 'a'.repeat(64);
const BET = 20;

function browserStreamFromServerBlocks(nonce, blocks = 128) {
  const list = [];
  for (let cursor = 0; cursor < blocks; cursor++) list.push(new Uint8Array(serverRng.seedBlock(SEED, 'golden', nonce, cursor)));
  return browserSlot.blockStream(list);
}

test('the browser knows the published Sương Đen math hash', () => {
  assert.equal(browserEngine.KNOWN_MIST_HASHES[V1.version], V1.hash);
  assert.equal(browserEngine.KNOWN_MIST_HASHES[V2.version], V2.hash);
  assert.equal(math.hash, V1.hash);
  assert.equal(currentMath.maxWinMultiplier, 0, 'the current table has no cap');
  assert.equal(math.strips.ante.length, 6);
});

test('golden vectors match the server on every mode', () => {
  const vectors = [['base', 2, 28], ['base', 4, 150], ['ante', 0, 78], ['ante', 4, 23], ['buy', 0, 2100], ['buy', 3, 670], ['buy', 5, 5748]];
  for (const [mode, nonce, win] of vectors) {
    const result = browserEngine.spinMist(math, browserStreamFromServerBlocks(nonce), BET, mode);
    assert.equal(result.totalWin, win, `${mode} ${nonce}`);
    assert.equal(result.mathHash, V1.hash);
  }
});

test('1 000 nonces per mode and table (v1 capped, v2 current, uncapped): identical scripts to the server engine', () => {
  for (const [table, described] of [[V1, math], [V2, currentMath]]) for (const mode of ['base', 'ante', 'buy']) {
    for (let nonce = 0; nonce < 1000; nonce++) {
      const server = serverEngine.spinMist(serverRng.seedStream(SEED, 'golden', nonce), BET, mode, table);
      const browser = browserEngine.spinMist(described, browserStreamFromServerBlocks(nonce, 400), BET, mode);
      assert.deepEqual(plain(browser), plain(server), `${mode} nonce ${nonce}`);
      assert.equal(browser.stake, mode === 'buy' ? 2000 : mode === 'ante' ? 25 : 20);
    }
  }
});

test('replayMist recomputes a spin from the seed with Web Crypto, growing the block list as needed', async () => {
  for (const [mode, nonce] of [['base', 4], ['ante', 0], ['buy', 5], ['buy', 3]]) {
    const server = serverEngine.spinMist(serverRng.seedStream(SEED, 'golden', nonce), BET, mode, V1);
    const replayed = await browserEngine.replayMist(math, SEED, 'golden', nonce, BET, mode);
    assert(browserEngine.sameMistScript(plain(replayed), plain(server)), `${mode} ${nonce}`);
    assert.equal(replayed.totalWin, server.totalWin);
  }
  const other = await browserEngine.replayMist(math, SEED, 'golden', 5, BET, 'base');
  const bought = await browserEngine.replayMist(math, SEED, 'golden', 5, BET, 'buy');
  assert(!browserEngine.sameMistScript(plain(other), plain(bought)), 'mode changes the script');
});
