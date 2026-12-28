'use strict';
// The browser copy of the Aviator Ember 2 engine must produce the same flight as the server engine for the same seed,
// client seed, nonce, bet and mode, including when it recomputes a flight with Web Crypto HMAC blocks.
// Usage: node --test frontend/tests/cards/avia-engine.cjs  (no browser, no API)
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
  vm.runInNewContext(code, { module: mod, exports: mod.exports, require: resolver, console, TextEncoder, Uint8Array, crypto: webcrypto, structuredClone, ...sandbox }, { filename });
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
const serverEngine = backend('services/slot/avia/engine.ts');
const serverMath = backend('services/slot/avia/mathV1.ts');
const browserSlot = loadModule(path.resolve(frontendSrc, 'features/cards/slotEngine.ts'), () => ({}));
const browserEngine = loadModule(path.resolve(frontendSrc, 'features/cards/aviaEngine.ts'), () => browserSlot);
const V1 = serverMath.AVIA_V1;
const math = JSON.parse(JSON.stringify(serverMath.describeAvia(V1)));
const plain = value => JSON.parse(JSON.stringify(value));
const SEED = 'a'.repeat(64);

function browserStreamFromServerBlocks(nonce, blocks = 64) {
  const list = [];
  for (let cursor = 0; cursor < blocks; cursor++) list.push(new Uint8Array(serverRng.seedBlock(SEED, 'golden', nonce, cursor)));
  return browserSlot.blockStream(list);
}

test('the browser knows the published Aviator Ember 2 math hash', () => {
  assert.equal(browserEngine.KNOWN_AVIA_HASHES[V1.version], V1.hash);
  assert.equal(math.hash, V1.hash);
  assert.equal(math.maxWinMultiplier, 0, 'no win cap');
  assert.deepEqual(plain(browserEngine.AVIA_KINDS), plain(serverMath.AVIA_KINDS));
});

test('golden vectors: 400 flights per mode match the server engine object for object', () => {
  for (const mode of ['base', 'buy']) {
    for (let nonce = 0; nonce < 400; nonce++) {
      const bet = [10, 20, 50, 100][nonce % 4];
      const server = plain(serverEngine.flyAvia(serverRng.seedStream(SEED, 'golden', nonce), bet, mode, V1));
      const browser = plain(browserEngine.flyAvia(math, browserStreamFromServerBlocks(nonce), bet, mode));
      assert.deepEqual(browser, server, `${mode} nonce ${nonce}`);
      assert.ok(browserEngine.sameAviaScript(browser, server));
    }
  }
});

test('replayAvia recomputes a flight from Web Crypto HMAC blocks', async () => {
  for (const [nonce, mode] of [[3, 'base'], [11, 'buy'], [42, 'base']]) {
    const server = plain(serverEngine.flyAvia(serverRng.seedStream(SEED, 'golden', nonce), 20, mode, V1));
    const replayed = plain(await browserEngine.replayAvia(math, SEED, 'golden', nonce, 20, mode));
    assert.deepEqual(replayed, server);
  }
});

test('stake and labels', () => {
  assert.equal(browserEngine.stakeFor(math, 20, 'base'), 20);
  assert.equal(browserEngine.stakeFor(math, 20, 'buy'), 1000);
  assert.equal(browserEngine.multiplierLabel(325), '×3,25');
  assert.equal(browserEngine.multiplierLabel(100), '×1');
});
