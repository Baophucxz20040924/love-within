// Browser QA for the Esport lobby and the Valorant room, against a mocked API. Needs the Vite dev server on
// 127.0.0.1:5173 (npx vite --host 127.0.0.1 --port 5173).
//
//   node tests/esport/browser.mjs [screenshotDir]
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const tooling = process.env.LW_PW_HOME || path.join(os.tmpdir(), 'lw_sports_pw');
const { chromium } = createRequire(path.join(tooling, 'package.json'))('playwright-core');
const executablePath = process.env.CHROME || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });
const catalog = JSON.parse(readFileSync(new URL('./fixtures/cards-catalog.json', import.meta.url), 'utf8'));

const HOUR = 3_600_000;
const iso = ms => new Date(Date.now() + ms).toISOString();
const ID = n => String(n).padStart(24, '0');
const logo = 'https://polymarket-upload.example/team.svg';
const info = (series, stage, home, away, extra = {}) => ({ tournament: 'VCT', series, stage, bestOf: 3, homeTag: home.slice(0, 3).toUpperCase(), awayTag: away.slice(0, 3).toUpperCase(), homeLogo: logo, awayLogo: '', holdReason: '', ...extra });
const full = [{ key: 'home', multiplier: 1.42 }, { key: 'away', multiplier: 2.95 }, { key: 'map1_home', multiplier: 1.52 }, { key: 'map1_away', multiplier: 2.59 }, { key: 'big(2.5)', multiplier: 2.08 }, { key: 'small(2.5)', multiplier: 1.77 }, { key: 'hcp_home(-1.5)', multiplier: 2.4 }, { key: 'hcp_away(1.5)', multiplier: 1.6 }, { key: 'map1_big(21.5)', multiplier: 1.88 }, { key: 'map1_small(21.5)', multiplier: 1.96 }];
const match = (n, home, away, offset, extra) => ({
  id: ID(n), espnEventId: String(9000 + n), league: 'valorant', homeTeam: home, awayTeam: away, stadium: '', kickoff: iso(offset), odds: full,
  scoreHome: null, scoreAway: null, isLive: false, betLocked: false, status: 'open', voided: false, winnerKeys: [], ...extra,
});
const matches = [
  match(1, 'FUT Esports', 'Aurora Gaming', 2 * HOUR + 10 * 60_000, { esport: info('Americas Kickoff: Last Chance Qualifier', 'Playoffs', 'FUT Esports', 'Aurora Gaming') }),
  match(2, 'Sharper Esport', 'MeatZn', 5 * HOUR, { odds: full.slice(0, 2), esport: info('Pacific Kickoff - Last Chance Qualifier', 'Playoffs', 'Sharper Esport', 'MeatZn') }),
  match(3, 'Eintracht Frankfurt', 'Mandatory', -25 * 60_000, { odds: full.slice(0, 2), isLive: true, betLocked: true, scoreHome: 1, scoreAway: 0, liveOdds: [{ key: 'home', multiplier: 1.18 }, { key: 'away', multiplier: 5.05 }, { key: 'map2_home', multiplier: 1.74 }, { key: 'map2_away', multiplier: 2.13 }, { key: 'big(2.5)', multiplier: 1.6 }, { key: 'small(2.5)', multiplier: 2.3 }], liveOddsAt: iso(-30_000), esport: info('Americas Kickoff: Last Chance Qualifier', 'Group Stage', 'Eintracht Frankfurt', 'Mandatory', { maps: [{ name: 'Summit', home: 16, away: 14, state: 'done' }, { name: 'Bind', home: 5, away: 3, state: 'live' }, { name: 'Haven', home: 0, away: 0, state: 'upcoming' }] }) }),
  match(4, 'YFP Gaming', 'Leones', 26 * HOUR, { esport: info('Americas Kickoff: Last Chance Qualifier', 'Playoffs', 'YFP Gaming', 'Leones', { bestOf: 5 }) }),
  match(5, 'Team Liquid', 'CGN Esports', 4 * HOUR, { esport: { ...info('Phase 3', 'Playoffs', 'Team Liquid', 'CGN Esports'), tournament: 'Project Blender' } }),
  match(6, 'Gen.G', 'Rex Regum Qeon', 30 * HOUR, { esport: { ...info('Qualifier', 'Final', 'Gen.G', 'Rex Regum Qeon'), tournament: 'Esports World Cup' } }),
  // Twenty minutes to the start: inside the "closing soon" window, still open.
  match(7, 'Paper Rex', 'DRX', 20 * 60_000, { odds: full.slice(0, 2), esport: { ...info('Pacific Kickoff - Last Chance Qualifier', 'Final', 'Paper Rex', 'DRX') } }),
  // Ended two hours in, Polymarket has not confirmed the result yet: no longer LIVE, not in any list.
  match(8, 'Team Heretics', 'Fnatic', -2 * HOUR, { odds: full.slice(0, 2), feedState: 'post', betLocked: true, scoreHome: 0, scoreAway: 2, liveOdds: [], esport: info('Pacific Kickoff - Last Chance Qualifier', 'Final', 'Team Heretics', 'Fnatic', { holdReason: 'awaiting_settlement', maps: [{ name: 'Summit', home: 14, away: 16, state: 'done' }, { name: 'Bind', home: 13, away: 15, state: 'done' }] }) }),
];
const finished = (n, home, away, sh, sa, winnerKeys) => ({ ...match(n, home, away, -6 * HOUR, { esport: info('Americas Kickoff: Last Chance Qualifier', 'Group Stage', home, away) }), odds: [], status: 'closed', betLocked: true, scoreHome: sh, scoreAway: sa, winnerKeys });
const bets = [
  { id: ID(91), matchId: ID(11), pickKey: 'home', amount: 100, multiplier: 1.9, status: 'won', payout: 190, createdAt: iso(-8 * HOUR), settledAt: iso(-5 * HOUR), match: finished(11, 'Leones', 'Elevate', 2, 0, ['home']) },
  { id: ID(92), matchId: ID(12), pickKey: 'hcp_away(-1.5)', amount: 40, multiplier: 3.4, status: 'lost', payout: 0, createdAt: iso(-9 * HOUR), settledAt: iso(-5 * HOUR), match: finished(12, 'Kryon Esports', 'MeatZn', 1, 2, ['away']) },
  // An open ticket on the YFP match: the card carries the marker and the catalog counts it.
  { id: ID(93), matchId: ID(4), pickKey: 'big(2.5)', amount: 30, multiplier: 2.08, status: 'open', payout: 0, createdAt: iso(-HOUR), settledAt: null, match: matches[3] },
];
const footballState = { revision: 0, ember: 1000, matches: [{ id: ID(70), espnEventId: 'e1', league: 'epl', homeTeam: 'Fulham', awayTeam: 'Chelsea', stadium: 'Craven Cottage', kickoff: iso(HOUR), odds: [{ key: 'home', multiplier: 2.01 }, { key: 'draw', multiplier: 3.2 }, { key: 'away', multiplier: 3.1 }], scoreHome: null, scoreAway: null, isLive: false, betLocked: false, status: 'open', voided: false, winnerKeys: [] }], bets: [] };
const cardsState = {
  revision: 0, serverNow: Date.now(), setVersion: catalog.setVersion, packVersion: catalog.packVersion, ruleVersion: 1, balanceVersion: catalog.balanceVersion,
  onboarded: true, ember: 1000, collection: {}, decks: [], activeDeckId: null, packs: {}, packsSinceLegendary: 0, legendaryPityIn: 100,
  stats: { wins: 0, losses: 0, draws: 0, conceded: 0, packsOpened: 0, packsBought: 0, upgradesOk: 0, upgradesFail: 0, firstWin: {} },
  daily: { dayKey: new Date().toISOString().slice(0, 10), loginClaimed: true, freeSpinUsed: true, quests: [], resetsAt: Date.now() + 6 * HOUR },
  match: null, recentOperations: [],
};

const errors = [];
const placed = [];
const stateRequests = [];

async function open(viewport, label, { feedDown = false } = {}) {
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
  const myBets = [...bets];
  let repricedOnce = false;
  // Each viewport starts from the same in-play prices.
  const liveMatch = matches.find(item => item.isLive);
  liveMatch.liveOdds = liveMatch.liveOdds.map(odd => (odd.key === 'home' ? { ...odd, multiplier: 1.18 } : odd));
  liveMatch.liveOddsAt = iso(-30_000);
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
    if (p === '/api/friends/cards/catalog') return send(catalog);
    if (p === '/api/friends/cards/inbox') return send({ notices: [], banner: [], unread: 0 });
    if (p === '/api/friends/cards/pvp/challenges') return send({ challenges: [], friends: [] });
    if (p === '/api/friends/cards/state') return send(cardsState);
    if (p === '/api/friends/sports/state') {
      const league = url.searchParams.get('league');
      stateRequests.push(league);
      if (league !== 'valorant') return send(footballState);
      if (feedDown) return send({ revision: 0, ember: 1000, matches: [], bets: [], feed: { updatedAt: iso(-40 * 60_000), stale: true } });
      return send({ revision: 0, ember: 1000, matches, bets: myBets, historyDays: 7, feed: { updatedAt: iso(-60_000), stale: false } });
    }
    if (p === '/api/friends/sports/bets' && route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      placed.push(body);
      const target = matches.find(item => item.id === body.matchId);
      // The first in-play attempt finds Polymarket shorter than the room showed: the server refuses and stores the new price.
      if (target.isLive && !repricedOnce) {
        repricedOnce = true;
        target.liveOdds = target.liveOdds.map(odd => (odd.key === body.pickKey ? { ...odd, multiplier: 1.15 } : odd));
        target.liveOddsAt = iso(0);
        return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'SPORTS_ODDS_CHANGED', message: 'Hệ số đã thay đổi. Hãy chọn lại.', requestId: 'qa' } }) });
      }
      const bet = { id: ID(99 + placed.length), matchId: body.matchId, pickKey: body.pickKey, amount: body.amount, multiplier: body.expectedMultiplier, inPlay: target.isLive, status: 'open', payout: 0, createdAt: iso(0), settledAt: null, match: target };
      myBets.unshift(bet);
      return send({ bet, ember: 1000 - body.amount, revision: 1 });
    }
    if (p === '/api/realtime') return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ':qa\n\n' });
    return send({});
  });
  return { context, page };
}

const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true }); };
const expect = (condition, message) => { if (!condition) throw new Error(message); };

// Warm the dev server up: the first load after a source edit can be answered with a reload by Vite's client, which
// would interrupt the scenario below. Load the routes once and let that settle before measuring anything.
{
  const warm = await open({ width: 1280, height: 800 }, 'warm-up');
  for (const route of ['/friends/cards', '/friends/sports', '/friends/sports/valorant/vct']) {
    await warm.page.goto(`http://127.0.0.1:5173${route}`, { waitUntil: 'networkidle' });
    await warm.page.waitForTimeout(400);
  }
  await warm.context.close();
  stateRequests.length = 0;
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  const label = `${viewport.width}px`;
  const { context, page } = await open(viewport, label);

  // Ember Duel hub: the "Esport" tile leads to the lobby (T2). The first navigation after a source edit can be reloaded
  // once by Vite's client, so wait for the network to settle before reading the page.
  await page.goto('http://127.0.0.1:5173/friends/cards', { waitUntil: 'networkidle' });
  const tile = page.getByRole('link', { name: /^Esport/ });
  await tile.first().waitFor();
  await tile.locator('.cards-tile__icon--esport svg').waitFor();
  expect(await tile.count() === 1, `${label}: one Esport tile, got ${await tile.count()}`);
  const svgCount = await tile.locator('.cards-tile__icon--esport svg').count();
  expect(svgCount === 1, `${label}: the Esport tile has a drawn icon, not an emoji (svg count ${svgCount})`);
  await shot(page, `${label}-0-hub`);
  await tile.click();
  await page.waitForURL('**/friends/sports');

  // Esport lobby: both rooms, counts from the two state reads, the shared balance
  await page.getByRole('link', { name: 'Vào phòng Valorant' }).waitFor();
  expect(await page.getByRole('link', { name: 'Vào phòng Valorant' }).count() === 1, 'lobby has the Valorant card');
  expect(await page.getByRole('link', { name: 'Vào phòng Cược bóng đá' }).count() === 1, 'lobby has the football card');
  expect(await page.locator('.app-shell--esport').count() === 1, 'lobby theme');
  expect(await page.locator('.esport-card--football .esport-card__art img').count() === 1, 'football card uses the stadium photo');
  await page.locator('.esport-card--football .esport-card__art img').evaluate(img => img.complete && img.naturalWidth > 0 ? null : new Promise(resolve => { img.onload = resolve; img.onerror = resolve; }));
  expect(await page.locator('.esport-card--football .esport-card__art img').evaluate(img => img.naturalWidth > 0), 'stadium photo loaded');
  await page.getByText('6 trận mở cược').waitFor();
  expect(await page.getByText('1 trận mở cược').count() === 1, 'football count');
  expect(await page.locator('.esport-card--valorant .vlr-live--inline').count() === 1, 'live count on the Valorant card');
  expect(await page.getByText('1 phiếu chờ').count() === 1, 'open ticket count on the lobby');
  expect(await page.getByLabel('Số dư 1.000 Ember').count() === 1, 'balance in the lobby header');
  await shot(page, `${label}-1-lobby`);

  // Football room is still reachable and its back link returns to the lobby
  await page.getByRole('link', { name: 'Vào phòng Cược bóng đá' }).click();
  await page.waitForURL('**/friends/sports/football');
  await page.getByRole('heading', { name: 'Fulham' }).waitFor();
  expect(await page.locator('.match-card').count() === 1, 'football card');
  expect(await page.getByText('Eintracht Frankfurt').count() === 0, 'football room must not show Valorant matches');
  await page.getByRole('link', { name: 'Quay lại' }).click();
  await page.waitForURL('**/friends/sports');

  // Valorant room, 1xBet style: LIVE / Sắp diễn ra tabs, league chips, championship groups of compact rows
  await page.getByRole('link', { name: 'Vào phòng Valorant' }).click();
  await page.waitForURL('**/friends/sports/valorant');
  await page.locator('.vlr-tabs').waitFor();
  const tabs = name => page.locator('.vlr-tabs').getByRole('button', { name });
  expect((await tabs(/^LIVE/).getAttribute('aria-pressed')) === 'true', 'the LIVE tab opens first while a match is live');
  expect(await page.locator('.app-shell--valorant').count() === 1, 'valorant theme');
  // The football room was visited first, so its stylesheet is loaded too: the Valorant colours must still win.
  const header = await page.locator('.page-header').evaluate(el => getComputedStyle(el).backgroundColor);
  expect(header === 'rgb(11, 19, 27)', `header colour ${header}`);
  const shell = await page.locator('.app-shell').evaluate(el => getComputedStyle(el, '::before').backgroundImage);
  expect(!shell.includes('207, 242, 220'), 'football grid overlay leaked into the Valorant room');
  // The self-hosted condensed face is in use for the title and the numbers (its Vietnamese subset only loads when
  // a label with diacritics uses it, and labels now use the body face).
  const fontFaces = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter(face => face.family.replace(/["']/g, '') === 'Oswald').map(face => face.status); });
  expect(fontFaces.length === 2 && fontFaces.includes('loaded'), `Oswald faces ${fontFaces}`);
  // Soft shapes: rounded panels and pill tabs, no cut corners anywhere.
  expect(await page.locator('.vlr-tabs').evaluate(el => parseFloat(getComputedStyle(el).borderTopLeftRadius) >= 20), 'pill tabs');
  expect(await page.locator('.vlr-balance').evaluate(el => getComputedStyle(el).clipPath === 'none' && parseFloat(getComputedStyle(el).borderTopLeftRadius) >= 12), 'balance is a pill, not a cut-corner tag');

  // LIVE tab: the running match with its map in play and in-play prices that can be bet on
  expect(await page.locator('.vlr-row').count() === 1, 'one live row');
  expect(await page.locator('.vlr-row').filter({ hasText: 'Team Heretics' }).count() === 0, 'an ended match is no longer LIVE');
  const liveRow = page.locator('.vlr-row[data-phase="live"]');
  expect(await liveRow.getByText('Map 2 · 5–3').count() === 1, 'map in play with its round score on the row');
  expect((await liveRow.locator('.vlr-row__score').allInnerTexts()).join('-') === '1-0', 'series score next to each team');
  const liveW1 = liveRow.getByRole('button', { name: 'Eintracht Frankfurt thắng series, hệ số 1,18' });
  expect(await liveW1.count() === 1, 'the in-play price is a button');
  expect(await liveRow.locator('.vlr-row__more').innerText() === '+3', '+3 markets: series, map 2, total maps');
  const overCell = liveRow.locator('.vlr-cell[data-col="over"]');
  expect((await overCell.isVisible()) === (viewport.width >= 720), 'Tài/Xỉu columns on wide screens only, behind +N on phones');
  expect(await liveRow.getByText(/trước trận/).count() === 0, 'no pre-match price in play');
  expect(await page.getByText(/Đã cược/).count() === 0, 'no "already bet" markers');
  await shot(page, `${label}-2-live`);

  // Sắp diễn ra: rows by kickoff inside championship groups
  await tabs(/^Sắp diễn ra/).click();
  expect(await page.locator('.vlr-row').count() === 6, 'six upcoming rows');
  const groupTitles = await page.locator('.vlr-group__head h2').allInnerTexts();
  expect(groupTitles.join(' | ') === 'VCT · Pacific Kickoff · LCQ | VCT · Americas Kickoff · LCQ | Project Blender · Phase 3 | Esports World Cup · Vòng loại', `groups ${groupTitles.join(' | ')}`);
  const chips = await page.locator('.vlr-leaguebar a').allInnerTexts();
  expect(chips.map(text => text.replace(/\s+/g, ' ').trim()).join(',') === 'Tất cả 7,VCT 5,Project Blender 1,Esports World Cup 1', `league chips ${chips}`);
  expect(await page.locator('.vlr-row .vlr-chip--soon').count() === 1, '"Sắp khóa" on the match starting in 20 minutes');
  const times = await page.locator('.vlr-row__status time').allInnerTexts();
  expect(times.every(text => /^(Hôm nay|Ngày mai|[^,]+, \d{2}\/\d{2}) \d{2}:\d{2}$/.test(text)), `relative day (or weekday and date) and Vietnam time: ${times}`);
  expect(await page.getByText(/Cập nhật \d{2}:\d{2} · giờ Việt Nam/).count() === 1, 'refresh time shown');
  if (viewport.width >= 720) expect(await page.locator('.vlr-group__cols').first().innerText().then(text => text.replace(/\s+/g, ' ').trim()) === '1 2 Tài Xỉu Chấp 1 Chấp 2', 'column headers');
  await shot(page, `${label}-3-upcoming`);

  // League chip and search
  await page.locator('.vlr-leaguebar').getByRole('link', { name: /^VCT/ }).click();
  await page.waitForURL('**/friends/sports/valorant/vct');
  expect(await page.locator('.vlr-row').count() === 4, 'VCT upcoming rows');
  expect(await page.locator('.page-header__title').innerText() === 'VCT', 'league in the title');
  await page.locator('.vlr-leaguebar').getByRole('link', { name: /^Tất cả/ }).click();
  await page.waitForURL(/\/friends\/sports\/valorant$/);
  await tabs(/^Sắp diễn ra/).click();
  await page.getByRole('searchbox', { name: 'Tìm trận' }).fill('fut');
  expect(await page.locator('.vlr-row').count() === 1, 'search');
  await page.getByRole('searchbox', { name: 'Tìm trận' }).fill('');

  // Match page behind +N: every market, then the bet slip
  const futRow = page.locator('.vlr-row').filter({ hasText: 'FUT Esports' });
  expect(await futRow.locator('.vlr-row__more').innerText() === '+5', 'FUT has five markets');
  await futRow.locator('.vlr-row__more').click();
  await page.waitForURL(/\?m=/);
  const detailPage = page.locator('.vlr-detail');
  await detailPage.waitFor();
  const sectionTitles = await detailPage.locator('.vlr-market-block h3').allInnerTexts();
  expect(sectionTitles.join(',') === 'Thắng series,Thắng map 1,Tổng số map,Chấp map,Tổng round map 1', `market sections ${sectionTitles}`);
  expect(await detailPage.getByRole('button', { name: 'Tổng round map 1: Tài 21,5, hệ số 1,88' }).count() === 1, 'total rounds of map 1');
  await detailPage.getByRole('button', { name: 'Chấp map: FUT Esports −1,5, hệ số 2,40' }).click();
  const slip = page.locator('.vlr-slip');
  await slip.locator('.vlr-slip__body').waitFor();
  expect(await slip.locator('.vlr-slip__line strong').innerText() === 'FUT Esports −1,5', 'pick in the slip');
  expect(await slip.locator('.vlr-slip__line small').innerText() === 'Chấp map', 'market in the slip');
  expect((await slip.locator('.vlr-slip__price').innerText()) === '2,40', 'price in the slip');
  await slip.getByRole('button', { name: '100', exact: true }).click();
  expect((await slip.getByLabel('Tiền cược (Ember)').inputValue()) === '100', 'preset fills the stake');
  expect((await slip.locator('output').innerText()).replace(/\D/g, '') === '240', 'payout 100 x 2.40 = 240');
  expect(await slip.getByText('900 Ember').count() === 1, 'balance after the bet');
  await shot(page, `${label}-4-slip`);
  await slip.getByRole('button', { name: 'Đặt cược' }).click();
  await page.getByText('Đã đặt 100 Ember vào FUT Esports −1,5.').waitFor();
  expect(placed.at(-1).pickKey === 'hcp_home(-1.5)' && placed.at(-1).amount === 100 && placed.at(-1).expectedMultiplier === 2.4, `bet body ${JSON.stringify(placed.at(-1))}`);
  expect(await slip.locator('.vlr-slip__body').count() === 0, 'the slip empties after the bet');
  if (viewport.width >= 1024) {
    // The slip column turns to its history: the ticket just placed is on top, waiting for its result.
    expect((await slip.getByRole('button', { name: /^Lịch sử/ }).getAttribute('aria-pressed')) === 'true', 'the slip shows its history after a bet');
    const newest = slip.locator('.vlr-mini').first();
    expect((await newest.innerText()).includes('FUT Esports') && (await newest.locator('.vlr-mini__badge').innerText()) === 'Chờ kết quả', `newest ticket in the slip: ${await newest.innerText()}`);
    expect(await slip.locator('.vlr-mini[data-tone="won"] small').innerText() === '+190', 'a won ticket shows what it paid');
  }
  expect(await page.getByText(/Đã cược/).count() === 0, 'still no marker after betting');
  await detailPage.getByRole('link', { name: 'Tất cả trận' }).click();
  await page.waitForURL(url => !url.search.includes('m='));

  // Picking from the row, toggling, an invalid stake, the whole balance, Escape, keyboard
  await tabs(/^Sắp diễn ra/).click();
  const futW1 = page.locator('.vlr-row').filter({ hasText: 'FUT Esports' }).getByRole('button', { name: 'FUT Esports thắng series, hệ số 1,42' });
  const cellBox = await futW1.boundingBox();
  expect(cellBox.height >= 44 && cellBox.width >= 44, `price cell touch target ${cellBox.width}x${cellBox.height}`);
  await futW1.click();
  expect((await futW1.getAttribute('aria-pressed')) === 'true', 'the picked price is pressed');
  expect(await futW1.evaluate(el => getComputedStyle(el).backgroundColor) === 'rgb(217, 40, 59)', 'the picked price is red, also under the pointer');
  await slip.getByLabel('Tiền cược (Ember)').fill('5000');
  expect(await slip.getByRole('button', { name: 'Đặt cược' }).isDisabled(), 'over balance disables the bet');
  expect(await slip.getByText('Bạn chỉ có 1.000 Ember.').count() === 1, 'balance message');
  await slip.getByRole('button', { name: 'Tất cả' }).click();
  expect((await slip.getByLabel('Tiền cược (Ember)').inputValue()) === '1000', '"Tất cả" is the whole balance');
  await futW1.click();
  expect(await slip.locator('.vlr-slip__body').count() === 0, 'clicking the picked price again takes it out');
  await futW1.focus();
  await page.keyboard.press('Enter');
  await slip.locator('.vlr-slip__body').waitFor();
  await slip.getByLabel('Tiền cược (Ember)').focus();
  await page.keyboard.press('Escape');
  expect(await slip.locator('.vlr-slip__body').count() === 0, 'Escape empties the slip');
  expect((await slip.isVisible()) === (viewport.width >= 1024), 'an empty slip stays as a column on wide screens and hides on phones');

  // In play: the price moved on Polymarket before the click, so the server refuses once; the slip keeps the pick,
  // shows the new price, and the second confirmation goes through at it.
  await tabs(/^LIVE/).click();
  await liveW1.click();
  expect(await slip.locator('.vlr-slip__match .vlr-live').count() === 1, 'LIVE tag in the slip');
  await slip.getByRole('button', { name: '50', exact: true }).click();
  await slip.getByRole('button', { name: 'Đặt cược' }).click();
  // No toast over the sheet: the slip itself says the price changed.
  await slip.getByText('Hệ số vừa cập nhật 1,18 → 1,15.').waitFor();
  expect(await page.getByText(/Hệ số LIVE vừa đổi/).count() === 0, 'no toast covers the slip');
  expect((await slip.locator('.vlr-slip__price').innerText()) === '1,15', 'the slip follows the new price');
  await shot(page, `${label}-5-live-repriced`);
  await slip.getByRole('button', { name: 'Đặt cược' }).click();
  await page.getByText('Đã đặt 50 Ember vào Eintracht Frankfurt.').waitFor();
  expect(placed.at(-1).pickKey === 'home' && placed.at(-1).expectedMultiplier === 1.15 && placed.at(-1).amount === 50, `in-play body ${JSON.stringify(placed.at(-1))}`);

  // Live match page: round score of every map, LIVE instead of "đang đá", the map in play as its own market
  await liveRow.locator('.vlr-row__more').click();
  await detailPage.waitFor();
  const maps = detailPage.getByRole('list', { name: 'Tỉ số round từng map' });
  expect(await maps.locator('li').count() === 3, 'three maps listed');
  expect(await maps.getByLabel('Map 2 Bind, Eintracht Frankfurt 5, Mandatory 3, LIVE').count() === 1, 'map in play with its round score');
  expect((await maps.locator('li[data-state="done"] .vlr-maps__score').innerText()).replace(/\s/g, '') === '16–14', 'finished map score');
  expect(await page.getByText(/đang đá/i).count() === 0, 'LIVE, never "đang đá"');
  expect(await detailPage.getByRole('button', { name: 'Thắng map 2: Mandatory, hệ số 2,13' }).count() === 1, 'map 2 winner in play');
  expect(await detailPage.getByText(/Cược trong trận · hệ số lúc \d{2}:\d{2}:\d{2}/).count() === 1, 'in-play price time');
  await shot(page, `${label}-6-live-match`);
  await detailPage.getByRole('link', { name: 'Tất cả trận' }).click();

  // My bets: the week at a glance, waiting and finished sections, the expected payout, the in-play label, the link to
  // the match page. Wide screens get there from the slip's history.
  if (viewport.width >= 1024) await slip.getByRole('button', { name: 'Xem tất cả 5 phiếu' }).click();
  else await tabs(/^Phiếu của tôi/).click();
  await page.locator('.vlr-history').waitFor();
  expect((await tabs(/^Phiếu của tôi/).getAttribute('aria-pressed')) === 'true', 'the tickets tab is open');
  const headings = async () => (await page.getByRole('heading').allInnerTexts()).join(' | ');
  expect(await page.getByRole('heading', { name: 'Đang chờ' }).count() === 1, `${label}: waiting section; headings ${await headings()}`);
  expect(await page.getByRole('heading', { name: 'Đã xong' }).count() === 1, `${label}: finished section; headings ${await headings()}`);
  expect(await page.locator('.vlr-history__row').count() === 5, 'five tickets');
  expect(await page.locator('.vlr-history .vlr-chip--inplay').count() === 1, 'the in-play ticket is labelled LIVE');
  const history = page.locator('.vlr-history');
  expect(await history.getByRole('heading', { name: '7 ngày qua' }).count() === 1, 'the week heading');
  const ledger = (await history.locator('.vlr-ledger').innerText()).replace(/\s+/g, ' ');
  expect(ledger === 'Thắng 1 Thua 1 Chờ 3 Lãi/lỗ +50 Ember', `the week at a glance: ${ledger}`);
  const won = history.locator('.vlr-ticket[data-tone="won"]');
  expect(await won.locator('.vlr-ticket__badge').innerText() === 'Thắng' && await won.getByText('Nhận 190 Ember').count() === 1, 'won ticket');
  const lost = history.locator('.vlr-ticket[data-tone="lost"]');
  expect(await lost.locator('.vlr-ticket__badge').innerText() === 'Thua' && await lost.getByText('Mất 40 Ember').count() === 1, 'lost ticket');
  expect(await history.getByText('Kết quả series 2–0').count() === 1, 'series result');
  expect(await history.getByText('Nếu thắng nhận 62 Ember').count() === 1, 'expected payout 30 x 2.08');
  await shot(page, `${label}-7-bets`);
  await page.locator('.vlr-history__link').filter({ hasText: 'YFP Gaming' }).click();
  await page.waitForURL(/\/friends\/sports\/valorant\?m=/);
  await detailPage.getByText('YFP Gaming').first().waitFor();
  expect(await detailPage.locator('.vlr-market-block').count() >= 3, 'the ticket opens its match page');

  // An ended match still opens by link: final round scores, waiting for the result, no prices
  await page.goto(`http://127.0.0.1:5173/friends/sports/valorant?m=${ID(8)}`);
  await detailPage.waitFor();
  expect(await detailPage.getByText('Kết thúc · chờ kết quả').count() === 1, 'ended, waiting for the result');
  expect(await detailPage.locator('.vlr-live').count() === 0, 'no LIVE badge on an ended match');
  expect(await detailPage.locator('.vlr-market-block').count() === 0, 'no markets on an ended match');
  expect(await detailPage.getByRole('list', { name: 'Tỉ số round từng map' }).locator('li').count() === 2, 'final round scores');

  // Unknown competition
  await page.goto('http://127.0.0.1:5173/friends/sports/valorant/khong-co');
  await page.getByText('Giải này hiện không có trận mở cược').waitFor();
  await context.close();

  // Feed down: the catalog says it is updating instead of pretending there is nothing scheduled
  const down = await open(viewport, `${label} feed-down`, { feedDown: true });
  await down.page.goto('http://127.0.0.1:5173/friends/sports/valorant');
  await down.page.getByRole('heading', { name: 'Đang cập nhật' }).waitFor();
  expect(await down.page.getByText(/Chưa lấy được giá mới từ Polymarket, lần cuối lúc \d{2}:\d{2}/).count() === 1, 'updating message with the last success time');
  await shot(down.page, `${label}-6-updating`);
  await down.context.close();
}

await browser.close();
expect(stateRequests.includes('valorant') && stateRequests.includes('all'), `state requests ${stateRequests}`);
if (errors.length) throw new Error(errors.join(' | '));
console.log('PASS browser QA: Ember Duel tile, Esport lobby, football room, Valorant catalog, competition room, betting, history, feed down (390px and 1280px)');
