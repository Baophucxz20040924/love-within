// Funky Ember browser check against a real local backend (private MongoDB, mock providers, NODE_ENV=test so rounds
// can be steered). Rounds cycle through a letter lit ×10, Quầy Lửa, Leo Thang, Vũ Trường and a plain round. Each
// round the player bets through the UI with the shortcuts "Cả 12 chữ" and "Cả 4 thưởng" and a chip on 1. In the first
// round one chip is dragged from the rail onto 1, an extra chip on F is dragged across to U, then "Hoàn tác" twice
// moves it back and takes that slip back. In Quầy Lửa the player picks the purple glass, in Leo Thang the blue ladder,
// by tapping. Checks: the Casino lobby, nothing of the round showing early, the stage lights on the board, the bonus
// scenes, the balance held until the result, every payout equal to the rules, the winning spot lit, the seed check of
// the plain round, one screen, no sideways scrolling, mute, "Của tôi", no console errors.
// Usage (from repo root): node frontend/tests/cards/funky-browser.mjs --local-mock-runtime
// LW_FUNKY_PHONE=1 runs it on a 390px phone. LW_TEST_MONGO overrides the database (default: the private mongod on 27555).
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
const API_PORT = process.env.LW_FK_API_PORT || '4600';
const UI_PORT = process.env.LW_FK_UI_PORT || '5773';
const API = `http://127.0.0.1:${API_PORT}/api`;
const UI = `http://localhost:${UI_PORT}`;
const PHONE = process.env.LW_FUNKY_PHONE === '1';
const shots = path.join(os.tmpdir(), 'lw_funky');
await mkdir(shots, { recursive: true });

const CHIP = 10;
const LETTERS = ['F', 'U', 'N', 'K', 'B', 'E', 'A', 'T', 'G', 'L', 'O', 'W'];
const BONUSES = ['bar', 'disco', 'ladder', 'vip'];
const children = [];
const runtime = {
  PORT: API_PORT, LW_TEST_API_ORIGIN: `http://127.0.0.1:${API_PORT}`, NODE_ENV: 'test',
  MONGODB_URI: process.env.LW_TEST_MONGO || `mongodb://127.0.0.1:27555/lw_funky_browser_${Date.now()}`,
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'true', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: '5000',
  FUNKY_BETTING_MS: '14000', FUNKY_PICK_MS: '6000', FUNKY_TEST_FORCE: 'letter/x10|bar|ladder|disco|*',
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
/** The rules (backend/src/services/funky/logic.ts), to check what the server paid. */
function winMultiple(round, spot, picks) {
  if (spot !== round.spin.outcome) return 0;
  const light = round.lights.find(item => item.segment === round.spin.segment)?.multiplier ?? 1;
  if (spot === '1') return light;
  if (LETTERS.includes(spot)) return 25 * light;
  if (spot === 'bar') return round.bonus.bar.values[picks.glass] * light;
  if (spot === 'ladder') return round.bonus.ladder.results[picks.ladder] * light;
  return round.bonus.disco.total * light;
}

/** Runs in the page: every frame, note the stage, the balance, the lit spots, the bonus scene and sideways overflow. */
function instrument() {
  window.__fk = [];
  const loop = () => {
    const stage = document.querySelector('.fk-stage');
    if (stage) {
      const row = {
        stage: stage.dataset.stage,
        balance: document.querySelector('.dby-balance strong')?.textContent ?? '',
        lit: document.querySelectorAll('.fk-spot[data-lit]').length,
        lights: document.querySelectorAll('.fk-light').length,
        scene: document.querySelector('.fk-scene')?.className ?? '',
        dancer: Boolean(document.querySelector('.fk-dancer')),
        overflow: document.documentElement.scrollWidth - window.innerWidth > 0,
      };
      const last = window.__fk[window.__fk.length - 1];
      if (!last || Object.keys(row).some(key => row[key] !== last[key])) window.__fk.push({ ...row, at: Date.now() });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

let browser;
try {
  for (const url of [`${API}/health`, UI]) {
    const busy = await fetch(url, { signal: AbortSignal.timeout(1_500) }).then(() => true, () => false);
    if (busy) throw new Error(`${url} already answers. This check needs ports ${API_PORT} and ${UI_PORT} (set LW_FK_API_PORT / LW_FK_UI_PORT).`);
  }
  const backend = run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  const vite = run(process.execPath, [path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--config', 'tests/cards/vite.test-ports.config.mjs', '--port', UI_PORT, '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backend.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const email = `funky-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'FunkyUi!2026pass', displayName: 'Dancer' }) });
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

  // Hub → Casino → Funky Ember.
  await page.goto(`${UI}/friends/cards`);
  await page.getByRole('link', { name: /^Casino/ }).click();
  await page.getByRole('link', { name: 'Chơi Funky Ember' }).waitFor({ timeout: 30_000 });
  assert((await page.locator('.casino-card').count()) >= 6, 'at least six games in the Casino');
  await shot('0-casino');
  await page.getByRole('link', { name: 'Chơi Funky Ember' }).click();
  await page.locator('.fk-stage').waitFor({ timeout: 30_000 });
  assert.equal(await page.locator('.fk-spot').count(), 17, 'the board has 17 spots');
  await page.getByRole('radio', { name: `Chip ${CHIP} Ember` }).click();
  // One screen: the wheel, the whole board, the chips and the buttons, without scrolling.
  const fit = await page.evaluate(() => {
    window.scrollTo(0, 0);
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    return { wheel: box('.cz-wheel').top, board: box('.fk-board').bottom, chips: box('.dby-chips').bottom, actions: box('.fk-actions').bottom, height: window.innerHeight };
  });
  for (const part of ['board', 'chips', 'actions']) assert(fit[part] <= fit.height, `${part} ends at ${Math.round(fit[part])}px, the screen is ${fit.height}px`);
  assert(fit.wheel >= 0);
  const spotEl = spot => page.locator(`.fk-spot[data-spot="${spot}"]`);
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
      const state = await api('/funky/state');
      if (JSON.stringify(stakesOf(state)) === JSON.stringify(want)) return state;
      await sleep(150);
    }
    await shot(`fail-${label.replace(/\W+/g, '-')}`);
    throw new Error(`${label}: stakes ${JSON.stringify(stakesOf(await api('/funky/state')))}, wanted ${JSON.stringify(want)}`);
  };
  const settledChips = () => page.waitForFunction(() => !document.querySelector('.fk-spot__stake.is-pending'), null, { timeout: 10_000 });
  const everything = sorted(Object.fromEntries([['1', CHIP], ...LETTERS.map(letter => [letter, CHIP]), ...BONUSES.map(bonus => [bonus, CHIP])]));

  const played = new Map();
  for (let roundNo = 0; roundNo < 11 && played.size < 5; roundNo++) {
    let state;
    for (;;) {
      state = await api('/funky/state');
      if (state.round.phase === 'betting' && Date.parse(state.round.lockAt) - Date.now() > (roundNo === 0 ? 11_000 : 7_000)) break;
      await sleep(300);
    }
    const roundId = state.round.id;
    await page.waitForFunction(id => document.querySelector('.dby-link')?.textContent.includes(id.slice(-6)), roundId, { timeout: 15_000 });
    assert.deepEqual([state.round.lights, state.round.spin, state.round.resultAt, state.round.fairness.serverSeed], [null, null, null, null], 'nothing of the round before betting closes');
    await page.evaluate(() => window.scrollTo(0, 0));
    if (roundNo === 0) {
      // A chip dragged from the rail onto 1; the shortcuts; an extra chip on F moved to U by its stack, then undone twice.
      await drag(page.getByRole('radio', { name: `Chip ${CHIP} Ember` }), spotEl('1'), 'chip');
      await stakesBecome({ 1: CHIP }, 'chip dropped on 1');
      await page.getByRole('button', { name: 'Cả 12 chữ' }).click();
      await page.getByRole('button', { name: 'Cả 4 thưởng' }).click();
      await settledChips();
      await stakesBecome(everything, 'the shortcuts put a chip on every letter and bonus');
      await spotEl('F').click();
      await stakesBecome(sorted({ ...everything, F: 2 * CHIP }), 'second chip on F');
      await page.evaluate(() => window.scrollTo(0, 0));
      await drag(spotEl('F').locator('.fk-spot__stake'), spotEl('U'), 'stack');
      const { F: _moved, ...withoutF } = everything;
      await stakesBecome(sorted({ ...withoutF, U: 3 * CHIP }), 'the F stack moved to U');
      const beforeUndo = (await api('/funky/state')).ember;
      await page.getByRole('button', { name: /Hoàn tác/ }).click();
      await stakesBecome(sorted({ ...everything, F: 2 * CHIP }), 'undo puts it back on F');
      await page.getByRole('button', { name: /Hoàn tác/ }).click();
      const undone = await stakesBecome(everything, 'undo takes the extra F slip back');
      assert.equal(undone.ember, beforeUndo + CHIP, 'its Ember came back');
    } else {
      await spotEl('1').click();
      await page.getByRole('button', { name: 'Cả 12 chữ' }).click();
      await page.getByRole('button', { name: 'Cả 4 thưởng' }).click();
      await settledChips();
      await stakesBecome(everything, 'a chip on every spot');
    }
    const placed = await api('/funky/state');
    const afterBets = placed.ember;
    if (roundNo === 0) { await shot('1-bets'); if (PHONE) await shot('1-bets-full'); }

    // The stage lights drop onto the board.
    await until(Date.parse(state.round.revealAt) + 2_800, 'lights');
    const lit = await api('/funky/state');
    assert.equal(lit.round.spin, null, 'the stop waits for the spin');
    assert.equal(await page.locator('.fk-light').count(), lit.round.lights.length, 'every light listed');
    const litSpots = new Set(lit.round.lights.map(light => lit.config.layout.wheel[light.segment]));
    const marked = await page.$$eval('.fk-spot[data-lit]', cells => cells.map(cell => cell.dataset.spot).sort());
    assert.deepEqual(marked, [...litSpots].sort(), 'the lit spots carry their multiplier');
    if (!played.size) await shot('2-lights', true);

    // The spin; then a number or letter, or a bonus game.
    await until(Date.parse(state.round.spinAt) + 2_000, 'spinning');
    assert.equal(await page.locator('.fk-stage').getAttribute('data-stage'), 'spin');
    const spun = await api('/funky/state');
    const outcome = spun.round.spin.outcome;
    const kind = LETTERS.includes(outcome) ? 'letter' : outcome === '1' ? 'one' : outcome;
    const isForcedLetter = kind === 'letter' && spun.round.lights.some(light => light.segment === spun.round.spin.segment && light.multiplier === 10);
    const label = kind === 'letter' && !isForcedLetter ? 'plain-letter' : kind === 'one' ? 'plain' : kind === 'letter' ? 'letter' : kind;
    if (!played.has(label)) await shot(`3-${label}-spin`, true);
    await until(Date.parse(spun.round.stopAt) + 900, 'stopped');
    if (BONUSES.includes(outcome)) {
      await page.locator('.fk-intro').waitFor({ timeout: 4_000 });
      if (!played.has(label)) await shot(`4-${label}-intro`, true);
      await until(Date.parse(spun.round.bonusAt) + 400, 'bonus');
      await page.locator('.fk-arena__bonus').waitFor({ timeout: 4_000 });
      if (outcome === 'bar') {
        await page.locator('.fk-glass').nth(2).click();
        await page.waitForFunction(() => document.querySelectorAll('.fk-glass')[2]?.getAttribute('aria-pressed') === 'true', null, { timeout: 3_000 });
        assert.equal((await api('/funky/state')).picks.glass, 2, 'the purple glass is picked');
        if (!played.has(label)) await shot(`5-${label}-pick`, true);
        await until(Date.parse(spun.round.pickEndsAt) + 3_500, 'glasses');
        assert.equal(await page.locator('.fk-glass__value').filter({ hasText: '×' }).count(), 3, 'all three glasses show their multiplier');
      } else if (outcome === 'ladder') {
        await page.locator('.fk-ladder__pick').first().click();
        await page.waitForFunction(() => document.querySelector('.fk-ladder__pick')?.getAttribute('aria-pressed') === 'true', null, { timeout: 3_000 });
        assert.equal((await api('/funky/state')).picks.ladder, 0, 'the blue ladder is picked');
        if (!played.has(label)) await shot(`5-${label}-pick`, true);
        await until(Date.parse(spun.round.pickEndsAt) + 6_000, 'balls');
        assert.equal(await page.locator('.fk-ball:not(:empty)').count(), 1, 'balls come out of the bag');
      } else {
        await sleep(3_500);
        assert.equal(await page.locator('.fk-dancer').count() + (await page.locator('.fk-scene__caption', { hasText: 'Ra khỏi sàn' }).count()), 1, 'the dancer is on the floor');
        assert.equal(await page.locator('.fk-square:not(.is-void)').count(), outcome === 'vip' ? 63 : 37);
      }
      if (!played.has(label)) await shot(`6-${label}-play`, true);
    } else {
      await page.locator('.fk-result').waitFor({ timeout: 3_000 });
    }

    // The result: balance held until then, paid by the rules, the winning spot lit.
    const full = await api('/funky/state');
    await until(Date.parse(full.round.resultAt) + 900, 'result');
    await page.locator('.fk-stage[data-stage="result"]').waitFor({ timeout: 10_000 });
    const done = await api('/funky/state');
    const { round } = await api(`/funky/rounds/${roundId}`);
    const picks = { glass: done.picks.glass ?? 0, ladder: done.picks.ladder ?? 0 };
    const stakes = stakesOf(done);
    const expected = Object.entries(stakes).reduce((sum, [spot, value]) => { const multiple = winMultiple(round, spot, picks); return sum + (multiple > 0 ? value * (multiple + 1) : 0); }, 0);
    const paid = done.bets.filter(bet => bet.status === 'settled').reduce((sum, bet) => sum + bet.payout, 0);
    assert.equal(paid, expected, `${label}: paid ${paid}, the rules give ${expected}`);
    if (label === 'letter') assert.equal(expected, CHIP * 251, 'a letter lit ×10 pays 250 to 1');
    if (outcome === 'bar') assert.equal(picks.glass, 2);
    if (outcome === 'ladder') assert.equal(picks.ladder, 0);
    assert.equal(done.ember, afterBets + expected);
    const rows = await page.evaluate(() => window.__fk);
    const before = rows.filter(row => row.at >= Date.parse(round.lockAt) && row.at < Date.parse(round.resultAt) - 100);
    const held = before.map(row => Number(row.balance.replace(/\D/g, '')));
    assert(held.every(value => value === afterBets), `${label}: balance held until the result (${[...new Set(held)].join(', ')})`);
    await page.waitForFunction(value => Number(document.querySelector('.dby-balance strong')?.textContent.replace(/\D/g, '')) === value, afterBets + expected, { timeout: 5_000 });
    const won = await page.$$eval('.fk-spot[data-outcome="win"]', cells => cells.map(cell => cell.dataset.spot));
    assert.deepEqual(won, [outcome], `${label}: only ${outcome} lit as won`);
    if ((outcome === 'disco' || outcome === 'vip')) assert(rows.some(row => row.at >= Date.parse(round.bonusAt) && row.dancer), 'the dancer danced');
    assert(!rows.some(row => row.at >= Date.parse(round.openAt) && row.overflow), `${label}: the page never scrolls sideways`);
    if (!played.has(label)) { await shot(`7-${label}-result`, true); await shot(`7-${label}-result-full`); }

    // The seed check, on a plain round (the forced ones are steered in this test run).
    if (label === 'plain' || label === 'plain-letter') {
      await page.locator('.dby-link').click();
      const dialog = page.getByRole('dialog', { name: /Kiểm chứng vòng/ });
      await dialog.locator('.sb-fair__checks').waitFor({ timeout: 10_000 });
      assert.equal(await dialog.locator('.sb-fair__checks li.is-ok').count(), 3, 'hash, stop and lights recomputed');
      await shot('8-fairness');
      await dialog.getByRole('button', { name: 'Đóng' }).click();
    }
    console.log(`round ${roundNo}: ${outcome} (${label}), lights ${round.lights.map(light => `${light.segment}@${light.multiplier}`).join(' ')}, paid ${expected}`);
    played.set(label === 'plain-letter' ? 'plain' : label, expected);
  }
  assert.deepEqual([...played.keys()].sort(), ['bar', 'disco', 'ladder', 'letter', 'plain'], `played ${[...played.keys()].join(', ')}`);

  // The road lists the rounds; mute is remembered; "Của tôi" lists the rounds; the help.
  assert((await page.locator('.fk-chip').count()) >= 5);
  await page.getByRole('button', { name: 'Tắt âm thanh' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('lw.funky.muted')), '1');
  await page.getByRole('button', { name: 'Của tôi' }).click();
  assert((await page.locator('.dby-mine__row').count()) >= 5);
  await page.getByRole('button', { name: 'Cách chơi' }).click();
  await page.getByRole('dialog', { name: 'Cách chơi Funky Ember' }).waitFor();
  await shot('9-help');
  assert.deepEqual(errors, [], `console errors:\n${errors.join('\n')}`);
  console.log(`Funky Ember browser check passed (${view.name}). Screens in ${shots}`);
} catch (error) {
  console.error('FUNKY BROWSER CHECK FAILED:', error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  stopAll();
}
