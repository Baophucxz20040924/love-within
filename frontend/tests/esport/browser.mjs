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
const full = [{ key: 'home', multiplier: 1.42 }, { key: 'away', multiplier: 2.95 }, { key: 'map1_home', multiplier: 1.52 }, { key: 'map1_away', multiplier: 2.59 }, { key: 'big(2.5)', multiplier: 2.08 }, { key: 'small(2.5)', multiplier: 1.77 }, { key: 'hcp_home(-1.5)', multiplier: 2.4 }, { key: 'hcp_away(1.5)', multiplier: 1.6 }];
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
      return send({ revision: 0, ember: 1000, matches, bets: myBets, feed: { updatedAt: iso(-60_000), stale: false } });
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

  // Valorant catalog by competition
  await page.getByRole('link', { name: 'Vào phòng Valorant' }).click();
  await page.waitForURL('**/friends/sports/valorant');
  await page.getByRole('list', { name: 'Giải đấu' }).waitFor();
  const leagues = await page.locator('.vlr-league__name').allInnerTexts();
  expect(leagues.length === 3, `three competitions, got ${leagues}`);
  expect(leagues[0] === 'VCT', `live competition first, got ${leagues}`);
  expect(await page.locator('.vlr-live--inline').count() === 1, 'live badge on the catalog');
  const badges = await page.locator('.vlr-league__icon').allInnerTexts();
  expect(badges.join(',') === 'VCT,PB,EWC', `league badges ${badges}`);
  const hues = await page.locator('.vlr-league').evaluateAll(items => items.map(el => getComputedStyle(el).getPropertyValue('--vlr-league-hue').trim()));
  expect(new Set(hues).size === 3, `each competition has its own hue: ${hues}`);
  expect(await page.locator('.vlr-league__preview').first().locator('time').count() >= 1, 'next matches preview under the competition');
  expect(await page.getByText('1 phiếu chờ').count() === 1, 'open ticket count on the VCT tile');
  expect(await page.locator('.app-shell--valorant').count() === 1, 'valorant theme');
  // The football room was visited first, so its stylesheet is loaded too: the Valorant colours must still win.
  const header = await page.locator('.page-header').evaluate(el => getComputedStyle(el).backgroundColor);
  expect(header === 'rgb(11, 19, 27)', `header colour ${header}`);
  const shell = await page.locator('.app-shell').evaluate(el => getComputedStyle(el, '::before').backgroundImage);
  expect(!shell.includes('207, 242, 220'), 'football grid overlay leaked into the Valorant room');
  // The self-hosted condensed face is in use: both subsets (base letters and Vietnamese diacritics) are loaded.
  const fontFaces = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter(face => face.family.replace(/["']/g, '') === 'Oswald').map(face => face.status); });
  expect(fontFaces.length === 2 && fontFaces.every(status => status === 'loaded'), `Oswald faces ${fontFaces}`);
  const titleFont = await page.locator('.vlr-league__name').first().evaluate(el => getComputedStyle(el).fontFamily);
  expect(/Oswald/.test(titleFont), `display font ${titleFont}`);
  await shot(page, `${label}-2-catalog`);

  // Competition room
  await page.getByRole('link', { name: /^VCT/ }).click();
  await page.waitForURL('**/friends/sports/valorant/vct');
  await page.locator('.vlr-card').first().waitFor();
  expect(await page.locator('.vlr-card').count() === 5, 'five VCT matches');
  expect(await page.locator('.vlr-card[data-phase="live"]').count() === 1, 'one live card');
  const live = page.locator('.vlr-card[data-phase="live"]');
  expect((await live.locator('.vlr-score').innerText()).replace(/\s/g, '') === '1:0', 'live map score');
  expect(await live.locator('.vlr-team .vlr-pips').count() === 2, 'map pips sit under each team');
  // Round score of every map: the finished one, the one being played, the one still to come.
  const maps = live.getByRole('list', { name: 'Tỉ số round từng map' });
  expect(await maps.locator('li').count() === 3, 'three maps listed');
  expect(await maps.getByLabel('Map 2 Bind, Eintracht Frankfurt 5, Mandatory 3, đang đá').count() === 1, 'map in play with its round score');
  expect((await maps.locator('li[data-state="done"] .vlr-maps__score').innerText()).replace(/\s/g, '') === '16–14', 'finished map score');
  // In play the card takes tickets on in-play prices; the pre-match price is not shown anywhere.
  const liveFrankfurt = live.getByRole('button', { name: /^Eintracht Frankfurt, thắng series, hệ số 1,18/ });
  expect(await liveFrankfurt.count() === 1, 'live team block bets on the in-play price');
  expect(await live.getByText(/trước trận/).count() === 0, 'no pre-match price on the live card');
  expect(await live.getByText(/Cược trong trận · hệ số lúc \d{2}:\d{2}:\d{2}/).count() === 1, 'in-play price time');
  expect(await page.getByText(/Đã cược/).count() === 0 && await page.locator('.vlr-mine').count() === 0, 'no "already bet" markers on the cards');
  expect(await page.locator('.vlr-team__badge img').count() >= 3, 'logos render');
  expect(await page.locator('.vlr-team__badge b').count() >= 1, 'tag fallback when there is no logo');
  expect(await page.getByText('Hệ số cập nhật lúc').count() === 1, 'refresh time shown');
  expect(await page.getByText('Sắp khóa cược').count() === 1, 'closing-soon badge on the match starting in 20 minutes');
  const whens = await page.locator('.vlr-card__when').allInnerTexts();
  expect(whens.length === 4 && whens.every(text => /còn \d+ (giờ|phút|ngày)/.test(text)), `relative countdown on upcoming cards: ${whens}`);
  const firstDay = await page.locator('.vlr-day__heading h2').first().evaluate(el => el.textContent);
  expect(/^(Hôm nay|Ngày mai)/.test(firstDay), `day headings are relative: ${firstDay}`);
  // Series chips are short, keep the full name as the tooltip, and scroll in one row.
  const chip = page.getByRole('button', { name: /Pacific Kickoff/ });
  expect((await chip.innerText()).includes('LCQ') && (await chip.getAttribute('title')) === 'Pacific Kickoff - Last Chance Qualifier', 'series chip shortened with full title');
  expect(await page.locator('.vlr-filters').evaluate(el => getComputedStyle(el).overflowX) === 'auto', 'filters scroll sideways');
  await shot(page, `${label}-3-vct`);

  // Series filter
  await chip.click();
  expect(await page.locator('.vlr-card').count() === 2, 'series filter');
  await page.getByRole('button', { name: /^Tất cả/ }).click();
  expect(await page.locator('.vlr-card').count() === 5, 'filter reset');

  // Search
  await page.getByRole('searchbox', { name: 'Tìm trận' }).fill('fut');
  expect(await page.locator('.vlr-card').count() === 1, 'search');
  await page.getByRole('searchbox', { name: 'Tìm trận' }).fill('');

  // The series winner is bet from the team block; the other markets fold away on phones and stay open on desktop
  const card = page.locator('.vlr-card[data-phase="upcoming"]').filter({ hasText: 'FUT Esports' }).first();
  const teamPick = card.getByRole('button', { name: /^FUT Esports, thắng series, hệ số 1,42/ });
  expect(await teamPick.count() === 1, 'team block is the winner pick');
  const box = await teamPick.boundingBox();
  expect(box.height >= 44 && box.width >= 44, `team pick touch target ${box.width}x${box.height}`);
  const more = card.getByRole('button', { name: /Thắng từng map · Tổng số map · Chấp map/ });
  expect((await more.getAttribute('aria-expanded')) === (viewport.width >= 900 ? 'true' : 'false'), 'extra markets folded on phones, open on desktop');
  if (viewport.width < 900) {
    expect(await card.locator('.vlr-extras').isHidden(), 'extras hidden before expanding');
    const cardBox = await card.boundingBox();
    expect(cardBox.height < 330, `folded card height ${cardBox.height}`);
    await more.click();
  }
  expect(await card.locator('.vlr-market').count() === 3, 'map winner, total and handicap markets');
  expect(await card.getByRole('button', { name: /^Map 1 · FUT Esports/ }).count() === 1, 'map 1 winner pick');
  expect(await card.getByRole('button', { name: /^Tài 2,5 map/ }).count() === 1, 'over 2.5 maps');
  await card.getByRole('button', { name: /FUT Esports −1,5/ }).click();
  const form = card.getByRole('form', { name: 'Xác nhận cược' });
  await form.waitFor();
  await form.getByRole('button', { name: '100', exact: true }).click();
  expect((await form.getByLabel('Số Ember').inputValue()) === '100', 'preset fills the stake');
  expect((await form.locator('output').innerText()).replace(/\D/g, '') === '240', 'payout 100 x 2.40 = 240');
  expect(await form.getByText('Còn lại 900 Ember').count() === 1, 'remaining balance shown');
  await shot(page, `${label}-4-confirm`);
  await form.getByRole('button', { name: 'Đặt cược' }).click();
  await page.getByText('Đã đặt 100 Ember vào FUT Esports −1,5.').waitFor();
  expect(placed.at(-1).pickKey === 'hcp_home(-1.5)' && placed.at(-1).amount === 100 && placed.at(-1).expectedMultiplier === 2.4, `bet body ${JSON.stringify(placed.at(-1))}`);
  expect(await page.getByText(/Đã cược/).count() === 0, 'still no marker after betting');

  // Betting on the team block, and an invalid stake keeps the button disabled
  await teamPick.click();
  expect((await teamPick.getAttribute('aria-pressed')) === 'true', 'team block pressed');
  await card.getByLabel('Số Ember').fill('5000');
  expect(await card.getByRole('button', { name: 'Đặt cược' }).isDisabled(), 'over balance disables the bet');
  expect(await card.getByText('Bạn chỉ có 1.000 Ember.').count() === 1, 'balance message');
  await card.getByRole('button', { name: 'Tất cả' }).click();
  expect((await card.getByLabel('Số Ember').inputValue()) === '1000', '"Tất cả" is the whole balance');
  await page.keyboard.press('Escape');
  expect(await card.locator('.vlr-confirm').count() === 0, 'Escape closes the form');

  // Keyboard: the team pick is focusable and toggles with Enter
  await teamPick.focus();
  await page.keyboard.press('Enter');
  await card.getByRole('form', { name: 'Xác nhận cược' }).waitFor();
  await page.keyboard.press('Escape');

  // In play: the price moved on Polymarket before the click, so the server refuses once; the form stays open with
  // the new price, and the second confirmation goes through at that price.
  await liveFrankfurt.click();
  const liveForm = live.getByRole('form', { name: 'Xác nhận cược trong trận' });
  await liveForm.waitFor();
  await liveForm.getByRole('button', { name: '50', exact: true }).click();
  await liveForm.getByRole('button', { name: 'Đặt cược' }).click();
  await page.getByText('Hệ số trong trận vừa đổi. Kiểm tra hệ số mới rồi đặt lại.').waitFor();
  await liveForm.getByText('Hệ số vừa cập nhật ×1,18 → ×1,15.').waitFor();
  expect((await liveForm.locator('.vlr-confirm__price').innerText()).replace(/\s/g, '') === '×1,15', 'the form follows the new price');
  await shot(page, `${label}-4b-live-repriced`);
  await liveForm.getByRole('button', { name: 'Đặt cược' }).click();
  await page.getByText('Đã đặt 50 Ember vào Eintracht Frankfurt.').waitFor();
  expect(placed.at(-1).pickKey === 'home' && placed.at(-1).expectedMultiplier === 1.15 && placed.at(-1).amount === 50, `in-play body ${JSON.stringify(placed.at(-1))}`);
  // Map winner in play
  if (viewport.width < 900) await live.getByRole('button', { name: /Thắng từng map/ }).click();
  expect(await live.getByRole('button', { name: /^Map 2 · Mandatory/ }).count() === 1, 'the map in play can be bet on');

  // My bets: waiting and finished sections, the expected payout, and the link back to the match
  await page.goto('http://127.0.0.1:5173/friends/sports/valorant');
  await page.getByRole('button', { name: /Phiếu của tôi/ }).click();
  const headings = async () => (await page.getByRole('heading').allInnerTexts()).join(' | ');
  expect(await page.getByRole('heading', { name: 'Đang chờ' }).count() === 1, `${label}: waiting section; headings ${await headings()}`);
  expect(await page.getByRole('heading', { name: 'Đã xong' }).count() === 1, `${label}: finished section; headings ${await headings()}`);
  expect(await page.locator('.vlr-history__row').count() === 5, 'five tickets');
  expect(await page.locator('.vlr-chip--inplay').count() === 1, 'the in-play ticket is labelled');
  expect(await page.getByText(/Thắng · nhận 190 Ember/).count() === 1, 'won ticket');
  expect(await page.getByText('Thua', { exact: true }).count() === 1, 'lost ticket');
  expect(await page.getByText('Kết quả series 2–0').count() === 1, 'series result');
  expect(await page.getByText('Nếu thắng nhận 62 Ember').count() === 1, 'expected payout 30 x 2.08');
  await shot(page, `${label}-5-bets`);
  await page.locator('.vlr-history__link').filter({ hasText: 'YFP Gaming' }).click();
  await page.waitForURL(/\/friends\/sports\/valorant\/vct#vlr-match-/);
  await page.locator(`#${new URL(page.url()).hash.slice(1)}`).waitFor();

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
