'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '../../src/services/esport');
const cache = new Map();

/** Load a TypeScript module from services/esport without building, resolving its relative imports the same way. */
function load(name) {
  if (cache.has(name)) return cache.get(name).exports;
  const source = ts.transpileModule(fs.readFileSync(path.join(root, `${name}.ts`), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const mod = { exports: {} };
  cache.set(name, mod);
  vm.runInNewContext(source, {
    module: mod,
    exports: mod.exports,
    require(request) {
      const match = /^\.\/(\w+)\.js$/.exec(request);
      if (!match) throw new Error(`Unexpected import ${request}`);
      return load(match[1]);
    },
    URL,
    AbortSignal,
    Date,
    console,
  });
  return mod.exports;
}

module.exports = { load };
