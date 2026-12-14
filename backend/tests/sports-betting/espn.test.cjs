'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { test } = require('node:test');

function load(globals = {}) {
  const filename = path.resolve(__dirname, '../../src/services/sportsBetting/espn.ts');
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(source, {
    module: mod,
    exports: mod.exports,
    require(name) {
      if (name === '../../config/env.js') return { env: { sports: { espnTimeoutMs: 1000 } } };
      throw new Error(`Unexpected import ${name}`);
    },
    URL,
    AbortSignal,
    setTimeout,
    clearTimeout,
    console,
    ...globals,
  }, { filename });
  return mod.exports;
}

function fixture(competition = {}, event = {}) {
  return {
    id: '401',
    ...event,
    competitions: [{
      id: '401',
      date: '2026-12-12T17:30:00Z',
      competitors: [
        { homeAway: 'home', score: '2', team: { displayName: 'Manchester City' } },
        { homeAway: 'away', score: '0', team: { displayName: 'Chelsea' } },
      ],
      ...competition,
    }],
  };
}

test('ESPN date ranges split into single-day dates', () => {
  const espn = load();
  assert.deepEqual(Array.from(espn.splitDateToken('20261211-20261213')), ['20261211', '20261212', '20261213']);
  assert.deepEqual(Array.from(espn.splitDateToken('20261211')), ['20261211']);
  const utcRange = espn.eplDateRange(0, 1, new Date('2027-01-01T06:30:00+07:00'));
  assert.deepEqual(Array.from(espn.splitDateToken(utcRange)), ['20261231', '20270101']);
});

test('scoreboard fetch deduplicates events and never sends a hyphenated dates query', async () => {
  const requests = [];
  const duplicateEvent = fixture();
  const competitionOnly = fixture({ id: '402' }, { id: undefined });
  const uniqueEvent = fixture({ id: '403' }, { id: '403' });
  const byDate = {
    '20261211': [duplicateEvent, competitionOnly],
    '20261212': [{ ...duplicateEvent }, fixture({ id: '402' }, { id: '402' })],
    '20261213': [uniqueEvent],
  };
  const espn = load({ fetch: async (url) => {
    requests.push(String(url));
    const date = new URL(url).searchParams.get('dates');
    return { ok: true, async json() { return { events: byDate[date] }; } };
  } });
  const events = await espn.fetchScoreboardEvents('https://example.test/scoreboard', '20261211-20261213');
  assert.deepEqual(Array.from(events), [duplicateEvent, competitionOnly, uniqueEvent]);
  assert.equal(espn.buildEplMatch(competitionOnly).espnEventId, '402');
  assert.deepEqual(requests.map(url => new URL(url).searchParams.get('dates')), ['20261211', '20261212', '20261213']);
  assert(requests.every(url => !url.includes('dates=20261211-')));
});

test('scoreboard fetch does not retry non-retryable HTTP statuses', async () => {
  let calls = 0;
  const espn = load({ fetch: async () => {
    calls += 1;
    return { ok: false, status: 400, async json() { return {}; } };
  } });
  await assert.rejects(
    () => espn.fetchScoreboardEvents('https://example.test/scoreboard', '20261211'),
    /HTTP 400/,
  );
  assert.equal(calls, 1);
});

test('current ESPN odds shape maps to 1X2, totals and handicap picks', () => {
  const espn = load();
  const match = espn.buildEplMatch(fixture({
    status: { type: { state: 'pre' } },
    odds: [{
      moneyline: { home: { close: { odds: '-170' } }, draw: { close: { odds: '+360' } }, away: { close: { odds: '+400' } } },
      total: { over: { close: { line: 'o2.5', odds: '-110' } }, under: { close: { line: 'u2.5', odds: '-110' } } },
      pointSpread: { home: { close: { line: '-1.5', odds: '+135' } }, away: { close: { line: '+1.5', odds: '-155' } } },
    }],
  }));
  assert.deepEqual(Array.from(match.odds, item => item.key), ['home', 'draw', 'away', 'big(2.5)', 'small(2.5)', 'hcp_home(-1.5)', 'hcp_away(1.5)']);
  assert.equal(match.odds.find(item => item.key === 'home').multiplier, 1.59);
});

test('La Liga events use the shared soccer parser and preserve Spanish fixture data', () => {
  const espn = load();
  const match = espn.buildLaLigaMatch(fixture({
    date: '2026-12-14T20:00:00Z',
    competitors: [
      { homeAway: 'home', score: '1', team: { displayName: 'Espanyol' } },
      { homeAway: 'away', score: '2', team: { displayName: 'Celta Vigo' } },
    ],
    status: { type: { state: 'post', completed: true } },
  }, { id: 'laliga-401' }));
  assert.equal(match.espnEventId, 'laliga-401');
  assert.equal(match.homeTeam, 'Espanyol');
  assert.equal(match.awayTeam, 'Celta Vigo');
  assert.equal(match.state, 'post');
  assert.equal(match.scoreHome, 1);
  assert.equal(match.scoreAway, 2);
});

test('null and blank scores remain missing while a supplied zero still parses', () => {
  const espn = load();
  for (const score of [null, undefined, '', '  ']) {
    const event = fixture({ status: { type: { state: 'post', completed: true } } });
    event.competitions[0].competitors[0].score = score;
    const match = espn.buildEplMatch(event);
    assert.equal(match.scoreHome, null);
    assert.equal(match.scoreAway, 0);
  }
});

test('market prices without a numeric line do not create zero-line picks', () => {
  const espn = load();
  for (const line of [null, undefined, '  ', 'o']) {
    const match = espn.buildEplMatch(fixture({ odds: [{
      total: { over: { close: { line, odds: '-110' } }, under: { close: { odds: '-110' } } },
      pointSpread: { home: { close: { line, odds: '-110' } }, away: { close: { line: '0', odds: '-110' } } },
    }] }));
    assert.deepEqual(Array.from(match.odds, item => item.key), ['hcp_away(0)']);
  }
});

test('ESPN postponements and definitive cancellations override generic states', () => {
  const espn = load();
  for (const [type, expected] of [
    [{ name: 'STATUS_POSTPONED', state: 'pre', completed: false }, 'postponed'],
    [{ name: 'STATUS_CANCELED', state: 'post', completed: true }, 'void'],
    [{ name: 'STATUS_CANCELLED', state: 'post', completed: true }, 'void'],
    [{ description: 'Abandoned', state: 'in', completed: false }, 'void'],
  ]) {
    assert.equal(espn.buildEplMatch(fixture({ status: { type } })).state, expected);
  }
  const eventStatus = { type: { name: 'STATUS_ABANDONED', state: 'post' } };
  assert.equal(espn.buildEplMatch(fixture({}, { status: eventStatus })).state, 'void');
});

test('a supplied ESPN completion flag must be true to accept a final', () => {
  const espn = load();
  for (const [completed, expected] of [[false, 'pending'], [null, 'pending'], [true, 'post'], [undefined, 'post']]) {
    const match = espn.buildEplMatch(fixture({ status: { type: { state: 'post', completed } } }));
    assert.equal(match.state, expected);
  }
  const eventStatus = { type: { state: 'post', completed: false } };
  assert.equal(espn.buildEplMatch(fixture({}, { status: eventStatus })).state, 'pending');
});

test('settlement winner keys follow football-studio payout semantics', () => {
  const espn = load();
  const odds = [
    { key: 'home' }, { key: 'draw' }, { key: 'away' },
    { key: 'big(2.5)' }, { key: 'small(2.5)' },
    { key: 'hcp_home(-1.5)' }, { key: 'hcp_away(1.5)' },
  ];
  const winners = espn.resolveMarketWinnerKeys(3, 0, odds);
  assert(winners.includes('home'));
  assert(winners.includes('big(2.5)'));
  assert(winners.includes('hcp_home(-1.5)'));
  const tie = espn.resolveMarketWinnerKeys(1, 1, odds);
  assert(tie.includes('draw'));
  assert(tie.includes('small(2.5)'));
});

test('handicap settlement works with only the placed pick', () => {
  const espn = load();
  for (const [scoreHome, scoreAway, key, wins] of [
    [3, 0, 'hcp_home(-1.5)', true],
    [3, 0, 'hcp_away(+1.5)', false],
    [2, 1, 'hcp_away(1.5)', true],
    [2, 1, 'hcp_home(-1.5)', false],
    [2, 1, 'hcp_home(-1)', false],
  ]) {
    assert.equal(espn.resolveMarketWinnerKeys(scoreHome, scoreAway, [{ key }]).includes(key), wins, key);
  }
});
