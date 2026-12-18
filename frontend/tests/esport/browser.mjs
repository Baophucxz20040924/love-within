// Browser QA for the Esport lobby and the Valorant room, against a mocked API. Needs the Vite dev server on
// 127.0.0.1:5173 (npx vite --host 127.0.0.1 --port 5173).
//
//   node tests/esport/browser.mjs [screenshotDir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const tooling = process.env.LW_PW_HOME || path.join(os.tmpdir(), 'lw_sports_pw');
const { chromium } = createRequire(path.join(tooling, 'package.json'))('playwright-core');
const executablePath = process.env.CHROME || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });

const HOUR = 3_600_000;
const iso = ms => new Date(Date.now() + ms).toISOString();
const ID = n => String(n).padStart(24, '0');
const logo = 'https://polymarket-upload.example/team.svg';
const info = (series, stage, home, away, extra = {}) => ({ tournament: 'VCT', series, stage, bestOf: 3, homeTag: home.slice(0, 3).toUpperCase(), awayTag: away.slice(0, 3).toUpperCase(), homeLogo: logo, awayLogo: '', ...extra });
const full = [{ key: 'home', multiplier: 1.42 }, { key: 'away', multiplier: 2.95 }, { key: 'big(2.5)', multiplier: 2.08 }, { key: 'small(2.5)', multiplier: 1.77 }, { key: 'hcp_home(-1.5)', multiplier: 2.4 }, { key: 'hcp_away(1.5)', multiplier: 1.6 }];
const match = (n, home, away, offset, extra) => ({
  id: ID(n), espnEventId: String(9000 + n), league: 'valorant', homeTeam: home, awayTeam: away, stadium: '', kickoff: iso(offset), odds: full,
  scoreHome: null, scoreAway: null, isLive: false, betLocked: false, status: 'open', voided: false, winnerKeys: [], ...extra,
});
const matches = [
  match(1, 'FUT Esports', 'Aurora Gaming', 2 * HOUR, { esport: info('Americas Kickoff: Last Chance Qualifier', 'Playoffs', 'FUT Esports', 'Aurora Gaming') }),
  match(2, 'Sharper Esport', 'MeatZn', 5 * HOUR, { odds: full.slice(0, 2), esport: info('Pacific Kickoff - Last Chance Qualifier', 'Playoffs', 'Sharper Esport', 'MeatZn') }),
  match(3, 'Eintracht Frankfurt', 'Mandatory', -25 * 60_000, { odds: full.slice(0, 2), isLive: true, betLocked: true, scoreHome: 1, scoreAway: 0, esport: info('Americas Kickoff: Last Chance Qualifier', 'Group Stage', 'Eintracht Frankfurt', 'Mandatory') }),
  match(4, 'YFP Gaming', 'Leones', 26 * HOUR, { esport: info('Americas Kickoff: Last Chance Qualifier', 'Playoffs', 'YFP Gaming', 'Leones', { bestOf: 5 }) }),
  match(5, 'Team Liquid', 'CGN Esports', 4 * HOUR, { esport: { ...info('Phase 3', 'Playoffs', 'Team Liquid', 'CGN Esports'), tournament: 'Project Blender' } }),
  match(6, 'Gen.G', 'Rex Regum Qeon', 30 * HOUR, { esport: { ...info('Qualifier', 'Final', 'Gen.G', 'Rex Regum Qeon'), tournament: 'Esports World Cup' } }),
];
const finished = (n, home, away, sh, sa, winnerKeys) => ({ ...match(n, home, away, -6 * HOUR, { esport: info('Americas Kickoff: Last Chance Qualifier', 'Group Stage', home, away) }), odds: [], status: 'closed', betLocked: true, scoreHome: sh, scoreAway: sa, winnerKeys });
const bets = [
  { id: ID(91), matchId: ID(11), pickKey: 'home', amount: 100, multiplier: 1.9, status: 'won', payout: 190, createdAt: iso(-8 * HOUR), settledAt: iso(-5 * HOUR), match: finished(11, 'Leones', 'Elevate', 2, 0, ['home']) },
  { id: ID(92), matchId: ID(12), pickKey: 'hcp_away(-1.5)', amount: 40, multiplier: 3.4, status: 'lost', payout: 0, createdAt: iso(-9 * HOUR), settledAt: iso(-5 * HOUR), match: finished(12, 'Kryon Esports', 'MeatZn', 1, 2, ['away']) },
];
const footballState = { revision: 0, ember: 1000, matches: [{ id: ID(70), espnEventId: 'e1', league: 'epl', homeTeam: 'Fulham', awayTeam: 'Chelsea', stadium: 'Craven Cottage', kickoff: iso(HOUR), odds: [{ key: 'home', multiplier: 2.01 }, { key: 'draw', multiplier: 3.2 }, { key: 'away', multiplier: 3.1 }], scoreHome: null, scoreAway: null, isLive: false, betLocked: false, status: 'open', voided: false, winnerKeys: [] }], bets: [] };

const errors = [];
const placed = [];
const stateRequests = [];

async function open(viewport, label) {
  const context = await browser.newContext({ viewport, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', isMobile: viewport.width < 500, hasTouch: viewport.width < 500, reducedMotion: 'reduce', serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', error => errors.push(`${label}: ${error.message}`));
  page.on('console', message => message.type() === 'error' && !/Failed to load resource/.test(message.text()) && errors.push(`${label}: ${message.text()}`));
  await context.addInitScript(token => {
    localStorage.setItem('lw.sessionGeneration', JSON.stringify({ id: 'qa', tokens: { accessToken: token, refreshToken: 'refresh' } }));
    localStorage.setItem('lw.accessToken', token); localStorage.setItem('lw.refreshToken', 'refresh'); localStorage.setItem('lw.space', 'friends');
  }, 'qa-token');
  await context.route('https://polymarket-upload.example/**', route => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#3a7bd5"/><path d="M8 10l12 22 12-22" fill="none" stroke="#fff" stroke-width="5"/></svg>' }));
  await context.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const send = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ data }) });
    if (p === '/api/privacy-lock') return send({ couple: false, friends: false, revision: 0 });
    if (p === '/api/me') return send({ user: { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', displayName: 'QA User', email: 'qa@test.local', avatarUrl: null, coupleId: null, timezone: 'Asia/Ho_Chi_Minh' }, wallet: null, level: 1, exp: 0, couple: null });
    if (p === '/api/friends/unread') return send({ friendRequests: 0, notifications: 0, notificationsSaturated: false });
    if (p === '/api/friends') return send({ friends: [], incoming: [], outgoing: [] });
    if (p === '/api/friends/stories') return send({ items: [], nextCursor: null });
    if (p === '/api/friends/events') return send({ items: [] });
    if (p === '/api/friends/cards/state') return send({ revision: 0, serverNow: Date.now(), setVersion: 'core-v1', packVersion: 'packs-v1', ruleVersion: 1, balanceVersion: 0, onboarded: true, ember: 1000, collection: {}, decks: [], activeDeckId: null, packs: {}, packsSinceLegendary: 0, legendaryPityIn: 100, stats: { wins: 0, losses: 0, draws: 0, firstWin: {} }, daily: {}, match: null, recentOperations: [] });
    if (p === '/api/friends/sports/state') {
      const league = url.searchParams.get('league');
      stateRequests.push(league);
      return send(league === 'valorant' ? { revision: 0, ember: 1000, matches, bets } : footballState);
    }
    if (p === '/api/friends/sports/bets' && route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      placed.push(body);
      return send({ bet: { id: ID(99), matchId: body.matchId, pickKey: body.pickKey, amount: body.amount, multiplier: body.expectedMultiplier, status: 'open', payout: 0, createdAt: iso(0), settledAt: null, match: matches[0] }, ember: 1000 - body.amount, revision: 1 });
    }
    if (p === '/api/realtime') return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ':qa\n\n' });
    return send({});
  });
  return { context, page };
}

const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true }); };
const expect = (condition, message) => { if (!condition) throw new Error(message); };

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  const label = `${viewport.width}px`;
  const { context, page } = await open(viewport, label);

  // Esport lobby (the Ember Duel hub tile that links here needs the whole card catalog mocked, so it is not covered here)
  await page.goto('http://127.0.0.1:5173/friends/sports');
  await page.getByRole('link', { name: 'Vào phòng Valorant' }).waitFor();
  expect(await page.getByRole('link', { name: 'Vào phòng Valorant' }).count() === 1, 'lobby has the Valorant card');
  expect(await page.getByRole('link', { name: 'Vào phòng Cược bóng đá' }).count() === 1, 'lobby has the football card');
  expect(await page.locator('.app-shell--esport').count() === 1, 'lobby theme');
  await shot(page, `${label}-1-lobby`);

  // Football room is still reachable and its back link returns to the lobby
  await page.getByRole('link', { name: 'Vào phòng Cược bóng đá' }).click();
  await page.waitForURL('**/friends/sports/football');
  await page.getByRole('heading', { name: 'Fulham' }).waitFor();
  expect(await page.locator('.match-card').count() === 1, 'football card');
  expect(await page.getByText('Eintracht Frankfurt').count() === 0, 'football room must not show Valorant matches');
  await page.getByRole('link', { name: 'Quay lại' }).click();
  await page.waitForURL('**/friends/sports');

  // Valorant catalog by competition
  await page.getByRole('link', { name: 'Vào phòng Valorant' }).click();
  await page.waitForURL('**/friends/sports/valorant');
  await page.getByRole('list', { name: 'Giải đấu' }).waitFor();
  const leagues = await page.locator('.vlr-league__name').allInnerTexts();
  expect(leagues.length === 3, `three competitions, got ${leagues}`);
  expect(leagues[0] === 'VCT', `live competition first, got ${leagues}`);
  expect(await page.locator('.vlr-live--inline').count() === 1, 'live badge on the catalog');
  expect(await page.locator('.app-shell--valorant').count() === 1, 'valorant theme');
  // The football room was visited first, so its stylesheet is loaded too: the Valorant colours must still win.
  const header = await page.locator('.page-header').evaluate(el => getComputedStyle(el).backgroundColor);
  expect(header === 'rgb(11, 19, 27)', `header colour ${header}`);
  const shell = await page.locator('.app-shell').evaluate(el => getComputedStyle(el, '::before').backgroundImage);
  expect(!shell.includes('207, 242, 220'), 'football grid overlay leaked into the Valorant room');
  await shot(page, `${label}-2-catalog`);

  // Competition room
  await page.getByRole('link', { name: /^VCT/ }).click();
  await page.waitForURL('**/friends/sports/valorant/vct');
  await page.locator('.vlr-card').first().waitFor();
  expect(await page.locator('.vlr-card').count() === 4, 'four VCT matches');
  expect(await page.locator('.vlr-card[data-phase="live"]').count() === 1, 'one live card');
  expect(await page.locator('.vlr-card[data-phase="live"] .vlr-odd').count() === 0, 'no odds while live');
  const live = page.locator('.vlr-card[data-phase="live"]');
  expect((await live.locator('.vlr-score').innerText()).replace(/\s/g, '') === '1:0', 'live map score');
  expect(await page.locator('.vlr-team__badge img').count() >= 3, 'logos render');
  expect(await page.locator('.vlr-team__badge b').count() >= 1, 'tag fallback when there is no logo');
  await shot(page, `${label}-3-vct`);

  // Series filter
  await page.getByRole('button', { name: /Pacific Kickoff/ }).click();
  expect(await page.locator('.vlr-card').count() === 1, 'series filter');
  await page.getByRole('button', { name: /^Tất cả/ }).click();
  expect(await page.locator('.vlr-card').count() === 4, 'filter reset');

  // Search
  await page.getByRole('searchbox', { name: 'Tìm trận' }).fill('fut');
  expect(await page.locator('.vlr-card').count() === 1, 'search');
  await page.getByRole('searchbox', { name: 'Tìm trận' }).fill('');

  // Place a bet on the handicap market of the first upcoming match
  const card = page.locator('.vlr-card[data-phase="upcoming"]').first();
  expect(await card.locator('.vlr-market').count() === 3, 'winner, total and handicap markets');
  await card.getByRole('button', { name: /FUT Esports −1,5/ }).click();
  const form = card.getByRole('form', { name: 'Xác nhận cược' });
  await form.waitFor();
  await form.getByLabel('Số Ember').fill('100');
  expect((await form.locator('output').innerText()).replace(/\D/g, '') === '240', 'payout 100 x 2.40 = 240');
  await shot(page, `${label}-4-confirm`);
  await form.getByRole('button', { name: 'Đặt cược' }).click();
  await page.getByText('Đã đặt cược.').waitFor();
  expect(placed.at(-1).pickKey === 'hcp_home(-1.5)' && placed.at(-1).amount === 100 && placed.at(-1).expectedMultiplier === 2.4, `bet body ${JSON.stringify(placed.at(-1))}`);

  // Invalid stake keeps the button disabled
  await card.getByRole('button', { name: /^FUT Esports/ }).first().click();
  await card.getByLabel('Số Ember').fill('5000');
  expect(await card.getByRole('button', { name: 'Đặt cược' }).isDisabled(), 'over balance disables the bet');
  expect(await card.getByText('Bạn chỉ có 1.000 Ember.').count() === 1, 'balance message');
  await page.keyboard.press('Escape');

  // My bets
  await page.goto('http://127.0.0.1:5173/friends/sports/valorant');
  await page.getByRole('button', { name: /Phiếu của tôi/ }).click();
  expect(await page.locator('.vlr-history__row').count() === 2, 'two tickets');
  expect(await page.getByText(/Thắng · nhận 190 Ember/).count() === 1, 'won ticket');
  expect(await page.getByText('Thua', { exact: true }).count() === 1, 'lost ticket');
  expect(await page.getByText('Kết quả series 2–0').count() === 1, 'series result');
  await shot(page, `${label}-5-bets`);

  // Unknown competition
  await page.goto('http://127.0.0.1:5173/friends/sports/valorant/khong-co');
  await page.getByText('Giải này hiện không có trận mở cược').waitFor();
  await context.close();
}

await browser.close();
expect(stateRequests.includes('valorant') && stateRequests.includes('all'), `state requests ${stateRequests}`);
if (errors.length) throw new Error(errors.join(' | '));
console.log('PASS browser QA: Esport lobby, football room, Valorant catalog, competition room, betting, history (390px and 1280px)');
