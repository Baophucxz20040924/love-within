'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load } = require('./load.cjs');

const { buildEsportMatch, isBettable, isAllowedLeague, fetchGammaEvents, fetchGammaEvent, lineKey, DEFAULT_QUALITY } = load('polymarket');
const fixture = require('./fixtures/polymarket-valorant-2026-12-18.json');

// The fixture is a trimmed capture of real Polymarket events taken at 04:54 UTC on 18/12/2026.
const NOW = new Date('2026-12-18T05:00:00Z');
const event = id => structuredClone(fixture.find(item => item.id === id));
const parse = (id, now = NOW, quality = DEFAULT_QUALITY) => buildEsportMatch(event(id), now, quality);
const plain = value => JSON.parse(JSON.stringify(value));
const market = (match, type, line = undefined) => match.markets.find(item => item.type === type && (line === undefined || item.line === line));
const byKey = market => Object.fromEntries(market.odds.map(odd => [odd.key, odd]));

test('parses a full BO3 match: teams, kickoff, format, competition and state', () => {
  const match = parse('1565121');
  assert.equal(match.homeTeam, 'FUT Esports');
  assert.equal(match.awayTeam, 'Aurora Gaming');
  assert.equal(match.kickoff.toISOString(), '2026-12-18T10:00:00.000Z');
  assert.equal(match.bestOf, 3);
  assert.equal(match.league, 'Project Blender');
  assert.equal(match.state, 'pre');
  assert.equal(match.mapScoreHome, null);
  assert.ok(isBettable(match, NOW));
});

test('prices the three market types from the mid price with the default 4% margin', () => {
  const match = parse('1565121');
  // Hand calculation from the fixture: winner bid/ask 0.67/0.68 -> mid 0.675 -> 1.42 / 2.95.
  const winner = byKey(market(match, 'winner'));
  assert.deepEqual(Object.keys(winner), ['home', 'away']);
  assert.equal(winner.home.multiplier, 1.42);
  assert.equal(winner.away.multiplier, 2.95);
  assert.equal(winner.home.label, 'FUT Esports');
  // Total maps 2.5: bid/ask 0.45/0.47 -> mid 0.46 -> 2.08 / 1.77.
  const total = market(match, 'total_maps');
  assert.equal(total.line, 2.5);
  assert.deepEqual(plain(total.odds.map(odd => [odd.key, odd.multiplier])), [['big(2.5)', 2.08], ['small(2.5)', 1.77]]);
  // Map handicap -1.5 on FUT: bid/ask 0.39/0.41 -> mid 0.40 -> 2.40 / 1.60.
  const handicap = market(match, 'map_handicap');
  assert.deepEqual(plain(handicap.odds.map(odd => [odd.key, odd.multiplier])), [['hcp_home(-1.5)', 2.4], ['hcp_away(1.5)', 1.6]]);
});

test('every priced market leaves the house an edge', () => {
  for (const item of fixture) {
    const match = buildEsportMatch(structuredClone(item), NOW);
    for (const entry of match.markets) {
      // A player backs one outcome, so the expected return per Ember staked is probability x multiplier for that outcome.
      for (const odd of entry.odds) {
        const returned = odd.probability * odd.multiplier;
        assert.ok(returned <= 0.96 + 1e-9, `${match.homeTeam} vs ${match.awayTeam} ${entry.type} ${odd.key}: expected return ${returned.toFixed(3)}`);
        assert.ok(returned > 0.9, `${odd.key} loses far more than the 4% margin: ${returned.toFixed(3)}`);
      }
      assert.ok(Math.abs(entry.odds.reduce((total, odd) => total + odd.probability, 0) - 1) < 1e-9);
    }
  }
});

test('a handicap whose handicapped team is the away side keeps home and away straight', () => {
  // The question reads "Mandatory (-1.5)": that market lists Mandatory first, the reverse of the winner market.
  const raw = event('1565744');
  const raw15 = raw.markets.find(item => item.sportsMarketType === 'map_handicap');
  assert.match(JSON.parse(raw15.outcomes)[0], /Mandatory/);
  const match = parse('1565744');
  assert.equal(match.homeTeam, 'Eintracht Frankfurt');
  const handicap = market(match, 'map_handicap');
  const picks = byKey(handicap);
  assert.deepEqual(Object.keys(picks).sort(), ['hcp_away(-1.5)', 'hcp_home(1.5)']);
  assert.equal(picks['hcp_away(-1.5)'].label, 'Mandatory');
  assert.equal(picks['hcp_home(1.5)'].label, 'Eintracht Frankfurt');
  // Mandatory must win by two maps, so it is the longer price.
  assert.ok(picks['hcp_away(-1.5)'].multiplier > picks['hcp_home(1.5)'].multiplier);
});

test('winner keys follow the team name, not the outcome order', () => {
  const raw = event('1565121');
  const winner = raw.markets.find(item => item.sportsMarketType === 'moneyline');
  winner.outcomes = JSON.stringify(JSON.parse(winner.outcomes).reverse());
  winner.bestBid = '0.32';
  winner.bestAsk = '0.33';
  const picks = byKey(market(buildEsportMatch(raw, NOW), 'winner'));
  // Outcome 0 is now Aurora (the away side) and carries the 0.325 mid price.
  assert.equal(picks.away.label, 'Aurora Gaming');
  assert.equal(picks.away.multiplier, 2.95);
  assert.equal(picks.home.multiplier, 1.42);
});

test('markets with a wide spread are reported, not priced', () => {
  const match = parse('1577045');
  assert.ok(market(match, 'winner'), 'the busy winner market stays');
  assert.equal(market(match, 'total_maps'), undefined);
  assert.equal(market(match, 'map_handicap'), undefined);
  // Map 1 Winner is 0.68/0.78: a 0.10 spread is the widest Polymarket itself still shows as a midpoint.
  assert.ok(match.markets.some(item => item.type === 'map_winner' && item.map === 1));
  assert.deepEqual(plain(match.excluded.map(item => [item.type, item.reason])).sort(), [['map_handicap', 'wide_spread'], ['map_rounds', 'wide_spread'], ['map_rounds', 'wide_spread'], ['map_rounds', 'wide_spread'], ['map_winner', 'wide_spread'], ['total_maps', 'wide_spread']]);
});

test('a book between 0.10 and the wide limit is offered at its edges, never better than Polymarket itself', () => {
  const loose = { ...DEFAULT_QUALITY, wideSpread: 0.2 };
  // Sharper vs MeatZn totals 0.30/0.45: the midpoint (0.375) would give 2.56 / 1.53 with the margin; the edges give
  // Tài at 1 / 0.45 = 2.22 and Xỉu at 1 / 0.70 = 1.42, and the lower of the two is offered.
  const total = market(buildEsportMatch(event('1577045'), NOW, loose), 'total_maps');
  assert.deepEqual(plain(total.odds.map(odd => [odd.key, odd.multiplier])), [['big(2.5)', 2.22], ['small(2.5)', 1.42]]);
  for (const odd of total.odds) {
    const polymarketCost = odd.key.startsWith('big') ? 0.45 : 0.70;
    assert.ok(odd.multiplier <= 1 / polymarketCost + 1e-9, `${odd.key} pays no more than buying it on Polymarket`);
  }
  // Wider than the limit stays out (handicap 0.30/0.72), and without the option nothing changes.
  assert.equal(market(buildEsportMatch(event('1577045'), NOW, loose), 'map_handicap'), undefined);
  assert.equal(market(parse('1577045'), 'total_maps'), undefined);
  // A tight book keeps the midpoint price.
  assert.equal(byKey(market(buildEsportMatch(event('1565121'), NOW, loose), 'winner')).home.multiplier, 1.42);
});

test('total rounds of each map: priced from its own book, keyed by map and line, resolved like any other market', () => {
  const match = parse('1565744');
  const rounds = match.markets.filter(item => item.type === 'map_rounds');
  assert.deepEqual(plain(rounds.map(item => [item.map, item.line])).sort(), [[1, 21.5], [2, 21.5], [3, 21.5]]);
  assert.deepEqual(plain(rounds.find(item => item.map === 2).odds.map(odd => odd.key)), ['map2_big(21.5)', 'map2_small(21.5)']);
  assert.deepEqual(plain(match.roundMarkets), [1, 2, 3]);
  // The ended Leones vs Elevate event in the main capture resolved several lines of map 1 and map 2.
  const closed = parse('1574425');
  assert.equal(closed.markets.filter(item => item.type === 'map_rounds').length, 0, 'closed markets are never priced');
  const map1 = plain(closed.settled.filter(item => item.type === 'map_rounds' && item.map === 1).map(item => item.winnerKey)).sort();
  assert.ok(map1.length >= 3 && map1.includes('map1_big(20.5)'), `map 1 lines ${map1}`);
});

test('map winner markets: keyed by map number and team name, recorded even when not priced', () => {
  const match = parse('1565121');
  const maps = match.markets.filter(item => item.type === 'map_winner');
  assert.deepEqual(plain(maps.map(item => item.map)), [1, 2]);
  // Map 1 Winner 0.62/0.64 -> mid 0.63 -> 1.52 / 2.59 with the 4% margin.
  assert.deepEqual(plain(maps[0].odds.map(odd => [odd.key, odd.multiplier])), [['map1_home', 1.52], ['map1_away', 2.59]]);
  assert.deepEqual(plain(match.mapMarkets), [1, 2]);
  assert.deepEqual(plain(parse('1569411').mapMarkets), [1, 2], 'listed even when every book is too wide to price');
});

test('total maps and map handicap are derived from the series winner only when Polymarket has no usable book', () => {
  const modelled = { ...DEFAULT_QUALITY, model: { ...DEFAULT_QUALITY.price, margin: 0.06 } };
  // Revenant-like case: only the winner market has a book.
  const sharper = buildEsportMatch(event('1577045'), NOW, modelled);
  const total = market(sharper, 'total_maps');
  const handicap = market(sharper, 'map_handicap');
  assert.ok(total?.derived && handicap?.derived);
  assert.deepEqual(plain(total.odds.map(odd => odd.key)), ['big(2.5)', 'small(2.5)']);
  assert.deepEqual(plain(handicap.odds.map(odd => odd.key)), ['hcp_home(-1.5)', 'hcp_away(1.5)'], 'the favourite carries the -1.5');
  for (const entry of [total, handicap]) {
    for (const odd of entry.odds) assert.ok(odd.probability * odd.multiplier <= 0.94 + 1e-9, `${odd.key} keeps the 6% model margin`);
  }
  // FUT vs Aurora has real books for both: nothing is derived.
  const fut = buildEsportMatch(event('1565121'), NOW, modelled);
  assert.equal(fut.markets.filter(item => item.derived).length, 0);
  // Never during the match, and never without the model option.
  const live = event('1577045');
  live.live = true;
  assert.equal(buildEsportMatch(live, NOW, modelled).markets.filter(item => item.derived).length, 0);
  assert.equal(parse('1577045').markets.filter(item => item.derived).length, 0);
  // A BO5 gets the 3.5 and 4.5 lines.
  const yfp = event('1580278');
  const winner = yfp.markets.find(item => item.sportsMarketType === 'moneyline');
  Object.assign(winner, { bestBid: '0.70', bestAsk: '0.74' });
  const bo5 = buildEsportMatch(yfp, NOW, modelled);
  assert.deepEqual(plain(bo5.markets.filter(item => item.type === 'total_maps').map(item => item.line)), [3.5, 4.5]);
});

test('the independent-maps model reproduces the totals Polymarket priced itself', () => {
  const { mapProbabilityFor, overProbability, seriesWinProbability, finalScores } = load('seriesModel');
  // Series winner mid -> model P(over 2.5), against Polymarket's own totals mid on 18/12/2026.
  const observed = [[0.675, 0.465], [0.465, 0.485], [0.325, 0.465], [0.53, 0.485], [0.505, 0.475]];
  for (const [series, total] of observed) {
    const q = mapProbabilityFor(series, 3);
    assert.ok(Math.abs(seriesWinProbability(q, 3) - series) < 1e-9);
    assert.ok(Math.abs(overProbability(q, 3, 2.5) - total) < 0.03, `series ${series}: model ${overProbability(q, 3, 2.5).toFixed(3)} vs Polymarket ${total}`);
  }
  const scores = finalScores(0.5, 5);
  assert.equal([...scores.values()].reduce((sum, p) => sum + p, 0).toFixed(12), '1.000000000000');
  assert.deepEqual([...scores.keys()].sort(), ['0-3', '1-3', '2-3', '3-0', '3-1', '3-2']);
});

test('reads the live event: series score, the map in play as a priced map winner market', () => {
  const live = require('./fixtures/polymarket-valorant-live-2026-12-18.json');
  const match = buildEsportMatch(structuredClone(live), new Date('2026-12-18T09:50:00Z'));
  assert.equal(match.state, 'live');
  assert.deepEqual([match.mapScoreHome, match.mapScoreAway], [0, 1]);
  const mapTwo = match.markets.find(item => item.type === 'map_winner' && item.map === 2);
  assert.ok(mapTwo, 'map 2 is being played and priced');
  assert.equal(match.markets.some(item => item.type === 'map_winner' && item.map === 1), false, 'map 1 is decided (0.0005/0.9995), so not offered');
});

test('vlr.gg: map states from the round score, team matching across spellings', () => {
  const { readMaps, mapFinished, sameTeam, findVlrMatch, teamKey } = load('vlr');
  const details = require('./fixtures/vlr-details-801735-2026-12-18.json').data.segments[0];
  assert.deepEqual(plain(readMaps(details.maps, true)), [
    { name: 'Summit', team1: 14, team2: 16, state: 'done' },
    { name: 'Bind', team1: 5, team2: 3, state: 'live' },
    { name: 'Haven', team1: 0, team2: 0, state: 'upcoming' },
  ]);
  assert.equal(mapFinished(13, 11), true);
  assert.equal(mapFinished(13, 12), false, 'overtime is won by two');
  assert.equal(mapFinished(16, 14), true);
  assert.equal(sameTeam('Sharper Esport', 'Sharper Esports'), true);
  assert.equal(sameTeam('Gen.G Esports', 'Gen.G'), true);
  assert.equal(sameTeam('Kryon Esports', 'Kryon'), true);
  assert.equal(sameTeam('Team Liquid', 'Team Heretics'), false);
  assert.equal(teamKey('QT DIG∞'), 'qtdig');
  const live = require('./fixtures/vlr-live-2026-12-18.json').data.segments.map(item => ({ id: item.match_id, team1: item.team1, team2: item.team2 }));
  assert.deepEqual(plain(findVlrMatch('Sharper Esport', 'MeatZn', live)), { id: '801735', swapped: false });
  assert.deepEqual(plain(findVlrMatch('MeatZn', 'Sharper Esport', live)), { id: '801735', swapped: true });
  assert.equal(findVlrMatch('Fnatic', 'MeatZn', live), null);
});

test('a match with no usable market is parsed but not bettable', () => {
  const match = parse('1569411');
  assert.equal(match.markets.length, 0);
  assert.ok(match.excluded.length > 0);
  assert.equal(isBettable(match, NOW), false);
});

test('reads best-of and the series score for an ended BO3', () => {
  const match = parse('1574425');
  assert.equal(match.state, 'ended');
  assert.equal(match.bestOf, 3);
  assert.deepEqual([match.mapScoreHome, match.mapScoreAway], [2, 0]);
  assert.equal(isBettable(match, NOW), false);
});

// Settled markets: the same match captured again after Polymarket resolved it (Leones beat Elevate 2-0).
const closedFixture = require('./fixtures/polymarket-valorant-closed-2026-12-18.json');
const settledKeys = match => plain(match.settled.map(item => [item.type, item.winnerKey]).sort());

test('resolved markets are read as settled winners, keyed by team name like the priced odds', () => {
  const match = buildEsportMatch(structuredClone(closedFixture), NOW);
  assert.equal(match.state, 'ended');
  assert.deepEqual([match.mapScoreHome, match.mapScoreAway], [2, 0]);
  assert.equal(match.markets.length, 0, 'closed markets are never priced');
  // Two map handicap markets exist, one listing Elevate first and one Leones first; both resolve to the Leones side.
  assert.deepEqual(settledKeys(match), [['map_handicap', 'hcp_home(-1.5)'], ['map_handicap', 'hcp_home(1.5)'], ['map_winner', 'map1_home'], ['map_winner', 'map2_home'], ['total_maps', 'small(2.5)'], ['winner', 'home']]);
  assert.equal(match.settled.filter(item => item.type === 'winner').length, 1, 'map winners are not series winners');
});

test('a closed market without a 1/0 price is not a result', () => {
  const unresolved = structuredClone(closedFixture);
  const winner = unresolved.markets.find(item => item.sportsMarketType === 'moneyline');
  winner.outcomePrices = '["0.49", "0.51"]';
  assert.equal(buildEsportMatch(unresolved, NOW).settled.some(item => item.type === 'winner'), false);
  const stillOpen = structuredClone(closedFixture);
  stillOpen.markets.find(item => item.sportsMarketType === 'moneyline').closed = false;
  assert.equal(buildEsportMatch(stillOpen, NOW).settled.some(item => item.type === 'winner'), false);
  const voided = structuredClone(closedFixture);
  voided.markets.find(item => item.sportsMarketType === 'moneyline').outcomePrices = '["0.5", "0.5"]';
  assert.equal(buildEsportMatch(voided, NOW).settled.some(item => item.type === 'winner'), false);
});

test('a settled winner follows the outcome that paid, whatever its position', () => {
  const flipped = structuredClone(closedFixture);
  const winner = flipped.markets.find(item => item.sportsMarketType === 'moneyline');
  winner.outcomes = '["Elevate", "Leones"]';
  winner.outcomePrices = '["0", "1"]';
  const match = buildEsportMatch(flipped, NOW);
  assert.equal(match.settled.find(item => item.type === 'winner').winnerKey, 'home');
  const upset = structuredClone(closedFixture);
  upset.markets.find(item => item.sportsMarketType === 'moneyline').outcomePrices = '["0", "1"]';
  assert.equal(buildEsportMatch(upset, NOW).settled.find(item => item.type === 'winner').winnerKey, 'away');
});

test('reads a BO5', () => {
  assert.equal(parse('1580278').bestOf, 5);
});

test('an event past its start that never went live or ended is "started" and locked', () => {
  const match = parse('1316717');
  assert.equal(match.state, 'started');
  assert.equal(isBettable(match, NOW), false);
});

test('betting locks five minutes before kickoff', () => {
  const kickoff = Date.parse('2026-12-18T10:00:00Z');
  assert.equal(isBettable(parse('1565121', new Date(kickoff - 6 * 60_000)), new Date(kickoff - 6 * 60_000)), true);
  assert.equal(isBettable(parse('1565121', new Date(kickoff - 4 * 60_000)), new Date(kickoff - 4 * 60_000)), false);
  assert.equal(isBettable(parse('1565121', new Date(kickoff + 60_000)), new Date(kickoff + 60_000)), false);
});

test('a live flag overrides the clock', () => {
  const raw = event('1565121');
  raw.live = true;
  raw.score = '000-000|1-0|Bo3';
  const match = buildEsportMatch(raw, NOW);
  assert.equal(match.state, 'live');
  assert.deepEqual([match.mapScoreHome, match.mapScoreAway], [1, 0]);
  assert.equal(isBettable(match, NOW), false);
});

test('quality checks name the reason a market was dropped', () => {
  const closed = event('1565121');
  closed.markets.find(item => item.sportsMarketType === 'moneyline').acceptingOrders = false;
  const stranger = event('1565121');
  const winner = stranger.markets.find(item => item.sportsMarketType === 'moneyline');
  winner.outcomes = JSON.stringify(['FUT Esports', 'Somebody Else']);
  const noBook = event('1565121');
  delete noBook.markets.find(item => item.sportsMarketType === 'moneyline').bestBid;
  const reasons = raw => plain(buildEsportMatch(raw, NOW).excluded.filter(item => item.type === 'winner').map(item => item.reason));
  assert.deepEqual(reasons(closed), ['not_accepting']);
  assert.deepEqual(reasons(stranger), ['unknown_team']);
  assert.deepEqual(reasons(noBook), ['no_book']);
  const strict = buildEsportMatch(event('1565121'), NOW, { ...DEFAULT_QUALITY, maxSpread: 0 });
  assert.equal(strict.markets.length, 0);
  assert.ok(strict.excluded.length > 0 && strict.excluded.every(item => item.reason === 'wide_spread'));
});

test('reads the competition, series and round from the event metadata', () => {
  const blender = parse('1565121');
  assert.deepEqual([blender.league, blender.series, blender.stage], ['Project Blender', 'Phase 3', 'Playoffs']);
  const vct = parse('1574425');
  assert.deepEqual([vct.league, vct.series, vct.stage], ['VCT', 'Americas Kickoff: Last Chance Qualifier', 'Group Stage']);
  const noMetadata = event('1565121');
  delete noMetadata.eventMetadata;
  const bare = buildEsportMatch(noMetadata, NOW);
  assert.deepEqual([bare.league, bare.series, bare.stage], ['', '', '']);
});

test('team badges: https logos only, file names with spaces are encoded, and a short tag', () => {
  const match = parse('1565121');
  assert.ok(match.homeLogo.startsWith('https://'));
  assert.ok(match.awayLogo.startsWith('https://'));
  assert.equal(match.homeTag, 'FUT1');
  assert.equal(match.awayTag, 'AURO');
  const spaced = event('1565121');
  spaced.teams[0].logo = 'https://cdn.example/team_logos/valorant_yfp gaming_129204.png';
  assert.equal(buildEsportMatch(spaced, NOW).homeLogo, 'https://cdn.example/team_logos/valorant_yfp%20gaming_129204.png');
  const hostile = event('1565121');
  hostile.teams[0].logo = 'javascript:alert(1)';
  hostile.teams[1].logo = 'http://insecure.example/logo.png';
  const safe = buildEsportMatch(hostile, NOW);
  assert.equal(safe.homeLogo, '');
  assert.equal(safe.awayLogo, '');
});

test('the competition allow-list is case-insensitive, supports * and rejects matches with no competition', () => {
  const vct = parse('1577045');
  const spike = parse('1569411');
  assert.equal(isAllowedLeague(vct, ['VCT', 'VCL']), true);
  assert.equal(isAllowedLeague(vct, ['vct']), true);
  assert.equal(isAllowedLeague(spike, ['VCT', 'VCL']), false);
  assert.equal(isAllowedLeague(spike, ['*']), true);
  assert.equal(isAllowedLeague({ league: '' }, ['VCT']), false);
});

test('events that cannot be used return null', () => {
  const noTeams = event('1565121');
  delete noTeams.teams;
  const noStart = event('1565121');
  delete noStart.startTime;
  const sameTeam = event('1565121');
  sameTeam.teams[1].name = sameTeam.teams[0].name;
  for (const raw of [noTeams, noStart, sameTeam, {}, null]) assert.equal(buildEsportMatch(raw, NOW), null);
});

test('line keys match the football formatting', () => {
  assert.equal(lineKey(-1.5), '-1.5');
  assert.equal(lineKey(2.5), '2.5');
  assert.equal(lineKey(3), '3');
  assert.equal(lineKey(0.25), '0.25');
});

test('fetchGammaEvents pages until a short page and sends the series filter', async () => {
  const urls = [];
  const pages = [Array.from({ length: 50 }, (_, i) => ({ id: String(i) })), [{ id: 'last' }, { id: 'last2' }, { id: 'last3' }]];
  const fetchImpl = async url => { urls.push(url); return { ok: true, status: 200, json: async () => pages[urls.length - 1] }; };
  const events = await fetchGammaEvents({ baseUrl: 'https://gamma.example', seriesId: 10369, timeoutMs: 1000, fetchImpl });
  assert.equal(events.length, 53);
  assert.equal(urls.length, 2);
  assert.match(urls[0], /^https:\/\/gamma\.example\/events\?series_id=10369&closed=false&limit=50&offset=0&order=startTime&ascending=true$/);
  assert.match(urls[1], /offset=50/);
});

test('fetchGammaEvent reads one event by numeric id and rejects anything else', async () => {
  const urls = [];
  const fetchImpl = async url => { urls.push(url); return { ok: true, status: 200, json: async () => ({ id: '42' }) }; };
  const config = { baseUrl: 'https://gamma.example', seriesId: 1, timeoutMs: 1000, fetchImpl };
  assert.deepEqual(plain(await fetchGammaEvent(config, '42')), { id: '42' });
  assert.deepEqual(urls, ['https://gamma.example/events/42']);
  await assert.rejects(fetchGammaEvent(config, '42/../markets'), /numeric/);
  const list = async () => ({ ok: true, status: 200, json: async () => [] });
  assert.equal(await fetchGammaEvent({ ...config, fetchImpl: list }, '42'), null);
});

test('fetchGammaEvents stops after the page cap and rejects bad responses', async () => {
  let calls = 0;
  const endless = async () => { calls++; return { ok: true, status: 200, json: async () => Array.from({ length: 50 }, () => ({})) }; };
  assert.equal((await fetchGammaEvents({ baseUrl: 'x', seriesId: 1, timeoutMs: 1000, fetchImpl: endless })).length, 250);
  assert.equal(calls, 5);
  const failing = async () => ({ ok: false, status: 503, json: async () => ({}) });
  await assert.rejects(fetchGammaEvents({ baseUrl: 'x', seriesId: 1, timeoutMs: 1000, fetchImpl: failing }), /HTTP 503/);
  const notAList = async () => ({ ok: true, status: 200, json: async () => ({ error: 'gzip_required' }) });
  await assert.rejects(fetchGammaEvents({ baseUrl: 'x', seriesId: 1, timeoutMs: 1000, fetchImpl: notAList }), /not a list/);
});
