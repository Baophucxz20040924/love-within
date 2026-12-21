// Ember Aviator crash timing against a real local backend (loopback MongoDB, mock providers) on a laptop viewport.
// The browser and the API share this machine's clock, so each round's crash time is known exactly
// (startAt + the time the public curve needs to reach the crash point). The check plays rounds and asserts that
// the screen shows the crash right when it happens: never before it, never long after it, and the multiplier
// never climbs far past the crash point (it once flew on until the next poll, up to a second later).
// Then it checks the landing watch endpoint itself: it answers no earlier than the crash, at once for a crashed
// round, 404 for an unknown one, and caps open watches per player.
// Usage (from repo root): node frontend/tests/cards/aviator-landing-browser.mjs --local-mock-runtime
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
const API = 'http://127.0.0.1:4000/api';
const UI = 'http://localhost:5173';
const shots = path.join(os.tmpdir(), 'lw_aviator_landing');
await mkdir(shots, { recursive: true });

/** Mirrors GROWTH_RATE and crashDurationMs() in backend/src/services/aviator/logic.ts. */
const GROWTH_RATE = 0.12;
const crashAtOf = round => Date.parse(round.startAt) + Math.max(0, Math.ceil(Math.log(Math.max(1, Math.round(round.crashMultiplier * 100) / 100)) / GROWTH_RATE * 1000));
/** How late the crash may reach the screen: one local round trip, a render and a frame, with room for a slow machine. */
const MAX_LATE_MS = 300;
const ROUNDS = Number(process.env.LW_AVIATOR_ROUNDS || 6);

const children = [];
const runtime = {
  PORT: '4000', MONGODB_URI: `mongodb://127.0.0.1:27017/lw_aviator_landing_${Date.now()}`, NODE_ENV: 'test',
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'true', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: '5000',
  AVIATOR_WAITING_MS: '2500', AVIATOR_COOLDOWN_MS: '1000',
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

/** Runs in the page: every frame, note the stage phase, the round (by its short hash id) and the multiplier shown. */
function instrumentStage() {
  window.__av = { transitions: [], max: {} };
  const loop = () => {
    const stage = document.querySelector('.avx-stage');
    if (stage) {
      const phase = stage.className.match(/avx-stage--(\w+)/)?.[1] ?? 'none';
      const hash = document.querySelector('.avx-fair__hash')?.textContent.match(/#([a-f\d]{6})/)?.[1] ?? null;
      const last = window.__av.transitions[window.__av.transitions.length - 1];
      if (!last || last.phase !== phase || last.hash !== hash) window.__av.transitions.push({ phase, hash, at: Date.now() });
      if (phase === 'running' && hash) {
        const shown = parseFloat(document.querySelector('.avx-stage__multiplier')?.textContent ?? '');
        if (Number.isFinite(shown)) window.__av.max[hash] = Math.max(window.__av.max[hash] ?? 0, shown);
      }
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

let browser;
try {
  const backend = run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  const vite = run(process.execPath, [path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--port', '5173', '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backend.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const email = `aviator-landing-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'AviatorUi!2026pass', displayName: 'Pilot' }) });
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

  // ---- the screen: crash shown on time ---------------------------------------------------------------------------
  browser = await chromium.launch({ executablePath, headless: process.env.LW_HEADED !== '1' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'vi-VN', serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(instrumentStage);
  await page.goto(`${UI}/login`);
  await page.evaluate(t => {
    localStorage.setItem('lw.sessionGeneration', JSON.stringify({ id: crypto.randomUUID(), tokens: t }));
    localStorage.setItem('lw.accessToken', t.accessToken);
    localStorage.setItem('lw.refreshToken', t.refreshToken);
    localStorage.setItem('lw.space', 'friends');
    localStorage.setItem('lw.aviator.muted', '1');
  }, tokens);
  await page.goto(`${UI}/friends/cards/aviator`);
  await page.locator('.avx-stage').waitFor({ timeout: 30_000 });

  // Count crashes of rounds the page saw from the start of their flight.
  const deadline = Date.now() + 240_000;
  let watched = [];
  while (Date.now() < deadline) {
    const { transitions } = await page.evaluate(() => window.__av);
    const flown = new Set(transitions.filter(t => t.phase === 'waiting').map(t => t.hash));
    watched = [...new Set(transitions.filter(t => t.phase === 'crashed' && flown.has(t.hash)).map(t => t.hash))];
    if (watched.length >= ROUNDS) break;
    await sleep(1000);
  }
  assert(watched.length >= ROUNDS, `saw ${watched.length} complete rounds, wanted ${ROUNDS}`);
  await page.screenshot({ path: path.join(shots, 'crashed.png') });
  const { transitions, max } = await page.evaluate(() => window.__av);
  const { rounds } = await api('/aviator/history?limit=50');

  const rows = [];
  for (const hash of watched) {
    const round = rounds.find(item => item.id.endsWith(hash));
    assert(round, `round #${hash} is in the history`);
    const crashAt = crashAtOf(round);
    const shownAt = transitions.find(t => t.hash === hash && t.phase === 'crashed').at;
    const firstCrash = transitions.findIndex(t => t.hash === hash && t.phase === 'crashed');
    const flewAgain = transitions.slice(firstCrash + 1).some(t => t.hash === hash && t.phase === 'running');
    rows.push({ round: hash, crash: round.crashMultiplier, lateMs: shownAt - crashAt, maxShown: max[hash] ?? null, flewAgain });
  }
  console.table(rows);
  for (const row of rows) {
    // Same clock on both sides: a crash on screen before the server's crash time would mean it leaked.
    assert(row.lateMs >= -5, `#${row.round}: crash shown ${-row.lateMs} ms before it happened`);
    assert(row.lateMs <= MAX_LATE_MS, `#${row.round}: crash at ${row.crash}x reached the screen ${row.lateMs} ms late`);
    if (row.maxShown !== null) {
      const ceiling = Math.floor(row.crash * Math.exp(GROWTH_RATE * MAX_LATE_MS / 1000) * 100) / 100 + 0.01;
      assert(row.maxShown <= ceiling, `#${row.round}: showed ${row.maxShown}x for a crash at ${row.crash}x`);
    }
    assert(!row.flewAgain, `#${row.round}: the plane flew again after its crash was shown`);
  }

  assert.deepEqual(errors, [], `console errors:\n${errors.join('\n')}`);
  // The page holds a watch of its own; close it so the per-player cap below counts only this script's.
  await context.close();

  // ---- the endpoint ----------------------------------------------------------------------------------------------
  // A round still to crash: the answer comes no earlier than the crash, with the crash point.
  let state = await api('/aviator/state');
  while (state.round.phase === 'crashed') { await sleep(300); state = await api('/aviator/state'); }
  const live = state.round;
  // A flight longer than one watch (25 s) answers `landed: false`; ask again as the page does.
  let landing = await api(`/aviator/rounds/${live.id}/landing`);
  while (!landing.landed) landing = await api(`/aviator/rounds/${live.id}/landing`);
  const answeredAt = Date.now();
  assert.equal(landing.round.id, live.id);
  assert.equal(landing.round.phase, 'crashed');
  // The watch answers before any request has stored the crash; a state read stores it, as the page's refetch does.
  await api('/aviator/state');
  const settled = (await api('/aviator/history?limit=5')).rounds.find(item => item.id === live.id);
  assert(settled, 'the watched round is in the history');
  assert.equal(landing.round.crashMultiplier, settled.crashMultiplier, 'the landing names the stored crash point');
  assert(answeredAt >= crashAtOf(settled), `answered ${crashAtOf(settled) - answeredAt} ms before the crash`);
  assert(answeredAt - crashAtOf(settled) <= MAX_LATE_MS, `answered ${answeredAt - crashAtOf(settled)} ms after the crash`);

  // A crashed round answers at once; an unknown one is 404.
  const sentAt = Date.now();
  const again = await api(`/aviator/rounds/${live.id}/landing`);
  assert(Date.now() - sentAt < 1_000 && again.landed && again.round.crashMultiplier === settled.crashMultiplier, 'a crashed round answers at once');
  r = await fetch(`${API}/friends/cards/aviator/rounds/${'0'.repeat(24)}/landing`, { headers });
  assert.equal(r.status, 404);

  // Open watches per player are capped, and a watch the client drops frees its place.
  // A round with time left before take-off, so none of these watches can end while they are counted.
  state = await api('/aviator/state');
  while (state.round.phase !== 'waiting' || Date.parse(state.round.startAt) - Date.now() < 1_500) { await sleep(200); state = await api('/aviator/state'); }
  const controllers = Array.from({ length: 4 }, () => new AbortController());
  const held = controllers.map(c => fetch(`${API}/friends/cards/aviator/rounds/${state.round.id}/landing`, { headers, signal: c.signal }).catch(() => null));
  await sleep(300);
  r = await fetch(`${API}/friends/cards/aviator/rounds/${state.round.id}/landing`, { headers });
  assert.equal(r.status, 429, 'a fifth open watch is refused');
  for (const c of controllers) c.abort();
  await Promise.all(held);
  await sleep(300);
  const freed = new AbortController();
  const pending = fetch(`${API}/friends/cards/aviator/rounds/${state.round.id}/landing`, { headers, signal: freed.signal }).then(res => res.status).catch(() => 'held');
  const early = await Promise.race([pending, sleep(400).then(() => 'held')]);
  // Still held (or answered because the round already crashed): not refused.
  assert(early === 'held' || early === 200, `a watch after the dropped ones got ${early}`);
  freed.abort();

  console.log(`Aviator landing check passed (${rows.length} rounds, worst ${Math.max(...rows.map(row => row.lateMs))} ms late). Screens in ${shots}`);
} catch (error) {
  console.error('AVIATOR LANDING CHECK FAILED:', error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  stopAll();
}
