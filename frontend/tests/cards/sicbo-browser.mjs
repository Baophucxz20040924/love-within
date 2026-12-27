// Sicbo Ember browser check against a real local backend (private MongoDB, mock providers, NODE_ENV=test so rounds
// can be steered). Rounds cycle through a triple 1-1-1 with Bộ ba 1 struck at 1999:1, a plain round, and 2-3-6 with
// Tổng 11 struck. Each round the player puts a chip on eight spots through the UI. After the shaking the dice wait
// under the bowl: the triple round's bowl is pushed off with the mouse (after a short push that slides back), the
// 2-3-6 round's is tapped (it only wobbles) then opened from the keyboard, the plain round's is left to open by itself.
// In the first round one chip is dragged from the rail onto Xỉu, an extra chip on Chẵn is dragged across to Tổng 4,
// then "Hoàn tác" twice moves it back and takes that slip back. The plate, the board, the chips and the buttons fit
// on one screen. Checks: the Casino lobby, nothing of the round showing early, the bolts on the struck spots, the bowl shaking, the
// balance and the result held until the bowl is off, every payout equal to the rules, the winning spots lit, the seed
// check of the plain round, no sideways scrolling at any stage, mute, "Của tôi", no console errors.
// Usage (from repo root): node frontend/tests/cards/sicbo-browser.mjs --local-mock-runtime
// LW_SICBO_PHONE=1 runs it on a 390px phone. LW_TEST_MONGO overrides the database (default: the private mongod on 27555).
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
const API_PORT = process.env.LW_SB_API_PORT || '4200';
const UI_PORT = process.env.LW_SB_UI_PORT || '5373';
const API = `http://127.0.0.1:${API_PORT}/api`;
const UI = `http://localhost:${UI_PORT}`;
const PHONE = process.env.LW_SICBO_PHONE === '1';
const shots = path.join(os.tmpdir(), 'lw_sicbo');
await mkdir(shots, { recursive: true });

const CHIP = 10;
const BETS = ['small', 'big', 'odd', 'triple1', 'total11', 'single2', 'combo23', 'anyTriple'];
const children = [];
const runtime = {
  PORT: API_PORT, LW_TEST_API_ORIGIN: `http://127.0.0.1:${API_PORT}`, NODE_ENV: 'test',
  MONGODB_URI: process.env.LW_TEST_MONGO || `mongodb://127.0.0.1:27555/lw_sicbo_browser_${Date.now()}`,
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'true', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: '5000',
  SICBO_BETTING_MS: '8000', SICBO_PEEK_MS: '9000', SICBO_TEST_FORCE: '1-1-1/triple1|*|2-3-6/total11',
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
/** The player's Ember on each spot this round (open and settled slips). */
const stakesOf = state => {
  const sum = {};
  for (const bet of state.bets) if (bet.status !== 'cancelled') for (const [spot, value] of Object.entries(bet.stakes)) if (value) sum[spot] = (sum[spot] ?? 0) + value;
  return Object.fromEntries(Object.entries(sum).sort(([a], [b]) => a.localeCompare(b)));
};
const until = async (ms, label) => { const wait = ms - Date.now(); if (wait > 0) await sleep(wait); else if (wait < -60_000) throw new Error(`${label} long past`); };

/** The rules (backend/src/services/sicbo/logic.ts), to check what the server paid. */
const TOTAL_ODDS = { 4: 50, 5: 20, 6: 15, 7: 12, 8: 8, 9: 6, 10: 6, 11: 6, 12: 6, 13: 8, 14: 12, 15: 15, 16: 20, 17: 50 };
function winOdds(spot, dice, strikes) {
  const sum = dice[0] + dice[1] + dice[2];
  const triple = dice[0] === dice[1] && dice[1] === dice[2];
  const strike = strikes.find(item => item.spot === spot);
  const count = face => dice.filter(value => value === face).length;
  if (spot === 'small') return !triple && sum <= 10 ? 1 : 0;
  if (spot === 'big') return !triple && sum >= 11 ? 1 : 0;
  if (spot === 'odd') return !triple && sum % 2 === 1 ? 1 : 0;
  if (spot === 'even') return !triple && sum % 2 === 0 ? 1 : 0;
  if (spot === 'anyTriple') return triple ? strike?.odds ?? 30 : 0;
  const n = Number(spot.replace(/^\D+/, ''));
  if (spot.startsWith('total')) return sum === n ? strike?.odds ?? TOTAL_ODDS[n] : 0;
  if (spot.startsWith('single')) { const hits = count(n); return hits === 0 ? 0 : hits === 1 ? 1 : hits === 2 ? strike?.odds ?? 2 : strike?.odds3 ?? 3; }
  if (spot.startsWith('double')) return count(n) >= 2 ? strike?.odds ?? 8 : 0;
  if (spot.startsWith('triple')) return count(n) === 3 ? strike?.odds ?? 150 : 0;
  if (spot.startsWith('combo')) { const [a, b] = String(n).split('').map(Number); return dice.includes(a) && dice.includes(b) ? strike?.odds ?? 5 : 0; }
  return 0;
}

/** Runs in the page: every frame, note the stage, the balance, the dome's state and sideways overflow. */
function instrument() {
  window.__sb = [];
  const loop = () => {
    const stage = document.querySelector('.sb-stage');
    if (stage) {
      const row = {
        stage: stage.dataset.stage,
        balance: document.querySelector('.dby-balance strong')?.textContent ?? '',
        cover: document.querySelector('.sb-cover')?.className ?? '',
        total: Boolean(document.querySelector('.sb-total')),
        struck: document.querySelectorAll('.sb-spot[data-struck]').length,
        overflow: document.documentElement.scrollWidth - window.innerWidth > 0,
      };
      const last = window.__sb[window.__sb.length - 1];
      if (!last || Object.keys(row).some(key => row[key] !== last[key])) window.__sb.push({ ...row, at: Date.now() });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

let browser;
try {
  for (const url of [`${API}/health`, UI]) {
    const busy = await fetch(url, { signal: AbortSignal.timeout(1_500) }).then(() => true, () => false);
    if (busy) throw new Error(`${url} already answers. This check needs ports ${API_PORT} and ${UI_PORT} (set LW_SB_API_PORT / LW_SB_UI_PORT).`);
  }
  const backend = run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  const vite = run(process.execPath, [path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--config', 'tests/cards/vite.test-ports.config.mjs', '--port', UI_PORT, '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backend.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const email = `sicbo-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'SicboUi!2026pass', displayName: 'Dice' }) });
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
  const view = PHONE ? { width: 390, height: 844, mobile: true, name: 'phone' } : { width: 1280, height: 900, mobile: false, name: 'laptop' };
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

  // Hub → Casino → Sicbo Ember.
  await page.goto(`${UI}/friends/cards`);
  await page.getByRole('link', { name: /^Casino/ }).click();
  await page.getByRole('link', { name: 'Chơi Sicbo Ember' }).waitFor({ timeout: 30_000 });
  assert((await page.locator('.casino-card').count()) >= 6, 'at least six games in the Casino');
  await shot('0-casino');
  await page.getByRole('link', { name: 'Chơi Sicbo Ember' }).click();
  await page.locator('.sb-stage').waitFor({ timeout: 30_000 });
  assert.equal(await page.locator('.sb-spot').count(), 52, 'the board has 52 spots');
  await page.getByRole('radio', { name: `Chip ${CHIP} Ember` }).click();
  // One screen: the plate, the whole board, the chips and the buttons, without scrolling.
  const fit = await page.evaluate(() => {
    window.scrollTo(0, 0);
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    return { plate: box('.sb-plate').top, board: box('.sb-board').bottom, chips: box('.dby-chips').bottom, actions: box('.sb-table .dby-actions').bottom, height: window.innerHeight };
  });
  for (const part of ['board', 'chips', 'actions']) assert(fit[part] <= fit.height, `${part} ends at ${Math.round(fit[part])}px, the screen is ${fit.height}px`);
  assert(fit.plate >= 0);
  const drag = async (from, to, label) => {
    const a = await from.boundingBox();
    const b = await to.boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 14, a.y + a.height / 2 - 14, { steps: 3 });
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
    assert.equal(await page.locator('.dby-ghost').count(), 1, `${label}: a chip follows the pointer`);
    assert.equal(await to.getAttribute('data-drop-over'), 'true', `${label}: the spot under it is marked`);
    if (label === 'stack') await shot('1-dragging', true);
    await page.mouse.up();
  };
  const stakesBecome = async (want, label) => {
    for (let i = 0; i < 40; i++) {
      const state = await api('/sicbo/state');
      if (JSON.stringify(stakesOf(state)) === JSON.stringify(want)) return state;
      await sleep(150);
    }
    throw new Error(`${label}: stakes ${JSON.stringify(stakesOf(await api('/sicbo/state')))}, wanted ${JSON.stringify(want)}`);
  };
  const spotEl = spot => page.locator(`.sb-spot[data-spot="${spot}"]`);

  const played = new Map();
  for (let roundNo = 0; roundNo < 7 && played.size < 3; roundNo++) {
    // A betting window with time to spare; a chip on each of the eight spots.
    let state;
    for (;;) {
      state = await api('/sicbo/state');
      if (state.round.phase === 'betting' && Date.parse(state.round.lockAt) - Date.now() > 5_000) break;
      await sleep(300);
    }
    const roundId = state.round.id;
    await page.waitForFunction(id => document.querySelector('.dby-link')?.textContent.includes(id.slice(-6)), roundId, { timeout: 15_000 });
    assert.deepEqual([state.round.strikes, state.round.dice, state.round.fairness.serverSeed], [null, null, null], 'nothing of the round before betting closes');
    if (roundNo === 0) {
      // A chip dragged from the rail onto Xỉu; the other spots by tapping.
      await page.evaluate(() => window.scrollTo(0, 0));
      await drag(page.getByRole('radio', { name: `Chip ${CHIP} Ember` }), spotEl('small'), 'chip');
      await stakesBecome({ small: CHIP }, 'chip dropped on Xỉu');
      for (const spot of BETS.filter(spot => spot !== 'small')) await spotEl(spot).click();
      await page.waitForFunction(() => !document.querySelector('.sb-spot__stake.is-pending'), null, { timeout: 10_000 });
      const base = stakesOf(await api('/sicbo/state'));
      assert.equal(Object.keys(base).length, BETS.length, `every tap right after the drop counted: ${JSON.stringify(base)}`);
      // An extra chip on Chẵn, moved across to Tổng 4 by dragging its stack; then undone twice.
      await spotEl('even').click();
      const sorted = stakes => Object.fromEntries(Object.entries(stakes).sort(([a], [b]) => a.localeCompare(b)));
      await stakesBecome(sorted({ ...base, even: CHIP }), 'chip on Chẵn');
      await drag(spotEl('even').locator('.sb-spot__stake'), spotEl('total4'), 'stack');
      await stakesBecome(sorted({ ...base, total4: CHIP }), 'stack moved to Tổng 4');
      assert.match(await spotEl('total4').locator('.sb-spot__stake').innerText(), /10/);
      const beforeUndo = (await api('/sicbo/state')).ember;
      await page.getByRole('button', { name: /Hoàn tác/ }).click();
      await stakesBecome(sorted({ ...base, even: CHIP }), 'undo puts it back on Chẵn');
      await page.getByRole('button', { name: /Hoàn tác/ }).click();
      const undone = await stakesBecome(base, 'undo takes the Chẵn slip back');
      assert.equal(undone.ember, beforeUndo + CHIP, 'its Ember came back');
      await page.waitForFunction(() => !document.querySelector('.sb-spot[data-spot="even"] .sb-spot__stake'), null, { timeout: 1_000 });
    } else {
      for (const spot of BETS) await spotEl(spot).click();
    }
    await page.waitForFunction(() => !document.querySelector('.sb-spot__stake.is-pending'), null, { timeout: 10_000 });
    const placed = await api('/sicbo/state');
    const staked = placed.bets.filter(bet => bet.status !== 'cancelled').reduce((sum, bet) => sum + bet.amount, 0);
    assert.equal(staked, CHIP * BETS.length, 'one chip on every chosen spot');
    for (const spot of BETS) assert.match(await page.locator(`.sb-spot[data-spot="${spot}"] .sb-spot__stake`).innerText(), /10/);
    const afterBets = placed.ember;
    if (roundNo === 0) { await shot('1-bets'); if (PHONE) await shot('1-bets-full'); }

    // Lightning: every struck spot carries its bolt by the end of the strikes.
    await until(Date.parse(state.round.revealAt) + 300, 'lightning');
    const struck = await api('/sicbo/state');
    const strikes = struck.round.strikes;
    assert(strikes.length >= 2 && strikes.length <= 5, `${strikes.length} strikes`);
    assert.equal(struck.round.dice, null, 'the dice wait for their mark');
    await until(Date.parse(state.round.rollAt) - 250, 'strikes landed');
    const bolted = await page.$$eval('.sb-spot[data-struck]', cells => cells.map(cell => cell.dataset.spot).sort());
    assert.deepEqual(bolted, strikes.map(strike => strike.spot).sort(), 'the struck spots carry their bolts');
    assert.equal(await page.locator('.sb-strike').count(), strikes.length);
    if (!played.size) await shot('2-lightning', true);

    // The bowl comes down and shakes; then the dice wait under it.
    await until(Date.parse(state.round.rollAt) + 1_500, 'rolling');
    const cover = page.locator('.sb-cover');
    assert.match(await cover.getAttribute('class'), /is-shaking/);
    if (!played.size) await shot('3-shaking', true);
    await until(Date.parse(state.round.landAt) + 800, 'under the bowl');
    const landed = await api('/sicbo/state');
    const dice = landed.round.dice;
    const kind = dice.join('-') === '1-1-1' ? 'triple' : dice.join('-') === '2-3-6' ? 'total11' : 'plain';
    assert.equal(landed.round.phase, 'covered');
    assert.match(await cover.getAttribute('class'), /is-closed/);
    assert.equal(await page.locator('.sb-total').count(), 0, 'no total while the bowl is on');
    assert.equal(await page.locator('.sb-spot[data-outcome]').count(), 0, 'no spot lit while the bowl is on');
    assert.match(await page.locator('.sb-status').innerText(), /Tự mở sau \d+ giây/);
    if (!played.has(kind)) await shot(`4-${kind}-covered`, true);

    // Lifting the bowl.
    let openedAt = Date.parse(landed.round.resultAt);
    if (kind === 'triple') {
      await page.evaluate(() => window.scrollTo(0, 0));
      const box = await cover.boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      // A short push slides back.
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y - box.height * 0.25, { steps: 6 });
      await page.mouse.up();
      await sleep(600);
      assert.match(await cover.getAttribute('class'), /is-closed/, 'a short push slides back');
      // A real push lifts it off, the way the hand went (up and to the right).
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + box.width * 0.2, y - box.height * 0.3, { steps: 6 });
      await shot('4-triple-pushing', true);
      await page.mouse.move(x + box.width * 0.35, y - box.height * 0.7, { steps: 6 });
      await page.mouse.up();
      openedAt = Date.now();
      await page.locator('.sb-stage[data-stage="result"]').waitFor({ timeout: 2_000 });
      assert(openedAt < Date.parse(landed.round.resultAt) - 3_000, 'lifted well before it would open by itself');
    } else if (kind === 'total11') {
      await cover.click();
      await sleep(500);
      assert.match(await cover.getAttribute('class'), /is-closed/, 'a tap only wobbles the bowl');
      await cover.focus();
      await page.keyboard.press('Enter');
      openedAt = Date.now();
      await page.locator('.sb-stage[data-stage="result"]').waitFor({ timeout: 2_000 });
    }

    // The result: balance held until the bowl is off, paid by the rules, the winning spots lit.
    await page.locator('.sb-stage[data-stage="result"]').waitFor({ timeout: 20_000 });
    await sleep(600);
    const done = await api('/sicbo/state');
    const { round } = await api(`/sicbo/rounds/${roundId}`);
    const expected = BETS.reduce((sum, spot) => { const odds = winOdds(spot, round.dice, round.strikes); return sum + (odds > 0 ? CHIP * (odds + 1) : 0); }, 0);
    const paid = done.bets.filter(bet => bet.status === 'settled').reduce((sum, bet) => sum + bet.payout, 0);
    assert.equal(paid, expected, `${kind}: paid ${paid}, the rules give ${expected}`);
    if (kind === 'triple') {
      assert(round.strikes.some(strike => strike.spot === 'triple1' && strike.odds === 1999), 'Bộ ba 1 struck at 1999:1');
      assert(expected >= CHIP * 2000, 'the struck triple paid 1999:1');
    }
    if (kind === 'total11') assert(round.strikes.some(strike => strike.spot === 'total11' && strike.odds === 24));
    assert.equal(done.ember, afterBets + expected);
    const rows = await page.evaluate(() => window.__sb);
    const before = rows.filter(row => row.at >= Date.parse(round.lockAt) && row.at < openedAt - 50);
    const held = before.map(row => Number(row.balance.replace(/\D/g, '')));
    assert(held.every(value => value === afterBets), `${kind}: balance held until the bowl is off (${[...new Set(held)].join(', ')})`);
    assert(!before.some(row => row.total), `${kind}: no total before the bowl is off`);
    const off = rows.find(row => row.at >= Date.parse(round.landAt) && /is-open/.test(row.cover));
    assert(off, `${kind}: the bowl came off`);
    if (kind === 'plain') {
      const late = off.at - Date.parse(round.resultAt);
      assert(late >= -100 && late <= 500, `the bowl opens by itself on the server's time (${late} ms)`);
    } else {
      assert(off.at - openedAt < 400, `${kind}: the bowl lifts as soon as it is pushed off (${off.at - openedAt} ms)`);
    }
    await page.waitForFunction(value => Number(document.querySelector('.dby-balance strong')?.textContent.replace(/\D/g, '')) === value, afterBets + expected, { timeout: 5_000 });
    const lit = await page.$$eval('.sb-spot[data-outcome="win"]', cells => cells.map(cell => cell.dataset.spot));
    for (const spot of BETS) assert.equal(lit.includes(spot), winOdds(spot, round.dice, round.strikes) > 0, `${spot} lit as ${winOdds(spot, round.dice, round.strikes) > 0 ? 'won' : 'lost'}`);
    assert(!rows.some(row => row.at >= Date.parse(round.openAt) && row.overflow), `${kind}: the page never scrolls sideways`);
    if (!played.has(kind)) { await shot(`5-${kind}-result`, true); await shot(`5-${kind}-result-full`); }

    // The seed check, on the plain round (the forced ones are steered in this test run).
    if (kind === 'plain') {
      await page.locator('.dby-link').click();
      const dialog = page.getByRole('dialog', { name: /Kiểm chứng vòng/ });
      await dialog.locator('.sb-fair__checks').waitFor({ timeout: 10_000 });
      assert.equal(await dialog.locator('.sb-fair__checks li.is-ok').count(), 3, 'hash, dice and lightning recomputed');
      await shot('6-fairness');
      await dialog.getByRole('button', { name: 'Đóng' }).click();
    }
    console.log(`round ${roundNo}: ${dice.join('-')} (${kind}), strikes ${round.strikes.map(s => `${s.spot}@${s.odds}`).join(' ')}, paid ${expected}`);
    played.set(kind, expected);
  }
  assert.equal(played.size, 3, `played ${[...played.keys()].join(', ')}`);

  // The road lists the rounds; mute is remembered; "Của tôi" lists the rounds.
  assert((await page.locator('.sb-road__item').count()) >= 3);
  await page.getByRole('button', { name: 'Tắt âm thanh' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('lw.sicbo.muted')), '1');
  await page.getByRole('button', { name: 'Của tôi' }).click();
  assert((await page.locator('.dby-mine__row').count()) >= 3);
  await page.getByRole('button', { name: 'Cách chơi' }).click();
  await page.getByRole('dialog', { name: 'Cách chơi Sicbo Ember' }).locator('.sb-ladder').waitFor();
  await shot('7-help');
  assert.deepEqual(errors, [], `console errors:\n${errors.join('\n')}`);
  console.log(`Sicbo Ember browser check passed (${view.name}). Screens in ${shots}`);
} catch (error) {
  console.error('SICBO BROWSER CHECK FAILED:', error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  stopAll();
}
