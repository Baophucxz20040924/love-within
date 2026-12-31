// Lò Thiêng browser check against a real local backend (private MongoDB, mock providers), phone and laptop viewports.
// Two friends: one burns through the UI (the "Đủ …" shortcut, a typed amount, "Để sau" burning nothing), reaches
// titles, takes one off and wears another; the other sees them on the board and on the hub's leaderboard. Checks the
// balance after every burn, a refused amount, locked titles, no sideways scrolling, no console errors.
// Usage (from repo root): node frontend/tests/cards/shrine-browser.mjs --local-mock-runtime
// LW_TEST_MONGO overrides the database (default: the private mongod on 27555, a replica set).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv[2] !== '--local-mock-runtime') throw new Error('Explicit --local-mock-runtime opt-in required');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const backendRequire = createRequire(path.join(root, 'backend', 'package.json'));
const tooling = process.env.LW_PW_HOME || path.join(os.tmpdir(), 'lw_pw');
const { chromium } = createRequire(path.join(tooling, 'package.json'))('playwright-core');
const mongoose = backendRequire('mongoose');
const executablePath = process.env.CHROME || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
const API_PORT = process.env.LW_SHR_API_PORT || '4700';
const UI_PORT = process.env.LW_SHR_UI_PORT || '5873';
const API = `http://127.0.0.1:${API_PORT}/api`;
const UI = `http://localhost:${UI_PORT}`;
const MONGO = process.env.LW_TEST_MONGO || `mongodb://127.0.0.1:27555/lw_shrine_browser_${Date.now()}`;
const START = 380_000_000_000;
const shots = path.join(os.tmpdir(), 'lw_shrine');
await mkdir(shots, { recursive: true });

const children = [];
const runtime = {
  PORT: API_PORT, LW_TEST_API_ORIGIN: `http://127.0.0.1:${API_PORT}`, NODE_ENV: 'test', MONGODB_URI: MONGO,
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'false', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: String(START),
};
function run(args, cwd) {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, BROWSER: 'none', ...runtime }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.logs = '';
  child.stdout.on('data', d => { child.logs += d; });
  child.stderr.on('data', d => { child.logs += d; });
  children.push(child);
  return child;
}
async function waitFor(url, child) {
  const deadline = Date.now() + 90_000;
  for (;;) {
    if (await fetch(url).then(r => r.ok, () => false)) return;
    if (Date.now() > deadline) throw new Error(`${url} did not start\n${child.logs.slice(-1500)}`);
    await new Promise(r => setTimeout(r, 500));
  }
}
async function member(name) {
  const email = `shrine-${name.toLowerCase()}-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'ShrineUi!2026pass', displayName: name }) });
  const body = await r.json();
  assert.equal(r.status, 201, JSON.stringify(body));
  const tokens = body.data;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${tokens.accessToken}` };
  r = await fetch(`${API}/friends/join`, { method: 'POST', headers, body: '{}' });
  assert(r.status < 300, `join ${r.status}`);
  const call = async (route, payload) => {
    const response = await fetch(`${API}/friends/cards${route}`, payload ? { method: 'POST', headers, body: JSON.stringify(payload) } : { headers });
    const json = await response.json();
    return { status: response.status, data: json.data, error: json.error };
  };
  const revision = (await call('/state')).data.revision;
  assert.equal((await call('/onboard', { operationId: randomUUID(), expectedRevision: revision })).status, 200);
  const user = await mongoose.connection.collection('users').findOne({ email });
  return { tokens, call, id: user._id };
}

let browser;
try {
  for (const url of [`${API}/health`, UI]) {
    if (await fetch(url, { signal: AbortSignal.timeout(1_500) }).then(() => true, () => false)) throw new Error(`${url} already answers; this check starts its own.`);
  }
  await mongoose.connect(MONGO, { serverSelectionTimeoutMS: 5_000 });
  const backend = run([backendRequire.resolve('tsx/cli'), 'src/server.ts'], path.join(root, 'backend'));
  const vite = run([path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--config', 'tests/cards/vite.test-ports.config.mjs', '--port', UI_PORT, '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, backend);
  await waitFor(UI, vite);

  const lan = await member('Lan');
  const minh = await member('Minh');
  const [low, high] = [lan.id, minh.id].sort((a, b) => (String(a) < String(b) ? -1 : 1));
  const now = new Date();
  await mongoose.connection.collection('friendships').insertOne({ pairKey: `${low}:${high}`, requesterId: low, recipientId: high, status: 'accepted', acceptedAt: now, createdAt: now, updatedAt: now });

  browser = await chromium.launch({ executablePath, headless: process.env.LW_HEADED !== '1' });
  const open = async (who, view, errors) => {
    const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.mobile ? 2 : 1, isMobile: view.mobile, hasTouch: view.mobile, locale: 'vi-VN', serviceWorkers: 'block' });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`${UI}/login`);
    await page.evaluate(t => {
      localStorage.setItem('lw.sessionGeneration', JSON.stringify({ id: crypto.randomUUID(), tokens: t }));
      localStorage.setItem('lw.accessToken', t.accessToken);
      localStorage.setItem('lw.refreshToken', t.refreshToken);
      localStorage.setItem('lw.space', 'friends');
    }, who.tokens);
    return page;
  };
  const fits = async (page, label) => assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${label}: no sideways scrolling`);
  const ember = async who => (await who.call('/state')).data;

  // Lan, on a phone: from the hub into the fire.
  const errors = [];
  const phone = { width: 390, height: 844, mobile: true };
  const laptop = { width: 1280, height: 860, mobile: false };
  const page = await open(lan, phone, errors);
  await page.goto(`${UI}/friends/cards`);
  const entry = page.getByRole('link', { name: /Lò Thiêng/ });
  await entry.waitFor({ timeout: 30_000 });
  await fits(page, 'hub');
  await entry.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shots, 'phone-0-hub.png') });
  await entry.click();
  await page.waitForURL('**/friends/cards/shrine');
  await page.locator('.shrine-fire').waitFor({ timeout: 30_000 });
  await fits(page, 'shrine');
  await page.screenshot({ path: path.join(shots, 'phone-1-empty.png'), fullPage: true });
  assert.equal(await page.locator('.shrine-tiers li.is-locked').count(), 6, 'every title starts locked');
  const burnButton = page.locator('.shrine-burn .btn-primary');
  assert.equal(await burnButton.isDisabled(), true, 'nothing to burn yet');

  // "Để sau" burns nothing.
  await page.getByRole('button', { name: 'Đủ Tàn Tro' }).click();
  await burnButton.click();
  await page.getByRole('dialog').getByText('không lấy lại được').waitFor();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(shots, 'phone-2-confirm.png') });
  await page.getByRole('button', { name: 'Để sau' }).click();
  assert.equal((await ember(lan)).ember, START);
  // Then for real.
  await burnButton.click();
  await page.getByRole('button', { name: 'Đốt luôn' }).click();
  await page.getByText('Bạn đạt danh hiệu Tàn Tro!').waitFor({ timeout: 10_000 });
  let state = await ember(lan);
  assert.deepEqual([state.ember, state.shrine.burned, state.shrine.title.id], [START - 100_000_000, 100_000_000, 'ash']);

  // More than the balance is refused, by the page and by the server.
  const field = page.locator('.shrine-burn .input');
  await field.fill('999999999999');
  assert.equal(await field.inputValue(), '999.999.999.999');
  assert.equal(await burnButton.isDisabled(), true);
  await page.getByText('Bạn chỉ còn 379,9 tỷ Ember.').waitFor();
  const refused = await lan.call('/shrine/burn', { operationId: randomUUID(), expectedRevision: state.revision, amount: 999_999_999_999 });
  assert.deepEqual([refused.status, refused.error.code], [422, 'CARD_INSUFFICIENT_EMBER']);
  const locked = await lan.call('/shrine/title', { operationId: randomUUID(), expectedRevision: state.revision, titleId: 'king' });
  assert.deepEqual([locked.status, locked.error.code], [422, 'CARD_TITLE_LOCKED']);

  // 349,9 tỷ more: past Phượng Hoàng, straight to the top title.
  await field.fill('349900000000');
  await burnButton.click();
  await page.getByRole('dialog').getByText('Hỏa Vương').waitFor();
  await page.getByRole('button', { name: 'Đốt luôn' }).click();
  await page.getByText('Bạn đạt danh hiệu Hỏa Vương!').waitFor({ timeout: 10_000 });
  state = await ember(lan);
  assert.deepEqual([state.ember, state.shrine.burned, state.shrine.title.id], [START - 350_000_000_000, 350_000_000_000, 'king']);
  await page.locator('.shrine-board li').first().getByText('Lan (bạn)').waitFor();
  assert.equal(await page.locator('.shrine-tiers li.is-locked').count(), 0);
  await fits(page, 'shrine after burning');
  await page.screenshot({ path: path.join(shots, 'phone-3-king.png'), fullPage: true });

  // Titles come off and go on.
  await page.getByRole('button', { name: 'Gỡ', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.shrine-fire .shrine-title'));
  assert.equal((await ember(lan)).shrine.title, null);
  await page.locator('.shrine-tiers li').nth(4).getByRole('button', { name: 'Đeo' }).click();
  await page.locator('.shrine-fire .shrine-title--phoenix').waitFor();
  assert.equal((await ember(lan)).shrine.title.id, 'phoenix');

  // Minh, on a laptop: sees Lan's title on the board and on the hub's leaderboard; burned nothing, so is not listed.
  const other = await open(minh, laptop, errors);
  await other.goto(`${UI}/friends/cards/shrine`);
  const row = other.locator('.shrine-board li');
  await row.first().waitFor({ timeout: 30_000 });
  assert.equal(await row.count(), 1);
  assert.match(await row.first().innerText(), /Lan[\s\S]*Phượng Hoàng[\s\S]*350 tỷ/);
  await fits(other, 'laptop shrine');
  await other.screenshot({ path: path.join(shots, 'laptop-1-shrine.png'), fullPage: true });
  await other.goto(`${UI}/friends/cards`);
  await other.getByRole('link', { name: /Lò Thiêng/ }).waitFor({ timeout: 30_000 });
  await other.screenshot({ path: path.join(shots, 'laptop-0-hub.png') });
  await other.getByRole('button', { name: /Bảng xếp hạng/ }).click();
  await other.locator('.cards-board__list .shrine-title--phoenix').waitFor();
  assert.equal(await other.locator('.cards-board__list .shrine-title').count(), 1, 'only Lan wears one');
  await fits(other, 'laptop hub');
  await other.locator('.cards-board').scrollIntoViewIfNeeded();
  await other.screenshot({ path: path.join(shots, 'laptop-2-board.png') });

  assert.deepEqual(errors, [], 'no console errors');
  console.log(`PASS Lò Thiêng browser check. Screenshots: ${shots}`);
} finally {
  await browser?.close().catch(() => {});
  await mongoose.disconnect().catch(() => {});
  for (const child of children) { try { if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/f', '/t']); else child.kill('SIGTERM'); } catch { /* gone */ } }
}
