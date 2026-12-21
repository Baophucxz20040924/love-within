// Derby Lửa browser check against a real local backend (loopback MongoDB, mock providers), phone and laptop viewports.
// Plays real rounds through the UI: chips on Nhà and Hòa, Khách refused once Nhà is backed, the cards turned on the
// server's reveal time (browser and API share this machine's clock), the balance held until the result shows, the
// road and the in-browser seed check, "Đặt lại" and "Gấp đôi", mute remembered, no console errors.
// Usage (from repo root): node frontend/tests/cards/derby-browser.mjs --local-mock-runtime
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
const require = createRequire(import.meta.url);
const tooling = process.env.LW_PW_HOME || path.join(os.tmpdir(), 'lw_pw');
const { chromium } = createRequire(path.join(tooling, 'package.json'))('playwright-core');
const executablePath = process.env.CHROME || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
// Its own ports, so it never runs against a dev server (npm run dev on 4000 and 5173) or its database.
const API_PORT = process.env.LW_DBY_API_PORT || '4400';
const UI_PORT = process.env.LW_DBY_UI_PORT || '5573';
const API = `http://127.0.0.1:${API_PORT}/api`;
const UI = `http://localhost:${UI_PORT}`;
const shots = path.join(os.tmpdir(), 'lw_derby');
await mkdir(shots, { recursive: true });

/** Mirrors derbyLogic.ts: when each card turns and the result shows, measured from the reveal. */
const FLIP_HOME_MS = 250;
const FLIP_AWAY_MS = 1_650;
const RESULT_MS = 2_650;
const SLACK_MS = 350;
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const WINNER = { home: 'Nhà thắng', draw: 'Hòa', away: 'Khách thắng' };
const payoutFor = (stakes, winner) => (winner === 'draw' ? stakes.draw * 12 + Math.floor(stakes.home / 2) + Math.floor(stakes.away / 2) : stakes[winner] * 2);

const children = [];
const runtime = {
  // A throwaway database on the private test mongod (never the dev database); LW_TEST_MONGO points elsewhere.
  PORT: API_PORT, LW_TEST_API_ORIGIN: `http://127.0.0.1:${API_PORT}`, MONGODB_URI: process.env.LW_TEST_MONGO || `mongodb://127.0.0.1:27555/lw_derby_browser_${Date.now()}`, NODE_ENV: 'test',
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'true', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: '5000',
  DERBY_BETTING_MS: '9000', DERBY_LOCK_MS: '600', DERBY_SHOW_MS: '5000',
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
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** Drags with the mouse from the middle of one element to the middle of another (a chip, a stack, a spot). */
async function dragTo(page, from, to) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 14, a.y + a.height / 2 - 14, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  assert.equal(await page.locator('.dby-ghost').count(), 1, 'a chip follows the pointer');
  await page.mouse.up();
}
/** Polls until `read()` deep-equals `want`. */
async function becomes(read, want, label) {
  let last;
  for (let i = 0; i < 40; i++) {
    last = await read();
    if (JSON.stringify(last) === JSON.stringify(want)) return;
    await sleep(150);
  }
  throw new Error(`${label}: ${JSON.stringify(last)}, wanted ${JSON.stringify(want)}`);
}

/** Runs in the page: every frame, note the stage, which cards are face up, the balance and the round hash. */
function instrument() {
  window.__dby = [];
  const loop = () => {
    const pitch = document.querySelector('.dby-pitch');
    if (pitch) {
      const cards = [...pitch.querySelectorAll('.dby-card')].map(card => card.classList.contains('is-up'));
      const row = {
        stage: pitch.dataset.stage, home: cards[0] ?? false, away: cards[1] ?? false,
        balance: document.querySelector('.dby-balance strong')?.textContent ?? '',
        result: document.querySelector('.dby-result strong')?.textContent ?? '',
      };
      const last = window.__dby[window.__dby.length - 1];
      if (!last || Object.keys(row).some(key => row[key] !== last[key])) window.__dby.push({ ...row, at: Date.now() });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

let browser;
try {
  // Never run against something already answering on these ports: this check starts its own backend and Vite.
  for (const url of [`${API}/health`, UI]) {
    const busy = await fetch(url, { signal: AbortSignal.timeout(1_500) }).then(() => true, () => false);
    if (busy) throw new Error(`${url} already answers. This check needs ports ${API_PORT} and ${UI_PORT} for its own backend and Vite (set LW_DBY_API_PORT / LW_DBY_UI_PORT).`);
  }
  const backend = run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  const vite = run(process.execPath, [path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--config', 'tests/cards/vite.test-ports.config.mjs', '--port', UI_PORT, '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backend.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const email = `derby-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'DerbyUi!2026pass', displayName: 'Striker' }) });
  const registered = await r.json();
  assert.equal(r.status, 201, JSON.stringify(registered));
  const tokens = registered.data;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${tokens.accessToken}` };
  r = await fetch(`${API}/friends/join`, { method: 'POST', headers, body: '{}' });
  assert(r.status < 300, `join ${r.status}`);
  const initial = await (await fetch(`${API}/friends/cards/state`, { headers })).json();
  r = await fetch(`${API}/friends/cards/onboard`, { method: 'POST', headers, body: JSON.stringify({ operationId: randomUUID(), expectedRevision: initial.data.revision }) });
  assert(r.ok, `onboard ${r.status}`);
  const api = async route => {
    const response = await fetch(`${API}/friends/cards${route}`, { headers });
    const json = await response.json();
    assert(response.ok, `${route}: ${response.status} ${JSON.stringify(json.error)}`);
    return json.data;
  };

  browser = await chromium.launch({ executablePath, headless: process.env.LW_HEADED !== '1' });
  for (const view of [{ width: 390, height: 844, mobile: true, name: 'phone' }, { width: 1280, height: 860, mobile: false, name: 'laptop' }]) {
    const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.mobile ? 2 : 1, isMobile: view.mobile, hasTouch: view.mobile, locale: 'vi-VN', serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.addInitScript(instrument);
    await page.goto(`${UI}/login`);
    await page.evaluate(t => {
      localStorage.setItem('lw.sessionGeneration', JSON.stringify({ id: crypto.randomUUID(), tokens: t }));
      localStorage.setItem('lw.accessToken', t.accessToken);
      localStorage.setItem('lw.refreshToken', t.refreshToken);
      localStorage.setItem('lw.space', 'friends');
    }, tokens);
    const shot = label => page.screenshot({ path: path.join(shots, `${view.name}-${label}.png`) });

    // From the Ember Duel hub through the Casino lobby.
    await page.goto(`${UI}/friends/cards`);
    await page.getByRole('link', { name: /^Casino/ }).waitFor({ timeout: 30_000 });
    await shot('0-hub');
    await page.getByRole('link', { name: /^Casino/ }).click();
    await page.getByRole('link', { name: 'Chơi Derby Lửa' }).waitFor({ timeout: 30_000 });
    await shot('0-casino');
    await page.getByRole('link', { name: 'Chơi Derby Lửa' }).click();
    await page.waitForURL('**/friends/cards/casino/derby');
    await page.locator('.dby-pitch').waitFor({ timeout: 30_000 });
    await shot('0-open');

    // A betting window with time to spare.
    const fresh = async (spare = 3_500) => {
      for (;;) {
        const state = await api('/derby/state');
        if (state.round.phase === 'betting' && Date.parse(state.round.lockAt) - Date.now() > spare) return state;
        await sleep(300);
      }
    };
    let state = await fresh();
    await page.waitForFunction(id => document.querySelector('.dby-pitch')?.dataset.stage === 'betting' && document.querySelector('.dby-link')?.textContent.includes(id.slice(-6)), state.round.id, { timeout: 15_000 });
    const before = state.ember;
    await page.getByRole('radio', { name: 'Chip 100 Ember' }).click();
    const spot = name => page.locator(`.dby-spot--${name}`);
    await spot('home').click();
    await spot('home').click();
    await spot('draw').click();
    await page.waitForFunction(() => document.querySelectorAll('.dby-spot small').length === 0, null, { timeout: 10_000 });
    const placed = await api('/derby/state');
    const stakes = placed.bets.filter(bet => bet.status !== 'cancelled').reduce((sum, bet) => ({ home: sum.home + bet.stakes.home, draw: sum.draw + bet.stakes.draw, away: sum.away + bet.stakes.away }), { home: 0, draw: 0, away: 0 });
    assert.deepEqual(stakes, { home: 200, draw: 100, away: 0 }, 'three chips on the server');
    assert.equal(placed.ember, before - 300);
    assert.equal(await spot('home').locator('.dby-spot__stake').innerText(), '200');
    assert.equal(await spot('away').isDisabled(), true, 'Khách closes once Nhà is backed');
    assert.match(await spot('away').getAttribute('aria-label'), /Bạn đã chọn Nhà/);
    assert.equal(Number((await page.locator('.dby-balance strong').innerText()).replace(/\D/g, '')), before - 300);
    await shot('1-bets');

    // The reveal: Nhà turns, then Khách, then the result; the balance waits for it.
    const roundId = state.round.id;
    const revealAt = Date.parse(state.round.revealAt);
    await page.locator('.dby-pitch[data-stage="result"]').waitFor({ timeout: 20_000 });
    await shot('2-result');
    await sleep(400);
    const rows = await page.evaluate(() => window.__dby);
    const settled = (await api('/derby/history')).rounds.find(item => item.id === roundId);
    assert(settled?.result, 'the round is in the road');
    const firstHome = rows.find(row => row.at >= revealAt - 1000 && row.home);
    const firstAway = rows.find(row => row.at >= revealAt - 1000 && row.away);
    const firstResult = rows.find(row => row.at >= revealAt - 1000 && row.stage === 'result');
    for (const [label, row, target] of [['Nhà', firstHome, FLIP_HOME_MS], ['Khách', firstAway, FLIP_AWAY_MS], ['result', firstResult, RESULT_MS]]) {
      assert(row, `${label} shown`);
      const late = row.at - revealAt - target;
      assert(late >= -40 && late <= SLACK_MS, `${label} at +${row.at - revealAt} ms, expected about +${target} ms`);
    }
    const paid = payoutFor(stakes, settled.result.winner);
    const shownBefore = rows.filter(row => row.at >= revealAt && row.at < firstResult.at).map(row => Number(row.balance.replace(/\D/g, '')));
    assert(shownBefore.every(value => value === before - 300), `balance held until the result: ${[...new Set(shownBefore)].join(', ')}`);
    await page.waitForFunction(value => Number(document.querySelector('.dby-balance strong')?.textContent.replace(/\D/g, '')) === value, before - 300 + paid, { timeout: 5_000 });
    assert.equal(await page.locator('.dby-result strong').innerText(), WINNER[settled.result.winner]);
    assert.equal(await page.getByRole('img', { name: `Lá Nhà: ${RANKS[settled.result.home]}` }).count(), 1, 'the home card shows its rank');
    assert.equal(await spot(settled.result.winner).getAttribute('data-outcome'), 'win');
    console.log(`${view.name}: ${RANKS[settled.result.home]} vs ${RANKS[settled.result.away]} → ${settled.result.winner}, paid ${paid}; flips at +${firstHome.at - revealAt}/+${firstAway.at - revealAt} ms, result +${firstResult.at - revealAt} ms`);

    // The road gets the round once the result is shown; its seed checks out in the browser.
    const bead = page.locator('.dby-bead.is-last');
    await bead.waitFor({ timeout: 10_000 });
    await bead.click();
    const dialog = page.getByRole('dialog', { name: new RegExp(`Kiểm chứng vòng #${roundId.slice(-6)}`) });
    await dialog.getByText('Seed khớp hash đã công bố').waitFor({ timeout: 10_000 });
    await shot('3-fairness');
    await dialog.getByRole('button', { name: 'Đóng' }).click();

    // Next round: "Đặt lại" puts the same stakes back, "Gấp đôi" doubles them.
    state = await fresh(7_500);
    await page.waitForFunction(id => document.querySelector('.dby-link')?.textContent.includes(id.slice(-6)), state.round.id, { timeout: 15_000 });
    await page.getByRole('button', { name: /Đặt lại/ }).click();
    await page.waitForFunction(() => document.querySelector('.dby-spot--home .dby-spot__stake')?.textContent === '200', null, { timeout: 10_000 });
    await page.getByRole('button', { name: /Gấp đôi/ }).click();
    await page.waitForFunction(() => document.querySelector('.dby-spot--home .dby-spot__stake')?.textContent === '400' && !document.querySelector('.dby-spot small'), null, { timeout: 10_000 });
    const again = await api('/derby/state');
    const total = again.bets.filter(bet => bet.status !== 'cancelled').reduce((sum, bet) => sum + bet.amount, 0);
    assert.equal(total, 600, 'repeat 300 + double 300');
    await shot('4-repeat-double');

    // Drag and undo: a chip dragged onto Hòa, the Nhà stack dragged across to Khách, then "Hoàn tác" three times
    // (the move, the dragged chip, the doubling) leaves the repeat alone, with its Ember back.
    const sides = async () => (await api('/derby/state')).bets.filter(bet => bet.status !== 'cancelled')
      .reduce((sum, bet) => ({ home: sum.home + bet.stakes.home, draw: sum.draw + bet.stakes.draw, away: sum.away + bet.stakes.away }), { home: 0, draw: 0, away: 0 });
    await dragTo(page, page.getByRole('radio', { name: 'Chip 100 Ember' }), spot('draw'));
    await becomes(sides, { home: 400, draw: 300, away: 0 }, 'chip dragged onto Hòa');
    await dragTo(page, spot('home').locator('.dby-spot__stake'), spot('away'));
    await becomes(sides, { home: 0, draw: 300, away: 400 }, 'Nhà moved across to Khách');
    await shot('4b-moved');
    for (const [want, label] of [[{ home: 400, draw: 300, away: 0 }, 'the move'], [{ home: 400, draw: 200, away: 0 }, 'the dragged chip'], [{ home: 200, draw: 100, away: 0 }, 'the doubling']]) {
      await page.getByRole('button', { name: /Hoàn tác/ }).click();
      await becomes(sides, want, `undo ${label}`);
    }
    assert.equal((await api('/derby/state')).ember, again.ember + 300, 'the doubling and the dragged chip came back');

    // "Của tôi" lists the first round with what it paid.
    await page.getByRole('button', { name: 'Của tôi' }).click();
    await page.locator('.dby-mine__row').first().waitFor();
    assert((await page.locator('.dby-mine__row').count()) >= 1);
    await page.getByRole('button', { name: 'Vòng này' }).click();

    // Mute is remembered.
    await page.getByRole('button', { name: 'Tắt âm thanh' }).click();
    assert.equal(await page.evaluate(() => localStorage.getItem('lw.derby.muted')), '1');
    await page.getByRole('button', { name: 'Bật âm thanh' }).click();

    // Let this round finish so the next viewport starts clean.
    await page.locator('.dby-pitch[data-stage="result"]').waitFor({ timeout: 20_000 });
    assert.deepEqual(errors, [], `console errors:\n${errors.join('\n')}`);
    await context.close();
  }
  console.log(`Derby Lửa browser check passed. Screens in ${shots}`);
} catch (error) {
  console.error('DERBY BROWSER CHECK FAILED:', error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  stopAll();
}
