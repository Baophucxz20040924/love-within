// Ember Duel friends PvP on two phone-sized browser contexts against a real local backend (local MongoDB, mock providers).
// Spawns its own backend (port 4000) and Vite (port 5173), registers two throwaway friends through the API (auth, friendship,
// onboarding only), then drives the challenge, the accept, one full turn, the opponent's replay, an out-of-turn concede,
// both result overlays and a rematch through the UI. Screenshots and result.json land in %TEMP%\lw_pw\shots\ember-pvp-<run>.
// Usage (repo root, ports 4000/5173 free):  node frontend/tests/cards/pvp-browser.mjs --local-mock-runtime
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv[2] !== '--local-mock-runtime') throw new Error('Explicit --local-mock-runtime opt-in required');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const tooling = process.env.LW_PW_HOME || path.join(os.tmpdir(), 'lw_pw');
const { chromium } = createRequire(path.join(tooling, 'package.json'))('playwright-core');
const executablePath = process.env.CHROME || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
const API = 'http://127.0.0.1:4000/api';
const UI = 'http://localhost:5173';
const run = Date.now();
const evidence = path.join(tooling, 'shots', `ember-pvp-${run}`);
await mkdir(evidence, { recursive: true });
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail }); assert(ok, `${name} ${detail}`); };

const childEnv = {
  ...process.env, BROWSER: 'none', NODE_ENV: 'development', PORT: '4000', MONGODB_URI: 'mongodb://127.0.0.1:27017/lookwithin_dev',
  STORAGE_PROVIDER: 'memory', AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', BANK_PROVIDER: 'mock', PUSH_PROVIDER: 'mock', SCHEDULER_ENABLED: 'false', NODE_APP_INSTANCE: '1',
  VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: '',
};
const children = [];
function start(cmd, args, cwd) {
  const child = spawn(cmd, args, { cwd, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  child.logs = '';
  child.stdout.on('data', d => { child.logs = (child.logs + d).slice(-4000); });
  child.stderr.on('data', d => { child.logs = (child.logs + d).slice(-4000); });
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
async function api(method, url, token, body) {
  const r = await fetch(`${API}${url}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  if (r.status >= 300) throw new Error(`${method} ${url} → ${r.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json.data;
}
const userIdOf = token => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).sub;

// Exercise the replay sequence at a fixed revision so the browser checks every transient state regardless of deck order.
async function checkStatusReplay(page, reference, shot) {
  const id = 'status-replay-fixture';
  const slot = reference.player.formation.slots.find(s => s.lane === 'frontline');
  const minion = { iid: 601, cardId: 'c001', level: 0, slotId: slot.id, position: 'defense', attack: 11, health: 18,
    maxHealth: 18, keywords: [], poisonStacks: 0, shield: false, stealth: false, frozen: false, silenced: false,
    attacksLeft: 0, summonedTurn: 1, canSwitch: false };
  const initial = { ...reference, id, revision: 1, whoseTurn: 'ai', log: [],
    player: { ...reference.player, board: [minion], mana: 8, poisonStacks: 0 },
    ai: { ...reference.ai, board: [], poisonStacks: 0 } };
  const events = [
    { t: 'summon', side: 'player', iids: [602], cardId: 't002', position: 'defense', slotId: 'temp:602', attack: 12, health: 12, text: 'Thủy thủ vào ô thủ tạm.' },
    { t: 'trap', side: 'player', cardId: 'c118', text: 'Bạn lật bẫy Đèn lồng hộ thân.' },
    { t: 'shield', iids: [601], shield: true, text: 'Chuột cống nhận Khiên.' },
    { t: 'shield', iids: [601], shield: false, text: 'Khiên của Chuột cống chặn sát thương.' },
    { t: 'grant', iids: [602], keyword: 'charge', text: 'Thủy thủ được Lao.' },
    { t: 'poison', hero: 'player', poisonStacks: 2, text: 'Tướng của bạn có 2 cộng dồn Độc.' },
    { t: 'poison', iids: [601], poisonStacks: 1, text: 'Chuột cống có 1 cộng dồn Độc.' },
    { t: 'mana', side: 'player', amount: 5, text: 'Bạn nhận 5 mana.' },
    { t: 'turn', side: 'player', amount: 13, text: 'Lượt của bạn.' },
    { t: 'damage', hero: 'player', cause: 'poison', poisonStacks: 2, amount: 10, text: 'Tướng của bạn mất 10 máu do Độc (2 cộng dồn).' },
    { t: 'death', iids: [602], text: 'Thủy thủ đã chết.' },
  ];
  const latest = { ...initial, whoseTurn: 'player', revision: 2,
    player: { ...initial.player, board: [{ ...minion, poisonStacks: 1 }], hp: initial.player.hp - 10, mana: 13, poisonStacks: 2 },
    log: [{ revision: 2, events }] };
  let response = initial;
  await page.addInitScript(() => localStorage.setItem('lw.cards.speed', 'fast'));
  await page.route(`**/api/friends/cards/pvp/${id}*`, route => route.fulfill({ json: { data: response } }));
  await page.goto(`${UI}/friends/cards/pvp/${id}`);
  await page.locator('.battle-lane-wrap--player .minion').getByText('Chuột cống').waitFor();
  response = latest;
  const temporary = page.locator('.battle-lane-wrap--player .battle-lane--frontline .minion--temporary');
  const defended = page.locator('.battle-lane-wrap--player').getByRole('button', { name: /^Chuột cống, / });
  await temporary.getByText('Thủ tạm').waitFor({ timeout: 15_000 });
  const shield = defended.locator('.minion__shield');
  await shield.waitFor();
  check('only the actual recipient gets a live shield badge', await page.locator('.minion__shield').count() === 1);
  await shield.waitFor({ state: 'detached' });
  const lao = temporary.locator('[title="Lao"]');
  await lao.waitFor();
  check('a granted keyword is announced from current board state', /Lao.*cả hai hàng/.test(await temporary.getAttribute('aria-label')));
  await page.locator('.duel-hero--player .battle__poison').getByText('Độc ×2').waitFor();
  await defended.locator('.battle__poison').getByText('Độc ×1').waitFor();
  check('the hero and minion announce separate poison damage', /10 sát thương đầu lượt/.test(await page.locator('.duel-hero--player .duel-hero__portrait').getAttribute('aria-label'))
    && /5 sát thương đầu lượt/.test(await defended.getAttribute('aria-label')));
  await page.locator('.battle__impact--poison').getByText('Sát thương Độc').waitFor();
  check('poison damage and stack count are readable in the mobile ticker', /10 máu do Độc \(2 cộng dồn\)/.test(await page.locator('.battle__ticker').innerText()));
  await shot(page, '13-status-replay');
  await temporary.waitFor({ state: 'detached' });
  await page.locator('.battle:not(.is-narrating)').waitFor();
  check('final state retains poison and updates mana at the turn boundary', (await page.locator('.duel-hero--player .duel-hero__mana').innerText()) === '13 mana'
    && await page.locator('.duel-hero--player .battle__poison').getByText('Độc ×2').count() === 1);
  await page.getByRole('button', { name: 'Nhật ký trận' }).click();
  const log = await page.locator('.battle__log').innerText();
  check('PvP journal keeps the poison tick and shield sequence', /nhận Khiên[\s\S]*chặn sát thương[\s\S]*mất 10 máu do Độc/.test(log));
}

let browser;
try {
  const backend = start(process.execPath, ['--import', 'tsx', 'src/server.ts'], path.join(root, 'backend'));
  const vite = start(process.execPath, [path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--port', '5173', '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backend.logs}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs}`); });

  // ---- API seeding: accounts, friends space, friendship, onboarding. Everything else goes through the UI.
  const players = {};
  for (const [key, displayName] of [['a', `An PvP ${run % 1000}`], ['b', `Bình PvP ${run % 1000}`]]) {
    const tokens = await api('POST', '/auth/register', null, { email: `pvp-${key}-${run}@test.local`, password: 'CardsPvp!2026pass', displayName });
    await api('POST', '/friends/join', tokens.accessToken, {});
    players[key] = { tokens, displayName, id: userIdOf(tokens.accessToken) };
  }
  await api('POST', '/friends/requests', players.a.tokens.accessToken, { userId: players.b.id });
  await api('POST', '/friends/requests', players.b.tokens.accessToken, { userId: players.a.id });
  for (const p of Object.values(players)) await api('POST', '/friends/cards/onboard', p.tokens.accessToken, { operationId: crypto.randomUUID(), expectedRevision: 0 });

  browser = await chromium.launch({ executablePath, headless: process.env.LW_HEADED !== '1' });
  const errors = [];
  async function open(p, label) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'vi-VN' });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(`${label}: ${e}`));
    page.on('console', m => { if (m.type() === 'error') errors.push(`${label}: ${m.text()}`); });
    await page.goto(`${UI}/login`);
    await page.evaluate((t) => {
      localStorage.setItem('lw.sessionGeneration', JSON.stringify({ id: crypto.randomUUID(), tokens: t }));
      localStorage.setItem('lw.accessToken', t.accessToken);
      localStorage.setItem('lw.refreshToken', t.refreshToken);
      localStorage.setItem('lw.space', 'friends');
    }, p.tokens);
    page.label = label;
    return page;
  }
  const shot = (page, name) => page.screenshot({ path: path.join(evidence, `${name}.png`), fullPage: false });
  const A = await open(players.a, 'A'), B = await open(players.b, 'B');

  // ---- challenge from A's hub
  await A.goto(`${UI}/friends/cards`);
  await A.locator('.cards-pvp').waitFor({ timeout: 30_000 });
  const picker = A.locator('select[aria-label="Chọn bạn để thách đấu"]');
  await picker.locator(`option[value="${players.b.id}"]`).waitFor({ state: 'attached', timeout: 20_000 });
  await picker.selectOption(players.b.id);
  await A.getByRole('button', { name: 'Thách đấu', exact: true }).click();
  const sentRow = A.locator('.cards-pvp__list li').filter({ hasText: `Đã gửi tới ${players.b.displayName}` });
  await sentRow.waitFor({ timeout: 15_000 });
  check('hub names the challenged friend', !(await A.locator('.cards-pvp').innerText()).includes('undefined'), await sentRow.innerText());
  check('pending challenge shows its expiry', /hết hạn sau \d+ phút/.test(await sentRow.innerText()), await sentRow.innerText());
  await sentRow.scrollIntoViewIfNeeded(); await shot(A, '01-a-challenge-sent');

  // ---- B accepts from the hub and lands on the board
  await B.goto(`${UI}/friends/cards`);
  const invite = B.locator('.cards-pvp__list li').filter({ hasText: `${players.a.displayName} thách đấu bạn` });
  await invite.waitFor({ timeout: 20_000 });
  await invite.scrollIntoViewIfNeeded(); await shot(B, '02-b-invite');
  await invite.getByRole('button', { name: 'Chấp nhận' }).click();
  await B.waitForURL(/\/friends\/cards\/pvp\//, { timeout: 15_000 });
  await B.locator('.battle .battle__hand .cardface').first().waitFor({ timeout: 20_000 });
  const matchUrl = B.url();

  // ---- A joins from the hub ("Vào trận" appears through realtime or the 8 s poll)
  await A.locator('.cards-pvp__list li').getByRole('button', { name: 'Vào trận' }).waitFor({ timeout: 20_000 });
  await A.locator('.cards-pvp__list li').getByRole('button', { name: 'Vào trận' }).click();
  await A.waitForURL(matchUrl, { timeout: 15_000 });
  await A.locator('.battle .battle__hand .cardface').first().waitFor({ timeout: 20_000 });
  const matchId = matchUrl.split('/').at(-1);
  const reference = await api('GET', `/friends/cards/pvp/${matchId}`, players.b.tokens.accessToken);

  // ---- same board as the AI duel, written for each viewer
  for (const [page, me, other] of [[A, players.a, players.b], [B, players.b, players.a]]) {
    check(`${page.label}: opponent hero shows the friend's name`, (await page.locator('.duel-hero--ai .duel-hero__name strong').innerText()) === other.displayName);
    check(`${page.label}: both hero bars show mana`, (await page.locator('.duel-hero__mana').count()) === 2);
    check(`${page.label}: hand, deck and trap counters`, /Tay \d+/.test(await page.locator('.duel-hero--ai .duel-hero__meta').innerText()));
    check(`${page.label}: shared header tools (log, concede)`, (await page.getByRole('button', { name: 'Nhật ký trận' }).count()) === 1 && (await page.getByRole('button', { name: 'Bỏ cuộc' }).count()) === 1);
    const meta = await page.locator('.battle__turn > span').innerText();
    check(`${page.label}: header shows turn counter and turn clock`, /Lượt \d+\/30 · Đấu bạn bè · .+ còn \d+:\d\d/.test(meta), meta);
    await page.getByRole('button', { name: 'Nhật ký trận' }).click();
    const log = await page.locator('.battle__log').innerText();
    check(`${page.label}: opening log is in the viewer's words`, log.includes('đi trước') && !/\bAI\b|\{[SsHh]:/.test(log) && (log.includes(`${other.displayName} đi trước`) || log.includes('Bạn đi trước')), log.slice(0, 200));
    await page.locator('.battle__log').getByRole('button', { name: 'Đóng' }).click();
    void me;
  }
  const aFirst = (await A.locator('.battle__turn strong').innerText()) === 'Lượt của bạn';
  const [mover, waiter] = aFirst ? [A, B] : [B, A];
  const moverName = aFirst ? players.a.displayName : players.b.displayName;
  const waiterName = aFirst ? players.b.displayName : players.a.displayName;
  check('exactly one seat holds the turn', (await waiter.locator('.battle__turn strong').innerText()) === `Lượt của ${moverName}`);
  check('waiting seat cannot end the turn', await waiter.locator('.battle__end').isDisabled() && (await waiter.locator('.battle__end').innerText()).includes(`Đang chờ ${moverName}`));
  await shot(mover, '03-mover-start'); await shot(waiter, '04-waiter-start');

  // ---- tapping a card only selects it: no mana leaves before the explicit confirm (the old PvP page cast on tap)
  const mana = async (page, side) => Number((await page.locator(`.duel-hero--${side} .duel-hero__mana b`).innerText()).match(/\d+/)[0]);
  const before = await mana(mover, 'player');
  const card = mover.locator('.battle__hand .cardface.is-highlight').first();
  check('mover has a playable card', await card.count() > 0);
  await card.click();
  await mover.locator('.battle__selected').waitFor();
  check('a tap opens the card panel and spends nothing', (await mana(mover, 'player')) === before, `${before}`);
  await shot(mover, '05-mover-card-selected');
  const slot = mover.locator('.battle__slot-picker .battle__slot-buttons .chip').first();
  if (await slot.count()) await slot.click();
  const confirm = mover.getByRole('button', { name: /Triệu hồi vào ô đã chọn|Dùng phép|Úp bẫy/ });
  if (await confirm.count()) await confirm.click();
  else await mover.locator('.battle-lane-wrap--ai .minion.is-targetable, .duel-hero--ai.is-targetable .duel-hero__portrait, .battle-lane-wrap--player .minion.is-targetable, .duel-hero--player.is-targetable .duel-hero__portrait').first().click();
  await mover.locator('.battle:not([aria-busy="true"])').waitFor();
  const after = await mana(mover, 'player');
  const ticker = await mover.locator('.battle__ticker').innerText();
  check('confirming spends the mana and the ticker tells what happened', after < before && /^Bạn |của bạn|nhận|hồi|được|đã chết|bị/.test(ticker) && !/\bAI\b/.test(ticker), `${before}→${after} · ${ticker}`);
  const moverBoard = await mover.locator('.battle-lane-wrap--player .minion').count();
  await shot(mover, '06-mover-after-play');
  await mover.locator('.battle__end').click();
  // The mover briefly watches the friend's turn start (mana, draw) before the board settles.
  await mover.locator('.battle__turn strong').filter({ hasText: `Lượt của ${waiterName}` }).waitFor({ timeout: 30_000 });

  // ---- the waiting seat watches the opponent's turn replayed on its own board
  await waiter.locator('.battle.is-narrating').waitFor({ timeout: 12_000 });
  check('replay header names the acting friend', (await waiter.locator('.battle__turn strong').innerText()) === `${moverName} đang đi…`);
  await shot(waiter, '07-waiter-replay');
  // Realtime can split the play and the end of turn into two replays; wait for the last one to finish.
  await waiter.locator('.battle__turn strong').filter({ hasText: /^Lượt của bạn$/ }).waitFor({ timeout: 60_000 });
  check('after the replay the turn is the waiter\'s', !(await waiter.locator('.battle.is-narrating').count()));
  check('the waiter reads its own draw by card name', /^Bạn rút .+\.$/.test(await waiter.locator('.battle__ticker').innerText()), await waiter.locator('.battle__ticker').innerText());
  check('the waiter sees the friend\'s spent mana and board exactly', (await mana(waiter, 'ai')) === after && (await waiter.locator('.battle-lane-wrap--ai .minion').count()) === moverBoard, `mana ${await mana(waiter, 'ai')} vs ${after}, board ${moverBoard}`);
  await waiter.getByRole('button', { name: 'Nhật ký trận' }).click();
  const waiterLog = await waiter.locator('.battle__log').innerText();
  check('waiter log names the friend, never the friend\'s draw', waiterLog.includes(moverName) && !/\{[SsHh]:|\bAI\b/.test(waiterLog), waiterLog.slice(-300));
  await shot(waiter, '08-waiter-log');
  await waiter.locator('.battle__log').getByRole('button', { name: 'Đóng' }).click();
  await shot(waiter, '09-waiter-turn');

  // ---- the seat that no longer holds the turn concedes; both sides get a result screen
  await mover.getByRole('button', { name: 'Bỏ cuộc' }).click();
  await mover.getByRole('button', { name: 'Bỏ cuộc thật' }).click();
  await mover.locator('#pvp-end-title').waitFor({ timeout: 15_000 });
  check('conceder sees its own result', (await mover.locator('#pvp-end-title').innerText()) === 'Bạn đã bỏ cuộc' && (await mover.locator('.battle-end__reason').innerText()) === `Bạn đã bỏ cuộc, ${waiterName} được tính thắng.`);
  await mover.waitForTimeout(400); await shot(mover, '10-conceder-result');
  await waiter.locator('#pvp-end-title').waitFor({ timeout: 20_000 });
  check('the friend sees a win with the reason', (await waiter.locator('#pvp-end-title').innerText()) === 'Bạn thắng!' && (await waiter.locator('.battle-end__reason').innerText()) === `${moverName} đã bỏ cuộc.`);
  check('result screen says friendly matches pay no Ember', (await waiter.locator('.battle-end').innerText()).includes('không cộng Ember'));
  await waiter.waitForTimeout(400); await shot(waiter, '11-winner-result');
  await waiter.reload();
  await waiter.locator('#pvp-end-title').waitFor({ timeout: 20_000 });
  check('the result survives a reload', (await waiter.locator('#pvp-end-title').innerText()) === 'Bạn thắng!');

  // ---- rematch from the result screen sends a new challenge with the same formation
  await waiter.getByRole('button', { name: 'Thách đấu lại' }).click();
  await waiter.waitForURL(`${UI}/friends/cards`, { timeout: 15_000 });
  const rematchRow = waiter.locator('.cards-pvp__list li').filter({ hasText: `Đã gửi tới ${moverName}` });
  await rematchRow.waitFor({ timeout: 15_000 });
  await rematchRow.scrollIntoViewIfNeeded(); await shot(waiter, '12-rematch-sent');
  check('rematch challenge is listed', await rematchRow.count() === 1);
  await checkStatusReplay(B, reference, shot);

  const fatal = errors.filter(e => !/favicon|sw\.js|manifest|ERR_CONNECTION|Failed to load resource/.test(e));
  const result = { ok: true, run, evidence, mover: moverName, checks, consoleErrors: fatal };
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ok: true, evidence, checks: `${checks.filter(c => c.ok).length}/${checks.length}`, consoleErrors: fatal }));
  assert.equal(fatal.length, 0, `console errors: ${fatal.join(' | ')}`);
} catch (error) {
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify({ ok: false, run, evidence, checks, error: String(error?.stack ?? error) }, null, 2)).catch(() => undefined);
  throw error;
} finally {
  await browser?.close().catch(() => undefined);
  stopAll();
}
