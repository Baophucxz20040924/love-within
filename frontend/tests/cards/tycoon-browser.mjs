// Tỷ Phú Ember browser check against a real local backend (private MongoDB, mock providers, NODE_ENV=test so rounds
// can be steered). Rounds cycle through 10, a Cơ Hội cash card ×3, Cơ Hội ×5 with a respin onto 4 Lượt, 2 Lượt and a
// plain round. Each round the player puts a chip on all six spots through the UI. In the first round one chip is
// dragged from the rail onto 1, an extra chip on 10 is dragged across to 4 Lượt, then "Hoàn tác" twice moves it back
// and takes that slip back. Checks: the Casino lobby, nothing of the round showing early, the Cơ Hội card turning
// over, the multiplier on the board for the respin, the board game (40 squares, dice, the token), the balance held
// until the result, every payout equal to the rules, the winning spot lit, the win card, the seed check of the plain
// round, one screen, no sideways scrolling, mute, "Của tôi", no console errors.
// Usage (from repo root): node frontend/tests/cards/tycoon-browser.mjs --local-mock-runtime
// LW_TYCOON_PHONE=1 runs it on a 390px phone. LW_TEST_MONGO overrides the database (default: the private mongod on 27555).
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
const API_PORT = process.env.LW_TY_API_PORT || '4800';
const UI_PORT = process.env.LW_TY_UI_PORT || '5973';
const API = `http://127.0.0.1:${API_PORT}/api`;
const UI = `http://localhost:${UI_PORT}`;
const PHONE = process.env.LW_TYCOON_PHONE === '1';
const shots = path.join(os.tmpdir(), 'lw_tycoon');
await mkdir(shots, { recursive: true });

const CHIP = 10;
const SPOTS = ['1', '2', '5', '10', 'roll2', 'roll4'];
const children = [];
const runtime = {
  PORT: API_PORT, LW_TEST_API_ORIGIN: `http://127.0.0.1:${API_PORT}`, NODE_ENV: 'test',
  MONGODB_URI: process.env.LW_TEST_MONGO || `mongodb://127.0.0.1:27555/lw_tycoon_browser_${Date.now()}`,
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'true', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: '5000',
  TYCOON_BETTING_MS: '14000', TYCOON_TEST_FORCE: '10|chance/cash3|chance/x5/roll4|roll2|*',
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
  for (const bet of state.bets) if (bet.status !== 'cancelled') for (const [spot, value] of Object.entries(bet.stakes)) if (value) sum[spot] = (sum[spot] ?? 0) + value;
  return Object.fromEntries(Object.entries(sum).sort(([a], [b]) => a.localeCompare(b)));
};
const sorted = stakes => Object.fromEntries(Object.entries(stakes).sort(([a], [b]) => a.localeCompare(b)));
const until = async (ms, label) => { const wait = ms - Date.now(); if (wait > 0) await sleep(wait); else if (wait < -60_000) throw new Error(`${label} long past`); };
/** The rules (backend/src/services/tycoon/logic.ts), to check what the server paid. */
function payoutFor(round, stakes) {
  const multiplier = round.cards[0]?.kind === 'multiplier' ? round.cards[0].value : 1;
  const lastCard = round.cards[round.cards.length - 1];
  const staked = Object.values(stakes).reduce((sum, value) => sum + value, 0);
  if (lastCard?.kind === 'cash') return staked * lastCard.value * multiplier;
  const outcome = round.spins[round.spins.length - 1].outcome;
  const stake = stakes[outcome] ?? 0;
  if (!stake) return 0;
  const multiple = outcome === 'roll2' || outcome === 'roll4' ? round.board.total * multiplier : Number(outcome) * multiplier;
  return stake * (multiple + 1);
}

/** Runs in the page: every frame, note the stage, the balance, the lit spots, the card, the board and sideways overflow. */
function instrument() {
  window.__ty = [];
  const loop = () => {
    const stage = document.querySelector('.ty-stage');
    if (stage) {
      const row = {
        stage: stage.dataset.stage,
        balance: document.querySelector('.dby-balance strong')?.textContent ?? '',
        lit: document.querySelectorAll('.ty-spot[data-lit]').length,
        card: document.querySelector('.ty-card')?.className ?? '',
        board: document.querySelector('.tyb')?.dataset.phase ?? '',
        overflow: document.documentElement.scrollWidth - window.innerWidth > 0,
      };
      const last = window.__ty[window.__ty.length - 1];
      if (!last || Object.keys(row).some(key => row[key] !== last[key])) window.__ty.push({ ...row, at: Date.now() });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

let browser;
try {
  for (const url of [`${API}/health`, UI]) {
    const busy = await fetch(url, { signal: AbortSignal.timeout(1_500) }).then(() => true, () => false);
    if (busy) throw new Error(`${url} already answers. This check needs ports ${API_PORT} and ${UI_PORT} (set LW_TY_API_PORT / LW_TY_UI_PORT).`);
  }
  const backend = run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  const vite = run(process.execPath, [path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--config', 'tests/cards/vite.test-ports.config.mjs', '--port', UI_PORT, '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backend.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const email = `tycoon-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'TycoonUi!2026pass', displayName: 'Tycoon' }) });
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

  // Hub → Casino → Tỷ Phú Ember.
  await page.goto(`${UI}/friends/cards`);
  await page.getByRole('link', { name: /^Casino/ }).click();
  await page.getByRole('link', { name: 'Chơi Tỷ Phú Ember' }).waitFor({ timeout: 30_000 });
  assert((await page.locator('.casino-card').count()) >= 9, 'Tỷ Phú Ember joins the Casino');
  await shot('0-casino');
  await page.getByRole('link', { name: 'Chơi Tỷ Phú Ember' }).click();
  await page.locator('.ty-stage').waitFor({ timeout: 30_000 });
  assert.equal(await page.locator('.ty-spot').count(), 6, 'the board has 6 spots');
  assert.equal(await page.locator('.sw__seg').count(), 54, 'the wheel has 54 segments');
  await page.getByRole('radio', { name: `Chip ${CHIP} Ember` }).click();
  // One screen: the wheel, the whole board, the chips and the buttons, without scrolling.
  const fit = await page.evaluate(() => {
    window.scrollTo(0, 0);
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    return { wheel: box('.sw').top, board: box('.ty-board').bottom, chips: box('.dby-chips').bottom, actions: box('.gs-actions').bottom, height: window.innerHeight };
  });
  for (const part of ['board', 'chips', 'actions']) assert(fit[part] <= fit.height, `${part} ends at ${Math.round(fit[part])}px, the screen is ${fit.height}px`);
  assert(fit.wheel >= 0);
  const spotEl = spot => page.locator(`.ty-spot[data-spot="${spot}"]`);
  const drag = async (from, to, label) => {
    const a = await from.boundingBox();
    const b = await to.boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 14, a.y + a.height / 2 - 14, { steps: 3 });
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
    assert.equal(await page.locator('.dby-ghost').count(), 1, `${label}: a chip follows the pointer`);
    assert.equal(await to.getAttribute('data-drop-over'), 'true', `${label}: the spot under it is marked`);
    if (label === 'stack') await shot('1-dragging');
    await page.mouse.up();
  };
  const stakesBecome = async (want, label) => {
    for (let i = 0; i < 40; i++) {
      const state = await api('/tycoon/state');
      if (JSON.stringify(stakesOf(state)) === JSON.stringify(want)) return state;
      await sleep(150);
    }
    await shot(`fail-${label.replace(/\W+/g, '-')}`);
    throw new Error(`${label}: stakes ${JSON.stringify(stakesOf(await api('/tycoon/state')))}, wanted ${JSON.stringify(want)}`);
  };
  const settledChips = () => page.waitForFunction(() => !document.querySelector('.ty-spot__stake.is-pending'), null, { timeout: 10_000 });
  const everything = sorted(Object.fromEntries(SPOTS.map(spot => [spot, CHIP])));

  const played = new Map();
  for (let roundNo = 0; roundNo < 11 && played.size < 5; roundNo++) {
    let state;
    for (;;) {
      state = await api('/tycoon/state');
      if (state.round.phase === 'betting' && Date.parse(state.round.lockAt) - Date.now() > (roundNo === 0 ? 11_000 : 7_000)) break;
      await sleep(300);
    }
    const roundId = state.round.id;
    await page.waitForFunction(id => document.querySelector('.dby-link')?.textContent.includes(id.slice(-6)), roundId, { timeout: 15_000 });
    assert.deepEqual([state.round.spins, state.round.cards, state.round.resultAt, state.round.board, state.round.fairness.serverSeed], [[], [], null, null, null], 'nothing of the round before betting closes');
    await page.evaluate(() => window.scrollTo(0, 0));
    if (roundNo === 0) {
      // A chip dragged from the rail onto 1; a chip on every other spot; an extra chip on 10 moved to 4 Lượt by its stack, then undone twice.
      await drag(page.getByRole('radio', { name: `Chip ${CHIP} Ember` }), spotEl('1'), 'chip');
      await stakesBecome({ 1: CHIP }, 'chip dropped on 1');
      for (const spot of SPOTS.slice(1)) await spotEl(spot).click();
      await settledChips();
      await stakesBecome(everything, 'a chip on every spot');
      await spotEl('10').click();
      await stakesBecome(sorted({ ...everything, 10: 2 * CHIP }), 'second chip on 10');
      await page.evaluate(() => window.scrollTo(0, 0));
      await drag(spotEl('10').locator('.ty-spot__stake'), spotEl('roll4'), 'stack');
      const { 10: _moved, ...without } = everything;
      await stakesBecome(sorted({ ...without, roll4: 3 * CHIP }), 'the 10 stack moved to 4 Lượt');
      const beforeUndo = (await api('/tycoon/state')).ember;
      await page.getByRole('button', { name: /Hoàn tác/ }).click();
      await stakesBecome(sorted({ ...everything, 10: 2 * CHIP }), 'undo puts it back on 10');
      await page.getByRole('button', { name: /Hoàn tác/ }).click();
      const undone = await stakesBecome(everything, 'undo takes the extra slip back');
      assert.equal(undone.ember, beforeUndo + CHIP, 'its Ember came back');
    } else {
      for (const spot of SPOTS) await spotEl(spot).click();
      await settledChips();
      await stakesBecome(everything, 'a chip on every spot');
    }
    const afterBets = (await api('/tycoon/state')).ember;
    if (roundNo === 0) { await shot('1-bets'); if (PHONE) await shot('1-bets-full'); }

    // The spin.
    await until(Date.parse(state.round.spinAt) + 2_000, 'spinning');
    assert.equal(await page.locator('.ty-stage').getAttribute('data-stage'), 'spin');
    const spun = await api('/tycoon/state');
    const first = spun.round.spins[0].outcome;
    assert.equal(spun.round.spins.length, 1, 'only the first stop shows');
    const timing = spun.config.timing;
    let label = first === '10' ? 'number' : first === 'roll2' ? 'roll2' : 'plain';
    if (!played.size) await shot('2-spin', true);
    if (first === 'chance') {
      await until(Date.parse(spun.round.stopAt) + 500, 'card in');
      await page.locator('.ty-card').waitFor({ timeout: 3_000 });
      await until(Date.parse(spun.round.chanceAt) + 1_200, 'card turned');
      const carded = await api('/tycoon/state');
      const card = carded.round.cards[0];
      assert.equal(await page.locator('.ty-card.is-flipped').count(), 1, 'the card turned over');
      assert((await page.locator('.ty-card__front strong').textContent()).includes(String(card.value)));
      if (card.kind === 'cash') {
        label = card.value === 3 ? 'cash' : 'plain';
        if (!played.has(label)) await shot(`3-${label}-card`, true);
      } else {
        if (!played.has('respin')) await shot('3-respin-card', true);
        await until(Date.parse(carded.round.respinAt) + 1_500, 'respin');
        assert.equal(await page.locator('.ty-stage').getAttribute('data-stage'), 'respin');
        assert.equal(await page.locator('.ty-spot[data-lit]').count(), 6, 'the multiplier rides on every spot');
        const again = await api('/tycoon/state');
        const second = again.round.spins[1].outcome;
        label = card.value === 5 && second === 'roll4' ? 'respin' : 'plain';
        if (!played.has(label)) await shot(`4-${label}-respin`, true);
      }
    }
    // A board game, from the first stop or the respin.
    const before = await api('/tycoon/state');
    if (before.round.bonusAt) {
      await until(Date.parse(before.round.bonusAt) - 1_200, 'intro');
      await page.locator('.gs-intro').waitFor({ timeout: 4_000 });
      if (!played.has(label)) await shot(`5-${label}-intro`, true);
      await until(Date.parse(before.round.bonusAt) + 800, 'board');
      await page.locator('.tyb').waitFor({ timeout: 4_000 });
      assert.equal(await page.locator('.tyb__sq').count(), 40, 'the board has 40 squares');
      assert.equal(await page.locator('.tyb__token').count(), 1, 'the token is on the board');
      assert.equal(await page.locator('.ty-die').count(), 2, 'two dice');
      if (!played.has(label)) await shot(`6-${label}-build`, true);
      await until(Date.parse(before.round.bonusAt) + timing.build + timing.roll + 900, 'walking');
      if (!played.has(label)) await shot(`7-${label}-walk`, true);
    }

    // The result: balance held until then, paid by the rules, the winning spot lit.
    const full = await api('/tycoon/state');
    await until(Date.parse(full.round.resultAt) + 900, 'result');
    await page.locator('.ty-stage[data-stage="result"]').waitFor({ timeout: 10_000 });
    const done = await api('/tycoon/state');
    const { round } = await api(`/tycoon/rounds/${roundId}`);
    const stakes = stakesOf(done);
    assert.deepEqual(stakes, everything);
    const expected = payoutFor(round, stakes);
    const paid = done.bets.filter(bet => bet.status === 'settled').reduce((sum, bet) => sum + bet.payout, 0);
    assert.equal(paid, expected, `${label}: paid ${paid}, the rules give ${expected}`);
    if (label === 'number') assert.equal(expected, CHIP * 11, '10 pays 10 to 1');
    if (label === 'cash') assert.equal(expected, 6 * CHIP * 3, 'the whole stake × 3');
    if (label === 'respin') assert.equal(expected, CHIP * (round.board.total * 5 + 1), '4 Lượt × 5');
    assert.equal(done.ember, afterBets + expected);
    const rows = await page.evaluate(() => window.__ty);
    const held = rows.filter(row => row.at >= Date.parse(round.lockAt) && row.at < Date.parse(round.resultAt) - 100).map(row => Number(row.balance.replace(/\D/g, '')));
    assert(held.every(value => value === afterBets), `${label}: balance held until the result (${[...new Set(held)].join(', ')})`);
    await page.waitForFunction(value => Number(document.querySelector('.dby-balance strong')?.textContent.replace(/\D/g, '')) === value, afterBets + expected, { timeout: 5_000 });
    const won = await page.$$eval('.ty-spot[data-outcome="win"]', cells => cells.map(cell => cell.dataset.spot));
    const last = round.spins[round.spins.length - 1].outcome;
    const cashRound = round.cards[round.cards.length - 1]?.kind === 'cash';
    assert.deepEqual(won, cashRound ? [] : [last], `${label}: the winning spot lit`);
    const net = expected - 6 * CHIP;
    assert.equal(await page.locator('.gs-win').count(), net > 0 ? 1 : 0, `${label}: the win card shows only for a gain`);
    if (round.board) assert(rows.some(row => row.at >= Date.parse(round.bonusAt) && row.board === 'walk'), 'the token walked');
    assert(!rows.some(row => row.at >= Date.parse(round.openAt) && row.overflow), `${label}: the page never scrolls sideways`);
    if (!played.has(label)) { await shot(`8-${label}-result`, true); await shot(`8-${label}-result-full`); }

    // The seed check, on a plain round (the forced ones are steered in this test run).
    if (label === 'plain') {
      await page.locator('.dby-link').click();
      const dialog = page.getByRole('dialog', { name: /Kiểm chứng vòng/ });
      await dialog.locator('.sb-fair__checks').waitFor({ timeout: 10_000 });
      const checks = await dialog.locator('.sb-fair__checks li').count();
      assert(checks >= 3, 'hash, stops and cards');
      assert.equal(await dialog.locator('.sb-fair__checks li.is-ok').count(), checks, 'everything recomputes');
      await shot('9-fairness');
      await dialog.getByRole('button', { name: 'Đóng' }).click();
    }
    console.log(`round ${roundNo}: ${round.spins.map(spin => spin.outcome).join(' → ')} (${label})${round.cards.length ? `, cards ${round.cards.map(card => `${card.kind}${card.value}`).join(' ')}` : ''}${round.board ? `, board ${round.board.rolls.length} rolls ×${round.board.total}` : ''}, paid ${expected}`);
    played.set(label, expected);
  }
  assert.deepEqual([...played.keys()].sort(), ['cash', 'number', 'plain', 'respin', 'roll2'], `played ${[...played.keys()].join(', ')}`);

  // The road lists the rounds; mute is remembered; "Của tôi" lists the rounds; the help.
  assert((await page.locator('.gs-road__chip').count()) >= 5);
  await page.getByRole('button', { name: 'Tắt âm thanh' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('lw.tycoon.muted')), '1');
  await page.getByRole('button', { name: 'Của tôi' }).click();
  assert((await page.locator('.dby-mine__row').count()) >= 5);
  await page.getByRole('button', { name: 'Cách chơi' }).click();
  await page.getByRole('dialog', { name: 'Cách chơi Tỷ Phú Ember' }).waitFor();
  await shot('10-help');
  assert.deepEqual(errors, [], `console errors:\n${errors.join('\n')}`);
  console.log(`Tỷ Phú Ember browser check passed (${view.name}). Screens in ${shots}`);
} catch (error) {
  console.error('TYCOON BROWSER CHECK FAILED:', error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  stopAll();
}
