// Ember Blackjack smoothness check: two players fill all six boxes, bet and deal; on one player's screen every frame
// is timed while the cards are dealt (CPU slowed 4×, like a mid-range phone). Prints frame times, long tasks and the
// browser's own script / style / layout time for the deal, and fails if the deal stutters.
// Usage (from repo root): node frontend/tests/cards/blackjack-perf.mjs --local-mock-runtime
// LW_BJ_PERF_PHONE=1 measures on a 390px phone screen. LW_TEST_MONGO overrides the database (default: the private
// mongod on 27555). Its own ports, so it never touches a dev server.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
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
const API_PORT = process.env.LW_BJP_API_PORT || '4150';
const UI_PORT = process.env.LW_BJP_UI_PORT || '5293';
const API = `http://127.0.0.1:${API_PORT}/api`;
const UI = `http://localhost:${UI_PORT}`;
const PHONE = process.env.LW_BJ_PERF_PHONE === '1';
const THROTTLE = Number(process.env.LW_BJ_PERF_THROTTLE || 4);
const ROUNDS = Number(process.env.LW_BJ_PERF_ROUNDS || 2);
const children = [];
const runtime = {
  PORT: API_PORT, LW_TEST_API_ORIGIN: `http://127.0.0.1:${API_PORT}`, NODE_ENV: 'test',
  MONGODB_URI: process.env.LW_TEST_MONGO || `mongodb://127.0.0.1:27555/lw_blackjack_perf_${Date.now()}`,
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'true', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: '5000',
  BLACKJACK_BETTING_MS: '30000', BLACKJACK_TURN_MS: '3000', BLACKJACK_INSURANCE_MS: '2000', BLACKJACK_SHOW_MS: '2000',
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
async function api(method, route, token, body) {
  const r = await fetch(`${API}${route}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  if (r.status >= 300) throw new Error(`${method} ${route} ${r.status} ${JSON.stringify(json.error ?? json).slice(0, 300)}`);
  return json.data;
}
async function register(name, key) {
  const tokens = await api('POST', '/auth/register', null, { email: `bjperf-${key}-${Date.now()}@test.local`, password: 'Blackjack!2026pass', displayName: name });
  await api('POST', '/friends/join', tokens.accessToken, {});
  const state = await api('GET', '/friends/cards/state', tokens.accessToken);
  await api('POST', '/friends/cards/onboard', tokens.accessToken, { operationId: randomUUID(), expectedRevision: state.revision });
  return { name, tokens, token: tokens.accessToken };
}

/** Runs in the page: every frame's time and the felt's stage; long tasks. */
function instrument() {
  window.__frames = [];
  window.__long = [];
  try { new PerformanceObserver(list => { for (const entry of list.getEntries()) window.__long.push({ at: performance.timeOrigin + entry.startTime, ms: entry.duration }); }).observe({ type: 'longtask', buffered: true }); } catch { /* unsupported */ }
  const loop = time => {
    window.__frames.push({ at: performance.timeOrigin + time, stage: document.querySelector('.bj-felt')?.dataset.stage ?? '' });
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

const pct = (list, p) => { const sorted = [...list].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0; };

let browser;
try {
  for (const url of [`${API}/health`, UI]) {
    const busy = await fetch(url, { signal: AbortSignal.timeout(1_500) }).then(() => true, () => false);
    if (busy) throw new Error(`${url} already answers. This check needs ports ${API_PORT} and ${UI_PORT} (set LW_BJP_API_PORT / LW_BJP_UI_PORT).`);
  }
  const backend = run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  // LW_BJ_PERF_BUILD=1: the production build (vite preview of frontend/dist, built first), as players get it.
  const viteBin = path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js');
  if (process.env.LW_BJ_PERF_BUILD === '1') {
    await new Promise((resolve, reject) => run(process.execPath, [viteBin, 'build'], path.join(root, 'frontend')).on('exit', code => (code === 0 ? resolve() : reject(new Error(`vite build exited ${code}`)))));
  }
  const vite = run(process.execPath, [viteBin, ...(process.env.LW_BJ_PERF_BUILD === '1' ? ['preview'] : []), '--config', 'tests/cards/vite.test-ports.config.mjs', '--port', UI_PORT, '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backend.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const A = await register('An', 'a');
  const B = await register('Bình', 'b');
  const { tableId } = await api('POST', '/friends/cards/blackjack/join', A.token, {});
  await api('POST', `/friends/cards/blackjack/tables/${tableId}/seats`, A.token, { index: 1 });
  await api('POST', `/friends/cards/blackjack/tables/${tableId}/seats`, A.token, { index: 2 });
  const joinedB = await api('POST', '/friends/cards/blackjack/join', B.token, {});
  assert.equal(joinedB.tableId, tableId, 'B sits at the same table');
  await api('POST', `/friends/cards/blackjack/tables/${tableId}/seats`, B.token, { index: 4 });
  await api('POST', `/friends/cards/blackjack/tables/${tableId}/seats`, B.token, { index: 5 });
  const table = token => api('GET', `/friends/cards/blackjack/tables/${tableId}`, token);
  const seats = (await table(A.token)).table.seats;
  assert.equal(seats.filter(seat => seat.player).length, 6, 'all six boxes taken');

  browser = await chromium.launch({ executablePath, headless: process.env.LW_HEADED !== '1' });
  const view = PHONE ? { width: 390, height: 844, mobile: true, name: 'phone' } : { width: 1280, height: 800, mobile: false, name: 'laptop' };
  const open = async player => {
    const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.mobile ? 2 : 1, isMobile: view.mobile, hasTouch: view.mobile, locale: 'vi-VN', serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.addInitScript(instrument);
    await page.goto(`${UI}/login`);
    await page.evaluate(t => {
      localStorage.setItem('lw.sessionGeneration', JSON.stringify({ id: crypto.randomUUID(), tokens: t }));
      localStorage.setItem('lw.accessToken', t.accessToken);
      localStorage.setItem('lw.refreshToken', t.refreshToken);
      localStorage.setItem('lw.space', 'friends');
    }, player.tokens);
    await page.goto(`${UI}/friends/cards/casino/blackjack`);
    await page.locator('.bj-felt').waitFor({ timeout: 30_000 });
    return page;
  };
  const page = await open(A);
  // Experiments: extra CSS on the measured screen (LW_BJ_PERF_CSS).
  if (process.env.LW_BJ_PERF_CSS) await page.addStyleTag({ content: process.env.LW_BJ_PERF_CSS });
  const pageB = await open(B);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  if (THROTTLE > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(item => [item.name, item.value]));

  const results = [];
  for (let roundNo = 0; roundNo < ROUNDS; roundNo++) {
    // A betting window, bets on all six boxes, both ready: the deal starts at once.
    let state;
    for (let guard = 0; ; guard++) {
      state = await table(A.token);
      if (state.round.phase === 'betting') break;
      if (guard > 400) throw new Error('no betting window');
      await sleep(250);
    }
    for (const [player, mine] of [[A, [0, 1, 2]], [B, [3, 4, 5]]]) {
      for (const seat of mine) {
        const now = await table(player.token);
        await api('POST', `/friends/cards/blackjack/tables/${tableId}/bets`, player.token, { operationId: randomUUID(), expectedRevision: now.revision, roundId: now.round.id, seat, kind: 'main', amount: 10 });
      }
    }
    await page.waitForFunction(() => document.querySelectorAll('.bj-seat__pot, .bj-spot__chip').length >= 6, null, { timeout: 10_000 }).catch(() => {});
    await sleep(800);
    const before = await metrics();
    if (process.env.LW_BJ_PERF_PROFILE === '1') { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start'); }
    const startedAt = Date.now();
    await api('POST', `/friends/cards/blackjack/tables/${tableId}/ready`, A.token, { roundId: state.round.id });
    await api('POST', `/friends/cards/blackjack/tables/${tableId}/ready`, B.token, { roundId: state.round.id });
    await page.locator('.bj-felt[data-stage="dealing"]').waitFor({ timeout: 10_000 });
    await page.locator('.bj-felt:not([data-stage="dealing"])').waitFor({ timeout: 20_000 });
    const after = await metrics();
    const endedAt = Date.now();
    if (process.env.LW_BJ_PERF_PROFILE === '1') {
      // Self time per function, and time per source file, while the cards were dealt.
      const { profile } = await cdp.send('Profiler.stop');
      const byId = new Map(profile.nodes.map(node => [node.id, node]));
      const self = new Map();
      const files = new Map();
      const deltas = profile.timeDeltas;
      profile.samples.forEach((id, index) => {
        const node = byId.get(id);
        const frame = node.callFrame;
        const file = (frame.url || '(native)').replace(/^.*\/src\//, 'src/').replace(/\?.*$/, '').replace(/^.*node_modules\/\.vite\/deps\//, 'deps/');
        const name = `${frame.functionName || '(anonymous)'} ${file}:${frame.lineNumber + 1}`;
        const ms = (deltas[index] ?? 0) / 1000;
        self.set(name, (self.get(name) ?? 0) + ms);
        files.set(file, (files.get(file) ?? 0) + ms);
      });
      const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, ms]) => `${Math.round(ms)}ms ${name}`);
      console.log(['top functions:', ...top(self, 25)].join('\n  '));
      console.log(['top files:', ...top(files, 12)].join('\n  '));
    }
    const { frames, long } = await page.evaluate(() => ({ frames: window.__frames, long: window.__long }));
    const deal = frames.filter(frame => frame.stage === 'dealing');
    const gaps = deal.slice(1).map((frame, index) => frame.at - deal[index].at);
    const longInDeal = long.filter(task => task.at >= startedAt && task.at <= endedAt);
    const row = {
      round: roundNo, cards: await page.locator('.bj-card').count(), dealMs: Math.round(deal.length ? deal[deal.length - 1].at - deal[0].at : 0),
      frames: deal.length, fps: Math.round((deal.length / Math.max(1, (deal[deal.length - 1]?.at ?? 0) - (deal[0]?.at ?? 0))) * 1000),
      p50: Math.round(pct(gaps, 0.5)), p95: Math.round(pct(gaps, 0.95)), worst: Math.round(Math.max(0, ...gaps)), over50: gaps.filter(gap => gap > 50).length,
      longTasks: longInDeal.length, longMs: Math.round(longInDeal.reduce((sum, task) => sum + task.ms, 0)),
      scriptMs: Math.round((after.ScriptDuration - before.ScriptDuration) * 1000), styleMs: Math.round((after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000),
      layoutMs: Math.round((after.LayoutDuration - before.LayoutDuration) * 1000), taskMs: Math.round((after.TaskDuration - before.TaskDuration) * 1000),
      styleRecalcs: after.RecalcStyleCount - before.RecalcStyleCount, layouts: after.LayoutCount - before.LayoutCount,
    };
    results.push(row);
    console.log(JSON.stringify(row));
    // Let the round play out (turns time out by themselves) before the next one.
    await page.evaluate(() => { window.__frames = []; window.__long = []; });
  }
  await pageB.close();
  const worst = Math.max(...results.map(row => row.p95));
  console.log(`Blackjack deal on ${view.name}, CPU ×${THROTTLE}: p95 frame ${worst} ms`);
  if (process.env.LW_BJ_PERF_ASSERT !== '0') {
    for (const row of results) {
      assert.ok(row.p95 <= 50, `round ${row.round}: 95 % of frames within 50 ms during the deal (p95 ${row.p95} ms)`);
      assert.ok(row.worst <= 200, `round ${row.round}: no frame stuck over 200 ms (worst ${row.worst} ms)`);
    }
    console.log('Blackjack perf check passed.');
  }
} catch (error) {
  console.error('BLACKJACK PERF CHECK FAILED:', error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  stopAll();
}
