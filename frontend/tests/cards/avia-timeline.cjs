'use strict';
// The Aviator Ember 2 flight path (aviaTimeline.ts): the plane glides down slowly when nothing happens, a rocket that
// hits throws it into a sharp dive, numbers and multipliers lift it, it cruises high and never leaves the band, and
// every object waits exactly where the plane passes. Real flights come from the server engine.
// Usage: node --test frontend/tests/cards/avia-timeline.cjs  (no browser, no API)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require(path.resolve(__dirname, '../../node_modules/typescript'));

const frontendSrc = path.resolve(__dirname, '../../src');
const backendSrc = path.resolve(__dirname, '../../../backend/src');
function loadModule(filename, resolver) {
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(code, { module: mod, exports: mod.exports, require: resolver, console, structuredClone, Float32Array }, { filename });
  return mod.exports;
}
const backendCache = new Map();
function backend(relative) {
  if (backendCache.has(relative)) return backendCache.get(relative);
  const filename = path.resolve(backendSrc, relative);
  const exports = loadModule(filename, name => {
    if (name === 'node:crypto') return require('node:crypto');
    return backend(path.relative(backendSrc, path.resolve(path.dirname(filename), name)).replaceAll('\\', '/').replace(/\.js$/, '.ts'));
  });
  backendCache.set(relative, exports);
  return exports;
}
const rng = backend('services/slot/rng.ts');
const engine = backend('services/slot/avia/engine.ts');
const { AVIA_V1 } = backend('services/slot/avia/mathV1.ts');
const tl = loadModule(path.resolve(frontendSrc, 'features/cards/aviaTimeline.ts'), () => ({}));
const MATH = { laserShots: 2, nitroEvents: 3, magnetEvents: 3 };

const ev = (kind, value = 0, effect = 'collect', m100 = 100) => ({ kind, value, effect, near: null, m100 });
/** A one-leg flight from a list of objects. */
function flightOf(events, end = 'island') {
  return { game: 'avia', bet: 20, mode: 'base', stake: 20, mathVersion: 'v', mathHash: 'h', legs: [{ events, end, m100: 100 }], landed: end !== 'sea', m100: 100, totalWin: 20, maxMultiplier: 1, capped: false, draws: 0 };
}
const objectTimes = timeline => timeline.objects.filter(o => !o.near).map(o => o.t);

test('takeoff climbs high: the cruise starts in the upper part of the band', () => {
  const timeline = tl.buildTimeline(flightOf([ev('rocket', 0, 'shot'), ev('rocket', 0, 'shot')]), MATH);
  assert.ok(Math.abs(tl.altitudeAt(timeline, 0.2) - tl.DECK_ALT) < 1e-6, 'parked on the deck');
  assert.ok(tl.altitudeAt(timeline, tl.TAKEOFF) >= 0.8, 'climbs to cruise');
});

test('with nothing to pick up, the plane glides down slowly and steadily', () => {
  const events = Array.from({ length: 8 }, () => ev('rocket', 0, 'shot'));
  const timeline = tl.buildTimeline(flightOf(events), MATH);
  const from = tl.TAKEOFF + 0.2, to = objectTimes(timeline).at(-1);
  let previous = tl.altitudeAt(timeline, from);
  for (let t = from + 0.1; t <= to; t += 0.1) {
    const alt = tl.altitudeAt(timeline, t);
    assert.ok(alt <= previous + 1e-9, `never climbs on its own (t=${t.toFixed(1)})`);
    const rate = (previous - alt) / 0.1;
    assert.ok(rate < tl.GLIDE * 1.3, `descends gently, ${rate.toFixed(3)}/s`);
    previous = alt;
  }
  const lost = tl.altitudeAt(timeline, from) - tl.altitudeAt(timeline, to);
  assert.ok(lost > (to - from) * tl.GLIDE * 0.6, `but it does lose height: ${lost.toFixed(3)}`);
});

test('a rocket that hits throws the plane into a sharp dive, then it glides again', () => {
  const events = [ev('rocket', 0, 'shot'), ev('rocket', 0, 'shot'), ev('rocket', 0, 'hit'), ev('rocket', 0, 'shot'), ev('rocket', 0, 'shot')];
  const timeline = tl.buildTimeline(flightOf(events), MATH);
  const hit = objectTimes(timeline)[2];
  assert.deepEqual(Array.from(timeline.hits), [hit]);
  const before = tl.altitudeAt(timeline, hit);
  const after = tl.altitudeAt(timeline, hit + 0.4);
  assert.ok(before - after > 0.1, `drops more than 0.1 in 0.4 s (${(before - after).toFixed(3)})`);
  let steepest = 0;
  for (let t = hit; t < hit + 0.4; t += 0.02) steepest = Math.max(steepest, -tl.climbAt(timeline, t));
  assert.ok(steepest > tl.GLIDE * 8, `the dive is far steeper than the glide (${steepest.toFixed(2)}/s)`);
  const later = tl.climbAt(timeline, hit + 1.6);
  assert.ok(later < 0 && -later < tl.GLIDE * 2, `back to a gentle glide (${later.toFixed(3)}/s)`);
});

test('numbers and multipliers lift the plane; bigger pickups lift more', () => {
  for (const [kind, value] of [['add', 1], ['add', 10], ['mul', 2], ['mul', 5]]) {
    const events = [ev('rocket', 0, 'hit'), ev('rocket', 0, 'hit'), ev(kind, value), ev('rocket', 0, 'shot')];
    const timeline = tl.buildTimeline(flightOf(events), MATH);
    const at = objectTimes(timeline)[2];
    assert.ok(tl.altitudeAt(timeline, at + 0.6) > tl.altitudeAt(timeline, at) + 0.02, `${kind} ${value} lifts`);
  }
  const lift = value => {
    const timeline = tl.buildTimeline(flightOf([ev('rocket', 0, 'hit'), ev('rocket', 0, 'hit'), ev('add', value), ev('rocket', 0, 'shot')]), MATH);
    const at = objectTimes(timeline)[2];
    return tl.altitudeAt(timeline, at + 0.7) - tl.altitudeAt(timeline, at);
  };
  assert.ok(lift(10) > lift(1));
});

test('real flights: inside the band, objects on the path, every leg ends on the runway, the water or the sea', () => {
  const stream = rng.simulationStream(42);
  let cruise = 0, samples = 0;
  for (let i = 0; i < 1500; i++) {
    const flight = engine.flyAvia(stream, 20, i % 5 === 0 ? 'buy' : 'base', AVIA_V1);
    const timeline = tl.buildTimeline(flight, MATH);
    const firstApproach = timeline.endings[0].approach;
    for (let t = tl.TAKEOFF; t < firstApproach; t += 0.05) {
      const alt = tl.altitudeAt(timeline, t);
      assert.ok(alt >= tl.FLOOR - 0.031 && alt <= tl.CEILING + 1e-6, `flight ${i}: altitude ${alt} at ${t}`);
      cruise += alt; samples++;
    }
    for (const object of timeline.objects) {
      if (object.near) continue;
      assert.ok(Math.abs(object.alt - tl.altitudeAt(timeline, object.t)) < 1e-6, 'path objects wait where the plane passes');
    }
    timeline.endings.forEach((ending, index) => {
      const lastObject = Math.max(...timeline.objects.filter(o => o.leg === ending.leg && !o.near).map(o => o.t));
      assert.ok(ending.approach > lastObject && ending.touch > ending.approach, 'approach after the last object');
      const touchAlt = tl.altitudeAt(timeline, ending.touch);
      const expected = ending.end === 'sea' ? -0.03 : ending.end === 'buoy' ? 0 : ending.end === 'water' ? 0.008 : tl.DECK_ALT;
      assert.ok(Math.abs(touchAlt - expected) < 0.02, `leg ${index} ${ending.end} touches at ${touchAlt}`);
    });
    assert.ok(timeline.duration > timeline.stopAt);
    const times = Array.from(timeline.cues, c => c.t);
    assert.ok(times.every((value, k) => k === 0 || value >= times[k - 1]), 'cues in order');
  }
  assert.ok(cruise / samples > 0.45, `flies high on average (${(cruise / samples).toFixed(3)})`);
});
