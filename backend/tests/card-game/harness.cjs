'use strict';
// Loads card-game TypeScript sources into an isolated VM (same approach as tests/scam-game): no build, no DB.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '../../src');
const allowed = new Set([
  'config/cardGame/cards.ts', 'config/cardGame/rules.ts', 'config/cardGame/economy.ts', 'config/cardGame/decks.ts', 'config/cardGame/packs.ts', 'config/cardGame/shrine.ts',
  'services/cardGame/engine/types.ts', 'services/cardGame/engine/rng.ts', 'services/cardGame/engine/engine.ts', 'services/cardGame/engine/ai.ts', 'services/cardGame/engine/view.ts',
  'services/cardGame/engine/formation.ts',
  'services/cardGame/economy.ts', 'services/cardGame/time.ts', 'services/cardGame.service.ts', 'routes/cardGame.routes.ts', 'utils/errors.ts',
  'services/cardGamePvp.service.ts',
  'services/emberDuelBalance.service.ts', 'repositories/emberDuelBalance.repository.ts', 'repositories/cardGamePvp.repository.ts',
  'repositories/emberDuelNotice.repository.ts', 'models/EmberDuelNotice.ts',
  'services/opsCardGame.service.ts', 'middleware/security.ts', 'utils/response.ts',
  'services/adminPackGift.service.ts', 'repositories/user.repository.ts', 'services/credential.service.ts',
]);
function loader(overrides = {}, globals = {}) {
  const cache = new Map();
  return function load(relative) {
    assert(allowed.has(relative), `Unsafe source ${relative}`);
    if (cache.has(relative)) return cache.get(relative).exports;
    const filename = path.resolve(root, relative), mod = { exports: {} }; cache.set(relative, mod);
    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const safeRequire = name => {
      const key = name.startsWith('.') ? path.relative(root, path.resolve(path.dirname(filename), name)).replaceAll('\\', '/').replace(/\.js$/, '.ts') : name;
      if (Object.hasOwn(overrides, key)) return overrides[key];
      if (key === 'utils/logger.ts') return { logger: { info() {}, warn() {}, error() {}, debug() {} } };
      if (['node:crypto', 'zod', 'mongoose', 'express'].includes(name)) return require(name);
      assert(allowed.has(key), `Unmocked unsafe import ${key}`); return load(key);
    };
    vm.runInNewContext(code, { module: mod, exports: mod.exports, require: safeRequire, Date, Buffer, structuredClone, console, setTimeout, clearTimeout, ...globals }, { filename });
    return mod.exports;
  };
}
/** Deterministic economy rng for tests: returns queued values, then cycles. */
function sequenceRng(values) {
  let i = 0;
  return { int: (n) => { const v = values[i++ % values.length]; return ((v % n) + n) % n; } };
}
module.exports = { loader, sequenceRng };
