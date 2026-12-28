// Câu Cá Băng browser check against a real local backend (private MongoDB, mock providers, NODE_ENV=test so rounds
// can be steered). Rounds cycle through a leaf boosted ×10, Cá Đỏ boosted ×5, Cá Xanh, Cá Cam and a plain round.
// Each round the player bets through the UI: a chip on each leaf and "Cả 3 cá". In the first round one chip is
// dragged from the rail onto Lá 1, an extra chip on Lá 2 is dragged across to Cá Đỏ, then "Hoàn tác" twice moves it
// back and takes that slip back. Checks: the Casino lobby, nothing of the round showing early, the boosts on the
// board, the fishing game, the balance held until the result, every payout equal to the rules, the winning spot lit,
// the win card, the seed check of the plain round, one screen, no sideways scrolling, mute, "Của tôi", no console errors.
// Usage (from repo root): node frontend/tests/cards/icefish-browser.mjs --local-mock-runtime
// LW_ICEFISH_PHONE=1 runs it on a 390px phone. LW_TEST_MONGO overrides the database (default: the private mongod on 27555).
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
const API_PORT = process.env.LW_IF_API_PORT || '4700';
const UI_PORT = process.env.LW_IF_UI_PORT || '5873';
const API = `http://127.0.0.1:${API_PORT}/api`;
const UI = `http://localhost:${UI_PORT}`;
const PHONE = process.env.LW_ICEFISH_PHONE === '1';
const shots = path.join(os.tmpdir(), 'lw_icefish');
await mkdir(shots, { recursive: true });

const CHIP = 10;
const FISH = ['blue', 'orange', 'red'];
const children = [];
const runtime = {
  PORT: API_PORT, LW_TEST_API_ORIGIN: `http://127.0.0.1:${API_PORT}`, NODE_ENV: 'test',
  MONGODB_URI: process.env.LW_TEST_MONGO || `mongodb://127.0.0.1:27555/lw_icefish_browser_${Date.now()}`,
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'true', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: '5000',
  // Cá Xanh ×100 boosted ×4 is ×400: the big rod, then a crane, a helicopter, a robot and the UFO land it.
  ICEFISH_BETTING_MS: '14000', ICEFISH_TEST_FORCE: 'leaf/x10|red/x5|blue/x4/=100|orange|*',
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
/** The rules (backend/src/services/icefish/logic.ts), to check what the server paid. */
function winMultiple(round, spot) {
  if (spot !== round.spin.outcome) return 0;
  if (spot === 'leaf1' || spot === 'leaf2') return round.boosts.leaf.segment === round.spin.segment ? round.boosts.leaf.multiplier : 1;
  return round.fishing.multiplier;
}

/** Runs in the page: every frame, note the stage, the balance, the boosted spots, the lake and sideways overflow. */
function instrument() {
  window.__if = [];
  const loop = () => {
    const stage = document.querySelector('.if-stage');
    if (stage) {
      const row = {
        stage: stage.dataset.stage,
        balance: document.querySelector('.dby-balance strong')?.textContent ?? '',
        boosted: document.querySelectorAll('.if-spot[data-boost]').length,
        lake: document.querySelector('.ifl')?.dataset.part ?? '',
        helper: document.querySelector('.ifl')?.dataset.helper ?? '',
        meter: document.querySelector('.ifl__meter strong')?.textContent ?? '',
        overflow: document.documentElement.scrollWidth - window.innerWidth > 0,
      };
      const last = window.__if[window.__if.length - 1];
      if (!last || Object.keys(row).some(key => row[key] !== last[key])) window.__if.push({ ...row, at: Date.now() });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

let browser;
try {
  for (const url of [`${API}/health`, UI]) {
    const busy = await fetch(url, { signal: AbortSignal.timeout(1_500) }).then(() => true, () => false);
    if (busy) throw new Error(`${url} already answers. This check needs ports ${API_PORT} and ${UI_PORT} (set LW_IF_API_PORT / LW_IF_UI_PORT).`);
  }
  const backend = run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  const vite = run(process.execPath, [path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--config', 'tests/cards/vite.test-ports.config.mjs', '--port', UI_PORT, '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backend.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const email = `icefish-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'IcefishUi!2026pass', displayName: 'Angler' }) });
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

  // Hub → Casino → Câu Cá Băng.
  await page.goto(`${UI}/friends/cards`);
  await page.getByRole('link', { name: /^Casino/ }).click();
  await page.getByRole('link', { name: 'Chơi Câu Cá Băng' }).waitFor({ timeout: 30_000 });
  assert((await page.locator('.casino-card').count()) >= 8, 'Câu Cá Băng joins the Casino');
  await shot('0-casino');
  await page.getByRole('link', { name: 'Chơi Câu Cá Băng' }).click();
  await page.locator('.if-stage').waitFor({ timeout: 30_000 });
  assert.equal(await page.locator('.if-spot').count(), 5, 'the board has 5 spots');
  assert.equal(await page.locator('.sw__seg').count(), 53, 'the wheel has 53 segments');
  await page.getByRole('radio', { name: `Chip ${CHIP} Ember` }).click();
  // One screen: the wheel, the whole board, the chips and the buttons, without scrolling.
  const fit = await page.evaluate(() => {
    window.scrollTo(0, 0);
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    return { wheel: box('.sw').top, board: box('.if-board').bottom, chips: box('.dby-chips').bottom, actions: box('.gs-actions').bottom, height: window.innerHeight };
  });
  for (const part of ['board', 'chips', 'actions']) assert(fit[part] <= fit.height, `${part} ends at ${Math.round(fit[part])}px, the screen is ${fit.height}px`);
  assert(fit.wheel >= 0);
  const spotEl = spot => page.locator(`.if-spot[data-spot="${spot}"]`);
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
      const state = await api('/icefish/state');
      if (JSON.stringify(stakesOf(state)) === JSON.stringify(want)) return state;
      await sleep(150);
    }
    await shot(`fail-${label.replace(/\W+/g, '-')}`);
    throw new Error(`${label}: stakes ${JSON.stringify(stakesOf(await api('/icefish/state')))}, wanted ${JSON.stringify(want)}`);
  };
  const settledChips = () => page.waitForFunction(() => !document.querySelector('.if-spot__stake.is-pending'), null, { timeout: 10_000 });
  const everything = sorted({ leaf1: CHIP, leaf2: CHIP, blue: CHIP, orange: CHIP, red: CHIP });

  const played = new Map();
  for (let roundNo = 0; roundNo < 11 && played.size < 5; roundNo++) {
    let state;
    for (;;) {
      state = await api('/icefish/state');
      if (state.round.phase === 'betting' && Date.parse(state.round.lockAt) - Date.now() > (roundNo === 0 ? 11_000 : 7_000)) break;
      await sleep(300);
    }
    const roundId = state.round.id;
    await page.waitForFunction(id => document.querySelector('.dby-link')?.textContent.includes(id.slice(-6)), roundId, { timeout: 15_000 });
    assert.deepEqual([state.round.boosts, state.round.spin, state.round.resultAt, state.round.fishing, state.round.fairness.serverSeed], [null, null, null, null, null], 'nothing of the round before betting closes');
    await page.evaluate(() => window.scrollTo(0, 0));
    let want = everything;
    if (roundNo === 0) {
      // A chip dragged from the rail onto Lá 1; "Cả 3 cá"; an extra chip on Lá 2 moved to Cá Đỏ by its stack, then undone twice.
      await drag(page.getByRole('radio', { name: `Chip ${CHIP} Ember` }), spotEl('leaf1'), 'chip');
      await stakesBecome({ leaf1: CHIP }, 'chip dropped on Lá 1');
      await page.getByRole('button', { name: /Cả 3 cá/ }).click();
      await settledChips();
      const base = sorted({ leaf1: CHIP, blue: CHIP, orange: CHIP, red: CHIP });
      await stakesBecome(base, '"Cả 3 cá" puts a chip on every fish');
      await spotEl('leaf2').click();
      await stakesBecome(everything, 'a chip on Lá 2');
      await page.evaluate(() => window.scrollTo(0, 0));
      await drag(spotEl('leaf2').locator('.if-spot__stake'), spotEl('red'), 'stack');
      await stakesBecome(sorted({ leaf1: CHIP, blue: CHIP, orange: CHIP, red: 2 * CHIP }), 'the Lá 2 stack moved to Cá Đỏ');
      const beforeUndo = (await api('/icefish/state')).ember;
      await page.getByRole('button', { name: /Hoàn tác/ }).click();
      await stakesBecome(everything, 'undo puts it back on Lá 2');
      await page.getByRole('button', { name: /Hoàn tác/ }).click();
      const undone = await stakesBecome(base, 'undo takes the Lá 2 slip back');
      assert.equal(undone.ember, beforeUndo + CHIP, 'its Ember came back');
      want = base;
    } else {
      await spotEl('leaf1').click();
      await spotEl('leaf2').click();
      await page.getByRole('button', { name: /Cả 3 cá/ }).click();
      await settledChips();
      await stakesBecome(everything, 'a chip on every spot');
    }
    const placed = await api('/icefish/state');
    const afterBets = placed.ember;
    if (roundNo === 0) { await shot('1-bets'); if (PHONE) await shot('1-bets-full'); }

    // The boosts land on the wheel and the board.
    await until(Date.parse(state.round.revealAt) + 2_300, 'boosts');
    const lit = await api('/icefish/state');
    assert.equal(lit.round.spin, null, 'the stop waits for the spin');
    const wheel = lit.config.layout.wheel;
    const boostedSpots = new Set([wheel[lit.round.boosts.leaf.segment], ...(lit.round.boosts.fish ? [lit.round.boosts.fish.fish] : [])]);
    const marked = await page.$$eval('.if-spot[data-boost]', cells => cells.map(cell => cell.dataset.spot).sort());
    assert.deepEqual(marked, [...boostedSpots].sort(), 'the boosted spots carry their tag');
    assert.equal(await page.locator('.sw__badge').count(), 1 + (lit.round.boosts.fish ? wheel.filter(spot => spot === lit.round.boosts.fish.fish).length : 0), 'a tag on each boosted segment');
    if (!played.size) await shot('2-boosts', true);

    // The spin; then a leaf, or the fishing game.
    await until(Date.parse(state.round.spinAt) + 2_000, 'spinning');
    assert.equal(await page.locator('.if-stage').getAttribute('data-stage'), 'spin');
    const spun = await api('/icefish/state');
    const outcome = spun.round.spin.outcome;
    const forcedLeaf = !FISH.includes(outcome) && spun.round.boosts.leaf.segment === spun.round.spin.segment && spun.round.boosts.leaf.multiplier === 10;
    const forcedRed = outcome === 'red' && spun.round.boosts.fish?.fish === 'red' && spun.round.boosts.fish.multiplier === 5;
    const label = forcedLeaf ? 'leaf' : forcedRed ? 'red' : outcome === 'blue' || outcome === 'orange' ? outcome : 'plain';
    if (!played.has(label)) await shot(`3-${label}-spin`, true);
    await until(Date.parse(spun.round.stopAt) + 900, 'stopped');
    if (FISH.includes(outcome)) {
      await page.locator('.gs-intro').waitFor({ timeout: 4_000 });
      if (!played.has(label)) await shot(`4-${label}-intro`, true);
      await until(Date.parse(spun.round.bonusAt) + 600, 'lake');
      await page.locator('.ifl').waitFor({ timeout: 4_000 });
      const fishing = (await api('/icefish/state')).round.fishing;
      assert.equal(fishing.fish, outcome);
      assert.equal(await page.locator('.ifl__swimmer').count(), fishing.school.length, 'the school swims under the ice');
      if (!played.has(label)) await shot(`5-${label}-lake`, true);
      const timing = spun.config.timing;
      const cuts = spun.config.layout.helperCuts;
      const ladder = spun.config.layout.ladders[outcome];
      const tier = value => cuts.filter(cut => value >= cut).length;
      const first = tier(ladder[0] * fishing.boost);
      const last = tier(fishing.multiplier);
      const reelAt = Date.parse(spun.round.bonusAt) + timing.lake + timing.bite;
      const catchAt = reelAt + timing.reelFirst + (last - first) * (timing.helperArrive + timing.helperReel);
      assert.equal(Date.parse((await api('/icefish/state')).round.resultAt), catchAt + timing.catch, 'the reel lasts one pull per helper');
      // Each helper the fish calls arrives on its mark.
      for (let k = 1; k <= last - first; k++) {
        await until(reelAt + timing.reelFirst + (k - 1) * (timing.helperArrive + timing.helperReel) + 900, `helper ${k}`);
        assert.equal(await page.locator('.ifl').getAttribute('data-part'), 'arrive');
        if (label === 'blue') await shot(`6-blue-helper-${first + k}`, true);
      }
      if (last === first) {
        await until((reelAt + catchAt) / 2, 'reel');
        assert.equal(await page.locator('.ifl').getAttribute('data-part'), 'reel');
      }
      if (!played.has(label)) await shot(`6-${label}-reel`, true);
      await until(catchAt + 600, 'catch');
      await page.locator('.ifl__tag').waitFor({ timeout: 3_000 });
      assert.equal((await page.locator('.ifl__meter strong').textContent()).replace(/\D/g, ''), String(fishing.multiplier), 'the meter holds the fish\'s multiplier');
      if (!played.has(label)) await shot(`7-${label}-catch`, true);
    } else {
      await page.locator('.gs-result').waitFor({ timeout: 3_000 });
    }

    // The result: balance held until then, paid by the rules, the winning spot lit.
    const full = await api('/icefish/state');
    await until(Date.parse(full.round.resultAt) + 900, 'result');
    await page.locator('.if-stage[data-stage="result"]').waitFor({ timeout: 10_000 });
    const done = await api('/icefish/state');
    const { round } = await api(`/icefish/rounds/${roundId}`);
    const stakes = stakesOf(done);
    assert.deepEqual(stakes, want);
    const expected = Object.entries(stakes).reduce((sum, [spot, value]) => { const multiple = winMultiple(round, spot); return sum + (multiple > 0 ? value * (multiple + 1) : 0); }, 0);
    const paid = done.bets.filter(bet => bet.status === 'settled').reduce((sum, bet) => sum + bet.payout, 0);
    assert.equal(paid, expected, `${label}: paid ${paid}, the rules give ${expected}`);
    if (label === 'leaf' && stakes[outcome]) assert.equal(expected, CHIP * 11, 'a leaf boosted ×10 pays 10 to 1');
    if (label === 'red') assert.equal(round.fishing.multiplier, round.fishing.value * 5);
    assert.equal(done.ember, afterBets + expected);
    const rows = await page.evaluate(() => window.__if);
    if (FISH.includes(outcome)) {
      // The helpers seen on the lake, in order: the first one, then one per cut the meter reached.
      const cuts = done.config.layout.helperCuts;
      const ids = ['rod', 'bigrod', 'crane', 'heli', 'robot', 'ufo'];
      const tier = value => cuts.filter(cut => value >= cut).length;
      const seen = [...new Set(rows.filter(row => row.at >= Date.parse(round.bonusAt) && row.helper).map(row => row.helper))];
      assert.deepEqual(seen, ids.slice(tier(done.config.layout.ladders[outcome][0] * round.fishing.boost), tier(round.fishing.multiplier) + 1), `${label}: helpers ${seen.join(' → ')}`);
      if (label === 'blue') assert.deepEqual([round.fishing.multiplier, seen.at(-1)], [400, 'ufo'], 'a ×400 fish is lifted by the UFO');
    }
    const before = rows.filter(row => row.at >= Date.parse(round.lockAt) && row.at < Date.parse(round.resultAt) - 100);
    const held = before.map(row => Number(row.balance.replace(/\D/g, '')));
    assert(held.every(value => value === afterBets), `${label}: balance held until the result (${[...new Set(held)].join(', ')})`);
    await page.waitForFunction(value => Number(document.querySelector('.dby-balance strong')?.textContent.replace(/\D/g, '')) === value, afterBets + expected, { timeout: 5_000 });
    const won = await page.$$eval('.if-spot[data-outcome="win"]', cells => cells.map(cell => cell.dataset.spot));
    assert.deepEqual(won, [outcome], `${label}: only ${outcome} lit as won`);
    const net = expected - Object.values(stakes).reduce((sum, value) => sum + value, 0);
    assert.equal(await page.locator('.gs-win').count(), net > 0 ? 1 : 0, `${label}: the win card shows only for a gain`);
    if (FISH.includes(outcome)) assert(rows.some(row => row.at >= Date.parse(round.bonusAt) && row.lake === 'reel'), 'the fish was reeled in');
    assert(!rows.some(row => row.at >= Date.parse(round.openAt) && row.overflow), `${label}: the page never scrolls sideways`);
    if (!played.has(label)) { await shot(`8-${label}-result`, true); await shot(`8-${label}-result-full`); }

    // The seed check, on a plain round (the forced ones are steered in this test run).
    if (label === 'plain') {
      await page.locator('.dby-link').click();
      const dialog = page.getByRole('dialog', { name: /Kiểm chứng vòng/ });
      await dialog.locator('.sb-fair__checks').waitFor({ timeout: 10_000 });
      const checks = await dialog.locator('.sb-fair__checks li').count();
      assert(checks >= 3, 'hash, stop and boosts');
      assert.equal(await dialog.locator('.sb-fair__checks li.is-ok').count(), checks, 'everything recomputes');
      await shot('9-fairness');
      await dialog.getByRole('button', { name: 'Đóng' }).click();
    }
    console.log(`round ${roundNo}: ${outcome} (${label}), leaf boost ${round.boosts.leaf.segment}@${round.boosts.leaf.multiplier}${round.boosts.fish ? `, fish ${round.boosts.fish.fish}@${round.boosts.fish.multiplier}` : ''}${round.fishing ? `, caught ${round.fishing.multiplier}` : ''}, paid ${expected}`);
    played.set(label, expected);
  }
  assert.deepEqual([...played.keys()].sort(), ['blue', 'leaf', 'orange', 'plain', 'red'], `played ${[...played.keys()].join(', ')}`);

  // The road lists the rounds; mute is remembered; "Của tôi" lists the rounds; the help.
  assert((await page.locator('.gs-road__chip').count()) >= 5);
  assert((await page.locator('.gs-strip__item').count()) >= 5);
  await page.getByRole('button', { name: 'Tắt âm thanh' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('lw.icefish.muted')), '1');
  await page.getByRole('button', { name: 'Của tôi' }).click();
  assert((await page.locator('.dby-mine__row').count()) >= 5);
  await page.getByRole('button', { name: 'Cách chơi' }).click();
  await page.getByRole('dialog', { name: 'Cách chơi Câu Cá Băng' }).waitFor();
  await shot('10-help');
  assert.deepEqual(errors, [], `console errors:\n${errors.join('\n')}`);
  console.log(`Câu Cá Băng browser check passed (${view.name}). Screens in ${shots}`);
} catch (error) {
  console.error('ICEFISH BROWSER CHECK FAILED:', error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  stopAll();
}
