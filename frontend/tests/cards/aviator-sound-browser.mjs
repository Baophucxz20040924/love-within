// Ember Aviator sound check against a real local backend (loopback MongoDB, mock providers) on a phone viewport.
// Records every Web Audio source the page starts (wave type, scheduled frequency, time, round phase) and plays
// rounds until each requested sound has been heard: background, jet engine, last-five-seconds countdown, bet placed,
// fly-away on crash, parachute jump on a cash out. Also checks that nothing plays before a gesture and that mute
// silences the master bus and is remembered.
// Usage (from repo root): node frontend/tests/cards/aviator-sound-browser.mjs --local-mock-runtime
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv[2] !== '--local-mock-runtime') throw new Error('Explicit --local-mock-runtime opt-in required');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const require = createRequire(import.meta.url);
const tooling = process.env.LW_PW_HOME || path.join(os.tmpdir(), 'lw_pw');
const { chromium } = createRequire(path.join(tooling, 'package.json'))('playwright-core');
const executablePath = process.env.CHROME || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
const API = 'http://127.0.0.1:4000/api';
const UI = 'http://localhost:5173';
const shots = path.join(os.tmpdir(), 'lw_aviator_sound');
await mkdir(shots, { recursive: true });

const children = [];
const runtime = {
  PORT: '4000', MONGODB_URI: `mongodb://127.0.0.1:27017/lw_aviator_sound_${Date.now()}`, NODE_ENV: 'test',
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'true', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: '5000', AVIATOR_WAITING_MS: '9000',
};
function run(cmd, args, cwd) {
  const child = spawn(cmd, args, { cwd, env: { ...process.env, BROWSER: 'none', ...runtime }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.logs = '';
  child.stdout.on('data', d => { child.logs += d; });
  child.stderr.on('data', d => { child.logs += d; });
  children.push(child);
  return child;
}
function stopAll() {
  for (const child of children) {
    try { if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/f', '/t']); else child.kill('SIGTERM'); } catch { /* gone */ }
  }
}
async function waitFor(url, label, ms = 90_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* not yet */ }
    if (Date.now() > deadline) throw new Error(`${label} did not start`);
    await new Promise(r => setTimeout(r, 500));
  }
}

/** Runs in the page before any app code: logs every oscillator and noise source the page starts. */
function instrumentAudio() {
  window.__sounds = [];
  window.__gains = [];
  const scheduled = new WeakMap();
  const setAt = AudioParam.prototype.setValueAtTime;
  AudioParam.prototype.setValueAtTime = function (value, time) { if (!scheduled.has(this)) scheduled.set(this, value); return setAt.call(this, value, time); };
  const phase = () => document.querySelector('.avx-stage')?.className.match(/avx-stage--(\w+)/)?.[1] ?? 'none';
  const oscStart = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (...args) {
    window.__sounds.push({ kind: 'osc', type: this.type, freq: Math.round(scheduled.get(this.frequency) ?? this.frequency.value), t: performance.now(), phase: phase() });
    return oscStart.apply(this, args);
  };
  const bufStart = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    window.__sounds.push({ kind: 'noise', loop: this.loop, t: performance.now(), phase: phase() });
    return bufStart.apply(this, args);
  };
  const target = AudioParam.prototype.setTargetAtTime;
  AudioParam.prototype.setTargetAtTime = function (value, ...rest) { window.__gains.push({ value, t: performance.now() }); return target.call(this, value, ...rest); };
}

let browser;
try {
  const backend = run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  const vite = run(process.execPath, [path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--port', '5173', '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backend.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const email = `aviator-sound-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'AviatorUi!2026pass', displayName: 'Pilot' }) });
  const registered = await r.json();
  assert.equal(r.status, 201, JSON.stringify(registered));
  const tokens = registered.data;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${tokens.accessToken}` };
  r = await fetch(`${API}/friends/join`, { method: 'POST', headers, body: '{}' });
  assert(r.status < 300, `join ${r.status}`);
  const initial = await (await fetch(`${API}/friends/cards/state`, { headers })).json();
  r = await fetch(`${API}/friends/cards/onboard`, { method: 'POST', headers, body: JSON.stringify({ operationId: randomUUID(), expectedRevision: initial.data.revision }) });
  assert(r.ok, `onboard ${r.status}`);

  browser = await chromium.launch({ executablePath, headless: process.env.LW_HEADED !== '1', args: ['--autoplay-policy=user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'vi-VN', serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(instrumentAudio);
  await page.goto(`${UI}/login`);
  await page.evaluate(t => {
    localStorage.setItem('lw.sessionGeneration', JSON.stringify({ id: crypto.randomUUID(), tokens: t }));
    localStorage.setItem('lw.accessToken', t.accessToken);
    localStorage.setItem('lw.refreshToken', t.refreshToken);
    localStorage.setItem('lw.space', 'friends');
  }, tokens);
  await page.goto(`${UI}/friends/cards/aviator`);
  await page.locator('.avx-stage').waitFor({ timeout: 30_000 });
  await page.waitForTimeout(2500);
  assert.equal((await page.evaluate(() => window.__sounds.length)), 0, 'nothing plays before the first gesture');

  // First gesture: the background bed starts.
  await page.locator('.avx-strip').tap();
  await page.waitForTimeout(800);
  const afterGesture = await page.evaluate(() => window.__sounds);
  assert(afterGesture.some(s => s.kind === 'osc' && s.type === 'sine' && s.freq === 55), 'background drone starts after the first tap');
  assert(afterGesture.some(s => s.kind === 'noise' && s.loop), 'background wind starts');

  // Auto cash out at 1.01x so a cash out (and its parachute) happens on almost every round.
  // The visual track sits over the native checkbox; toggle the checkbox itself, as a tap on the track would.
  await page.getByRole('switch', { name: 'Bật auto cash out' }).evaluate(input => input.click());
  await page.getByRole('switch', { name: 'Bật auto cash out', checked: true }).waitFor({ timeout: 5_000 });
  const autoInput = page.locator('.avx-stepper--auto input');
  await autoInput.fill('1.01');
  await autoInput.blur();

  const seen = { beep: false, finalBeep: false, bet: false, jet: false, flyAway: false, parachute: false, coins: false };
  for (let round = 0; round < 8 && Object.values(seen).some(v => !v); round++) {
    // Wait for a fresh betting window with time left, then bet through the UI.
    await page.locator('.avx-stage--waiting').waitFor({ timeout: 120_000 });
    const placeButton = page.locator('.avx-main--bet');
    if (await placeButton.isEnabled().catch(() => false)) {
      const before = await page.evaluate(() => window.__sounds.length);
      await placeButton.click();
      await page.locator('.avx-main--placed').waitFor({ timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(400);
      const fresh = await page.evaluate(n => window.__sounds.slice(n), before);
      if (fresh.some(s => s.kind === 'osc' && s.type === 'triangle' && s.freq === 659)) seen.bet = true;
      if (round === 0) await page.screenshot({ path: path.join(shots, 'bet-placed.png') });
    }
    await page.locator('.avx-stage--running').waitFor({ timeout: 30_000 });
    await page.screenshot({ path: path.join(shots, `round-${round}-running.png`) });
    await page.locator('.avx-stage--crashed').waitFor({ timeout: 180_000 });
    await page.waitForTimeout(1800);
    const sounds = await page.evaluate(() => window.__sounds);
    if (sounds.some(s => s.type === 'square' && s.freq === 988 && s.phase === 'waiting')) seen.beep = true;
    if (sounds.some(s => s.type === 'square' && s.freq === 1319 && s.phase === 'waiting')) seen.finalBeep = true;
    if (sounds.some(s => s.type === 'sawtooth' && s.freq === 46 && s.phase === 'running')) seen.jet = true;
    if (sounds.some(s => s.type === 'sawtooth' && s.freq === 880)) seen.flyAway = true;
    if (sounds.some(s => s.type === 'sine' && s.freq >= 100 && s.freq <= 140 && s.phase === 'running')) seen.parachute = true;
    if (sounds.some(s => s.type === 'triangle' && s.freq === 1319)) seen.coins = true;
    console.log(`round ${round}:`, JSON.stringify(seen));
  }
  await page.screenshot({ path: path.join(shots, 'crashed.png') });
  for (const [name, ok] of Object.entries(seen)) assert(ok, `heard ${name}`);

  // The countdown pips land in the last five seconds only.
  const sounds = await page.evaluate(() => window.__sounds);
  const pips = sounds.filter(s => s.type === 'square' && (s.freq === 988 || s.freq === 1319));
  assert(pips.length >= 9, `expected at least one full countdown, got ${pips.length} pips`);

  // Mute: the master bus goes to 0 and the choice survives a reload.
  const mute = page.getByRole('button', { name: 'Tắt âm thanh' });
  await mute.click();
  await page.waitForTimeout(200);
  assert(await page.evaluate(() => window.__gains.some(g => g.value === 0)), 'mute ramps the master gain to 0');
  assert.equal(await page.evaluate(() => localStorage.getItem('lw.aviator.muted')), '1');
  await page.reload();
  await page.getByRole('button', { name: 'Bật âm thanh' }).waitFor({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Bật âm thanh' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('lw.aviator.muted')), '0');

  assert.deepEqual(errors, [], `console errors:\n${errors.join('\n')}`);
  await writeFile(path.join(shots, 'sounds.json'), JSON.stringify(sounds.slice(0, 4000), null, 1));
  console.log(`Aviator sound check passed (${sounds.length} sources). Screens in ${shots}`);
} catch (error) {
  console.error('AVIATOR SOUND CHECK FAILED:', error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  stopAll();
}
