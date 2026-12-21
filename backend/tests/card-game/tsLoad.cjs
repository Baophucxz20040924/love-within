'use strict';

// Loads a backend TypeScript module for a logic test without a build: transpiles it to CommonJS and runs it in a
// fresh context. Relative imports ("./x.js", "../shared/y.js") load the matching .ts file the same way; anything
// else (node:crypto…) goes to Node's require.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadTs(filename, cache = new Map()) {
  const resolved = path.resolve(filename);
  if (cache.has(resolved)) return cache.get(resolved).exports;
  const source = ts.transpileModule(fs.readFileSync(resolved, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const mod = { exports: {} };
  cache.set(resolved, mod);
  const localRequire = specifier => {
    if (!specifier.startsWith('.')) return require(specifier);
    return loadTs(path.resolve(path.dirname(resolved), specifier.replace(/\.js$/, '.ts')), cache);
  };
  // Same realm as the test, so arrays and objects from the module compare with assert.deepStrictEqual.
  const run = vm.runInThisContext(`(function (module, exports, require) {${source}\n})`, { filename: resolved });
  run(mod, mod.exports, localRequire);
  return mod.exports;
}

module.exports = { loadTs };
