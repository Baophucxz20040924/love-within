// Crazy Ember browser check against a real local backend (loopback MongoDB, mock providers, NODE_ENV=test so the
// wheel can be steered). Five rounds stop in turn on 5, Lật Xu Lửa, Săn Rương, Thác Than and Lò Lửa Lớn; the player
// backs all eight spots each round, so every bonus game is played through the UI: a chest and a flapper are picked
// by click. Checks: the Casino lobby, the wheel stopping on the server's time, the balance held until the result,
// every payout equal to the rules applied to the round's script, the seed check, mute, no console errors.
// Usage (from repo root): node frontend/tests/cards/crazy-browser.mjs --local-mock-runtime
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
const API_PORT = process.env.LW_CZ_API_PORT || '4300';
const UI_PORT = process.env.LW_CZ_UI_PORT || '5473';
const API = `http://127.0.0.1:${API_PORT}/api`;
const UI = `http://localhost:${UI_PORT}`;
const shots = path.join(os.tmpdir(), 'lw_crazy');
await mkdir(shots, { recursive: true });

const SPOTS = ['1', '2', '5', '10', 'coin', 'chests', 'pachinko', 'crazy'];
const NAMES = { 1: 'Ô 1', 2: 'Ô 2', 5: 'Ô 5', 10: 'Ô 10', coin: 'Lật Xu Lửa', chests: 'Săn Rương', pachinko: 'Thác Than', crazy: 'Lò Lửa Lớn' };
const SCENE = { coin: '.cz-coin', chests: '.cz-chests', pachinko: '.cz-pachinko', crazy: '.cz-big' };
const CHIP = 10;

const children = [];
const runtime = {
  // A throwaway database on the private test mongod (never the dev database); LW_TEST_MONGO points elsewhere.
  PORT: API_PORT, LW_TEST_API_ORIGIN: `http://127.0.0.1:${API_PORT}`, MONGODB_URI: process.env.LW_TEST_MONGO || `mongodb://127.0.0.1:27555/lw_crazy_browser_${Date.now()}`, NODE_ENV: 'test',
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'true', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: '5000',
  CRAZY_BETTING_MS: '9000', CRAZY_PICK_MS: '6000', CRAZY_TEST_FORCE: '5,coin,chests,pachinko,crazy',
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
const until = async (ms, timeoutLabel) => { const wait = ms - Date.now(); if (wait > 0) await sleep(wait); else if (wait < -60_000) throw new Error(`${timeoutLabel} long past`); };

/** Runs in the page: every frame, note the stage, the balance and which result or scene is up. */
function instrument() {
  window.__cz = [];
  const loop = () => {
    const stage = document.querySelector('.cz-stage');
    if (stage) {
      const row = {
        stage: stage.dataset.stage,
        balance: document.querySelector('.dby-balance strong')?.textContent ?? '',
        result: Boolean(document.querySelector('.cz-result')),
      };
      const last = window.__cz[window.__cz.length - 1];
      if (!last || Object.keys(row).some(key => row[key] !== last[key])) window.__cz.push({ ...row, at: Date.now() });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

/** What one Ember on the outcome's spot wins, from the finished round's script and the player's picks. */
function winMultiple(round, picks) {
  const { outcome, top } = round.spin;
  const boost = top.hit && top.spot === outcome ? top.multiplier : 1;
  const b = round.bonus;
  if (outcome === 'coin') return b.coin[b.coin.side] * boost;
  if (outcome === 'pachinko') return b.pachinko.multiplier * boost;
  if (outcome === 'chests') return b.chests.grid[picks.chest] * boost;
  if (outcome === 'crazy') return b.bigWheel.results[picks.flap] * boost;
  return Number(outcome) * boost;
}

let browser;
try {
  // Never run against something already answering on these ports: this check starts its own backend and Vite.
  for (const url of [`${API}/health`, UI]) {
    const busy = await fetch(url, { signal: AbortSignal.timeout(1_500) }).then(() => true, () => false);
    if (busy) throw new Error(`${url} already answers. This check needs ports ${API_PORT} and ${UI_PORT} for its own backend and Vite (set LW_CZ_API_PORT / LW_CZ_UI_PORT).`);
  }
  const backend = run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  const vite = run(process.execPath, [path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--config', 'tests/cards/vite.test-ports.config.mjs', '--port', UI_PORT, '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backend.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const email = `crazy-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'CrazyUi!2026pass', displayName: 'Spinner' }) });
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
  const view = process.env.LW_CRAZY_PHONE === '1' ? { width: 390, height: 844, mobile: true, name: 'phone' } : { width: 1280, height: 900, mobile: false, name: 'laptop' };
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

  // Hub → Casino → Crazy Ember.
  await page.goto(`${UI}/friends/cards`);
  await page.getByRole('link', { name: /^Casino/ }).click();
  await page.getByRole('link', { name: 'Chơi Crazy Ember' }).waitFor({ timeout: 30_000 });
  assert((await page.locator('.casino-card').count()) >= 6, 'at least six games in the Casino');
  await shot('0-casino');
  await page.getByRole('link', { name: 'Chơi Crazy Ember' }).click();
  await page.locator('.cz-stage').waitFor({ timeout: 30_000 });
  await page.getByRole('radio', { name: `Chip ${CHIP} Ember` }).click();

  const seen = new Set();
  for (let roundNo = 0; roundNo < 7 && seen.size < 5; roundNo++) {
    // A betting window with time to spare; back every spot once.
    let state;
    for (;;) {
      state = await api('/crazy/state');
      if (state.round.phase === 'betting' && Date.parse(state.round.lockAt) - Date.now() > (roundNo === 0 ? 7_000 : 4_000)) break;
      await sleep(300);
    }
    const roundId = state.round.id;
    await page.waitForFunction(id => document.querySelector('.dby-link')?.textContent.includes(id.slice(-6)), roundId, { timeout: 15_000 });
    assert.equal(state.round.spin, null, 'no spin before the reveal');
    assert.equal(state.round.resultAt, null, 'no result time before the reveal');
    for (const spot of SPOTS) await page.locator('.cz-spot').nth(SPOTS.indexOf(spot)).click();
    await page.waitForFunction(() => !document.querySelector('.cz-spot small'), null, { timeout: 10_000 });
    if (roundNo === 0) {
      // A chip dragged onto 1, the stack on 1 dragged across to 10, then "Hoàn tác" twice: back to one chip a spot.
      const on = async () => {
        const sum = Object.fromEntries(SPOTS.map(spot => [spot, 0]));
        for (const bet of (await api('/crazy/state')).bets) if (bet.status !== 'cancelled') for (const spot of SPOTS) sum[spot] += bet.stakes[spot];
        return [sum['1'], sum['10']];
      };
      const cell = spot => page.locator('.cz-spot').nth(SPOTS.indexOf(spot));
      await dragTo(page, page.getByRole('radio', { name: `Chip ${CHIP} Ember` }), cell('1'));
      await becomes(on, [2 * CHIP, CHIP], 'chip dragged onto 1');
      await dragTo(page, cell('1').locator('.cz-spot__stake'), cell('10'));
      await becomes(on, [0, 3 * CHIP], 'stack moved from 1 to 10');
      await shot('1b-moved');
      await page.getByRole('button', { name: /Hoàn tác/ }).click();
      await becomes(on, [2 * CHIP, CHIP], 'undo moves it back');
      await page.getByRole('button', { name: /Hoàn tác/ }).click();
      await becomes(on, [CHIP, CHIP], 'undo takes the dragged chip back');
      await page.waitForFunction(() => !document.querySelector('.cz-spot small'), null, { timeout: 10_000 });
    }
    const placed = await api('/crazy/state');
    const staked = placed.bets.filter(bet => bet.status !== 'cancelled').reduce((sum, bet) => sum + bet.amount, 0);
    assert.equal(staked, CHIP * 8, 'one chip on every spot');
    const afterBets = placed.ember;
    if (roundNo === 0) await shot('1-bets');

    // The multiplier slot keeps its size and stays inside the stage while it rolls (it once widened and broke the layout).
    if (roundNo === 0) {
      const measure = () => page.evaluate(() => {
        const slot = document.querySelector('.cz-slot');
        const box = slot.getBoundingClientRect();
        const stage = document.querySelector('.cz-stage').getBoundingClientRect();
        return { state: slot.className, width: Math.round(box.width), inside: box.left >= stage.left - 0.5 && box.right <= stage.right + 0.5, overflow: document.documentElement.scrollWidth - window.innerWidth };
      });
      const idle = await measure();
      await until(Date.parse(state.round.revealAt) + 1_000, 'slot rolling');
      const rolling = await measure();
      await shot('2-slot-rolling');
      await until(Date.parse(state.round.revealAt) + 2_900, 'slot landed');
      const landed = await measure();
      await shot('2-slot-landed');
      assert.match(rolling.state, /is-running/, 'caught the reels rolling');
      assert.match(landed.state, /is-landed/, 'caught the reels landed');
      for (const [label, m] of [['idle', idle], ['rolling', rolling], ['landed', landed]]) {
        assert.equal(m.width, idle.width, `slot ${label}: ${m.width}px wide, ${idle.width}px when idle`);
        assert(m.inside, `slot ${label} stays inside the stage`);
        assert(m.overflow <= 0, `slot ${label}: the page scrolls sideways by ${m.overflow}px`);
      }
    }

    // The reveal: the multiplier slot, then the wheel, stopping on the server's time.
    await until(Date.parse(state.round.revealAt) + 200, 'reveal');
    const revealed = await api('/crazy/state');
    const outcome = revealed.round.spin.outcome;
    const stopAt = Date.parse(revealed.round.stopAt);
    await until(stopAt - 2_500, 'spin');
    await shot(`2-${outcome}-spin`);

    if (outcome === 'chests' || outcome === 'crazy') {
      // The pick window: choose a chest / a flapper by clicking.
      await page.locator(SCENE[outcome]).waitFor({ timeout: 20_000 });
      if (outcome === 'chests') {
        await page.getByRole('radio', { name: 'Rương 10', exact: true }).click();
        await page.waitForFunction(() => document.querySelector('.cz-chest.is-mine')?.getAttribute('aria-label') === 'Rương 10', null, { timeout: 5_000 });
      } else {
        await page.getByRole('button', { name: 'Chọn cờ Tím' }).click();
        await page.waitForFunction(() => document.querySelector('.cz-flap--purple.is-mine'), null, { timeout: 5_000 });
      }
      const picking = await api('/crazy/state');
      assert.equal(picking.round.resultAt, null, 'no result time while picking');
      assert(outcome === 'chests' ? picking.round.bonus.chests.grid === null : picking.round.bonus.bigWheel === null, 'the board stays hidden while picking');
      assert.deepEqual(picking.picks, outcome === 'chests' ? { chest: 9, flap: null } : { chest: null, flap: 'purple' });
      await shot(`3-${outcome}-pick`);
    } else if (outcome !== '5') {
      await page.locator(SCENE[outcome]).waitFor({ timeout: 20_000 });
      await sleep(outcome === 'coin' ? 3_500 : 4_500);
      await shot(`3-${outcome}-play`);
    }

    // The result: balance held until then, paid by the rules.
    await page.locator('.cz-stage[data-stage="result"]').waitFor({ timeout: 90_000 });
    if (outcome === 'crazy' || outcome === 'chests') await shot(`4-${outcome}-result`);
    await sleep(500);
    const done = await api('/crazy/state');
    const { round } = await api(`/crazy/rounds/${roundId}`);
    const multiple = winMultiple(round, { chest: done.picks.chest, flap: done.picks.flap });
    const expected = CHIP * (multiple + 1);
    const paid = done.bets.filter(bet => bet.status === 'settled').reduce((sum, bet) => sum + bet.payout, 0);
    assert.equal(paid, expected, `${outcome}: paid ${paid}, the rules give ${expected}`);
    assert.equal(done.ember, afterBets + expected);
    const rows = await page.evaluate(() => window.__cz);
    const resultAt = Date.parse(round.resultAt);
    const shownBefore = rows.filter(row => row.at >= Date.parse(round.revealAt) && row.at < resultAt - 50).map(row => Number(row.balance.replace(/\D/g, '')));
    assert(shownBefore.every(value => value === afterBets), `${outcome}: balance held until the result (${[...new Set(shownBefore)].join(', ')})`);
    await page.waitForFunction(value => Number(document.querySelector('.dby-balance strong')?.textContent.replace(/\D/g, '')) === value, afterBets + expected, { timeout: 5_000 });
    if (outcome === '5') {
      const banner = rows.find(row => row.at >= Date.parse(round.revealAt) && row.result);
      const late = banner.at - stopAt;
      assert(late >= -50 && late <= 400, `the wheel stops on time (${late} ms)`);
      await shot('4-5-result');
    }
    console.log(`round ${roundNo}: ${NAMES[outcome]} → ×${multiple} (slot ${round.spin.top.hit ? `${round.spin.top.spot} ×${round.spin.top.multiplier}` : 'trượt'}), paid ${expected}`);
    seen.add(outcome);
  }
  assert.equal(seen.size, 5, `played ${[...seen].join(', ')}`);

  // The road and the seed check (recomputing the multiplier slot; the stop itself was steered in this test run).
  await page.locator('.cz-chip').first().click();
  const dialog = page.getByRole('dialog', { name: /Kiểm chứng vòng/ });
  await dialog.getByText('Seed khớp hash đã công bố').waitFor({ timeout: 10_000 });
  await dialog.getByText('Tính lại ra đúng máy nhân thưởng').waitFor();
  assert.equal(await dialog.locator('.cz-fair__checks li.is-ok', { hasText: 'máy nhân thưởng' }).count(), 1);
  await shot('5-fairness');
  await dialog.getByRole('button', { name: 'Đóng' }).click();

  // Mute is remembered; "Của tôi" lists the rounds.
  await page.getByRole('button', { name: 'Tắt âm thanh' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('lw.crazy.muted')), '1');
  await page.getByRole('button', { name: 'Của tôi' }).click();
  assert((await page.locator('.dby-mine__row').count()) >= 5);
  assert.deepEqual(errors, [], `console errors:\n${errors.join('\n')}`);
  console.log(`Crazy Ember browser check passed. Screens in ${shots}`);
} catch (error) {
  console.error('CRAZY BROWSER CHECK FAILED:', error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  stopAll();
}
