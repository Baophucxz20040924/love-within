// Ember Blackjack browser check against a real local backend (loopback MongoDB, mock providers, NODE_ENV=test so
// BLACKJACK_TEST_SHOE can lead each new round's shoe). Plan: plan/EMBER_BLACKJACK.md §7.
//
// The Casino shows its games as small tiles. Alone at table 1 (laptop 1280×800), "Chia luôn" deals at once: a
// blackjack, a bust (H key), a double, a split (P key), insurance against a dealer blackjack, then a plain round on
// two boxes checked against its seed in the browser. The balance stays put until each result shows and then equals
// the server's. The table also opens on a phone (390×844) without sideways scroll.
// Then a friend (phone) arrives from the Casino and lands in the next free box of table 1: both bet, "Chia luôn" waits
// for the friend and deals the moment they press it; A hits and B sees the card at once; B's clock runs out; both are
// paid. A stranger (API) shows as "Người chơi khác"; once table 1 is full the next player goes to table 2.
// "Rời bàn" goes back to the Casino. No console errors anywhere.
//
// Usage (from repo root): node frontend/tests/cards/blackjack-browser.mjs --local-mock-runtime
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
const API_PORT = process.env.LW_BJ_API_PORT || '4100';
const UI_PORT = process.env.LW_BJ_UI_PORT || '5273';
const API = `http://127.0.0.1:${API_PORT}/api`;
const UI = `http://localhost:${UI_PORT}`;
const shots = path.join(os.tmpdir(), 'lw_blackjack');
await mkdir(shots, { recursive: true });

// Table 1's rounds in order; the plain round is checked against its seed.
const SHOE = [
  'A,9,K,7', // blackjack
  '10,9,6,8,K', // 16, hit: bust
  '6,10,5,7,9', // 11 against a ten: double to 20
  '8,9,8,7,3,2,K', // 8,8: split, stand both, the dealer busts
  '10,A,9,K', // insurance against a dealer blackjack
  '*', // plain, two boxes: the seed check
  '10,9,7,6,9,10,5', // with a friend: A 10,6 hits a 5; B 9,9 lets the clock run; dealer 7,10
].join('|');
const TURN_MS = 6000;
const children = [];
const runtime = {
  PORT: API_PORT, LW_TEST_API_ORIGIN: `http://127.0.0.1:${API_PORT}`, MONGODB_URI: process.env.LW_TEST_MONGO || `mongodb://127.0.0.1:27555/lw_blackjack_browser_${Date.now()}`, NODE_ENV: 'test',
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'true', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: '5000',
  BLACKJACK_BETTING_MS: '20000', BLACKJACK_TURN_MS: String(TURN_MS), BLACKJACK_INSURANCE_MS: '5000', BLACKJACK_SHOW_MS: '3000', BLACKJACK_TEST_SHOE: SHOE,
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
const userIdOf = token => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).sub;
async function register(name, key) {
  const tokens = await api('POST', '/auth/register', null, { email: `bj-${key}-${Date.now()}@test.local`, password: 'Blackjack!2026pass', displayName: name });
  await api('POST', '/friends/join', tokens.accessToken, {});
  const state = await api('GET', '/friends/cards/state', tokens.accessToken);
  await api('POST', '/friends/cards/onboard', tokens.accessToken, { operationId: randomUUID(), expectedRevision: state.revision });
  return { name, tokens, token: tokens.accessToken, id: userIdOf(tokens.accessToken) };
}

/** Runs in the page: every frame, note the felt's stage and the balance shown, when either changes. */
function instrument() {
  window.__bj = [];
  const loop = () => {
    const felt = document.querySelector('.bj-felt');
    if (felt) {
      const row = { stage: felt.dataset.stage, balance: document.querySelector('.dby-balance strong')?.textContent ?? '' };
      const last = window.__bj[window.__bj.length - 1];
      if (!last || last.stage !== row.stage || last.balance !== row.balance) window.__bj.push({ ...row, at: Date.now() });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
const amount = text => Number(String(text).replace(/\D/g, ''));
const shownBalance = page => page.locator('.dby-balance strong').textContent().then(amount);

let browser;
const errors = [];
async function open(player, view, label) {
  const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.mobile ? 2 : 1, isMobile: view.mobile, hasTouch: view.mobile, locale: 'vi-VN', serviceWorkers: 'block' });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(`${label}: ${e}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`${label}: ${m.text()}`); });
  await page.addInitScript(instrument);
  await page.goto(`${UI}/login`);
  await page.evaluate(t => {
    localStorage.setItem('lw.sessionGeneration', JSON.stringify({ id: crypto.randomUUID(), tokens: t }));
    localStorage.setItem('lw.accessToken', t.accessToken);
    localStorage.setItem('lw.refreshToken', t.refreshToken);
    localStorage.setItem('lw.space', 'friends');
  }, player.tokens);
  page.shot = name => page.screenshot({ path: path.join(shots, `${label}-${name}.png`) });
  return page;
}
const LAPTOP = { width: 1280, height: 800, mobile: false };
const PHONE = { width: 390, height: 844, mobile: true };

/** From `from` until just before the result, every recorded frame shows `held`; then the shown balance is the server's. */
async function heldUntilResult(page, from, held, final, label) {
  await page.waitForFunction(value => Number(document.querySelector('.dby-balance strong')?.textContent.replace(/\D/g, '')) === value, final, { timeout: 8_000 })
    .catch(async () => { throw new Error(`${label}: balance shows ${await shownBalance(page)}, server ${final}`); });
  const rows = await page.evaluate(() => window.__bj);
  const before = rows.filter(row => row.at >= from && row.stage !== 'result' && row.stage !== 'betting');
  const values = [...new Set(before.map(row => amount(row.balance)))];
  assert.ok(values.every(value => value === held), `${label}: balance held at ${held} until the result (saw ${values.join(', ')})`);
}
/** Right after a double, a split or insurance: the balance on screen already has that debit, and nothing more. */
async function afterMove(page, held, label) {
  assert.equal(await shownBalance(page), held, `${label}: the move's debit shows at once`);
  return Date.now();
}

/** All six boxes and the chip row on one screen: inside the viewport (from the top of the page), side by side, no sideways scroll. */
async function assertOneScreen(page, label) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(300);
  const layout = await page.evaluate(() => {
    const seats = [...document.querySelectorAll('.bj-seat')].map(seat => seat.getBoundingClientRect());
    const strip = document.querySelector('.bj-seats');
    const chips = document.querySelector('.bj-page .dby-chips');
    return {
      width: window.innerWidth, height: window.innerHeight, seats: seats.map(r => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })),
      stripScroll: strip ? strip.scrollWidth - strip.clientWidth : 0, chipScroll: chips ? chips.scrollWidth - chips.clientWidth : 0,
      pageScroll: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  assert.equal(layout.seats.length, 6, `${label}: six boxes`);
  for (const [index, seat] of layout.seats.entries()) {
    assert.ok(seat.left >= 0 && seat.right <= layout.width, `${label}: box ${index + 1} is inside the screen sideways (${Math.round(seat.left)}–${Math.round(seat.right)} of ${layout.width})`);
    assert.ok(seat.bottom <= layout.height, `${label}: box ${index + 1} is on screen without scrolling down (bottom ${Math.round(seat.bottom)} of ${layout.height})`);
  }
  assert.ok(layout.stripScroll <= 1, `${label}: the boxes do not scroll sideways (${layout.stripScroll}px)`);
  assert.ok(layout.chipScroll <= 1, `${label}: the chips do not scroll sideways (${layout.chipScroll}px)`);
  assert.ok(layout.pageScroll <= 0, `${label}: the page does not scroll sideways (${layout.pageScroll}px)`);
}
/** Waits for a betting window with at least `need` ms left (the clock runs from each round's opening). Set once the table is known. */
let roomToBet = async () => {};

/** One chip on box `seat` (0-based; it waits for the next betting window), then "Chia luôn". */
async function betAndDeal(page, chip, seats = [0]) {
  await roomToBet(8_000);
  await page.getByRole('radio', { name: `Chip ${chip} Ember` }).click();
  await page.getByRole('button', { name: new RegExp(`^Ô ${seats[0] + 1}, Cược:`) }).waitFor({ timeout: 20_000 });
  const start = await shownBalance(page);
  for (const seat of seats) await page.getByRole('button', { name: new RegExp(`^Ô ${seat + 1}, Cược:`) }).click();
  await page.waitForFunction(value => Number(document.querySelector('.dby-balance strong')?.textContent.replace(/\D/g, '')) === value, start - chip * seats.length, { timeout: 5_000 });
  const at = Date.now();
  await page.getByRole('button', { name: 'Chia luôn' }).click();
  await page.locator('.bj-felt:not([data-stage="betting"]):not([data-last])').waitFor({ timeout: 10_000 });
  return { at, held: start - chip * seats.length };
}
const yourTurn = page => page.getByRole('group', { name: 'Lượt của bạn' });
const result = page => page.locator('.bj-felt[data-stage="result"]:not([data-last]) .bj-result').waitFor({ timeout: 25_000 });
/** The round that just finished and the player's bets on it (still the current round while its result shows). */
function finished(state) {
  return state.round.phase === 'settled' ? { round: state.round, bets: state.bets } : { round: state.last, bets: state.lastBets };
}

try {
  // Never run against a dev server: this check starts its own backend on a throwaway database, on its own ports.
  for (const url of [`${API}/health`, UI]) {
    const busy = await fetch(url, { signal: AbortSignal.timeout(1_500) }).then(() => true, () => false);
    if (busy) throw new Error(`${url} already answers. This check needs ports ${API_PORT} and ${UI_PORT} for its own backend and Vite (set LW_BJ_API_PORT / LW_BJ_UI_PORT).`);
  }
  const backend = run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  const vite = run(process.execPath, [path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--config', 'tests/cards/vite.test-ports.config.mjs', '--port', UI_PORT, '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backend.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const A = await register('An', 'a');
  const B = await register('Bình', 'b');
  const C = await register('Cường', 'c');
  const D = await register('Dung', 'd');
  await api('POST', '/friends/requests', A.token, { userId: B.id });
  await api('POST', '/friends/requests', B.token, { userId: A.id });

  browser = await chromium.launch({ executablePath, headless: process.env.LW_HEADED !== '1' });

  // ---- alone at table 1, laptop ------------------------------------------------------------------------------------
  const page = await open(A, LAPTOP, 'a');
  await page.goto(`${UI}/friends/cards`);
  await page.getByRole('link', { name: /^Casino/ }).click();
  await page.getByRole('link', { name: 'Chơi Ember Blackjack' }).waitFor({ timeout: 30_000 });
  assert((await page.locator('.casino-card').count()) >= 6, 'at least six games in the Casino');
  const tile = await page.locator('.casino-card').first().boundingBox();
  assert.ok(Math.abs(tile.width - tile.height) < 2 && tile.width < 200, `the games are small square tiles (${Math.round(tile.width)}×${Math.round(tile.height)})`);
  await page.shot('0-casino');
  await page.getByRole('link', { name: 'Chơi Ember Blackjack' }).click();
  await page.locator('.bj-felt').waitFor({ timeout: 30_000 });
  await page.locator('.bj-bar__table').getByText('1').waitFor();
  const { tableId } = await api('POST', '/friends/cards/blackjack/join', A.token, {});
  const table = token => api('GET', `/friends/cards/blackjack/tables/${tableId}`, token);
  roomToBet = async (need = 8_000) => {
    for (let guard = 0; guard < 200; guard++) {
      const state = await table(A.token);
      if (state.round.phase === 'betting' && Date.parse(state.round.bettingEndsAt) - Date.parse(state.serverNow) > need) return;
      await sleep(250);
    }
    throw new Error('no betting window');
  };
  assert.equal(await page.locator('.bj-seat').count(), 6, 'six boxes');
  assert.equal(await page.locator('.bj-spots').count(), 1, 'one box is mine');
  await assertOneScreen(page, 'laptop');
  await page.shot('1-empty');

  // 1. Blackjack: 3:2.
  let deal = await betAndDeal(page, 50);
  await page.locator('.bj-seat[data-seat="0"] .bj-badge[data-tone="blackjack"]').waitFor({ timeout: 10_000 });
  await page.shot('2-blackjack');
  await result(page);
  let done = finished(await table(A.token));
  assert.equal(done.round.hands[0].result, 'blackjack');
  assert.equal(done.bets.reduce((sum, bet) => sum + bet.payout, 0), 125, '50 at 3:2');
  await heldUntilResult(page, deal.at, deal.held, (await table(A.token)).ember, 'blackjack');
  // The next round opens on its own and its betting clock counts down at once, before anyone bets.
  const stage = page.locator('.bj-felt__stage');
  await stage.filter({ hasText: /^Đặt cược · \d+s$/ }).waitFor({ timeout: 10_000 });
  const firstCount = amount(await stage.textContent());
  await sleep(1_300);
  const secondCount = amount(await stage.textContent());
  assert.ok(secondCount < firstCount, `the next round's clock counts down (${firstCount}s → ${secondCount}s)`);
  await page.shot('2b-next-countdown');
  console.log('blackjack: +75');

  // 2. Hit by the keyboard and bust.
  deal = await betAndDeal(page, 50);
  await yourTurn(page).waitFor({ timeout: 10_000 });
  await page.keyboard.press('h');
  await page.locator('.bj-seat[data-seat="0"] .bj-badge[data-tone="bust"]').waitFor({ timeout: 10_000 });
  await page.shot('3-bust');
  await result(page);
  done = finished(await table(A.token));
  assert.equal(done.round.hands[0].result, 'bust');
  await heldUntilResult(page, deal.at, deal.held, (await table(A.token)).ember, 'bust');
  console.log('bust: −50');

  // 3. Double: one card, the stake twice over.
  deal = await betAndDeal(page, 50);
  await yourTurn(page).waitFor({ timeout: 10_000 });
  await page.getByRole('button', { name: /^Gấp đôi/ }).click();
  await page.locator('.bj-seat[data-seat="0"] .bj-stake small').getByText('×2').waitFor({ timeout: 10_000 });
  let moved = await afterMove(page, deal.held - 50, 'double');
  await result(page);
  done = finished(await table(A.token));
  assert.equal(done.round.hands[0].result, 'win');
  assert.deepEqual(done.bets.map(bet => [bet.kind, bet.amount, bet.payout]), [['main', 50, 100], ['double', 50, 100]]);
  await heldUntilResult(page, moved, deal.held - 50, (await table(A.token)).ember, 'double');
  await page.shot('4-double');
  console.log('double: +100');

  // 4. Split by the P key, stand on both, the dealer busts.
  deal = await betAndDeal(page, 50);
  await yourTurn(page).waitFor({ timeout: 10_000 });
  await page.keyboard.press('p');
  await page.locator('.bj-seat[data-seat="0"] .bj-hand').nth(1).waitFor({ timeout: 10_000 });
  moved = await afterMove(page, deal.held - 50, 'split');
  await page.getByRole('button', { name: /^Dằn/ }).click();
  await page.locator('.bj-seat[data-seat="0"] .bj-hand').nth(1).and(page.locator('.is-active')).waitFor({ timeout: 10_000 });
  await page.shot('5-split');
  await page.getByRole('button', { name: /^Dằn/ }).click();
  await result(page);
  done = finished(await table(A.token));
  assert.deepEqual(done.round.hands.map(hand => hand.result), ['win', 'win']);
  assert.equal(done.bets.reduce((sum, bet) => sum + bet.payout, 0), 200);
  await heldUntilResult(page, moved, deal.held - 50, (await table(A.token)).ember, 'split');
  console.log('split: +100');

  // 5. Insurance under an ace; the dealer has blackjack.
  deal = await betAndDeal(page, 50);
  await page.getByRole('group', { name: 'Bảo hiểm' }).waitFor({ timeout: 10_000 });
  await page.shot('6-insurance');
  await page.getByRole('group', { name: 'Bảo hiểm' }).getByRole('button', { name: 'Có' }).click();
  await page.locator('.bj-dealer .bj-badge[data-tone="blackjack"]').waitFor({ timeout: 10_000 });
  moved = await afterMove(page, deal.held - 25, 'insurance');
  await result(page);
  done = finished(await table(A.token));
  assert.equal(done.round.dealer.blackjack, true);
  assert.deepEqual(done.bets.map(bet => [bet.kind, bet.amount, bet.payout]), [['main', 50, 0], ['insurance', 25, 75]]);
  await heldUntilResult(page, moved, deal.held - 25, (await table(A.token)).ember, 'insurance');
  console.log('insurance: ±0');

  // 6. A second box, a plain round on both, played out whatever comes, then checked against its seed.
  await page.getByRole('button', { name: 'Ngồi ô 2' }).click();
  await page.locator('.bj-seat.is-me[data-seat="1"]').waitFor({ timeout: 10_000 });
  deal = await betAndDeal(page, 10, [0, 1]);
  for (let guard = 0; guard < 60; guard++) {
    if (await page.locator('.bj-felt[data-stage="result"]:not([data-last]) .bj-result').count()) break;
    if (await page.getByRole('group', { name: 'Bảo hiểm' }).count()) await page.getByRole('group', { name: 'Bảo hiểm' }).getByRole('button', { name: 'Không' }).click().catch(() => {});
    else if (await yourTurn(page).count()) await page.getByRole('button', { name: /^Dằn/ }).click().catch(() => {});
    await sleep(400);
  }
  await result(page);
  done = finished(await table(A.token));
  assert.equal(done.round.fairness.testShoe, false, 'a plain shoe');
  assert.deepEqual([...new Set(done.round.hands.map(hand => hand.seat))], [0, 1], 'one hand per box');
  await page.getByRole('button', { name: /^Hash ván/ }).click();
  const dialog = page.getByRole('dialog', { name: /Kiểm chứng ván/ });
  await dialog.getByText('Seed khớp hash đã công bố').waitFor({ timeout: 15_000 });
  assert.equal(await dialog.locator('.bj-fair__checks li.is-ok').count(), 3, 'seed, shoe order and table cards all check out');
  await page.shot('7-fairness');
  await dialog.getByRole('button', { name: 'Đóng' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.bj-history__row').length >= 6, null, { timeout: 10_000 });
  await page.getByRole('button', { name: 'Tắt âm thanh' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('lw.blackjack.muted')), '1');
  console.log(`alone done, balance ${(await table(A.token)).ember}`);

  // The table on a phone: the same table, no sideways scroll.
  const phoneA = await open(A, PHONE, 'a-phone');
  await phoneA.goto(`${UI}/friends/cards/casino/blackjack`);
  await phoneA.locator('.bj-felt').waitFor({ timeout: 30_000 });
  await sleep(800);
  await assertOneScreen(phoneA, 'phone');
  await phoneA.shot('8-phone');
  await phoneA.context().close();

  // ---- a friend arrives (phone) ------------------------------------------------------------------------------------
  const pageB = await open(B, PHONE, 'b');
  await pageB.goto(`${UI}/friends/cards/casino`);
  await pageB.getByRole('link', { name: 'Chơi Ember Blackjack' }).click();
  await pageB.locator('.bj-seat.is-me[data-seat="2"]').waitFor({ timeout: 30_000 });
  await assertOneScreen(pageB, 'friend on a phone');
  await pageB.locator('.bj-seat[data-seat="0"] .bj-seat__name').getByText(A.name).waitFor({ timeout: 10_000 });
  await page.locator('.bj-seat[data-seat="2"] .bj-seat__name').getByText(B.name).waitFor({ timeout: 10_000 });
  await pageB.shot('9-arrived');

  const startA = (await table(A.token)).ember;
  const startB = (await table(B.token)).ember;
  await roomToBet(13_000);
  for (const p of [page, pageB]) await p.getByRole('radio', { name: 'Chip 10 Ember' }).click();
  await page.getByRole('button', { name: /^Ô 1, Cược:/ }).click();
  let sent = Date.now();
  await pageB.locator('.bj-seat[data-seat="0"] .bj-seat__pot').waitFor({ timeout: 5_000 });
  const betLag = Date.now() - sent;
  const betAt = Date.now();
  await pageB.getByRole('button', { name: /^Ô 3, Cược:/ }).click();
  await page.waitForFunction(() => document.querySelector('.bj-seat[data-seat="2"] .bj-seat__pot'), null, { timeout: 5_000 });
  await page.getByRole('button', { name: 'Chia luôn' }).click();
  await page.locator('.bj-ready').getByText('Chờ 1 người').waitFor({ timeout: 5_000 });
  await pageB.locator('.bj-seat[data-seat="0"] .bj-seat__ready').waitFor({ timeout: 5_000 });
  assert.equal((await table(A.token)).round.phase, 'betting', '"Chia luôn" waits for the friend');
  await page.shot('10-waiting');
  sent = Date.now();
  await pageB.getByRole('button', { name: 'Chia luôn' }).click();
  await yourTurn(page).waitFor({ timeout: 10_000 });
  const dealLag = Date.now() - sent;
  assert.ok(dealLag < 4_000, `dealt ${dealLag} ms after the last "Chia luôn"`);

  await pageB.locator('.bj-seat[data-seat="0"].is-turn').waitFor({ timeout: 5_000 });
  const flyFrom = await pageB.locator('.bj-seat[data-seat="0"] .bj-seat__hands').evaluate(node => [node.style.getPropertyValue('--bj-fly-x'), node.style.getPropertyValue('--bj-fly-y')]);
  assert.ok(flyFrom.every(value => /^-?\d+px$/.test(value)) && flyFrom[0] !== '0px', `B's page knows how far the shoe is from A's box (${flyFrom})`);
  sent = Date.now();
  await page.getByRole('button', { name: /^Rút/ }).click();
  await pageB.waitForFunction(() => document.querySelectorAll('.bj-seat[data-seat="0"] .bj-card').length === 3, null, { timeout: 5_000 });
  const hitLag = Date.now() - sent;
  assert.ok(hitLag < 1_500, `B saw A's card ${hitLag} ms after the click`);
  assert.match(await pageB.locator('.bj-seat[data-seat="0"] .bj-card').nth(2).getAttribute('class'), /bj-card--fly/, "A's new card flies in on B's screen");
  await pageB.shot('11-a-draws');
  await yourTurn(pageB).waitFor({ timeout: 10_000 });
  await pageB.shot('11-b-turn');
  await pageB.locator('.bj-seat[data-seat="2"].is-turn').waitFor({ state: 'detached', timeout: TURN_MS + 5_000 });
  await Promise.all([result(page), result(pageB)]);
  await page.shot('12-result-laptop');
  await pageB.shot('12-result-phone');
  const endA = await table(A.token);
  const endB = await table(B.token);
  const settled = finished(endA).round;
  assert.deepEqual(settled.hands.map(hand => hand.result), ['win', 'win'], '21 and 18 against 17');
  assert.equal(settled.hands[1].cards.length, 2, "B's hand stood on its clock");
  assert.deepEqual([endA.ember, endB.ember], [startA + 10, startB + 10]);
  await heldUntilResult(page, betAt, startA - 10, endA.ember, 'A with a friend');
  await heldUntilResult(pageB, betAt, startB - 10, endB.ember, 'B with a friend');
  const overflowB = await pageB.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflowB <= 0, `phone table scrolls sideways by ${overflowB}px`);
  console.log(`with a friend: B saw A's bet after ${betLag} ms, the deal ${dealLag} ms after B's "Chia luôn", A's card after ${hitLag} ms; both +10`);

  // ---- a stranger, a full table, table 2 -------------------------------------------------------------------------
  assert.deepEqual(await api('POST', '/friends/cards/blackjack/join', C.token, {}), { tableId, number: 1 });
  await page.locator('.bj-seat[data-seat="3"] .bj-seat__name').getByText('Người chơi khác').waitFor({ timeout: 10_000 });
  const seenByC = await table(C.token);
  assert.ok(!JSON.stringify(seenByC).includes(A.id) && !JSON.stringify(seenByC).includes(B.id), 'no user id of another player reaches a stranger');
  assert.equal(seenByC.players[seenByC.table.seats[0].player], null);
  await page.getByRole('button', { name: 'Ngồi ô 5' }).click();
  await page.locator('.bj-seat.is-me[data-seat="4"]').waitFor({ timeout: 10_000 });
  await pageB.getByRole('button', { name: 'Ngồi ô 6' }).click();
  await pageB.locator('.bj-seat.is-me[data-seat="5"]').waitFor({ timeout: 10_000 });
  assert.equal(await page.getByRole('button', { name: /^Ngồi ô/ }).count(), 0, 'nothing left to sit at');
  const dAt = await api('POST', '/friends/cards/blackjack/join', D.token, {});
  assert.equal(dAt.number, 2, 'a full table 1 sends the next player to table 2');
  await page.shot('13-full');

  // "Rời bàn" goes back to the Casino; the friend sees the boxes free up.
  await page.getByRole('button', { name: 'Rời bàn' }).click();
  await page.waitForURL(/\/friends\/cards\/casino$/, { timeout: 10_000 });
  await pageB.waitForFunction(() => !document.querySelector('.bj-seat[data-seat="0"] .bj-seat__name')?.textContent.includes('An'), null, { timeout: 10_000 });

  assert.deepEqual(errors, [], `console errors:\n${errors.join('\n')}`);
  console.log(`Ember Blackjack browser check passed. Screens in ${shots}`);
} catch (error) {
  console.error('BLACKJACK BROWSER CHECK FAILED:', error?.stack || error);
  for (const [c, context] of (browser?.contexts() ?? []).entries()) for (const [i, p] of context.pages().entries()) await p.screenshot({ path: path.join(shots, `failed-${c}-${i}.png`) }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  stopAll();
}
