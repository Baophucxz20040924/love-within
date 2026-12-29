// Ember Slot browser check against a real local backend (loopback MongoDB, mock providers) on a phone viewport
// and a laptop viewport. Spawns backend (4000) and Vite (5173), registers a throwaway account, onboards it with a
// test Ember balance, then: real spins, fixture scripts (long chain, frame → Wild, free spins, max win) with video
// recording, fairness dialog (seed rotation + browser recomputation), history replay, auto play, long-task
// measurement under 4x CPU throttling, and a console-error check.
// Usage (from repo root): node frontend/tests/cards/slot-browser.mjs --local-mock-runtime
// Screenshots and videos land in %TEMP%\lw_slot_screens.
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
const shots = path.join(os.tmpdir(), 'lw_slot_screens');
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
  // Preload dependencies in order.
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
const engine = await backend('services/slot/engine.ts');
const FIXTURE_SEED = 'f'.repeat(64);
function findSpin(predicate, bet = 10, limit = 60_000) {
  for (let nonce = 0; nonce < limit; nonce++) {
    const result = engine.spin(rng.seedStream(FIXTURE_SEED, 'fixture', nonce), bet);
    if (predicate(result)) return result;
  }
  throw new Error('no fixture found');
}
/** Rare scripts (a x1024 chain is about one spin in 80 000) come from the fast simulation stream instead of HMAC. */
function findRareSpin(predicate, bet = 10, limit = 3_000_000) {
  const stream = rng.simulationStream(0x5107);
  for (let i = 0; i < limit; i++) {
    const result = engine.spin(stream, bet);
    if (predicate(result)) return result;
  }
  throw new Error('no rare fixture found');
}
const fixtures = {
  chain: findSpin(r => r.free.length === 0 && r.maxMultiplier >= 64),
  wild: findSpin(r => r.free.length === 0 && r.base.steps.some(s => s.wilds.length) && r.base.steps.length >= 3),
  // Two Moons among the first three columns, so the remaining columns land one by one, blazing.
  free: findSpin(r => r.free.length >= 10 && r.totalWin >= 100 && r.base.steps[0].grid.slice(0, 12).filter(v => v === 9).length >= 2),
  // A real chain that climbs the whole ladder to x1024 (inside a free spin feature), played at fast speed.
  top: findRareSpin(r => r.maxMultiplier >= 1024 && r.freeSpinsTotal <= 20),
};
// Huge win: a real free-spin script with its last winning step raised far past 5 000x, so the geometry stays valid.
fixtures.max = JSON.parse(JSON.stringify(fixtures.free));
{
  const last = fixtures.max.free[fixtures.max.free.length - 1];
  const step = [...last.steps].reverse().find(s => s.wins.length) ?? last.steps[0];
  const before = fixtures.max.totalWin;
  // No cap any more: 12 000x the bet, well past the old 5 000x stop, is paid and celebrated in full.
  // Fixtures are replayed at bet 20 (see the route below), so 12 000x of that.
  const target = 20 * 12000;
  step.win += target - before;
  last.win += target - before;
  fixtures.max.totalWin = target;
  fixtures.max.capped = false;
}
console.log('fixtures', Object.fromEntries(Object.entries(fixtures).map(([k, v]) => [k, { win: v.totalWin, max: v.maxMultiplier, free: v.free.length, capped: v.capped }])));

// ---- processes --------------------------------------------------------------------------------------------------
const children = [];
const runtime = {
  PORT: '4000', MONGODB_URI: `mongodb://127.0.0.1:27017/lw_slot_browser_${Date.now()}`, NODE_ENV: 'test',
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'false', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: '5000',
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
  // LW_SLOT_PREVIEW=1 measures the production bundle: build first, then serve it with vite preview.
  const viteBin = path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js');
  if (process.env.LW_SLOT_PREVIEW === '1') {
    const build = run(process.execPath, [viteBin, 'build'], path.join(root, 'frontend'));
    await new Promise((resolve, reject) => build.on('exit', code => (code === 0 ? resolve() : reject(new Error(`vite build failed${build.logs.slice(-2000)}`)))));
  }
  const vite = run(process.execPath, process.env.LW_SLOT_PREVIEW === '1' ? [viteBin, 'preview', '--port', '5173', '--strictPort'] : [viteBin, '--port', '5173', '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backendProcess.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const email = `slot-ui-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'SlotUi!2026pass', displayName: 'Slot Tester' }) });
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
  const slotState = await api('/slot/state');
  assert.equal(slotState.ember, 5000);
  assert.equal(slotState.math.version, 'ember-slot-v4');
  assert.equal(slotState.config.maxWinMultiplier, 0, 'no win cap');
  assert(!JSON.stringify(slotState).includes('serverSeed":"'), 'server seed never leaves the API while active');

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
    // A fresh context has not watched the account's last spin; mark it watched so the page does not replay it
    // (the phone session's bought feature would otherwise wait on its "Quay ngay" banner).
    const { last } = await api('/slot/state');
    await page.evaluate(([t, viewed]) => {
      localStorage.setItem('lw.sessionGeneration', JSON.stringify({ id: crypto.randomUUID(), tokens: t }));
      localStorage.setItem('lw.accessToken', t.accessToken);
      localStorage.setItem('lw.refreshToken', t.refreshToken);
      localStorage.setItem('lw.space', 'friends');
      localStorage.setItem('lw.slot.muted', '1');
      if (viewed) localStorage.setItem('lw.slot.viewed', viewed);
    }, [tokens, last?.id ?? '']);
    const shot = async label => { const file = path.join(shots, `${name}-${label}.png`); await page.screenshot({ path: file }); report.screenshots.push(file); };
    return { context, page, errors, shot };
  }

  const spinButton = page => page.getByRole('button', { name: /^Quay$|Dừng tự động/ });
  async function waitIdle(page, timeout = 90_000) {
    await page.waitForFunction(() => { const b = document.querySelector('.slot-spin'); return b && !b.classList.contains('is-busy') && !b.disabled; }, null, { timeout });
  }
  const balance = page => page.locator('.slot-balance strong').textContent().then(t => Number(t.replace(/\D/g, '')));

  const only = process.env.LW_SLOT_ONLY || '';
  // ---- phone: real spins, controls, dialogs -----------------------------------------------------------------------
  if (!only) {
    const { context, page, errors, shot } = await session({ width: 390, height: 844, mobile: true, video: false, name: 'phone' });
    await page.goto(`${UI}/friends/cards`);
    await page.getByRole('link', { name: /Ember Slot/ }).waitFor({ timeout: 30_000 });
    await shot('00-hub-tile');
    await page.getByRole('link', { name: /Ember Slot/ }).click();
    // The tile opens the lobby; Lò Rèn is the first card.
    await page.getByRole('link', { name: /Chơi Lò Rèn/ }).waitFor({ timeout: 30_000 });
    await shot('00b-lobby');
    await page.getByRole('link', { name: /Chơi Lò Rèn/ }).click();
    await spinButton(page).waitFor({ timeout: 30_000 });
    await page.waitForTimeout(600);
    await shot('01-idle');
    const before = await balance(page);
    assert.equal(before, 5000);
    const betText = await page.locator('.slot-bet__value strong').textContent();
    assert.equal(betText.replace(/\D/g, ''), '20', 'default bet level is the second (20)');

    // One real spin at normal speed.
    await spinButton(page).click();
    await page.waitForTimeout(500);
    await shot('02-spinning');
    await waitIdle(page);
    const stateAfter = await api('/slot/state');
    assert.equal(await balance(page), stateAfter.ember, 'balance on screen equals the server after the spin');
    assert.equal(stateAfter.seed.nonce, 1);
    await shot('03-after-spin');

    // Fast mode + three more spins through the keyboard.
    await page.getByRole('button', { name: /nhanh/i }).click();
    // Space spins only when nothing else holds focus (a focused button keeps its own Space behaviour).
    await page.evaluate(() => document.activeElement?.blur());
    for (let i = 0; i < 3; i++) { await page.keyboard.press('Space'); await page.waitForFunction(() => document.querySelector('.slot-spin')?.classList.contains('is-busy'), null, { timeout: 5_000 }); await waitIdle(page); }
    const stateFast = await api('/slot/state');
    assert.equal(stateFast.seed.nonce, 4);
    assert.equal(await balance(page), stateFast.ember);

    // No maximum bet: − reaches the lowest level, + the highest one the balance covers; the amount opens the list.
    const betValue = async () => (await page.locator('.slot-bet__value strong').textContent()).replace(/\D/g, '');
    const covered = stateFast.config.betLevels.filter(level => level <= stateFast.ember);
    await page.getByRole('button', { name: 'Giảm mức cược' }).click();
    assert.equal(await betValue(), '10');
    for (let i = 1; i < covered.length; i++) await page.getByRole('button', { name: 'Tăng mức cược' }).click();
    assert.equal(await page.getByRole('button', { name: 'Tăng mức cược' }).isDisabled(), true, '+ stops where the balance does');
    assert.equal(await betValue(), String(covered.at(-1)));
    await page.getByRole('button', { name: /^Chọn mức cược/ }).click();
    const levels = page.getByRole('dialog', { name: 'Chọn mức cược' });
    assert.equal(await levels.getByRole('button', { name: /Ember$/ }).count(), covered.length, 'the list holds every level the balance covers');
    await levels.getByRole('button', { name: '20 Ember', exact: true }).click();
    assert.equal(await betValue(), '20');

    // Menu → paytable, rules.
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('dialog').waitFor();
    await shot('04-menu');
    // Background effects: on by default on this (non-iOS) profile; switching off adds the calm class and is remembered.
    const effects = page.getByRole('switch', { name: 'Hiệu ứng nền' });
    assert.equal(await effects.isChecked(), true, 'background effects start on outside iOS');
    assert.equal(await page.locator('.slot-page.is-calm').count(), 0);
    await effects.evaluate(input => input.click());
    await page.locator('.slot-page.is-calm').waitFor({ timeout: 5_000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('lw.slot.calm')), '1');
    assert.equal(await page.locator('.slot-forge__ash').isVisible(), false, 'ash hidden while effects are off');
    await effects.evaluate(input => input.click());
    await page.waitForFunction(() => !document.querySelector('.slot-page.is-calm'), null, { timeout: 5_000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('lw.slot.calm')), '0');
    await page.getByRole('button', { name: 'Bảng trả thưởng' }).click();
    await page.getByRole('dialog', { name: 'Bảng trả thưởng' }).waitFor();
    await shot('05-paytable');
    await page.getByRole('button', { name: 'Đóng', exact: true }).click();
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Luật chơi' }).click();
    await page.getByRole('dialog', { name: 'Luật chơi' }).waitFor();
    await shot('06-rules');
    await page.getByRole('button', { name: 'Đóng', exact: true }).click();

    // Fairness: rotate the seed, then recompute an earlier spin in the browser.
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Kiểm chứng công bằng' }).click();
    const fair = page.getByRole('dialog', { name: 'Kiểm chứng công bằng' });
    await fair.waitFor();
    await fair.getByText('trùng bản đã công bố').waitFor();
    await fair.getByPlaceholder('để trống để tạo ngẫu nhiên').fill('my-seed');
    await fair.getByRole('button', { name: /Đổi seed/ }).click();
    await fair.getByText('Server seed vừa công bố').waitFor({ timeout: 15_000 });
    await fair.getByText('SHA-256 trùng với hash đã công bố').waitFor();
    await fair.getByRole('button', { name: 'Tính lại' }).first().waitFor({ timeout: 15_000 });
    const verifyButtons = fair.getByRole('button', { name: 'Tính lại' });
    const count = await verifyButtons.count();
    assert(count >= 4, `expected the four earlier spins to be verifiable, got ${count}`);
    for (let i = 0; i < count; i++) await fair.getByRole('button', { name: 'Tính lại' }).first().click();
    await fair.getByText('✓ Khớp').nth(count - 1).waitFor({ timeout: 20_000 });
    assert.equal(await fair.getByText('✗ Lệch').count(), 0);
    await shot('07-fairness');
    await page.getByRole('button', { name: 'Đóng', exact: true }).click();
    const rotated = await api('/slot/state');
    assert.equal(rotated.seed.clientSeed, 'my-seed');
    assert.equal(rotated.seed.nonce, 0);

    // History replay does not touch the balance.
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Lịch sử lượt quay' }).click();
    const history = page.getByRole('dialog', { name: 'Lịch sử lượt quay' });
    await history.waitFor();
    await shot('08-history');
    const emberBefore = await balance(page);
    await history.locator('.slot-history__list button').first().click();
    await page.locator('.slot-replay-tag').waitFor();
    await waitIdle(page);
    assert.equal(await balance(page), emberBefore);

    // Auto play: 10 fast spins, stops by itself.
    await page.getByRole('button', { name: /Tự động quay/ }).click();
    const auto = page.getByRole('dialog', { name: 'Tự động quay' });
    await auto.waitFor();
    await auto.getByRole('button', { name: '10 lượt' }).click();
    assert.equal(await auto.getByRole('button', { name: 'Vô hạn' }).count(), 1, 'infinite auto play is offered');
    await shot('09-auto');
    await auto.getByRole('button', { name: /Bắt đầu 10 lượt/ }).click();
    await page.waitForFunction(() => document.querySelector('.slot-spin.is-auto') !== null, null, { timeout: 10_000 });
    await page.waitForFunction(() => document.querySelector('.slot-spin.is-auto') === null, null, { timeout: 120_000 });
    await waitIdle(page);
    const afterAuto = await api('/slot/state');
    assert(afterAuto.seed.nonce >= 1, 'auto play made spins on the new seed');
    assert.equal(await balance(page), afterAuto.ember);
    await shot('10-after-auto');

    // Resume: reload mid-playback shows the last spin again, then marks it viewed.
    await page.evaluate(() => localStorage.removeItem('lw.slot.viewed'));
    await page.reload();
    await spinButton(page).waitFor({ timeout: 30_000 });
    await page.locator('.slot-replay-tag').waitFor({ timeout: 10_000 });
    await waitIdle(page);
    assert.equal(await page.evaluate(() => localStorage.getItem('lw.slot.viewed')), afterAuto.last.id);

    // Buying the feature: the price comes off first, then the wins land one by one. The settled balance must
    // never show before the reels do (it once did: the spin response re-rendered the header with every win).
    if (afterAuto.math.buy) {
      await page.evaluate(() => {
        const node = document.querySelector('.slot-balance strong');
        window.__balances = [node.textContent];
        new MutationObserver(() => window.__balances.push(node.textContent)).observe(node, { childList: true, characterData: true, subtree: true });
      });
      await page.getByRole('button', { name: /^Mua vòng miễn phí/ }).click();
      const buyDialog = page.getByRole('dialog', { name: 'Mua vòng miễn phí' });
      await buyDialog.waitFor();
      await buyDialog.getByRole('button', { name: /^Mua với/ }).click();
      await page.waitForFunction(() => document.querySelector('.slot-spin')?.classList.contains('is-busy'), null, { timeout: 5_000 });
      // The free-spin banner waits for "Quay ngay"; win banners are tapped through to keep the run short.
      for (const deadline = Date.now() + 180_000; await page.locator('.slot-spin.is-busy').count() && Date.now() < deadline;) {
        const cta = page.locator('.slot-overlay__cta, button.slot-overlay');
        if (await cta.count()) await cta.first().click({ timeout: 2_000 }).catch(() => {});
        await page.waitForTimeout(300);
      }
      await waitIdle(page, 30_000);
      const afterBuy = await api('/slot/state');
      const seen = (await page.evaluate(() => window.__balances)).map(t => Number(t.replace(/\D/g, '')));
      assert.equal(afterBuy.last.mode, 'buy');
      const cost = afterBuy.last.stake;
      assert.equal(afterBuy.ember, afterAuto.ember - cost + afterBuy.last.payout);
      assert(seen.includes(afterAuto.ember - cost), `the buy price comes off first (saw ${seen.join(' → ')})`);
      const fromDebit = seen.slice(seen.indexOf(afterAuto.ember - cost));
      for (let i = 1; i < fromDebit.length; i++) assert(fromDebit[i] >= fromDebit[i - 1], `balance only rises after the debit (saw ${fromDebit.join(' → ')})`);
      assert.equal(await balance(page), afterBuy.ember, 'balance on screen equals the server after the feature');
      await shot('10b-after-buy');
    }

    assert.deepEqual(errors, [], `console errors: ${errors.join('\n')}`);
    await context.close();
  }

  // ---- fixtures with video on both viewports -----------------------------------------------------------------------
  for (const view of (only ? [{ width: 360, height: 780, mobile: true, name: 'v360' }] : [{ width: 360, height: 780, mobile: true, name: 'v360' }, { width: 1280, height: 800, mobile: false, name: 'v1280' }])) {
    const { context, page, errors, shot } = await session({ ...view, video: true });
    await page.goto(`${UI}/friends/cards/slot/forge`);
    await spinButton(page).waitFor({ timeout: 30_000 });
    await page.waitForTimeout(500);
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
      }
      await route.fulfill({ response, json });
    });
    for (const [label, fixture] of Object.entries(fixtures)) {
      if (only && only !== label) continue;
      queue = [JSON.parse(JSON.stringify({ ...fixture, bet: 20 }))];
      await page.evaluate(() => { window.__longTasks = []; });
      if (label === 'top') await page.getByRole('button', { name: /nhanh/i }).click();
      await spinButton(page).click();
      await page.waitForTimeout(1200);
      await shot(`${label}-landing`);
      if (label === 'free') {
        // Two Moons are down early in this fixture: the remaining columns land one by one, each blazing first.
        await page.locator('.slot-col.is-blazing').first().waitFor({ timeout: 10_000 });
        assert.equal(await page.locator('.slot-col.is-blazing').count(), 1, 'exactly one column blazes at a time');
        await shot(`${label}-blaze`);
        await page.locator('.slot-overlay--freeIntro').waitFor({ timeout: 60_000 });
        await shot(`${label}-intro`);
        // The banner waits for the player: nothing moves until Quay ngay is pressed.
        await page.waitForTimeout(2500);
        assert.equal(await page.locator('.slot-free-counter.is-visible').count(), 0, 'free spins do not start before Quay ngay');
        assert.equal(await page.locator('.slot-overlay--freeIntro').count(), 1, 'the banner stays up');
        await page.getByRole('button', { name: 'Quay ngay' }).click();
        await page.locator('.slot-free-counter.is-visible').waitFor({ timeout: 20_000 });
        await page.waitForTimeout(2500);
        await shot(`${label}-spinning`);
      }
      if (label === 'chain') {
        await page.locator('.slot-mult__step.is-active:nth-child(n+4)').waitFor({ timeout: 30_000 });
        await shot(`${label}-multiplier`);
      }
      if (label === 'max') {
        await page.locator('.slot-overlay--freeIntro').waitFor({ timeout: 60_000 });
        await page.getByRole('button', { name: 'Quay ngay' }).click();
        // 12 000x is the top celebration, not a capped 'max win'.
        await page.locator('.slot-overlay--super').waitFor({ timeout: 240_000 });
        assert.equal(await page.locator('.slot-overlay--maxWin').count(), 0);
        await page.locator('.slot-overlay--super .slot-overlay__multiple', { hasText: '12.000' }).waitFor({ timeout: 10_000 });
        await shot(`${label}-overlay`);
      } else if (label === 'free') {
        await page.locator('.slot-overlay--freeOutro').waitFor({ timeout: 240_000 });
        await shot(`${label}-outro`);
      } else if (label === 'chain') {
        await page.locator('.slot-overlay--celebration').waitFor({ timeout: 60_000 });
        await shot(`${label}-celebration`);
      } else if (label === 'top') {
        await page.locator('.slot-overlay--freeIntro').waitFor({ timeout: 60_000 });
        await page.getByRole('button', { name: 'Quay ngay' }).click();
        await page.locator('.slot-mult__step:nth-child(11).is-active').waitFor({ timeout: 300_000 });
        await shot(`${label}-x1024`);
        await page.locator('.slot-overlay--freeOutro, .slot-overlay--maxWin, .slot-overlay--celebration').first().waitFor({ timeout: 300_000 });
        await shot(`${label}-outro`);
      }
      await waitIdle(page, 400_000);
      if (label === 'top') await page.getByRole('button', { name: /nhanh/i }).click();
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
    await page.goto(`${UI}/friends/cards/slot/forge`);
    await spinButton(page).waitFor({ timeout: 60_000 });
    await page.waitForTimeout(800);
    // Warm-up spin: audio context creation, first-paint caches and lazy code paths stay out of the measurement.
    await spinButton(page).click();
    await waitIdle(page, 120_000);
    await page.waitForTimeout(500);
    await page.route('**/slot/spins', async route => {
      const response = await route.fetch();
      const json = await response.json();
      json.data.spin.script = JSON.parse(JSON.stringify({ ...fixtures.chain, bet: 20 }));
      json.data.spin.payout = fixtures.chain.totalWin;
      await route.fulfill({ response, json });
    });
    await page.evaluate(() => { window.__longTasks = []; });
    const tracePath = path.join(shots, 'trace-throttled.json');
    await browser.startTracing(page, { path: tracePath, screenshots: false, categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'v8.execute', 'blink.user_timing'] });
    await spinButton(page).click();
    await waitIdle(page, 120_000);
    await browser.stopTracing();
    const longTasks = await page.evaluate(() => window.__longTasks);
    report.longTasks['throttled-4x-chain'] = { count: longTasks.length, max: Math.max(0, ...longTasks) };
    // Break the longest tasks down by what ran inside them.
    const trace = JSON.parse(await readFile(tracePath, 'utf8'));
    const events = (trace.traceEvents ?? trace).filter(e => e.ph === 'X' && typeof e.dur === 'number');
    const tasks = events.filter(e => e.name === 'RunTask' && e.dur > 50_000).sort((a, b) => b.dur - a.dur).slice(0, 6);
    for (const task of tasks) {
      const inside = events.filter(e => e.tid === task.tid && e.ts >= task.ts && e.ts + e.dur <= task.ts + task.dur && e !== task);
      const byName = new Map();
      for (const e of inside) {
        const key = e.name === 'FunctionCall' || e.name === 'EventDispatch' || e.name === 'TimerFire' || e.name === 'FireAnimationFrame' ? `${e.name}${e.args?.data?.functionName ? ':' + e.args.data.functionName : ''}${e.args?.data?.type ? ':' + e.args.data.type : ''}` : e.name;
        byName.set(key, (byName.get(key) ?? 0) + e.dur);
      }
      const top = [...byName.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k}=${Math.round(v / 1000)}ms`).join(', ');
      console.log(`long task ${Math.round(task.dur / 1000)}ms: ${top}`);
    }
    assert.deepEqual(errors, []);
    await context.close();
  }

  await writeFile(path.join(shots, 'result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report.longTasks, null, 2));
  console.log(`Ember Slot browser check passed. ${report.screenshots.length} screenshots, ${report.videos.length} videos in ${shots}`);
} catch (error) {
  console.error('SLOT BROWSER CHECK FAILED:', error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  stopAll();
}
