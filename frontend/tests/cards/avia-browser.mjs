// Aviator Ember 2 browser check against a real local backend (loopback MongoDB, mock providers) on a phone and a
// laptop viewport. Spawns its own backend (4710) and Vite (5883) so it runs next to a dev server, registers a
// throwaway account with a test Ember balance, then: Casino lobby tile, real flights, a speed change mid-flight,
// Safe Landing (50x), fixture flights (sea with a high counter, Life Buoy bounce, Magnet rescue, Laser and Nitro,
// a big win, a water landing) with video, fairness recomputation, history replay, auto play, resume after reload,
// and a console error check.
// Usage (from repo root): node frontend/tests/cards/avia-browser.mjs --local-mock-runtime
// Screenshots and videos land in %TEMP%\lw_avia_screens.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

if (process.argv[2] !== '--local-mock-runtime') throw new Error('Explicit --local-mock-runtime opt-in required');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const require = createRequire(import.meta.url);
const tooling = process.env.LW_PW_HOME || path.join(os.tmpdir(), 'lw_pw');
const { chromium } = createRequire(path.join(tooling, 'package.json'))('playwright-core');
const executablePath = process.env.CHROME || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
const API_PORT = process.env.LW_AV_API_PORT || '4710';
const UI_PORT = process.env.LW_AV_UI_PORT || '5883';
const API = `http://127.0.0.1:${API_PORT}/api`;
const UI = `http://localhost:${UI_PORT}`;
const shots = path.join(os.tmpdir(), 'lw_avia_screens');
await mkdir(shots, { recursive: true });

// ---- server engine in-process, to build fixture flights ---------------------------------------------------------
const ts = require(path.join(root, 'frontend', 'node_modules', 'typescript'));
const backendSrc = path.join(root, 'backend', 'src');
const cache = new Map();
async function backend(relative) {
  if (cache.has(relative)) return cache.get(relative);
  const filename = path.join(backendSrc, relative);
  const code = ts.transpileModule(await readFile(filename, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = { exports: {} };
  const pending = [];
  const resolver = name => {
    if (name === 'node:crypto') return require('node:crypto');
    const key = path.relative(backendSrc, path.resolve(path.dirname(filename), name)).replaceAll('\\', '/').replace(/\.js$/, '.ts');
    if (!cache.has(key)) throw new Error(`load ${key} first`);
    return cache.get(key);
  };
  for (const dep of code.matchAll(/require\("(\.[^"]+)"\)/g)) {
    const key = path.relative(backendSrc, path.resolve(path.dirname(filename), dep[1])).replaceAll('\\', '/').replace(/\.js$/, '.ts');
    pending.push(backend(key));
  }
  await Promise.all(pending);
  vm.runInNewContext(code, { module: mod, exports: mod.exports, require: resolver, console, structuredClone }, { filename });
  cache.set(relative, mod.exports);
  return mod.exports;
}
const rng = await backend('services/slot/rng.ts');
const engine = await backend('services/slot/avia/engine.ts');
const { AVIA_V1 } = await backend('services/slot/avia/mathV1.ts');
const BET = 20;
function findFlight(predicate, mode = 'base', limit = 3_000_000) {
  const stream = rng.simulationStream(mode === 'buy' ? 0xa51a : 0xa71a);
  for (let i = 0; i < limit; i++) {
    const flight = engine.flyAvia(stream, BET, mode, AVIA_V1);
    if (predicate(flight)) return JSON.parse(JSON.stringify(flight));
  }
  throw new Error(`no fixture found for ${mode}`);
}
const events = f => f.legs.flatMap(l => l.events);
const fixtures = {
  sea: findFlight(f => !f.landed && f.m100 >= 1500 && f.legs.length === 1 && events(f).length <= 8),
  buoy: findFlight(f => f.landed && f.legs.length === 2 && f.legs[0].end === 'buoy' && f.legs[1].end === 'island'),
  magnet: findFlight(f => f.legs.at(-1).end === 'magnet' && events(f).some(e => e.near?.pulled) && events(f).length <= 9),
  shields: findFlight(f => f.landed && events(f).some(e => e.effect === 'shot') && events(f).some(e => e.effect === 'shield')),
  big: findFlight(f => f.landed && f.m100 >= 2500 && f.legs.length === 1),
  water: findFlight(f => f.legs.at(-1).end === 'water' && f.m100 >= 1000 && f.m100 < 4000, 'buy'),
};
console.log('fixtures', Object.fromEntries(Object.entries(fixtures).map(([k, f]) => [k, { mode: f.mode, legs: f.legs.map(l => `${l.events.length}:${l.end}`).join(' '), m: f.m100 / 100, win: f.totalWin }])));

// ---- processes --------------------------------------------------------------------------------------------------
const children = [];
const runtime = {
  PORT: API_PORT, LW_TEST_API_ORIGIN: `http://127.0.0.1:${API_PORT}`, NODE_ENV: 'test',
  MONGODB_URI: process.env.LW_TEST_MONGO || `mongodb://127.0.0.1:27017/lw_avia_browser_${Date.now()}`,
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'false', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: '20000',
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

let browser;
const report = { screenshots: [], videos: [], errors: [] };
try {
  for (const url of [`${API}/health`, UI]) {
    const busy = await fetch(url).then(() => true, () => false);
    if (busy) throw new Error(`${url} already answers. This check needs ports ${API_PORT} and ${UI_PORT} (set LW_AV_API_PORT / LW_AV_UI_PORT).`);
  }
  const backendProcess = run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  const vite = run(process.execPath, [path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--config', 'tests/cards/vite.test-ports.config.mjs', '--port', UI_PORT, '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backendProcess.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const email = `avia-ui-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'AviaUi!2026pass', displayName: 'Avia Tester' }) });
  const registered = await r.json();
  assert.equal(r.status, 201, JSON.stringify(registered));
  const tokens = registered.data;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${tokens.accessToken}` };
  r = await fetch(`${API}/friends/join`, { method: 'POST', headers, body: '{}' });
  assert(r.status < 300, `join ${r.status}`);
  const api = async (route, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(`${API}/friends/cards${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const json = await response.json();
    assert(response.ok, `${route}: ${response.status} ${JSON.stringify(json.error)}`);
    return json.data;
  };
  const initial = await api('/state');
  await api('/onboard', { operationId: randomUUID(), expectedRevision: initial.revision });
  const lobby = await api('/slot/lobby');
  assert.deepEqual(lobby.games.map(g => g.id), ['forge', 'mist'], 'Aviator Ember 2 is not in the slot lobby');
  const state0 = await api('/slot/state?game=avia');
  assert.equal(state0.math.version, 'ember-avia-v1');
  assert.equal(state0.config.maxWinMultiplier, 0, 'no win cap');
  assert.deepEqual(state0.config.modes, ['base', 'buy']);
  assert.equal(state0.ember, 20000);

  browser = await chromium.launch({ executablePath, headless: process.env.LW_HEADED !== '1' });

  async function session({ width, height, mobile, video, name }) {
    const context = await browser.newContext({
      viewport: { width, height }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, locale: 'vi-VN', serviceWorkers: 'block',
      ...(video ? { recordVideo: { dir: path.join(shots, 'video'), size: { width, height } } } : {}),
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => { errors.push(String(e)); console.log('[pageerror]', String(e)); });
    page.on('console', m => { if (m.type() === 'error') { errors.push(m.text()); console.log('[console]', m.text()); } });
    await page.goto(`${UI}/login`);
    await page.evaluate(t => {
      localStorage.setItem('lw.sessionGeneration', JSON.stringify({ id: crypto.randomUUID(), tokens: t }));
      localStorage.setItem('lw.accessToken', t.accessToken);
      localStorage.setItem('lw.refreshToken', t.refreshToken);
      localStorage.setItem('lw.space', 'friends');
      localStorage.setItem('lw.slot.muted', '1');
    }, tokens);
    const shot = async label => { const file = path.join(shots, `${name}-${label}.png`); await page.screenshot({ path: file }); report.screenshots.push(file); };
    return { context, page, errors, shot };
  }

  const flyButton = page => page.locator('.avia-fly');
  const waitBusy = page => page.waitForFunction(() => document.querySelector('.avia-fly')?.classList.contains('is-busy'), null, { timeout: 10_000 });
  async function waitIdle(page, timeout = 120_000) {
    await page.waitForFunction(() => { const b = document.querySelector('.avia-fly'); return b && !b.classList.contains('is-busy') && !b.disabled; }, null, { timeout });
  }
  const balance = page => page.locator('.slot-balance strong').textContent().then(t => Number(t.replace(/\D/g, '')));
  const betValue = page => page.locator('.slot-bet__value strong').textContent().then(t => t.replace(/\D/g, ''));
  const speed = (page, label) => page.getByRole('button', { name: `Tốc độ ${label}` });
  /** The canvas has painted something other than one flat colour. */
  const painted = page => page.evaluate(() => {
    const canvas = document.querySelector('.avia-stage__canvas');
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !canvas.width) return false;
    const colours = new Set();
    for (const [x, y] of [[0.1, 0.1], [0.5, 0.5], [0.3, 0.6], [0.8, 0.9], [0.9, 0.2]]) colours.add(ctx.getImageData(Math.floor(canvas.width * x), Math.floor(canvas.height * y), 1, 1).data.join(','));
    return colours.size >= 3;
  });

  // ---- phone: Casino tile, real flights, speeds, Safe Landing, dialogs, fairness, auto, resume -------------------------
  {
    const { context, page, errors, shot } = await session({ width: 390, height: 844, mobile: true, video: false, name: 'phone' });
    await page.goto(`${UI}/friends/cards/casino`);
    const tile = page.getByRole('link', { name: 'Chơi Aviator Ember 2' });
    await tile.waitFor({ timeout: 30_000 });
    assert.equal(await page.locator('.casino-card--avia .casino-card__badge').count(), 1, 'the tile carries the new badge');
    await shot('00-casino');
    await page.goto(`${UI}/friends/cards/slot`);
    await page.locator('.slot-lobby').first().waitFor({ timeout: 30_000 }).catch(() => {});
    assert.equal(await page.getByText('Aviator Ember 2').count(), 0, 'not listed in the slot lobby');
    await page.goto(`${UI}/friends/cards/casino`);
    await tile.click();
    await flyButton(page).waitFor({ timeout: 30_000 });
    await page.waitForTimeout(600);
    assert(await painted(page), 'the stage paints the sea, the sky and the carrier');
    await shot('01-idle');
    assert.equal(await balance(page), 20000);
    assert.equal(await betValue(page), '20', 'default bet level is the second (20)');
    assert.equal(await speed(page, 'Đi bộ').getAttribute('aria-pressed'), 'true');

    // A real flight at walking speed, switched to lightning mid-flight.
    await flyButton(page).click();
    await waitBusy(page);
    await page.waitForTimeout(2600);
    await shot('02-flying');
    await speed(page, 'Tia chớp').click();
    assert.equal(await speed(page, 'Tia chớp').getAttribute('aria-pressed'), 'true');
    await waitIdle(page);
    let state = await api('/slot/state?game=avia');
    assert.equal(state.last.game, 'avia');
    assert.equal(state.last.mode, 'base');
    assert.equal(state.last.stake, 20);
    assert.equal(await balance(page), state.ember, 'balance on screen equals the server after the flight');
    await shot('03-after-flight');

    // Two more by keyboard at lightning speed.
    await page.evaluate(() => document.activeElement?.blur());
    for (let i = 0; i < 2; i++) { await page.keyboard.press('Space'); await waitBusy(page); await waitIdle(page); }
    state = await api('/slot/state?game=avia');
    assert.equal(state.seed.nonce, 3);
    assert.equal(await balance(page), state.ember);

    // Safe Landing: 50x stake shown on the button, always lands.
    const safeSwitch = page.getByRole('switch', { name: 'Hạ Cánh An Toàn' });
    await safeSwitch.evaluate(input => input.click());
    await page.locator('.avia-safe.is-on').waitFor({ timeout: 5_000 });
    assert.equal((await page.locator('.avia-fly__stake').textContent()).replace(/\D/g, ''), '1000');
    await shot('04-safe');
    const before = await balance(page);
    await flyButton(page).click();
    await waitBusy(page);
    await waitIdle(page);
    state = await api('/slot/state?game=avia');
    assert.equal(state.last.mode, 'buy');
    assert.equal(state.last.stake, 1000);
    assert.equal(state.last.script.landed, true);
    assert.equal(before - 1000 + state.last.payout, state.ember);
    assert.equal(await balance(page), state.ember);
    await shot('05-after-safe');
    await safeSwitch.evaluate(input => input.click());
    await page.waitForFunction(() => !document.querySelector('.avia-safe.is-on'), null, { timeout: 5_000 });

    // Rules and menu.
    await page.getByRole('button', { name: 'Luật chơi' }).first().click();
    const rules = page.getByRole('dialog', { name: 'Luật chơi' });
    await rules.waitFor();
    await rules.getByText('Không giới hạn tiền thắng.').waitFor();
    for (const hidden of ['RTP', '110']) assert.equal(await rules.getByText(hidden, { exact: false }).count(), 0, `rules do not show ${hidden}`);
    await shot('06-rules');
    await page.getByRole('button', { name: 'Đóng', exact: true }).click();

    // Fairness: rotate the seed and recompute every flight in the browser.
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Kiểm chứng công bằng' }).click();
    const fair = page.getByRole('dialog', { name: 'Kiểm chứng công bằng' });
    await fair.waitFor();
    await fair.getByText('trùng bản đã công bố').waitFor();
    await fair.getByRole('button', { name: /Đổi seed/ }).click();
    await fair.getByText('Server seed vừa công bố').waitFor({ timeout: 15_000 });
    await fair.getByRole('button', { name: 'Tính lại' }).first().waitFor({ timeout: 15_000 });
    const count = await fair.getByRole('button', { name: 'Tính lại' }).count();
    assert(count >= 4, `expected the four earlier flights to be verifiable, got ${count}`);
    for (let i = 0; i < count; i++) await fair.getByRole('button', { name: 'Tính lại' }).first().click();
    await fair.getByText('✓ Khớp').nth(count - 1).waitFor({ timeout: 30_000 });
    assert.equal(await fair.getByText('✗ Lệch').count(), 0);
    await shot('07-fairness');
    await page.getByRole('button', { name: 'Đóng', exact: true }).click();

    // History: the Safe Landing tag, replay keeps the balance.
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Lịch sử chuyến bay' }).click();
    const history = page.getByRole('dialog', { name: 'Lịch sử chuyến bay' });
    await history.waitFor();
    assert.equal(await history.locator('.slot-tag--buy', { hasText: 'An toàn' }).count(), 1);
    const emberBefore = await balance(page);
    await history.locator('.slot-history__list button').nth(1).click();
    await page.locator('.slot-replay-tag').waitFor();
    await waitIdle(page);
    assert.equal(await balance(page), emberBefore, 'a replay does not touch the balance');

    // Auto: 10 flights at lightning speed, stops by itself.
    await page.getByRole('button', { name: 'Tự động bay' }).click();
    const auto = page.getByRole('dialog', { name: 'Tự động bay' });
    await auto.waitFor();
    await auto.getByRole('button', { name: '10 lượt' }).click();
    await auto.getByRole('button', { name: /Bắt đầu 10 lượt/ }).click();
    await page.waitForFunction(() => document.querySelector('.avia-fly.is-auto') !== null, null, { timeout: 10_000 });
    await page.waitForFunction(() => document.querySelector('.avia-fly.is-auto') === null, null, { timeout: 300_000 });
    await waitIdle(page);
    state = await api('/slot/state?game=avia');
    assert.equal(await balance(page), state.ember);
    const aviaHistory = await api('/slot/history?game=avia&limit=50');
    assert(aviaHistory.spins.length >= 14 && aviaHistory.spins.every(s => s.game === 'avia'));
    await shot('08-after-auto');

    // Resume: reload with the last flight unviewed replays it.
    await page.evaluate(() => localStorage.removeItem('lw.avia.viewed'));
    await page.reload();
    await flyButton(page).waitFor({ timeout: 30_000 });
    await page.locator('.slot-replay-tag').waitFor({ timeout: 10_000 });
    await waitIdle(page);
    assert.equal(await page.evaluate(() => localStorage.getItem('lw.avia.viewed')), state.last.id);
    assert.deepEqual(errors, [], `console errors: ${errors.join('\n')}`);
    await context.close();
  }

  // ---- fixtures with video on both viewports -----------------------------------------------------------------------
  for (const view of [{ width: 360, height: 780, mobile: true, name: 'v360' }, { width: 1280, height: 800, mobile: false, name: 'v1280' }]) {
    const { context, page, errors, shot } = await session({ ...view, video: true });
    await page.goto(`${UI}/friends/cards/casino/avia`);
    await flyButton(page).waitFor({ timeout: 30_000 });
    await speed(page, 'Thỏ').click();
    let queue = [];
    await page.route('**/slot/spins', async route => {
      const response = await route.fetch();
      const json = await response.json();
      const fixture = queue.shift();
      if (fixture && json.data?.spin) {
        json.data.spin.script = fixture;
        json.data.spin.payout = fixture.totalWin;
        json.data.spin.maxMultiplier = fixture.maxMultiplier;
        json.data.spin.mode = fixture.mode;
        json.data.spin.stake = fixture.stake;
      }
      await route.fulfill({ response, json });
    });
    for (const [label, fixture] of Object.entries(fixtures)) {
      const safeOn = await page.locator('.avia-safe.is-on').count() === 1;
      if ((fixture.mode === 'buy') !== safeOn) await page.getByRole('switch', { name: 'Hạ Cánh An Toàn' }).evaluate(input => input.click());
      queue = [fixture];
      await flyButton(page).click();
      await waitBusy(page);
      if (label === 'buoy') { await page.locator('.slot-plaque__sub', { hasText: 'Phao Cứu Sinh! Bay tiếp' }).waitFor({ timeout: 60_000 }); await shot(`${label}-bounce`); }
      if (label === 'magnet') { await page.locator('.avia-booster--magnet.is-on').waitFor({ timeout: 60_000 }); await shot(`${label}-held`); await page.locator('.slot-plaque__sub', { hasText: /Nam Châm kéo/ }).waitFor({ timeout: 60_000 }); await shot(`${label}-pull`); }
      if (label === 'shields') { await page.locator('.avia-booster--laser.is-on, .avia-booster--nitro.is-on').first().waitFor({ timeout: 60_000 }); await shot(`${label}-booster`); }
      const result = page.locator('.avia-result');
      await result.waitFor({ timeout: 90_000 });
      await shot(`${label}-result`);
      const text = await result.textContent();
      if (label === 'sea') assert.match(text, /Rơi xuống biển/);
      else if (label === 'water') assert.match(text, /trên nước|Thắng|Cực|Hạ cánh/);
      else assert.doesNotMatch(text, /Rơi xuống biển/);
      if (label === 'big') assert.match(text, /Thắng Lớn|Cực Lớn|Siêu Cực Lớn/);
      if (fixture.totalWin > 0) await page.waitForFunction(value => document.querySelector('.avia-result__amount b')?.textContent?.replace(/\./g, '') === value, String(fixture.totalWin), { timeout: 5_000 });
      await waitIdle(page);
      await result.waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {});
    }
    assert.deepEqual(errors, [], `console errors (${view.name}): ${errors.join('\n')}`);
    const video = page.video();
    await context.close();
    if (video) report.videos.push(await video.path());
  }

  await writeFile(path.join(shots, 'result.json'), JSON.stringify(report, null, 2));
  console.log(`Aviator Ember 2 browser check passed. ${report.screenshots.length} screenshots, ${report.videos.length} videos in ${shots}`);
} finally {
  await browser?.close().catch(() => {});
  stopAll();
  await new Promise(r => setTimeout(r, 800));
}
