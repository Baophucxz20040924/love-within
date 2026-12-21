'use strict';
// Valorant betting end to end on a real MongoDB: Polymarket sync, listing, placing tickets, going live, results,
// settlement, refunds. Polymarket is replaced by a fake feed built from a capture of real events.
//
//   npm run build && node tests/esport/valorant.mongo.cjs --private-mongo=mongodb://127.0.0.1:27555/valorant_test
//
// The database name must start with "valorant_test": the run drops it first. Never point this at a shared database.
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');

const arg = process.argv.find(item => item.startsWith('--private-mongo='));
const URI = arg?.slice('--private-mongo='.length);
if (!URI) throw new Error('Pass --private-mongo=mongodb://host:port/valorant_test...');
const dbName = new URL(URI).pathname.slice(1);
if (!/^valorant_test/.test(dbName)) throw new Error('The database name must start with valorant_test');

const root = path.resolve(__dirname, '../../dist');
const stub = (file, exports) => {
  const resolved = require.resolve(path.join(root, file));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
const env = {
  sports: {
    eplEnabled: false, laligaEnabled: false, espnBaseUrl: '', syncDaysAhead: 7, espnTimeoutMs: 1000,
    laligaEspnBaseUrl: '', laligaSyncDaysAhead: 7, laligaEspnTimeoutMs: 1000,
    valorantEnabled: true, valorantGammaUrl: 'https://gamma.test', valorantSeriesId: 10369, valorantTimeoutMs: 1000,
    valorantMargin: 0.04, valorantLeagues: ['VCT', 'Project Blender'], valorantIdleMinutes: 30,
    valorantModelMargin: 0.06, valorantLiveBetting: true, valorantVlrUrl: 'https://vlr.test', valorantWideSpread: 0.2,
  },
};
stub('config/env.js', { env, isProd: false });
const warnings = [];
stub('utils/logger.js', { logger: { info() {}, error() {}, debug() {}, warn: (...args) => warnings.push(args) } });

const { sportsBettingService: service } = require(path.join(root, 'services/sportsBetting.service.js'));
const { esportFeedStatus, closeEsportMatch } = require(path.join(root, 'services/opsEsport.service.js'));
const { SportsMatch } = require(path.join(root, 'models/SportsMatch.js'));
const { SportsBet } = require(path.join(root, 'models/SportsBet.js'));
const { SportsFeedCheckpoint } = require(path.join(root, 'models/SportsFeedCheckpoint.js'));
const { CardGamePlayer } = require(path.join(root, 'models/CardGamePlayer.js'));
const fixture = require('./fixtures/polymarket-valorant-2026-12-18.json');

const HOUR = 3_600_000;
const user = new mongoose.Types.ObjectId();
const code = c => e => { assert.equal(e.code, c, e.message); return true; };

// ---- fake Polymarket and vlr.gg -----------------------------------------------------------------------------------
const feed = { open: [], byId: new Map(), requests: [], vlrLive: [], vlrDetails: new Map() };
globalThis.fetch = async url => {
  const target = new URL(url);
  feed.requests.push(target.pathname + target.search);
  const json = async () => {
    if (target.host === 'vlr.test') {
      if (target.pathname === '/v2/match') return { data: { status: 200, segments: feed.vlrLive } };
      const found = feed.vlrDetails.get(target.searchParams.get('match_id'));
      return { data: { status: 200, segments: found ? [found] : [] } };
    }
    if (target.pathname === '/events') return feed.open;
    const found = feed.byId.get(target.pathname.split('/').pop());
    if (!found) throw new Error('unknown event');
    return found;
  };
  return { ok: true, status: 200, json };
};
/** vlr.gg's view of a match: series score, then each map's round score in play order. */
function vlrMatch(id, team1, team2, maps, status = 'live') {
  feed.vlrLive = status === 'live' ? [{ match_id: id, team1, team2 }] : [];
  feed.vlrDetails.set(id, { match_id: id, status, teams: [{ name: team1 }, { name: team2 }], maps: maps.map(([name, a, b]) => ({ map_name: name, score: { team1: a, team2: b } })) });
}

/** A copy of a captured event moved to a new start time, with a fresh id so scenarios do not collide. */
function eventAt(id, startsInMs, overrides = {}) {
  const raw = structuredClone(fixture.find(item => item.id === id));
  raw.id = overrides.id ?? id;
  raw.startTime = new Date(Date.now() + startsInMs).toISOString();
  Object.assign(raw, overrides.fields);
  return raw;
}
function publish(...events) {
  feed.open = events;
  feed.byId = new Map(events.map(event => [event.id, event]));
}
/** Resolve one market the way Polymarket does: closed, the paid outcome at 1 and the other at 0. */
function resolve(event, sportsMarketType, paidOutcome, map = null) {
  const market = event.markets.find(item => item.sportsMarketType === sportsMarketType && (map === null || new RegExp(`Map ${map} Winner`).test(item.question)));
  const outcomes = JSON.parse(market.outcomes);
  assert.ok(outcomes.includes(paidOutcome), `${paidOutcome} is not an outcome of ${market.question}`);
  Object.assign(market, { closed: true, acceptingOrders: false, outcomePrices: JSON.stringify(outcomes.map(name => (name === paidOutcome ? '1' : '0'))) });
}
const mapMarket = (event, map) => event.markets.find(item => item.sportsMarketType === 'child_moneyline' && new RegExp(`Map ${map} Winner`).test(item.question));
/** Resolve the total-rounds market of one map. */
function resolveRounds(event, map, paidOutcome) {
  const market = event.markets.find(item => item.sportsMarketType === `round_over_under_game_${map}`);
  const outcomes = JSON.parse(market.outcomes);
  Object.assign(market, { closed: true, acceptingOrders: false, outcomePrices: JSON.stringify(outcomes.map(name => (name === paidOutcome ? '1' : '0'))) });
}
async function sync() {
  await SportsFeedCheckpoint.deleteMany({}); // skip the interval so each call talks to the fake feed
  return service.syncAndSettle(new Date());
}
const player = () => CardGamePlayer.findById(user).lean();
const op = async extra => ({ operationId: randomUUID(), expectedRevision: (await player()).revision, ...extra });
const bet = async (match, pickKey, amount, multiplier) => service.placeBet(user, await op(), String(match._id), pickKey, amount, multiplier);
const row = id => SportsMatch.findOne({ league: 'valorant', espnEventId: id }).exec();
const oddOf = (match, key) => match.odds.find(item => item.key === key).multiplier;

async function main() {
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 3000, autoIndex: true });
  assert.equal(mongoose.connection.name, dbName);
  await mongoose.connection.dropDatabase();
  await Promise.all([SportsMatch.init(), SportsBet.init(), CardGamePlayer.init()]);
  await CardGamePlayer.collection.insertOne({
    _id: user, revision: 0, ruleVersion: 1, onboardedAt: new Date().toISOString(), ember: 1000, packsSinceLegendary: 0,
    stats: { wins: 0, losses: 0, draws: 0 }, daily: {}, collection: {}, packs: {}, decks: [], receipts: [],
  });
  const results = [];
  const step = async (name, fn) => { await fn(); results.push(name); console.log('  ok  ' + name); };

  // Frankfurt vs Mandatory carries winner, total and handicap markets; Sharper vs MeatZn has the winner market only.
  const frankfurt = eventAt('1565744', 2 * HOUR, { id: '9001' });
  const sharper = eventAt('1577045', 3 * HOUR, { id: '9002' });
  const spike = eventAt('1569411', 4 * HOUR, { id: '9003' }); // Spike Series is not on the allow-list
  publish(frankfurt, sharper, spike);

  await step('sync stores allowed matches with priced markets and ignores other competitions', async () => {
    assert.equal(await sync(), 2);
    assert.ok(await row('9001'));
    assert.ok(await row('9002'));
    assert.equal(await row('9003'), null);
    const stored = await row('9001');
    assert.equal(stored.sport, 'valorant');
    assert.equal(stored.stadium, '');
    assert.deepEqual(stored.odds.map(item => item.key).sort(), ['big(2.5)', 'hcp_away(-1.5)', 'hcp_home(1.5)', 'home', 'away', 'small(2.5)', 'map1_home', 'map1_away', 'map2_home', 'map2_away',
      'map1_big(21.5)', 'map1_small(21.5)', 'map2_big(21.5)', 'map2_small(21.5)', 'map3_big(21.5)', 'map3_small(21.5)'].sort());
    assert.equal(stored.esport.tournament, 'Project Blender');
    assert.equal(stored.esport.series, 'Phase 3');
    assert.equal(stored.esport.bestOf, 3);
    assert.match(stored.esport.homeLogo, /^https:\/\//);
    // Sharper vs MeatZn has no usable totals or handicap book: both are priced from the series winner instead.
    const sharperRow = await row('9002');
    assert.ok(['big(2.5)', 'small(2.5)', 'hcp_home(-1.5)', 'hcp_away(1.5)'].every(key => sharperRow.odds.some(item => item.key === key)), sharperRow.odds.map(item => item.key).join(' '));
  });

  await step('one request lists every match, and a second pass inside the interval makes none', async () => {
    feed.requests.length = 0;
    await SportsFeedCheckpoint.deleteMany({});
    await service.syncAndSettle(new Date());
    assert.equal(feed.requests.length, 1);
    assert.match(feed.requests[0], /^\/events\?series_id=10369&closed=false&limit=50/);
    await service.syncAndSettle(new Date());
    assert.equal(feed.requests.length, 1, 'the checkpoint holds the second pass back');
  });

  await step('cadence: five minutes when a match starts within two hours, the idle interval otherwise, one minute in play', async () => {
    const MIN = 60_000;
    const backdate = minutes => SportsFeedCheckpoint.updateOne({ _id: 'valorant:feed' }, { $set: { lastAttemptAt: new Date(Date.now() - minutes * MIN) } });
    // Frankfurt starts in two hours: near, so a six-minute-old attempt is due again.
    await backdate(6); feed.requests.length = 0;
    await service.syncAndSettle(new Date());
    assert.equal(feed.requests.length, 1, 'near a start the feed is read every five minutes');
    // Nothing within two hours: the idle interval (30 minutes) applies.
    publish(eventAt('1565744', 5 * HOUR, { id: '9001' }), eventAt('1577045', 6 * HOUR, { id: '9002' }));
    await SportsFeedCheckpoint.deleteMany({});
    await service.syncAndSettle(new Date()); // moves both rows out to five and six hours
    await backdate(6); feed.requests.length = 0;
    await service.syncAndSettle(new Date());
    assert.equal(feed.requests.length, 0, 'far from any start, six minutes is too soon');
    await backdate(31);
    await service.syncAndSettle(new Date());
    assert.equal(feed.requests.length, 1, 'after the idle interval the feed is read');
    // A match in play: one minute.
    await SportsMatch.updateOne({ league: 'valorant', espnEventId: '9002' }, { $set: { kickoff: new Date(Date.now() - 10 * MIN) } });
    await backdate(2); feed.requests.length = 0;
    await service.syncAndSettle(new Date());
    assert.ok(feed.requests.length >= 1, 'in play the feed is read every minute');
    // Back to the opening schedule for the rest of the run.
    publish(frankfurt, sharper, spike);
    await sync();
  });

  await step('the Valorant room lists them and the football room does not', async () => {
    const valorant = await service.listMatches(user, new Date(), 'valorant');
    assert.deepEqual(valorant.matches.map(item => item.espnEventId).sort(), ['9001', '9002']);
    assert.equal(valorant.matches[0].esport.tournament.length > 0, true);
    const football = await service.listMatches(user, new Date(), 'all');
    assert.equal(football.matches.length, 0);
  });

  const m1 = await row('9001');
  let ticketHome, ticketBig, ticketHandicap;
  await step('placing tickets debits Ember and records the multiplier shown', async () => {
    ticketHome = (await bet(m1, 'home', 100, oddOf(m1, 'home'))).bet;
    ticketBig = (await bet(m1, 'big(2.5)', 50, oddOf(m1, 'big(2.5)'))).bet;
    ticketHandicap = (await bet(m1, 'hcp_away(-1.5)', 40, oddOf(m1, 'hcp_away(-1.5)'))).bet;
    assert.equal((await player()).ember, 1000 - 190);
    assert.deepEqual([ticketHome.status, ticketBig.status, ticketHandicap.status], ['open', 'open', 'open']);
    assert.equal(ticketHome.multiplier, oddOf(m1, 'home'));
  });

  await step('a changed price, a missing pick and a repeated operation id are handled', async () => {
    await assert.rejects(bet(m1, 'home', 10, oddOf(m1, 'home') + 0.5), code('SPORTS_ODDS_CHANGED'));
    await assert.rejects(bet(m1, 'draw', 10, 3), code('SPORTS_ODDS_CHANGED'));
    const body = await op();
    const first = await service.placeBet(user, body, String(m1._id), 'away', 20, oddOf(m1, 'away'));
    const again = await service.placeBet(user, body, String(m1._id), 'away', 20, oddOf(m1, 'away'));
    assert.equal(first.bet.id, again.bet.id);
    assert.equal((await player()).ember, 1000 - 190 - 20, 'charged once');
    ticketAway = first.bet;
  });
  var ticketAway;

  await step('Valorant tickets stay out of the football history and show in their own', async () => {
    assert.equal((await service.view(user, new Date(), 'all')).bets.length, 0);
    const own = await service.view(user, new Date(), 'valorant');
    assert.equal(own.bets.length, 4);
    assert.equal(own.bets[0].match.esport.series, 'Phase 3');
  });

  await step('betting closes five minutes before the start', async () => {
    const soon = await row('9002');
    await SportsMatch.updateOne({ _id: soon._id }, { $set: { kickoff: new Date(Date.now() + 4 * 60_000) } });
    await assert.rejects(bet(soon, 'home', 10, oddOf(soon, 'home')), code('SPORTS_BET_LOCKED'));
    await SportsMatch.updateOne({ _id: soon._id }, { $set: { kickoff: new Date(Date.now() + 3 * HOUR) } });
    assert.ok(await bet(soon, 'home', 10, oddOf(soon, 'home')));
    assert.equal((await player()).ember, 1000 - 190 - 20 - 10);
  });

  await step('price freshness: 15 minutes within two hours of the start, the idle interval plus ten minutes further out', async () => {
    const soon = await row('9002'); // starts in three hours: far
    const age = minutes => SportsMatch.updateOne({ _id: soon._id }, { $set: { syncedAt: new Date(Date.now() - minutes * 60_000) } });
    await age(41);
    await assert.rejects(bet(soon, 'home', 10, oddOf(soon, 'home')), code('SPORTS_BET_LOCKED'));
    assert.deepEqual((await service.listMatches(user, new Date(), 'valorant')).matches.map(item => item.espnEventId), ['9001']);
    await age(16);
    assert.ok(await bet(soon, 'home', 10, oddOf(soon, 'home')), 'a far match accepts a 16-minute-old price');
    assert.equal((await player()).ember, 1000 - 190 - 20 - 10 - 10);
    // The same 16-minute-old price is too old once the start is within two hours.
    await SportsMatch.updateOne({ _id: soon._id }, { $set: { kickoff: new Date(Date.now() + 90 * 60_000) } });
    await assert.rejects(bet(soon, 'home', 10, oddOf(soon, 'home')), code('SPORTS_BET_LOCKED'));
    assert.deepEqual((await service.listMatches(user, new Date(), 'valorant')).matches.map(item => item.espnEventId), ['9001']);
    await SportsMatch.updateOne({ _id: soon._id }, { $set: { syncedAt: new Date(), kickoff: new Date(Date.now() + 3 * HOUR) } });
  });

  await step('when the match goes live the row locks pre-match betting, keeps its pre-match prices and stores in-play prices and round scores', async () => {
    Object.assign(frankfurt, { startTime: new Date(Date.now() - 10 * 60_000).toISOString(), live: true, score: '000-000|1-0|Bo3', period: '2/3' });
    const winner = frankfurt.markets.find(item => item.sportsMarketType === 'moneyline');
    Object.assign(winner, { bestBid: '0.80', bestAsk: '0.82' }); // Frankfurt up a map: the in-play price moves
    Object.assign(mapMarket(frankfurt, 1), { bestBid: '0.995', bestAsk: '0.999' }); // map 1 is decided: out of range
    Object.assign(frankfurt.markets.find(item => item.sportsMarketType === 'round_over_under_game_1'), { bestBid: '0.995', bestAsk: '0.999' });
    Object.assign(mapMarket(frankfurt, 2), { bestBid: '0.55', bestAsk: '0.60' }); // map 2 is being played
    vlrMatch('7001', 'Eintracht Frankfurt', 'Mandatory', [['Ascent', 13, 8], ['Bind', 5, 7], ['Haven', 0, 0]]);
    await sync();
    const live = await row('9001');
    assert.equal(live.isLive, true);
    assert.equal(live.betLocked, true);
    assert.deepEqual([live.scoreHome, live.scoreAway], [1, 0]);
    assert.equal(oddOf(live, 'home'), oddOf(m1, 'home'), 'pre-match prices stay on the row');
    const liveHome = live.liveOdds.find(item => item.key === 'home').multiplier;
    assert.ok(liveHome < oddOf(m1, 'home'), `in-play price ${liveHome} is shorter than the pre-match ${oddOf(m1, 'home')}`);
    assert.ok(live.liveOdds.some(item => item.key === 'map2_away'), 'the map in play is offered');
    assert.equal(live.liveOdds.some(item => item.key.startsWith('map1_')), false, 'a decided map is not');
    assert.deepEqual(live.esport.maps.map(map => [map.name, map.home, map.away, map.state]), [['Ascent', 13, 8, 'done'], ['Bind', 5, 7, 'live'], ['Haven', 0, 0, 'upcoming']]);
    assert.equal(live.esport.vlrMatchId, '7001');
    const view = (await service.listMatches(user, new Date(), 'valorant')).matches.find(item => item.espnEventId === '9001');
    assert.equal(view.liveOdds.length, live.liveOdds.length, 'the room sees the in-play prices');
    assert.equal(view.esport.maps.length, 3, 'and the round scores');
  });

  let inPlayTickets = [];
  await step('in-play tickets: taken at the in-play price after a fresh Polymarket read, never at a shorter one', async () => {
    const live = await row('9001');
    const liveOdd = key => live.liveOdds.find(item => item.key === key).multiplier;
    const winner = frankfurt.markets.find(item => item.sportsMarketType === 'moneyline');
    await assert.rejects(bet(live, 'home', 10, oddOf(m1, 'home')), code('SPORTS_ODDS_CHANGED'), 'the pre-match price is gone');
    feed.requests.length = 0;
    const before = (await player()).ember;
    const first = (await bet(live, 'home', 10, liveOdd('home'))).bet;
    assert.ok(feed.requests.includes('/events/9001'), 'the price is re-read from Polymarket at placement');
    assert.deepEqual([first.status, first.inPlay, first.multiplier], ['open', true, liveOdd('home')]);
    const mapTicket = (await bet(live, 'map2_away', 20, liveOdd('map2_away'))).bet;
    assert.equal(mapTicket.status, 'open');
    // Total rounds of map 3, which has not started yet.
    const roundTicket = (await bet(live, 'map3_big(21.5)', 10, liveOdd('map3_big(21.5)'))).bet;
    assert.equal(roundTicket.status, 'open');
    assert.equal((await player()).ember, before - 40);
    // Polymarket shortened Frankfurt since the room was read: the player must confirm the new price.
    Object.assign(winner, { bestBid: '0.86', bestAsk: '0.88' });
    await assert.rejects(bet(live, 'home', 10, liveOdd('home')), code('SPORTS_ODDS_CHANGED'));
    assert.ok((await row('9001')).liveOdds.find(item => item.key === 'home').multiplier < liveOdd('home'), 'the fresh price is stored for the room');
    // It lengthened instead: the ticket gets the longer price.
    Object.assign(winner, { bestBid: '0.70', bestAsk: '0.72' });
    const kept = (await bet(live, 'home', 10, liveOdd('home'))).bet;
    assert.ok(kept.multiplier > liveOdd('home'), `${kept.multiplier} beats the confirmed ${liveOdd('home')}`);
    assert.equal(kept.multiplier, (await row('9001')).liveOdds.find(item => item.key === 'home').multiplier);
    Object.assign(winner, { bestBid: '0.80', bestAsk: '0.82' });
    // No price for the pick on Polymarket right now (book too wide): no ticket.
    Object.assign(mapMarket(frankfurt, 2), { bestBid: '0.30', bestAsk: '0.70' });
    await assert.rejects(bet(live, 'map2_away', 10, liveOdd('map2_away')), code('SPORTS_BET_LOCKED'));
    Object.assign(mapMarket(frankfurt, 2), { bestBid: '0.55', bestAsk: '0.60' });
    // In-play prices older than three minutes (the feed stopped) take no ticket.
    await SportsMatch.updateOne({ _id: live._id }, { $set: { liveOddsAt: new Date(Date.now() - 4 * 60_000) } });
    await assert.rejects(bet(live, 'home', 10, liveOdd('home')), code('SPORTS_BET_LOCKED'));
    await SportsMatch.updateOne({ _id: live._id }, { $set: { liveOddsAt: new Date() } });
    // The switch turns in-play betting off without touching the rest.
    env.sports.valorantLiveBetting = false;
    await assert.rejects(bet(live, 'home', 10, liveOdd('home')), code('SPORTS_BET_LOCKED'));
    env.sports.valorantLiveBetting = true;
    assert.equal((await player()).ember, before - 50);
    inPlayTickets = [first, mapTicket, roundTicket, kept];
    await sync(); // back to the regular in-play prices
  });

  await step('an ended match with no usable score is not settled: 0-0, and an unfinished series', async () => {
    for (const score of ['000-000|0-0|Bo3', '000-000|1-0|Bo3']) {
      Object.assign(frankfurt, { live: false, ended: true, score });
      await sync();
      const held = await row('9001');
      assert.equal(held.status, 'open', score);
      assert.equal(held.esport.holdReason, 'score_incomplete', score);
      assert.equal(await SportsBet.countDocuments({ matchId: held._id, status: 'open' }), 8, score);
    }
  });

  await step('a finished score alone does not settle: Polymarket must have resolved the winner market too', async () => {
    Object.assign(frankfurt, { ended: true, score: '000-000|2-1|Bo3' });
    await sync();
    const held = await row('9001');
    assert.equal(held.status, 'open');
    assert.equal(held.esport.holdReason, 'awaiting_settlement');
    assert.equal(await SportsBet.countDocuments({ matchId: held._id, status: 'open' }), 8);
    const status = await esportFeedStatus(new Date());
    const entry = status.held.find(item => item.providerEventId === '9001');
    assert.ok(entry, 'ops sees the held match');
    assert.equal(entry.holdReason, 'awaiting_settlement');
    assert.deepEqual([entry.openTickets, entry.stakedEmber, entry.needsReview], [8, 260, false]);
    assert.ok(status.checkpoint.lastSuccessAt, 'ops sees the feed heartbeat');
  });

  await step('a resolution that contradicts the map score holds the tickets and is logged once', async () => {
    resolve(frankfurt, 'moneyline', 'Mandatory'); // the score says Frankfurt won 2-1
    warnings.length = 0;
    await sync();
    const held = await row('9001');
    assert.equal(held.status, 'open');
    assert.equal(held.esport.holdReason, 'settlement_mismatch');
    assert.equal(warnings.filter(item => /disagrees/.test(String(item[0]))).length, 1);
    await sync();
    assert.equal(warnings.filter(item => /disagrees/.test(String(item[0]))).length, 1, 'no repeat while nothing changes');
  });

  await step('map winners: every played map must be resolved, add up to the score and agree with vlr.gg', async () => {
    resolve(frankfurt, 'moneyline', 'Eintracht Frankfurt');
    resolve(frankfurt, 'totals', 'Over');
    // Series markets agree now, but the "Map N Winner" markets are still open: wait for them.
    await sync();
    assert.equal((await row('9001')).esport.holdReason, 'awaiting_settlement');
    // Polymarket says Mandatory took map 2, vlr.gg's round score says Frankfurt did: hold.
    resolve(frankfurt, 'child_moneyline', 'Eintracht Frankfurt', 1);
    resolve(frankfurt, 'child_moneyline', 'Mandatory', 2);
    vlrMatch('7001', 'Eintracht Frankfurt', 'Mandatory', [['Ascent', 13, 8], ['Bind', 13, 10], ['Haven', 13, 11]]);
    await sync();
    const held = await row('9001');
    assert.equal(held.esport.holdReason, 'settlement_mismatch');
    assert.equal(held.status, 'open');
  });

  let emberBeforeSettle = 0;
  await step('the result arrives after Polymarket drops the match from its open list', async () => {
    vlrMatch('7001', 'Eintracht Frankfurt', 'Mandatory', [['Ascent', 13, 8], ['Bind', 10, 13], ['Haven', 13, 11]], 'completed');
    // Map winners agree now, but the total-rounds markets of the three played maps are still open: wait for them.
    await sync();
    assert.equal((await row('9001')).esport.holdReason, 'awaiting_settlement');
    // Rounds: 21 on Ascent (under 21.5), 23 on Bind and 24 on Haven (over). One line against vlr.gg first.
    resolveRounds(frankfurt, 1, 'Over');
    resolveRounds(frankfurt, 2, 'Over');
    resolveRounds(frankfurt, 3, 'Over');
    await sync();
    assert.equal((await row('9001')).esport.holdReason, 'settlement_mismatch', 'Polymarket says over 21.5 on a 13-8 map');
    resolveRounds(frankfurt, 1, 'Under');
    frankfurt.closed = true;
    publish(sharper); // gone from the list, only reachable by id
    feed.byId.set('9001', frankfurt);
    feed.requests.length = 0;
    emberBeforeSettle = (await player()).ember;
    await sync();
    assert.ok(feed.requests.includes('/events/9001'), feed.requests.join(' '));
    const done = await row('9001');
    assert.equal(done.status, 'closed');
    assert.equal(done.esport.holdReason, '');
    assert.deepEqual([done.scoreHome, done.scoreAway], [2, 1]);
    assert.deepEqual([...done.winnerKeys].sort(), ['big(2.5)', 'hcp_home(1.5)', 'home', 'map1_home', 'map2_away', 'map1_small(21.5)', 'map2_big(21.5)', 'map3_big(21.5)'].sort());
    assert.deepEqual([...done.esport.mapWinners], ['home', 'away', ''], 'map 3 had no market on Polymarket');
    assert.deepEqual([...done.esport.mapRounds], [21, 23, 24], 'total rounds per map from vlr.gg');
    assert.deepEqual(done.esport.maps.map(map => `${map.home}-${map.away}`), ['13-8', '10-13', '13-11'], 'final round scores kept');
  });

  await step('winners are paid at the stored multiplier, losers pay nothing', async () => {
    const tickets = await SportsBet.find({ matchId: m1._id });
    const byId = new Map(tickets.map(item => [String(item._id), item]));
    const byPick = Object.fromEntries(tickets.filter(item => !item.inPlay).map(item => [item.pickKey, item]));
    const payout = (stake, multiplier) => Math.floor((stake * Math.round(multiplier * 100) + 50) / 100);
    assert.equal(byPick.home.status, 'won');
    assert.equal(byPick.home.payout, payout(100, ticketHome.multiplier));
    assert.equal(byPick['big(2.5)'].status, 'won');
    assert.equal(byPick['big(2.5)'].payout, payout(50, ticketBig.multiplier));
    assert.equal(byPick['hcp_away(-1.5)'].status, 'lost', 'Mandatory lost, so its -1.5 handicap loses');
    assert.equal(byPick.away.status, 'lost');
    // In play: Frankfurt to win the series twice, Mandatory to win map 2. All three won, each at its own price.
    for (const ticket of inPlayTickets) {
      const settled = byId.get(ticket.id);
      assert.equal(settled.status, 'won', ticket.pickKey);
      assert.equal(settled.payout, payout(ticket.amount, ticket.multiplier), ticket.pickKey);
    }
    const paid = tickets.filter(item => item.status === 'won').reduce((total, item) => total + item.payout, 0);
    assert.equal((await player()).ember, emberBeforeSettle + paid);
    assert.equal((await player()).sportsTickets?.filter(item => item.matchId === String(m1._id)).length ?? 0, 0, 'tickets are cleared');
  });

  await step('syncing again does not pay twice', async () => {
    const before = (await player()).ember;
    await sync();
    await sync();
    assert.equal((await player()).ember, before);
  });

  await step('a match that never produces a result is refunded after two weeks', async () => {
    const m2 = await row('9002');
    const before = (await player()).ember;
    await SportsMatch.updateOne({ _id: m2._id }, { $set: { kickoff: new Date(Date.now() - 15 * 24 * HOUR) } });
    publish();
    await sync();
    const voided = await row('9002');
    assert.equal(voided.status, 'closed');
    assert.equal(voided.voided, true);
    const refunded = await SportsBet.find({ matchId: m2._id });
    assert.equal(refunded.length, 2);
    assert.ok(refunded.every(item => item.status === 'cancelled'));
    assert.equal((await player()).ember, before + 20, 'both 10-Ember tickets come back');
  });

  await step('the kill switch stops betting and the feed', async () => {
    const fresh = eventAt('1565744', 5 * HOUR, { id: '9004' });
    publish(fresh);
    await sync();
    const m4 = await row('9004');
    assert.ok(m4);
    env.sports.valorantEnabled = false;
    await assert.rejects(bet(m4, 'home', 10, oddOf(m4, 'home')), code('SPORTS_DISABLED'));
    feed.requests.length = 0;
    await sync();
    assert.equal(feed.requests.length, 0);
    env.sports.valorantEnabled = true;
  });

  await step('a Polymarket outage is logged and leaves stored matches alone', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    warnings.length = 0;
    assert.equal(await sync(), 0);
    assert.ok(warnings.some(item => /unavailable/.test(String(item[0]))));
    globalThis.fetch = realFetch;
    assert.ok(await row('9004'));
    // The room learns whether the feed is alive: fresh after a good read, stale once the last success is older than the odds TTL.
    await sync();
    const fresh = await service.view(user, new Date(), 'valorant');
    assert.equal(fresh.feed.stale, false);
    assert.ok(fresh.feed.updatedAt);
    assert.equal((await service.view(user, new Date(), 'all')).feed, undefined, 'football has no Valorant feed');
    await SportsFeedCheckpoint.updateOne({ _id: 'valorant:feed' }, { $set: { lastSuccessAt: new Date(Date.now() - 16 * 60_000), lastAttemptAt: new Date() } });
    assert.equal((await service.view(user, new Date(), 'valorant')).feed.stale, false, 'sixteen minutes is within the idle cadence');
    await SportsFeedCheckpoint.updateOne({ _id: 'valorant:feed' }, { $set: { lastSuccessAt: new Date(Date.now() - 41 * 60_000) } });
    assert.equal((await service.view(user, new Date(), 'valorant')).feed.stale, true);
  });

  await step('an operator can refund a stuck match by hand', async () => {
    const m4 = await row('9004');
    const before = (await player()).ember;
    const ticket = (await bet(m4, 'away', 30, oddOf(m4, 'away'))).bet;
    // Ended two days ago with a 2-1 score Polymarket never resolved: the ops view flags it for review.
    const stuck = eventAt('1565744', -49 * HOUR, { id: '9004', fields: { ended: true, score: '000-000|2-1|Bo3' } });
    publish(stuck);
    await sync();
    const status = await esportFeedStatus(new Date());
    const entry = status.held.find(item => item.providerEventId === '9004');
    assert.deepEqual([entry.holdReason, entry.needsReview, entry.openTickets, entry.stakedEmber], ['awaiting_settlement', true, 1, 30]);
    const result = await closeEsportMatch(String(m4._id), { voided: true });
    assert.deepEqual(result.tickets, { won: 0, lost: 0, cancelled: 1, paidEmber: 30 });
    assert.equal((await SportsBet.findById(ticket.id)).status, 'cancelled');
    assert.equal((await player()).ember, before, 'stake back');
    assert.equal((await row('9004')).voided, true);
    await assert.rejects(closeEsportMatch(String(m4._id), { voided: true }), /đã đóng/);
    assert.equal((await esportFeedStatus(new Date())).held.some(item => item.providerEventId === '9004'), false);
  });

  await step('an operator can settle a stuck match with a verified score', async () => {
    publish(eventAt('1565744', 6 * HOUR, { id: '9005' }));
    await sync();
    const m5 = await row('9005');
    const before = (await player()).ember;
    const winner = (await bet(m5, 'home', 50, oddOf(m5, 'home'))).bet;
    const loser = (await bet(m5, 'small(2.5)', 20, oddOf(m5, 'small(2.5)'))).bet;
    publish(eventAt('1565744', -3 * HOUR, { id: '9005', fields: { ended: true, score: '000-000|2-1|Bo3' } }));
    await sync();
    assert.equal((await row('9005')).esport.holdReason, 'awaiting_settlement');
    const result = await closeEsportMatch(String(m5._id), { voided: false, scoreHome: 2, scoreAway: 1 });
    assert.deepEqual([...result.winnerKeys].sort(), ['big(2.5)', 'hcp_home(1.5)', 'home'].sort());
    const payout = Math.floor((50 * Math.round(winner.multiplier * 100) + 50) / 100);
    assert.deepEqual(result.tickets, { won: 1, lost: 1, cancelled: 0, paidEmber: payout });
    assert.equal((await SportsBet.findById(loser.id)).status, 'lost');
    assert.equal((await player()).ember, before - 70 + payout);
    const done = await row('9005');
    assert.deepEqual([done.status, done.voided, done.scoreHome, done.scoreAway, done.esport.holdReason], ['closed', false, 2, 1, '']);
    // The feed can no longer change a hand-closed result.
    publish(eventAt('1565744', -3 * HOUR, { id: '9005', fields: { ended: true, score: '000-000|0-2|Bo3' } }));
    await sync();
    assert.deepEqual([(await row('9005')).scoreHome, (await row('9005')).scoreAway], [2, 1]);
  });

  await step('the ticket list keeps a week: waiting tickets of any age, finished ones for seven days after placing or settling', async () => {
    const DAY = 24 * HOUR;
    const m5 = await row('9005');
    const ticket = (fields) => ({
      operationId: randomUUID(), fingerprint: 'history', expectedRevision: 0, userId: user, pickKey: 'home', amount: 5, multiplier: 2,
      inPlay: false, payout: 0, decision: null, matchId: m5._id, ...fields,
    });
    const before = (await service.view(user, new Date(), 'valorant')).bets.length;
    const { insertedIds } = await SportsBet.collection.insertMany([
      ticket({ status: 'lost', createdAt: new Date(Date.now() - 9 * DAY), settledAt: new Date(Date.now() - 8 * DAY) }),
      ticket({ status: 'won', payout: 10, createdAt: new Date(Date.now() - 10 * DAY), settledAt: new Date(Date.now() - 6 * DAY) }),
      ticket({ status: 'cancelled', payout: 5, createdAt: new Date(Date.now() - 2 * DAY), settledAt: new Date(Date.now() - 2 * DAY) }),
    ]);
    const ids = Object.values(insertedIds).map(String);
    const shown = new Set((await service.view(user, new Date(), 'valorant')).bets.map(item => item.id));
    assert.equal(shown.has(ids[0]), false, 'settled eight days ago: out of the list');
    assert.equal(shown.has(ids[1]), true, 'placed ten days ago, settled six days ago: still listed');
    assert.equal(shown.has(ids[2]), true, 'two days old: listed');
    assert.equal(shown.size, before + 2);
    // A ticket still waiting stays whatever its age (its match row is gone, so it shows in the football list).
    const waiting = await SportsBet.collection.insertOne({ ...ticket({ status: 'open', createdAt: new Date(Date.now() - 30 * DAY), settledAt: null }), matchId: new mongoose.Types.ObjectId() });
    const football = await service.view(user, new Date(), 'all');
    assert.deepEqual(football.bets.map(item => item.id), [String(waiting.insertedId)]);
    assert.equal(football.historyDays, 7);
    await SportsBet.deleteMany({ _id: { $in: [...Object.values(insertedIds), waiting.insertedId] } });
  });

  console.log(`PASS ${results.length} Valorant betting scenarios on MongoDB`);
}

main().then(() => mongoose.disconnect(), async error => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
