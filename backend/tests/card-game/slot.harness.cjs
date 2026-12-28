'use strict';
// Loads Ember Slot TypeScript sources into an isolated VM (same approach as harness.cjs): no build, no DB.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '../../src');
const allowed = new Set([
  'services/slot/rng.ts', 'services/slot/mathV1.ts', 'services/slot/mathV2.ts', 'services/slot/mathV3.ts', 'services/slot/mathV4.ts', 'services/slot/math.ts', 'services/slot/table.ts',
  'services/slot/stripsV1.ts', 'services/slot/engine.ts', 'services/slot/games.ts',
  'services/slot/mist/engine.ts', 'services/slot/mist/mathV1.ts', 'services/slot/mist/mathV2.ts', 'services/slot/mist/math.ts', 'services/slot/mist/stripsV1.ts',
  'services/slot/avia/engine.ts', 'services/slot/avia/mathV1.ts', 'services/slot/avia/math.ts',
  'services/slot.service.ts', 'utils/errors.ts',
]);

/** `overrides` map source keys (relative to src, .ts) to replacement modules; `globals` extend the VM sandbox. */
function slotLoader(overrides = {}, globals = {}) {
  const cache = new Map();
  return function load(relative) {
    if (Object.hasOwn(overrides, relative)) return overrides[relative];
    assert(allowed.has(relative), `Unsafe source ${relative}`);
    if (cache.has(relative)) return cache.get(relative).exports;
    const filename = path.resolve(root, relative), mod = { exports: {} };
    cache.set(relative, mod);
    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const safeRequire = name => {
      const key = name.startsWith('.') ? path.relative(root, path.resolve(path.dirname(filename), name)).replaceAll('\\', '/').replace(/\.js$/, '.ts') : name;
      if (Object.hasOwn(overrides, key)) return overrides[key];
      if (key === 'utils/logger.ts') return { logger: { info() {}, warn() {}, error() {}, debug() {} } };
      if (['node:crypto', 'mongoose'].includes(name)) return require(name);
      assert(allowed.has(key), `Unmocked unsafe import ${key}`);
      return load(key);
    };
    vm.runInNewContext(code, { module: mod, exports: mod.exports, require: safeRequire, Date, Buffer, structuredClone, console, setTimeout, clearTimeout, ...globals }, { filename });
    return mod.exports;
  };
}

/** Deterministic stream for tests: returns queued values (reduced modulo n), then cycles. */
function queuedStream(values) {
  let i = 0;
  let drawn = 0;
  return { int: n => { drawn++; const v = values[i++ % values.length]; return ((v % n) + n) % n; }, get drawn() { return drawn; } };
}

module.exports = { slotLoader, queuedStream };
