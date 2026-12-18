// Sương Đen browser check against a real local backend (loopback MongoDB, mock providers) on a phone viewport and
// a laptop viewport. Spawns backend (4000) and Vite (5173), registers a throwaway account, onboards it with a test
// Ember balance, then: lobby → Sương Đen, real spins (normal, fast, Ante), a bought feature, fixture scripts (orb
// chain, free spins with a big total, six-scatter buy, max win) with video recording, fairness recomputation of
// mist spins, history replay, auto play with Ante, long-task measurement under 4x CPU throttling, and a console
// error check.
// Usage (from repo root): node frontend/tests/cards/mist-browser.mjs --local-mock-runtime
//   LW_SLOT_PREVIEW=1 measures the production bundle; LW_MIST_ONLY=chain|free|buy6|max|throttle runs one fixture.
// Screenshots and videos land in %TEMP%\lw_mist_screens.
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
const API = 'http://127.0.0.1:4000/api';
const UI = 'http://localhost:5173';
const shots = path.join(os.tmpdir(), 'lw_mist_screens');
await mkdir(shots, { recursive: true });

// ---- server engine in-process, to build fixture scripts -------------------------------------------------------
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
  vm.runInNewContext(code, { module: mod, exports: mod.exports, require: resolver, console }, { filename });
  cache.set(relative, mod.exports);
  return mod.exports;
}
const rng = await backend('services/slot/rng.ts');
const engine = await backend('services/slot/mist/engine.ts');
const BET = 20;
function findSpin(predicate, mode = 'base', limit = 2_000_000) {
  const stream = rng.simulationStream(mode === 'buy' ? 0x4d15 : 0x5107);
  for (let i = 0; i < limit; i++) {
    const result = engine.spinMist(stream, BET, mode);
    if (predicate(result)) return result;
  }
  throw new Error(`no fixture found for ${mode}`);
}
const fixtures = {
  // Base game: a tumble chain of three or more winning steps, ending with two or more orbs multiplying it.
  chain: findSpin(r => r.free.length === 0 && r.base.steps.length >= 4 && r.base.orbs.length >= 2 && r.base.multiplier >= 10 && r.totalWin >= BET * 25 && r.totalWin < BET * 200),
  // Natural trigger with three eyes in the first four columns (so the last columns land in suspense) and a feature whose total reaches 30x or more.
  free: findSpin(r => r.free.length >= 15 && r.free.length <= 20 && r.base.steps[0].grid.slice(0, 20).filter(v => v === 9).length >= 3 && r.free[r.free.length - 1].totalMultiplier >= 30 && r.totalWin >= BET * 60 && !r.capped),
  // A bought feature that shows six Mắt Sương (100x scatter pay) and retriggers once.
  buy6: findSpin(r => r.base.scatters >= 6 && r.free.some(f => f.awarded > 0) && !r.capped, 'buy'),
};
// Huge win: a real feature with its last winning free spin raised far past 5 000x, so the geometry stays valid.
fixtures.max = JSON.parse(JSON.stringify(fixtures.free));
{
  const rounds = fixtures.max.free;
  const last = [...rounds].reverse().find(f => f.rawWin > 0 && f.orbs.length) ?? rounds[rounds.length - 1];
  // No cap any more: 12 000x the bet, well past the old 5 000x stop, is paid and celebrated in full.
  const target = BET * 12000;
  const before = fixtures.max.totalWin;
  last.win += target - before;
  fixtures.max.totalWin = target;
  fixtures.max.capped = false;
}
console.log('fixtures', Object.fromEntries(Object.entries(fixtures).map(([k, v]) => [k, { win: v.totalWin, mode: v.mode, mult: v.maxMultiplier, free: v.free.length, steps: v.base.steps.length, capped: v.capped }])));

// ---- processes --------------------------------------------------------------------------------------------------
const children = [];
const runtime = {
  PORT: '4000', MONGODB_URI: `mongodb://127.0.0.1:27017/lw_mist_browser_${Date.now()}`, NODE_ENV: 'test',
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
const report = { screenshots: [], videos: [], longTasks: {}, errors: [] };
try {
  const backendProcess = run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  const viteBin = path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js');
  if (process.env.LW_SLOT_PREVIEW === '1') {
    const build = run(process.execPath, [viteBin, 'build'], path.join(root, 'frontend'));
    await new Promise((resolve, reject) => build.on('exit', code => (code === 0 ? resolve() : reject(new Error(`vite build failed${build.logs.slice(-2000)}`)))));
  }
  const vite = run(process.execPath, process.env.LW_SLOT_PREVIEW === '1' ? [viteBin, 'preview', '--port', '5173', '--strictPort'] : [viteBin, '--port', '5173', '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backendProcess.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const email = `mist-ui-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'MistUi!2026pass', displayName: 'Mist Tester' }) });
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
  assert.deepEqual(lobby.games.map(g => g.id), ['forge', 'mist']);
  assert.equal(lobby.ember, 20000);
  const mistState = await api('/slot/state?game=mist');
  assert.equal(mistState.math.version, 'ember-mist-v2');
  assert.equal(mistState.config.maxWinMultiplier, 0, 'no win cap');
  assert.deepEqual(mistState.config.modes, ['base', 'ante', 'buy']);
  assert(!JSON.stringify(mistState).includes('serverSeed":"'), 'server seed never leaves the API while active');

  browser = await chromium.launch({ executablePath, headless: process.env.LW_HEADED !== '1' });

  async function session({ width, height, mobile, video, name }) {
    const context = await browser.newContext({
      viewport: { width, height }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, locale: 'vi-VN', serviceWorkers: 'block',
      ...(video ? { recordVideo: { dir: path.join(shots, 'video'), size: { width, height } } } : {}),
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => { errors.push(String(e)); console.log('[pageerror]', String(e)); });
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') { if (m.type() === 'error') errors.push(m.text()); console.log('[console]', m.type(), m.text()); } });
    await page.addInitScript(() => {
      window.__longTasks = [];
      try { new PerformanceObserver(list => { for (const entry of list.getEntries()) window.__longTasks.push(entry.duration); }).observe({ type: 'longtask', buffered: true }); } catch { /* unsupported */ }
    });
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

  const spinButton = page => page.locator('.mist-spin');
  async function waitIdle(page, timeout = 120_000) {
    await page.waitForFunction(() => { const b = document.querySelector('.mist-spin'); return b && !b.classList.contains('is-busy') && !b.disabled; }, null, { timeout });
  }
  const balance = page => page.locator('.slot-balance strong').textContent().then(t => Number(t.replace(/\D/g, '')));
  const betValue = page => page.locator('.slot-bet__value strong').textContent().then(t => t.replace(/\D/g, ''));
  const only = process.env.LW_MIST_ONLY || '';

  // ---- phone: lobby, real spins, Ante, buy, dialogs -------------------------------------------------------------------
  if (!only) {
    const { context, page, errors, shot } = await session({ width: 390, height: 844, mobile: true, video: false, name: 'phone' });
    await page.goto(`${UI}/friends/cards/slot`);
    await page.getByRole('link', { name: /Chơi Sương Đen/ }).waitFor({ timeout: 30_000 });
    assert.equal(await page.locator('.slot-lobby__badge', { hasText: 'MỚI' }).count(), 1, 'Sương Đen carries the new badge');
    assert.equal(await page.getByRole('link', { name: /Chơi Lò Rèn/ }).count(), 1);
    for (const hidden of ['RTP', 'Trần', 'Vào vòng', 'Trúng', '5.000']) assert.equal(await page.locator('.slot-lobby').getByText(hidden, { exact: false }).count(), 0, `the lobby does not show ${hidden}`);
    await shot('00-lobby');
    await page.getByRole('link', { name: /Chơi Sương Đen/ }).click();
    await spinButton(page).waitFor({ timeout: 30_000 });
    await page.waitForTimeout(800);
    assert.equal(await page.locator('.mist-cell[data-v]').count(), 30, 'thirty tiles');
    assert.equal(await page.locator('.mist-cell img.mist-cell__art[src]').count(), 30, 'every tile shows a bitmap');
    await shot('01-idle');
    assert.equal(await balance(page), 20000);
    assert.equal(await betValue(page), '100', 'default bet level is the third (100)');
    for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Giảm mức cược' }).click();
    assert.equal(await betValue(page), '20');
    assert.equal(await page.getByRole('button', { name: 'Giảm mức cược' }).isDisabled(), true);

    // One real spin at normal speed.
    await spinButton(page).click();
    await page.waitForTimeout(400);
    await shot('02-spinning');
    await waitIdle(page);
    let state = await api('/slot/state?game=mist');
    assert.equal(await balance(page), state.ember, 'balance on screen equals the server after the spin');
    assert.equal(state.seed.nonce, 1);
    assert.equal(state.last.game, 'mist');
    assert.equal(state.last.mode, 'base');
    assert.equal(state.last.stake, 20);
    await shot('03-after-spin');

    // Fast mode + two more spins through the keyboard.
    await page.getByRole('button', { name: /nhanh/i }).click();
    await page.evaluate(() => document.activeElement?.blur());
    for (let i = 0; i < 2; i++) { await page.keyboard.press('Space'); await page.waitForFunction(() => document.querySelector('.mist-spin')?.classList.contains('is-busy'), null, { timeout: 5_000 }); await waitIdle(page); }
    state = await api('/slot/state?game=mist');
    assert.equal(state.seed.nonce, 3);
    assert.equal(await balance(page), state.ember);

    // Ante: the spin button shows the 1.25x stake, the buy button locks, the server records the mode.
    const anteSwitch = page.getByRole('switch', { name: 'Ante' });
    await anteSwitch.evaluate(input => input.click());
    await page.locator('.mist-ante.is-on').waitFor({ timeout: 5_000 });
    assert.equal((await page.locator('.mist-spin__stake').textContent()).replace(/\D/g, ''), '25');
    assert.equal(await page.locator('.mist-buy').isDisabled(), true, 'buy is locked while Ante is on');
    await shot('04-ante');
    const emberBeforeAnte = await balance(page);
    await spinButton(page).click();
    await page.waitForFunction(() => document.querySelector('.mist-spin')?.classList.contains('is-busy'), null, { timeout: 5_000 });
    await waitIdle(page);
    state = await api('/slot/state?game=mist');
    assert.equal(state.last.mode, 'ante');
    assert.equal(state.last.stake, 25);
    assert.equal(emberBeforeAnte - 25 + state.last.payout, state.ember);
    assert.equal(await balance(page), state.ember);
    await anteSwitch.evaluate(input => input.click());
    await page.waitForFunction(() => !document.querySelector('.mist-ante.is-on'), null, { timeout: 5_000 });

    // Buy: confirm dialog shows the price and the balance after; the server debits 100x and opens the feature.
    await page.locator('.mist-buy:not([disabled])').waitFor({ timeout: 5_000 });
    await page.locator('.mist-buy').click();
    const buyDialog = page.getByRole('dialog', { name: 'Mua vòng miễn phí' });
    await buyDialog.waitFor();
    await buyDialog.getByText('2.000 Ember (100× cược)').waitFor();
    await shot('05-buy-confirm');
    const emberBeforeBuy = await balance(page);
    await buyDialog.getByRole('button', { name: /^Mua với/ }).click();
    await page.locator('.slot-overlay--freeIntro').waitFor({ timeout: 90_000 });
    await shot('06-buy-intro');
    // The banner waits for the player.
    await page.waitForTimeout(1500);
    assert.equal(await page.locator('.mist-free-counter.is-visible').count(), 0, 'free spins do not start before Quay ngay');
    await page.getByRole('button', { name: 'Quay ngay' }).click();
    await page.locator('.mist-free-counter.is-visible').waitFor({ timeout: 20_000 });
    await page.locator('.mist-total.is-visible').waitFor({ timeout: 20_000 });
    await page.waitForTimeout(1500);
    await shot('07-buy-free-spins');
    await page.locator('.slot-overlay--freeOutro').waitFor({ timeout: 300_000 });
    await shot('08-buy-outro');
    await waitIdle(page, 400_000);
    state = await api('/slot/state?game=mist');
    assert.equal(state.last.mode, 'buy');
    assert.equal(state.last.stake, 2000);
    assert(state.last.freeSpins >= 15);
    assert.equal(emberBeforeBuy - 2000 + state.last.payout, state.ember);
    assert.equal(await balance(page), state.ember);
    await shot('09-after-buy');

    // Menu: paytable, rules, background effects switch.
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('dialog').waitFor();
    const effects = page.getByRole('switch', { name: 'Hiệu ứng nền' });
    assert.equal(await effects.isChecked(), true);
    await effects.evaluate(input => input.click());
    await page.locator('.mist-page.is-calm').waitFor({ timeout: 5_000 });
    await effects.evaluate(input => input.click());
    await page.waitForFunction(() => !document.querySelector('.mist-page.is-calm'), null, { timeout: 5_000 });
    await page.getByRole('button', { name: 'Bảng trả thưởng' }).click();
    await page.getByRole('dialog', { name: 'Bảng trả thưởng' }).waitFor();
    await page.getByText('Mắt Sương (Scatter)').waitFor();
    await shot('10-paytable');
    await page.getByRole('button', { name: 'Đóng', exact: true }).click();
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Luật chơi' }).click();
    await page.getByRole('dialog', { name: 'Luật chơi' }).waitFor();
    await shot('11-rules');
    await page.getByRole('button', { name: 'Đóng', exact: true }).click();

    // Fairness: rotate the seed, recompute the mist spins (base, Ante and buy) in the browser.
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Kiểm chứng công bằng' }).click();
    const fair = page.getByRole('dialog', { name: 'Kiểm chứng công bằng' });
    await fair.waitFor();
    await fair.getByText('trùng bản đã công bố').waitFor();
    await fair.getByRole('button', { name: /Đổi seed/ }).click();
    await fair.getByText('Server seed vừa công bố').waitFor({ timeout: 15_000 });
    await fair.getByRole('button', { name: 'Tính lại' }).first().waitFor({ timeout: 15_000 });
    const count = await fair.getByRole('button', { name: 'Tính lại' }).count();
    assert(count >= 5, `expected the five earlier spins to be verifiable, got ${count}`);
    for (let i = 0; i < count; i++) await fair.getByRole('button', { name: 'Tính lại' }).first().click();
    await fair.getByText('✓ Khớp').nth(count - 1).waitFor({ timeout: 30_000 });
    assert.equal(await fair.getByText('✗ Lệch').count(), 0);
    await shot('12-fairness');
    await page.getByRole('button', { name: 'Đóng', exact: true }).click();

    // History shows the mode tags and replays without touching the balance.
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Lịch sử lượt quay' }).click();
    const history = page.getByRole('dialog', { name: 'Lịch sử lượt quay' });
    await history.waitFor();
    assert.equal(await history.locator('.slot-tag--buy').count(), 1);
    assert.equal(await history.locator('.slot-tag--ante').count(), 1);
    await shot('13-history');
    const emberBefore = await balance(page);
    await history.locator('.slot-history__list button').nth(1).click();
    await page.locator('.slot-replay-tag').waitFor();
    await waitIdle(page, 300_000);
    assert.equal(await balance(page), emberBefore);

    // Auto play with Ante on: 5 fast spins, stake 25 each, stops by itself.
    await anteSwitch.evaluate(input => input.click());
    await page.locator('.mist-ante.is-on').waitFor();
    await page.getByRole('button', { name: /Tự động quay/ }).click();
    const auto = page.getByRole('dialog', { name: 'Tự động quay' });
    await auto.waitFor();
    await auto.getByText('Ante đang bật').waitFor();
    await auto.getByRole('button', { name: '10 lượt' }).click();
    await auto.getByRole('button', { name: /Bắt đầu 10 lượt/ }).click();
    await page.waitForFunction(() => document.querySelector('.mist-spin.is-auto') !== null, null, { timeout: 10_000 });
    await page.waitForFunction(() => document.querySelector('.mist-spin.is-auto') === null, null, { timeout: 240_000 });
    await waitIdle(page);
    state = await api('/slot/state?game=mist');
    assert.equal(state.last.mode, 'ante', 'auto play keeps Ante');
    assert.equal(await balance(page), state.ember);
    const mistHistory = await api('/slot/history?game=mist&limit=50');
    assert(mistHistory.spins.every(s => s.game === 'mist'));
    const forgeHistory = await api('/slot/history?game=forge&limit=50');
    assert.equal(forgeHistory.spins.length, 0, 'no Lò Rèn spins were made');
    await shot('14-after-auto');

    // Resume: reload with the last spin unviewed replays it.
    await page.evaluate(() => localStorage.removeItem('lw.mist.viewed'));
    await page.reload();
    await spinButton(page).waitFor({ timeout: 30_000 });
    await page.locator('.slot-replay-tag').waitFor({ timeout: 10_000 });
    await waitIdle(page, 300_000);
    assert.equal(await page.evaluate(() => localStorage.getItem('lw.mist.viewed')), state.last.id);

    // Back goes to the lobby, which now shows the last spin of Sương Đen.
    await page.goBack().catch(() => {});
    await page.goto(`${UI}/friends/cards/slot`);
    await page.getByText(/Lượt gần nhất/).first().waitFor({ timeout: 30_000 });
    await shot('15-lobby-after');
    assert.deepEqual(errors, [], `console errors: ${errors.join('\n')}`);
    await context.close();
  }

  // ---- fixtures with video on both viewports -----------------------------------------------------------------------
  for (const view of (only ? [{ width: 360, height: 780, mobile: true, name: 'v360' }] : [{ width: 360, height: 780, mobile: true, name: 'v360' }, { width: 1280, height: 800, mobile: false, name: 'v1280' }])) {
    if (only === 'throttle') break;
    const { context, page, errors, shot } = await session({ ...view, video: true });
    await page.goto(`${UI}/friends/cards/slot/mist`);
    await spinButton(page).waitFor({ timeout: 30_000 });
    await page.waitForTimeout(500);
    for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Giảm mức cược' }).click();
    await shot('idle');
    let queue = [];
    await page.route('**/slot/spins', async route => {
      const response = await route.fetch();
      const json = await response.json();
      const fixture = queue.shift();
      if (fixture) {
        json.data.spin.script = fixture;
        json.data.spin.payout = fixture.totalWin;
        json.data.spin.freeSpins = fixture.freeSpinsTotal;
        json.data.spin.maxMultiplier = fixture.maxMultiplier;
        json.data.spin.capped = fixture.capped;
        json.data.spin.mode = fixture.mode;
        json.data.spin.stake = fixture.stake;
      }
      await route.fulfill({ response, json });
    });
    for (const [label, fixture] of Object.entries(fixtures)) {
      if (only && only !== label) continue;
      queue = [JSON.parse(JSON.stringify(fixture))];
      await page.evaluate(() => { window.__longTasks = []; });
      if (label === 'buy6') {
        await page.locator('.mist-buy').click();
        await page.getByRole('dialog', { name: 'Mua vòng miễn phí' }).getByRole('button', { name: /^Mua với/ }).click();
      } else {
        await spinButton(page).click();
      }
      await page.waitForTimeout(900);
      await shot(`${label}-landing`);
      if (label === 'free' || label === 'max') {
        // Three eyes among the first four columns: the remaining columns land one by one in suspense.
        await page.locator('.mist-col-fx.is-suspense').first().waitFor({ timeout: 15_000 });
        assert.equal(await page.locator('.mist-col-fx.is-suspense').count(), 1, 'exactly one column is in suspense at a time');
        await shot(`${label}-suspense`);
      }
      if (label === 'chain') {
        await page.locator('.mist-winpop').first().waitFor({ timeout: 20_000 });
        await shot(`${label}-win`);
        await page.locator('.mist-stamp.is-on').waitFor({ timeout: 60_000 });
        await shot(`${label}-stamp`);
        await page.locator('.slot-overlay--celebration').waitFor({ timeout: 60_000 });
        await shot(`${label}-celebration`);
      }
      if (label === 'free' || label === 'max' || label === 'buy6') {
        await page.locator('.slot-overlay--freeIntro').waitFor({ timeout: 90_000 });
        await shot(`${label}-intro`);
        await page.getByRole('button', { name: 'Quay ngay' }).click();
        await page.locator('.mist-total.is-visible').waitFor({ timeout: 20_000 });
        await page.waitForFunction(() => { const t = document.querySelector('.mist-total strong'); return t && t.textContent !== '×0'; }, null, { timeout: 240_000 });
        await shot(`${label}-total`);
        if (label === 'buy6') {
          await page.locator('.mist-banner').waitFor({ timeout: 300_000 });
          await shot(`${label}-retrigger`);
        }
      }
      if (label === 'max') {
        // 12 000x is the top celebration, not a capped 'max win'.
        await page.locator('.slot-overlay--epic').waitFor({ timeout: 400_000 });
        assert.equal(await page.locator('.slot-overlay--maxWin').count(), 0);
        await page.locator('.slot-overlay--epic .slot-overlay__multiple', { hasText: '12.000' }).waitFor({ timeout: 10_000 });
        await shot(`${label}-overlay`);
      } else if (label === 'free' || label === 'buy6') {
        await page.locator('.slot-overlay--freeOutro').waitFor({ timeout: 400_000 });
        await shot(`${label}-outro`);
      }
      await waitIdle(page, 500_000);
      const longTasks = await page.evaluate(() => window.__longTasks);
      report.longTasks[`${view.name}-${label}`] = { count: longTasks.length, max: Math.max(0, ...longTasks) };
      await shot(`${label}-done`);
    }
    assert.deepEqual(errors, [], `console errors (${view.name}): ${errors.join('\n')}`);
    const video = page.video();
    await context.close();
    if (video) report.videos.push(await video.path());
  }

  // ---- 4x CPU throttle: long tasks during the chain fixture at normal speed ----------------------------------------
  if (!only || only === 'throttle') {
    const { context, page, errors } = await session({ width: 390, height: 844, mobile: true, video: false, name: 'throttled' });
    const client = await context.newCDPSession(page);
    await client.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.goto(`${UI}/friends/cards/slot/mist`);
    await spinButton(page).waitFor({ timeout: 60_000 });
    await page.waitForTimeout(800);
    for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Giảm mức cược' }).click();
    await spinButton(page).click();
    await waitIdle(page, 180_000);
    await page.waitForTimeout(500);
    await page.route('**/slot/spins', async route => {
      const response = await route.fetch();
      const json = await response.json();
      json.data.spin.script = JSON.parse(JSON.stringify(fixtures.chain));
      json.data.spin.payout = fixtures.chain.totalWin;
      await route.fulfill({ response, json });
    });
    await page.evaluate(() => { window.__longTasks = []; });
    await spinButton(page).click();
    await waitIdle(page, 180_000);
    const longTasks = await page.evaluate(() => window.__longTasks);
    report.longTasks['throttled-4x-chain'] = { count: longTasks.length, max: Math.max(0, ...longTasks) };
    assert.deepEqual(errors, []);
    await context.close();
  }

  await writeFile(path.join(shots, 'result.json'), JSON.stringify(report, null, 2));
  console.log('long tasks', JSON.stringify(report.longTasks));
  console.log(`Sương Đen browser check passed. ${report.screenshots.length} screenshots, ${report.videos.length} videos in ${shots}`);
} finally {
  await browser?.close().catch(() => {});
  stopAll();
  await new Promise(r => setTimeout(r, 800));
}
