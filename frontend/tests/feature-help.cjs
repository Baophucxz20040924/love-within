'use strict';
// Exercise the actual help wrapper without transport, DOM renderer or credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ts = require('typescript');
const file = path.resolve(__dirname, '../src/components/FeatureHelp.tsx');
const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
let route = 'one', session = 'A', lock = 0, access = 0, locked = false, masked = false, cursor = 0;
const cells = [], effects = [], cleanups = [], subscriptions = new Set(), events = new Map();
let observer;
const react = {
  useState(initial) { const i = cursor++; if (!(i in cells)) cells[i] = initial; return [cells[i], next => { cells[i] = next; }]; },
  useEffect(fn, deps) { const i = cursor++; if (!cells[i] || deps.some((d, j) => d !== cells[i][j])) { cells[i] = deps; effects.push(() => { cleanups[i]?.(); cleanups[i] = fn(); }); } },
};
const subscribe = fn => { subscriptions.add(fn); return () => subscriptions.delete(fn); };
const jsx = (type, props) => ({ type, props });
const doc = { visibilityState: 'visible', documentElement: { hasAttribute: () => masked }, addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name) };
const mocks = { react, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-router-dom': { useLocation: () => ({ key: route }) }, './BottomSheet': { BottomSheet: 'Sheet' },
  '../features/appLock/store': { appLockEpoch: () => lock, isAppLocked: () => locked, subscribeAppLock: subscribe },
  '../features/realtime/verification': { subscribeVerification: subscribe }, '../lib/apiClient': { currentAccessEpoch: () => access },
  '../lib/tokenStore': { tokenStore: { generation: () => session, isCurrent: s => s === session } } };
const mod = { exports: {} };
vm.runInNewContext(source, { module: mod, exports: mod.exports, document: doc, window: { addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name) },
  MutationObserver: class { constructor(fn) { observer = fn; } observe() {} disconnect() { observer = null; } }, require(name) { assert(name in mocks, name); return mocks[name]; } });
function render() { cursor = 0; const tree = mod.exports.FeatureHelp({ title: 'Trợ giúp thử', children: 'Static help' }); while (effects.length) effects.shift()(); return tree.props.children; }
function open() { render()[0].props.onClick(); assert.equal(render()[1].props.open, true); }
function notify() { for (const fn of subscriptions) fn(); }
render(); open(); render()[1].props.onClose(); assert.equal(render()[1].props.open, false);
for (const change of [() => { route = 'two'; }, () => { session = 'B'; }, () => { lock++; locked = true; }, () => { access++; }, () => { masked = true; }]) {
  locked = false; masked = false; open(); change(); notify(); assert.equal(render()[1].props.open, false);
}
masked = false; locked = false; open(); doc.visibilityState = 'hidden'; events.get('visibilitychange')(); assert.equal(render()[1].props.open, false);
doc.visibilityState = 'visible'; masked = true; render()[0].props.onClick(); assert.equal(render()[1].props.open, false);
masked = false; open(); masked = true; observer(); assert.equal(render()[1].props.open, false);
for (const cleanup of cleanups) cleanup?.();
assert.equal(subscriptions.size, 0); assert.equal(events.size, 0);
console.log('PASS help open/close, route/session/access/lock/mask/visibility fences and listener cleanup');
