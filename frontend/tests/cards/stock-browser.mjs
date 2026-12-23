// Sàn Ember browser check against a real local backend (private MongoDB, mock providers, NODE_ENV=test so sessions
// can be steered). Sessions cycle through a close of +18 %, a plain session and a crash to −100 %. Each round the
// player puts chips on Lên and Xuống through the UI. In the first round one chip is dragged from the rail onto Lên,
// a stack is dragged from Xuống across to Lên, then "Hoàn tác" twice moves it back and takes the last slip back.
// The chart, both spots, the chips and the buttons fit on one screen. Checks: the Casino lobby, nothing of the
// session showing during betting, the chart moving live on the server's clock (and as candles), the balance held
// until the chart reaches the close, every payout equal to the formula, the spots lit, the seed check of the plain
// session (all 201 points recomputed), no sideways scrolling, mute, "Của tôi", no console errors.
// Usage (from repo root): node frontend/tests/cards/stock-browser.mjs --local-mock-runtime
// LW_STOCK_PHONE=1 runs it on a 390px phone. LW_TEST_MONGO overrides the database (default: the private mongod on 27555).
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
// Its own ports, so it runs next to a dev server (npm run dev on 4000 and 5173) without touching it.
const API_PORT = process.env.LW_SK_API_PORT || '4500';
const UI_PORT = process.env.LW_SK_UI_PORT || '5673';
const API = `http://127.0.0.1:${API_PORT}/api`;
const UI = `http://localhost:${UI_PORT}`;
const PHONE = process.env.LW_STOCK_PHONE === '1';
const shots = path.join(os.tmpdir(), 'lw_stock');
await mkdir(shots, { recursive: true });

const CHIP = 100;
const LAG = 900;
const children = [];
const runtime = {
  PORT: API_PORT, LW_TEST_API_ORIGIN: `http://127.0.0.1:${API_PORT}`, NODE_ENV: 'test',
  MONGODB_URI: process.env.LW_TEST_MONGO || `mongodb://127.0.0.1:27555/lw_stock_browser_${Date.now()}`,
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'true', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: '5000',
  STOCK_BETTING_MS: '14000', STOCK_SESSION_MS: '8000', STOCK_TEST_FORCE: '+18|*|-100',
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
const stakesOf = state => {
  const sum = {};
  for (const bet of state.bets) if (bet.status !== 'cancelled') for (const [side, value] of Object.entries(bet.stakes)) if (value) sum[side] = (sum[side] ?? 0) + value;
  return Object.fromEntries(Object.entries(sum).sort(([a], [b]) => a.localeCompare(b)));
};
const until = async (ms, label) => { const wait = ms - Date.now(); if (wait > 0) await sleep(wait); else if (wait < -60_000) throw new Error(`${label} long past`); };
/** The formula (backend/src/services/stock/logic.ts): each side between 0 and 2× its stake, rounded down. */
const sidePayout = (side, stake, close, open) => {
  if (!stake) return 0;
  const capped = Math.min(Math.max(close, 0), 2 * open);
  return Number((BigInt(stake) * BigInt(side === 'up' ? capped : 2 * open - capped)) / BigInt(open));
};
const digits = text => Number(String(text).replace(/\D/g, ''));

/** Runs in the page: every frame, note the stage, the balance, the ticker, the close banner and sideways overflow. */
function instrument() {
  window.__sk = [];
  const loop = () => {
    const stage = document.querySelector('.sk-stage');
    if (stage) {
      const row = {
        stage: stage.dataset.stage,
        balance: document.querySelector('.dby-balance strong')?.textContent ?? '',
        price: document.querySelector('.sk-ticker__price')?.textContent ?? '',
        close: Boolean(document.querySelector('.sk-close')),
        live: Boolean(document.querySelector('.sk-chart[data-live]')),
        overflow: document.documentElement.scrollWidth - window.innerWidth > 0,
      };
      const last = window.__sk[window.__sk.length - 1];
      if (!last || Object.keys(row).some(key => row[key] !== last[key])) window.__sk.push({ ...row, at: Date.now() });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

let browser;
try {
  for (const url of [`${API}/health`, UI]) {
    const busy = await fetch(url, { signal: AbortSignal.timeout(1_500) }).then(() => true, () => false);
    if (busy) throw new Error(`${url} already answers. This check needs ports ${API_PORT} and ${UI_PORT} (set LW_SK_API_PORT / LW_SK_UI_PORT).`);
  }
  const backend = run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  const vite = run(process.execPath, [path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--config', 'tests/cards/vite.test-ports.config.mjs', '--port', UI_PORT, '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backend.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const email = `stock-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'StockUi!2026pass', displayName: 'Trader' }) });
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
  const view = PHONE ? { width: 390, height: 844, mobile: true, name: 'phone' } : { width: 1280, height: 860, mobile: false, name: 'laptop' };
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
  const shot = async (label, top = false) => {
    if (top) await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(shots, `${view.name}-${label}.png`), fullPage: label.endsWith('full') });
  };

  // Hub → Casino → Sàn Ember.
  await page.goto(`${UI}/friends/cards`);
  await page.getByRole('link', { name: /^Casino/ }).click();
  await page.getByRole('link', { name: 'Chơi Sàn Ember' }).waitFor({ timeout: 30_000 });
  assert(await page.locator('.casino-card').count() >= 5, 'Sàn Ember joins the Casino');
  await shot('0-casino');
  await page.getByRole('link', { name: 'Chơi Sàn Ember' }).click();
  await page.locator('.sk-stage').waitFor({ timeout: 30_000 });
  assert.equal(await page.locator('.sk-spot').count(), 2, 'two order spots');
  await page.getByRole('radio', { name: `Chip ${CHIP} Ember` }).click();
  // One screen: the chart, both spots, the chips and the buttons, without scrolling.
  const fit = await page.evaluate(() => {
    window.scrollTo(0, 0);
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    return { chart: box('.sk-chart').top, spots: box('.sk-spots').bottom, chips: box('.dby-chips').bottom, actions: box('.sk-table .dby-actions').bottom, height: window.innerHeight };
  });
  for (const part of ['spots', 'chips', 'actions']) assert(fit[part] <= fit.height, `${part} ends at ${Math.round(fit[part])}px, the screen is ${fit.height}px`);
  assert(fit.chart >= 0);
  const spot = side => page.locator(`.sk-spot--${side}`);
  const drag = async (from, to, label) => {
    const a = await from.boundingBox();
    const b = await to.boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 14, a.y + a.height / 2 - 14, { steps: 3 });
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
    assert.equal(await page.locator('.dby-ghost').count(), 1, `${label}: a chip follows the pointer`);
    assert.equal(await to.getAttribute('data-drop-over'), 'true', `${label}: the spot under it is marked`);
    // No scrolling here: the page must stay put under the finger until the drop.
    if (label === 'stack') await shot('1-dragging');
    await page.mouse.up();
  };
  const stakesBecome = async (want, label) => {
    for (let i = 0; i < 40; i++) {
      const state = await api('/stock/state');
      if (JSON.stringify(stakesOf(state)) === JSON.stringify(want)) return state;
      await sleep(150);
    }
    const toasts = await page.locator('[role="alert"], [role="status"]').allInnerTexts().catch(() => []);
    await shot(`fail-${label.replace(/\W+/g, '-')}`);
    throw new Error(`${label}: stakes ${JSON.stringify(stakesOf(await api('/stock/state')))}, wanted ${JSON.stringify(want)}; on screen: ${toasts.join(' | ')}; console: ${errors.join(' | ')}`);
  };
  const settled = () => page.waitForFunction(() => !document.querySelector('.sk-spot__stake small'), null, { timeout: 10_000 });

  const played = new Map();
  for (let roundNo = 0; roundNo < 7 && played.size < 3; roundNo++) {
    let state;
    for (;;) {
      state = await api('/stock/state');
      if (state.round.phase === 'betting' && Date.parse(state.round.lockAt) - Date.now() > (roundNo === 0 ? 11_000 : 6_000)) break;
      await sleep(300);
    }
    const roundId = state.round.id;
    await page.waitForFunction(id => document.querySelector('.dby-link')?.textContent.includes(id.slice(-6)), roundId, { timeout: 15_000 });
    assert.deepEqual([state.round.tier, state.round.points, state.round.close, state.round.fairness.serverSeed], [null, [], null, null], 'nothing of the session before it opens');
    assert.equal(await page.locator('.sk-chart[data-live]').count(), 0, 'no live line while betting');
    let want;
    if (roundNo === 0) {
      // A chip dragged from the rail onto Lên; two taps on Xuống; the Xuống stack dragged across; undone twice.
      await page.evaluate(() => window.scrollTo(0, 0));
      await drag(page.getByRole('radio', { name: `Chip ${CHIP} Ember` }), spot('up'), 'chip');
      await stakesBecome({ up: CHIP }, 'chip dropped on Lên');
      await spot('down').click();
      await stakesBecome({ down: CHIP, up: CHIP }, 'tap right after the drop counts');
      await spot('down').click();
      await settled();
      await stakesBecome({ down: 2 * CHIP, up: CHIP }, 'second tap on Xuống');
      await page.evaluate(() => window.scrollTo(0, 0));
      await drag(spot('down').locator('.sk-spot__stake'), spot('up'), 'stack');
      await stakesBecome({ up: 3 * CHIP }, 'the Xuống stack moved to Lên');
      const beforeUndo = (await api('/stock/state')).ember;
      await page.getByRole('button', { name: /Hoàn tác/ }).click();
      await stakesBecome({ down: 2 * CHIP, up: CHIP }, 'undo puts it back on Xuống');
      await page.getByRole('button', { name: /Hoàn tác/ }).click();
      const undone = await stakesBecome({ down: CHIP, up: CHIP }, 'undo takes the last slip back');
      assert.equal(undone.ember, beforeUndo + CHIP, 'its Ember came back');
      // One more on Lên.
      await spot('up').click();
      want = { down: CHIP, up: 2 * CHIP };
    } else {
      await spot('up').click();
      await spot('down').click();
      want = { down: CHIP, up: CHIP };
    }
    await settled();
    const placed = await stakesBecome(want, 'stakes before the lock');
    const afterBets = placed.ember;
    if (roundNo === 0) { await shot('1-bets'); if (PHONE) await shot('1-bets-full'); }

    // The bell, then the session runs live: the line appears on the server's clock and moves.
    await until(Date.parse(state.round.startAt) + LAG + 400, 'trading');
    assert.equal(await page.locator('.sk-stage').getAttribute('data-stage'), 'trading');
    assert.equal(await page.locator('.sk-chart[data-live]').count(), 1);
    const mid = await api('/stock/state');
    assert(mid.round.tier, 'the mood shows from the opening');
    assert.equal(await page.locator('.sk-tier').count(), 1);
    assert.equal(mid.round.close, null);
    if (!played.size) await shot('2-trading', true);
    if (roundNo === 1) {
      await page.locator('.sk-view').click();
      await page.waitForFunction(() => document.querySelectorAll('.sk-candle').length > 0, null, { timeout: 3_000 });
      await shot('2-candles', true);
      await page.locator('.sk-view').click();
    }
    await until(Date.parse(state.round.closeAt) - 800, 'near the close');
    if (!played.size) await shot('3-near-close', true);

    // The close: the chart reaches it a moment after the server, then the payouts show.
    await page.locator('.sk-close').waitFor({ timeout: 10_000 });
    const shownAt = Date.now();
    await sleep(600);
    const done = await api('/stock/state');
    const { round } = await api(`/stock/rounds/${roundId}`);
    const pct = ((round.close - round.open) / round.open) * 100;
    const kind = round.close === 118_000 ? 'up18' : round.close === 0 ? 'crash' : 'plain';
    const expected = sidePayout('up', want.up, round.close, round.open) + sidePayout('down', want.down, round.close, round.open);
    const paid = done.bets.filter(bet => bet.status === 'settled').reduce((sum, bet) => sum + bet.payout, 0);
    assert.equal(paid, expected, `${kind}: paid ${paid}, the formula gives ${expected}`);
    if (kind === 'up18') assert.equal(expected, Math.floor(want.up * 1.18) + Math.floor(want.down * 0.82));
    if (kind === 'crash') assert.equal(expected, 2 * want.down);
    assert.equal(done.ember, afterBets + expected);
    assert.equal(round.points.length, 201);
    const closeText = await page.locator('.sk-close strong').innerText();
    // Rounded the way the page formats it (Intl rounds the shortest decimal form: 4,765 % shows as 4,77 %).
    assert.equal(digits(closeText), digits(Math.abs(pct).toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })), `${kind}: the banner shows ${closeText}`);
    const late = shownAt - Date.parse(round.closeAt);
    assert(late >= LAG - 200 && late <= LAG + 1_200, `${kind}: the chart reached the close ${late} ms after the server`);

    const rows = await page.evaluate(() => window.__sk);
    const session = rows.filter(row => row.at >= Date.parse(round.startAt) + LAG + 100 && row.at < Date.parse(round.closeAt) + LAG - 100);
    const prices = new Set(session.map(row => row.price));
    assert(prices.size >= 20, `${kind}: the price moved live (${prices.size} values on screen)`);
    const before = rows.filter(row => row.at >= Date.parse(round.lockAt) && row.at < Date.parse(round.closeAt) + LAG - 100);
    const held = before.map(row => digits(row.balance));
    assert(held.every(value => value === afterBets), `${kind}: balance held until the chart reaches the close (${[...new Set(held)].join(', ')})`);
    assert(!before.some(row => row.close), `${kind}: no close banner before the chart gets there`);
    await page.waitForFunction(value => Number(document.querySelector('.dby-balance strong')?.textContent.replace(/\D/g, '')) === value, afterBets + expected, { timeout: 5_000 });
    const upOutcome = await spot('up').getAttribute('data-outcome');
    const downOutcome = await spot('down').getAttribute('data-outcome');
    // Lit by what the side pays against its stake (a tiny move can round back to the stake: even).
    const litAs = side => { const back = sidePayout(side, want[side], round.close, round.open); return back > want[side] ? 'win' : back < want[side] ? 'lose' : 'even'; };
    assert.equal(upOutcome, litAs('up'), `${kind}: Lên lit`);
    assert.equal(downOutcome, litAs('down'), `${kind}: Xuống lit`);
    assert(!rows.some(row => row.at >= Date.parse(round.openAt) && row.overflow), `${kind}: the page never scrolls sideways`);
    if (!played.has(kind)) { await shot(`4-${kind}-close`, true); await shot(`4-${kind}-close-full`); }

    // The seed check, on the plain session (the forced ones are steered in this test run).
    if (kind === 'plain') {
      await page.locator('.dby-link').click();
      const dialog = page.getByRole('dialog', { name: /Kiểm chứng phiên/ });
      await dialog.locator('.sb-fair__checks').waitFor({ timeout: 20_000 });
      assert.equal(await dialog.locator('.sb-fair__checks li.is-ok').count(), 3, 'hash, mood and all 201 points recomputed');
      await shot('5-fairness');
      await dialog.getByRole('button', { name: 'Đóng' }).click();
    }
    console.log(`round ${roundNo}: ${round.tier}, close ${(round.close / 100).toFixed(2)} (${pct.toFixed(2)} %, ${kind}), news ${round.news ? `${round.news.pct} % at ${round.news.step}` : 'none'}, paid ${expected}`);
    played.set(kind, expected);
  }
  assert.equal(played.size, 3, `played ${[...played.keys()].join(', ')}`);

  // Past sessions; mute is remembered; "Của tôi" lists the rounds; the help.
  assert((await page.locator('.sk-road__item').count()) >= 3);
  await page.getByRole('button', { name: 'Tắt âm thanh' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('lw.stock.muted')), '1');
  await page.getByRole('button', { name: 'Của tôi' }).click();
  assert((await page.locator('.dby-mine__row').count()) >= 3);
  await page.getByRole('button', { name: 'Cách chơi' }).click();
  await page.getByRole('dialog', { name: 'Cách chơi Sàn Ember' }).waitFor();
  await shot('6-help');
  assert.deepEqual(errors, [], `console errors:\n${errors.join('\n')}`);
  console.log(`Sàn Ember browser check passed (${view.name}). Screens in ${shots}`);
} catch (error) {
  console.error('STOCK BROWSER CHECK FAILED:', error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  stopAll();
}
