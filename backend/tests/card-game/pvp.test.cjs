'use strict';
// Friends PvP service with in-memory repositories: perspective text and redaction, the opponent's replayable log,
// turn ownership, CAS and idempotency, concede and timeout outcomes for both seats.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { Types } = require('mongoose');
const { loader } = require('./harness.cjs');

const plain = (v) => JSON.parse(JSON.stringify(v));
const A = '000000000000000000000a01';
const B = '000000000000000000000b02';
const NAMES = { [A]: 'An', [B]: 'Bình' };
const code = (c) => (e) => { assert.equal(e.code, c, e.message); return true; };

function fixture({ blocked = false } = {}) {
  const base = loader();
  const { RULE_VERSION, RULES } = base('config/cardGame/rules.ts');
  const { STARTER_DECK_CARDS } = base('config/cardGame/decks.ts');
  const { DEFAULT_FORMATION } = base('services/cardGame/engine/formation.ts');
  const rows = new Map();
  let balance = { version: 0, overrides: {} };
  let clock = Date.parse('2026-12-01T10:00:00.000Z');
  const now = () => new Date(clock);
  const pairKeyOf = (a, b) => [String(a), String(b)].sort().join(':');
  const repo = {
    async expire(participants, at, balanceVersion) {
      for (const row of rows.values()) {
        if (!row.participants.some(id => participants.includes(id))) continue;
        const oldBalance = (row.balanceVersion ?? 0) < balanceVersion;
        if (!oldBalance && row.expiresAt > at) continue;
        if (row.status === 'pending') { row.status = 'closed'; row.offeredDeck = null; row.revision += 1; }
        else if (row.status === 'active' && oldBalance) {
          row.status = 'closed'; row.revision += 1;
          Object.assign(row.state, { status: 'expired', winner: null, endReason: 'balanceChanged', endedAt: at.toISOString() });
        } else if (row.status === 'active') {
          // Mirrors the repository's update pipeline: the side holding the turn forfeits.
          const holder = row.state.whoseTurn;
          row.status = 'closed'; row.revision += 1;
          Object.assign(row.state, { winner: holder === 'player' ? 'ai' : 'player', status: holder === 'player' ? 'lost' : 'won', endReason: 'timeout', endedAt: at.toISOString() });
          row.events = [...row.events, { revision: row.revision, list: [{ t: 'end', text: `{S:${holder}} không đi trong 30 phút nên bị xử thua.` }] }];
        }
      }
    },
    async get(id, actor) { const row = rows.get(id); return row && row.participants.includes(actor) && row.ruleVersion === RULE_VERSION ? structuredClone(row) : null; },
    async byCreation(key) { const row = [...rows.values()].find(r => r.creationKey === key); return row ? structuredClone(row) : null; },
    async list(actor) { return [...rows.values()].filter(r => r.participants.includes(actor) && ['pending', 'active'].includes(r.status)).map(r => structuredClone(r)); },
    async busy(ids) { return [...new Set([...rows.values()].filter(r => r.status === 'active' && r.expiresAt > now()).flatMap(r => r.participants).filter(id => ids.includes(id)))]; },
    async create(row) { rows.set(row._id, structuredClone(row)); },
    async cas(row, next) {
      const stored = rows.get(row._id);
      if (!stored || stored.revision !== row.revision || stored.status !== row.status || !(stored.expiresAt > now())) return false;
      rows.set(row._id, structuredClone(next)); return true;
    },
  };
  const deck = (name) => ({ deckName: name, cards: STARTER_DECK_CARDS.map(cardId => ({ cardId, level: 0 })), formation: structuredClone(DEFAULT_FORMATION) });
  const FakeDate = class extends Date { constructor(...a) { super(...(a.length ? a : [clock])); } static now() { return clock; } };
  const load = loader({
    'repositories/cardGamePvp.repository.ts': { cardGamePvpRepository: repo, DUEL_LOG_KEEP: 30 },
    'repositories/friendship.repository.ts': {
      pairKeyOf,
      friendshipRepository: { acceptedUnblockedPairKeys: async pairs => new Set(blocked ? [] : pairs.map(([x, y]) => pairKeyOf(x, y))), friendIds: async me => [A, B].filter(id => id !== String(me)).map(id => new Types.ObjectId(id)) },
    },
    'repositories/user.repository.ts': { userRepository: {
      isFriendsMember: async () => true,
      findDisplayNames: async ids => new Map(ids.map(id => [String(id), NAMES[String(id)]])),
      findMembersByName: async ids => ids.map(id => ({ _id: id, displayName: NAMES[String(id)] })),
    } },
    'models/CardGamePlayer.ts': { CardGamePlayer: { exists: async () => true, distinct: async (_field, query) => query._id.$in } },
    'services/cardGame.service.ts': { cardGameService: { pvpDeckSnapshot: async user => deck(String(user) === A ? 'Bộ của An' : 'Bộ của Bình') } },
    'services/emberDuelBalance.service.ts': { getBalanceSnapshot: async () => structuredClone(balance) },
    'services/realtimeAudience.service.ts': { realtimeAudience: { own: async () => {} } },
  }, { Date: FakeDate });
  const { cardGamePvpService: service, outcomeFor } = load('services/cardGamePvp.service.ts');
  const op = (expectedRevision = 0) => ({ operationId: randomUUID(), expectedRevision });
  const user = id => new Types.ObjectId(id);
  async function start() {
    const { id } = await service.createChallenge(user(A), B, op());
    await service.respond(user(B), id, op(0), true);
    return id;
  }
  /** The two seats, the one to move first. */
  async function seats(id) {
    const a = await service.getMatch(user(A), id), b = await service.getMatch(user(B), id);
    const mover = a.whoseTurn === 'player' ? { id: A, view: a } : { id: B, view: b };
    const waiter = mover.id === A ? { id: B, view: b } : { id: A, view: a };
    return { mover, waiter };
  }
  const advance = ms => { clock += ms; };
  return { service, outcomeFor, op, user, start, seats, rows, advance, RULES, setBalance: snapshot => { balance = snapshot; } };
}

test('challenge and accept build one match with a mirrored perspective and a readable opening log', async () => {
  const { service, user, start, rows } = fixture();
  const id = await start();
  const a = await service.getMatch(user(A), id), b = await service.getMatch(user(B), id);
  assert.equal(rows.get(id).status, 'active');
  assert.equal(a.opponent.displayName, 'Bình'); assert.equal(b.opponent.displayName, 'An');
  assert.notEqual(a.whoseTurn, b.whoseTurn, 'exactly one seat holds the turn');
  assert.equal(a.player.hp, b.ai.hp); assert.equal(a.ai.handCount, b.player.hand.length); assert.equal(b.ai.handCount, a.player.hand.length);
  assert.equal(a.ai.hand, undefined); assert.equal(b.ai.hand, undefined);
  const opening = (view) => view.log.flatMap(entry => entry.events).map(e => e.text);
  const first = a.whoseTurn === 'player' ? 'An' : 'Bình';
  assert.match(opening(a)[0], first === 'An' ? /^Bạn đi trước\. Bình được thêm 1 lá\.$/ : /^Bình đi trước\. Bạn được thêm 1 lá\.$/);
  assert.match(opening(b)[0], first === 'Bình' ? /^Bạn đi trước\. An được thêm 1 lá\.$/ : /^An đi trước\. Bạn được thêm 1 lá\.$/);
  for (const text of [...opening(a), ...opening(b)]) assert.doesNotMatch(text, /\{[SsHh]:|AI/, `no raw token or AI wording: ${text}`);
  assert.equal(a.status, 'active'); assert.equal(typeof a.expiresAt, 'number');
});

test('the challenge list names the opponent as an object the hub can render', async () => {
  const { service, user, op } = fixture();
  await service.createChallenge(user(A), B, op());
  const listA = await service.listChallenges(user(A)), listB = await service.listChallenges(user(B));
  assert.deepEqual(plain(listA.challenges[0].opponent), { id: B, displayName: 'Bình' });
  assert.equal(listA.challenges[0].role, 'sent'); assert.equal(listB.challenges[0].role, 'received');
  assert.equal(listB.challenges[0].opponent.displayName, 'An');
});

test('only the seat holding the turn acts; stale revisions and reused operation ids are refused; replays are idempotent', async () => {
  const { service, user, start, seats, rows } = fixture();
  const id = await start();
  const { mover, waiter } = await seats(id);
  await assert.rejects(service.action(user(waiter.id), { operationId: randomUUID(), expectedRevision: waiter.view.revision, matchId: id }, { type: 'endTurn' }), code('CONFLICT'));
  await assert.rejects(service.action(user(mover.id), { operationId: randomUUID(), expectedRevision: mover.view.revision - 1, matchId: id }, { type: 'endTurn' }), code('CARD_STATE_CHANGED'));
  const once = { operationId: randomUUID(), expectedRevision: mover.view.revision, matchId: id };
  const first = await service.action(user(mover.id), once, { type: 'endTurn' });
  assert.equal(first.revision, mover.view.revision + 1);
  assert.equal(first.whoseTurn, 'ai', 'the turn passed to the opponent');
  const again = await service.action(user(mover.id), once, { type: 'endTurn' });
  assert.equal(again.revision, first.revision, 'a replay does not apply the action twice');
  assert.equal(rows.get(id).revision, first.revision);
  await assert.rejects(service.action(user(mover.id), once, { type: 'concede' }), code('CARD_STATE_CHANGED'), 'same operation id, different payload');
});

test('a balance change expires active PvP without a winner and disallows stale invitations', async () => {
  const { service, user, op, start, seats, rows, setBalance } = fixture();
  const oldId = await start();
  const old = await seats(oldId);
  const row = rows.get(oldId);
  delete row.balanceVersion;
  delete row.state.balance;
  assert.equal((await service.getMatch(user(A), oldId)).balanceVersion, 0);

  setBalance({ version: 1, overrides: { c001: { cost: 4, attack: 33, health: 40 } } });
  await assert.rejects(service.action(user(old.mover.id), { ...op(old.mover.view.revision), matchId: oldId }, { type: 'endTurn' }), code('CARD_STATE_CHANGED'));
  for (const participant of [A, B]) {
    const expired = await service.getMatch(user(participant), oldId);
    assert.equal(expired.status, 'expired');
    assert.equal(expired.winner, null);
    assert.equal(expired.endReason, 'balanceChanged');
  }

  const offer = await service.createChallenge(user(A), B, op());
  assert.equal(rows.get(offer.id).balanceVersion, 1);
  setBalance({ version: 2, overrides: { c001: { cost: 3, attack: 31, health: 42 } } });
  await assert.rejects(service.respond(user(B), offer.id, op(), true), code('CARD_STATE_CHANGED'));
  assert.equal(rows.get(offer.id).status, 'closed');

  const id = await start();
  const { mover } = await seats(id);
  assert.equal(mover.view.balanceVersion, 2);
  const seat = mover.id === A ? 'player' : 'ai';
  rows.get(id).state[seat].hand = [{ iid: 9000, cardId: 'c001', level: 0 }];
  rows.get(id).state[seat].mana = 3;
  const result = await service.action(user(mover.id), { ...op(mover.view.revision), matchId: id }, { type: 'play', handIndex: 0 });
  const minion = result.player.board[0];
  assert.equal(result.player.mana, 0);
  assert.deepEqual([minion.attack, minion.health], [31, 42]);
});

test('PvP expiry separates balance changes from timeouts and only closes older balances', async () => {
  const writes = [];
  const load = loader({
    'models/CardGameMatch.ts': { CardGameMatch: { updateMany: async (filter, update) => { writes.push(plain({ filter, update })); } } },
  });
  const { cardGamePvpRepository } = load('repositories/cardGamePvp.repository.ts');
  const { RULE_VERSION } = load('config/cardGame/rules.ts');
  const now = new Date('2026-12-01T10:00:00Z');

  await cardGamePvpRepository.expire([A], now, 4);
  const balanceExpiry = writes.find(({ update }) => update.$set?.['state.endReason'] === 'balanceChanged');
  assert.deepEqual(balanceExpiry.filter.participants, { $in: [A] });
  assert.equal(balanceExpiry.filter.status, 'active');
  assert.equal(balanceExpiry.filter.ruleVersion, RULE_VERSION);
  assert.ok(balanceExpiry.filter.$or.some(clause => clause.$nor || clause.$and), 'set/balance mismatch is fenced');
  assert.equal(balanceExpiry.update.$set['state.winner'], null);
  assert.equal(balanceExpiry.update.$set['state.status'], 'expired');
  assert.equal(balanceExpiry.update.$inc.revision, 1);
  const timeout = writes.find(({ update }) => Array.isArray(update));
  assert.ok(timeout.filter.$and, 'timeout is fenced to the current set and balance');
  assert.ok(JSON.stringify(timeout.filter.$and).includes('"$lt":4') === false);
  assert.equal(timeout.filter.expiresAt.$lte, now.toISOString());

  writes.length = 0;
  await cardGamePvpRepository.expire([A], now, 0);
  const baselineTimeout = writes.find(({ update }) => Array.isArray(update));
  assert.deepEqual(baselineTimeout.filter.$and, [
    { $or: [{ setVersion: 'core-v6' }, { setVersion: { $exists: false } }] },
    { $or: [{ balanceVersion: 0 }, { balanceVersion: { $exists: false } }] },
  ]);
  assert.equal(writes.some(({ update }) => update.$set?.['state.endReason'] === 'balanceChanged'), true, 'set mismatch remains fenced even at baseline balance');
});

test('the waiting player receives the opponent turn as events in their own words, without the opponent card identities', async () => {
  const { service, user, start, seats } = fixture();
  const id = await start();
  const { mover, waiter } = await seats(id);
  const moverName = NAMES[mover.id];
  const own = await service.action(user(mover.id), { operationId: randomUUID(), expectedRevision: mover.view.revision, matchId: id }, { type: 'endTurn' });
  // The actor's own response: the opponent's turn start is announced, the opponent's draw stays hidden.
  const ownDraw = own.events.find(e => e.t === 'draw');
  assert.equal(ownDraw.side, 'ai'); assert.equal(ownDraw.cardId, undefined); assert.equal(ownDraw.text, `${NAMES[waiter.id]} rút 1 lá.`);
  assert.equal(ownDraw.level, undefined); assert.equal(ownDraw.iids, undefined);
  // The waiting side fetches what it has not seen yet and reads its own draw by name.
  const after = await service.getMatch(user(waiter.id), id, waiter.view.revision);
  assert.deepEqual(after.log.map(entry => entry.revision), [own.revision]);
  const events = after.log[0].events;
  const draw = events.find(e => e.t === 'draw');
  assert.equal(draw.side, 'player'); assert.ok(draw.cardId); assert.match(draw.text, /^Bạn rút .+\.$/);
  assert.equal(after.player.hand.at(-1).cardId, draw.cardId, 'the named card is the one now in hand');
  assert.equal(after.player.hand.at(-1).iid, draw.iids[0]);
  assert.equal(after.player.hand.at(-1).level, draw.level);
  const turn = events.find(e => e.t === 'turn');
  assert.equal(turn.side, 'player'); assert.match(turn.text, /^Lượt 1 của bạn · \d+ mana\.$/);
  assert.equal(after.whoseTurn, 'player');
  assert.equal((await service.getMatch(user(waiter.id), id, after.revision)).log.length, 0, 'nothing new after the last seen revision');
  assert.ok(!JSON.stringify(own.events).includes('{S:'), `${moverName}'s events are rendered`);
});

test('a face-down trap is named only to its owner', async () => {
  const { service, user, start, seats, rows } = fixture();
  const id = await start();
  const { mover, waiter } = await seats(id);
  // Give the mover a trap in hand and the mana to set it.
  const row = rows.get(id), seat = mover.id === A ? 'player' : 'ai';
  row.state[seat].hand.push({ iid: 9001, cardId: 'c121', level: 0 });
  row.state[seat].mana = 20;
  const view = await service.getMatch(user(mover.id), id);
  const handIndex = view.player.hand.findIndex(card => card.iid === 9001);
  const setResult = await service.action(user(mover.id), { operationId: randomUUID(), expectedRevision: view.revision, matchId: id }, { type: 'play', handIndex });
  const mine = setResult.events.find(e => e.t === 'set');
  assert.equal(mine.cardId, 'c121'); assert.match(mine.text, /^Bạn úp bẫy .+\.$/);
  const theirs = (await service.getMatch(user(waiter.id), id, view.revision)).log[0].events.find(e => e.t === 'set');
  assert.equal(theirs.cardId, undefined); assert.equal(theirs.iids, undefined); assert.equal(theirs.text, `${NAMES[mover.id]} úp một lá bẫy.`);
  assert.equal(theirs.source, undefined); assert.equal(theirs.target, undefined);
  assert.equal((await service.getMatch(user(waiter.id), id)).ai.trapCount, 1);
});

test('conceding is allowed out of turn: the conceder reads conceded, the other seat reads a win with the reason', async () => {
  const { service, user, start, seats, rows } = fixture();
  const id = await start();
  const { mover, waiter } = await seats(id);
  const result = await service.action(user(waiter.id), { operationId: randomUUID(), expectedRevision: waiter.view.revision, matchId: id }, { type: 'concede' });
  assert.equal(result.status, 'conceded'); assert.equal(result.endReason, 'concede');
  assert.equal(result.events.find(e => e.t === 'end').text, 'Bạn đã bỏ cuộc.');
  const winner = await service.getMatch(user(mover.id), id, mover.view.revision);
  assert.equal(winner.status, 'won'); assert.equal(winner.winner, 'player');
  assert.equal(winner.log.at(-1).events.find(e => e.t === 'end').text, `${NAMES[waiter.id]} đã bỏ cuộc.`);
  assert.equal(rows.get(id).status, 'closed');
  await assert.rejects(service.action(user(mover.id), { operationId: randomUUID(), expectedRevision: winner.revision, matchId: id }, { type: 'endTurn' }), code('CARD_STATE_CHANGED'));
});

test('a lethal attack ends the match as a win and a loss with per-viewer text', async () => {
  const { service, user, start, seats, rows } = fixture();
  const id = await start();
  const { mover, waiter } = await seats(id);
  const row = rows.get(id), seat = mover.id === A ? 'player' : 'ai', enemy = seat === 'player' ? 'ai' : 'player';
  row.state[enemy].hp = 1; row.state[enemy].board = [];
  row.state[seat].board = [{ iid: 9100, cardId: 'c001', level: 0, attack: 10, health: 10, maxHealth: 10, keywords: [], silenced: false, shield: false, frozen: false, stealth: false, attacksLeft: 1, summonedTurn: 0, position: 'attack', canSwitch: true, slotId: 'back-1' }];
  const hit = await service.action(user(mover.id), { operationId: randomUUID(), expectedRevision: mover.view.revision, matchId: id }, { type: 'attack', attackerIid: 9100, targetId: 'h:ai' });
  assert.equal(hit.status, 'won');
  const attack = hit.events.find(e => e.t === 'attack');
  assert.deepEqual(plain(attack.source), { side: 'player', cardId: 'c001', iid: 9100, via: 'attack' });
  assert.deepEqual(plain(attack.target), { kind: 'hero', side: 'ai' });
  assert.equal(hit.events.find(e => e.t === 'end').text, `Tướng của ${NAMES[waiter.id]} đã gục. Bạn thắng!`);
  const loser = await service.getMatch(user(waiter.id), id, waiter.view.revision);
  assert.equal(loser.status, 'lost');
  assert.equal(loser.log.at(-1).events.find(e => e.t === 'end').text, `Tướng của bạn đã gục. ${NAMES[mover.id]} thắng!`);
  const damage = loser.log.at(-1).events.find(e => e.t === 'damage');
  assert.equal(damage.hero, 'player');
  assert.deepEqual(plain(damage.source), { side: 'ai', cardId: 'c001', iid: 9100, via: 'attack' });
  assert.deepEqual(plain(damage.target), { kind: 'hero', side: 'player' });
  assert.equal(rows.get(id).events.at(-1).list.find(e => e.t === 'damage').source.side, seat);
});

test('a poison hit and its lethal tick survive reload and replay once from either PvP seat', async () => {
  const { service, user, start, seats, rows } = fixture();
  const id = await start();
  const { mover, waiter } = await seats(id);
  const state = rows.get(id).state;
  const active = state[state.whoseTurn];
  const enemy = state[state.whoseTurn === 'ai' ? 'player' : 'ai'];
  enemy.hp = 8;
  active.board = [{ iid: 9131, cardId: 'c028', level: 0, attack: 3, health: 10, maxHealth: 10, keywords: ['poison'],
    shield: false, frozen: false, stealth: false, silenced: false, poisonEffects: [], attacksLeft: 1, summonedTurn: 0, position: 'attack', slotId: 'back-1' }];
  const op = { operationId: randomUUID(), expectedRevision: mover.view.revision, matchId: id };
  const attack = { type: 'attack', attackerIid: 9131, targetId: 'h:ai' };
  const hit = await service.action(user(mover.id), op, attack);
  assert.equal(hit.ai.poisonStacks, 1);
  assert.equal(hit.ai.hp, 5);
  const replay = await service.action(user(mover.id), op, attack);
  assert.equal(replay.ai.poisonStacks, 1);
  assert.equal(replay.revision, hit.revision);
  const reloaded = await service.getMatch(user(waiter.id), id, waiter.view.revision);
  assert.equal(reloaded.player.poisonStacks, 1);
  assert.equal(reloaded.log.at(-1).events.find(e => e.t === 'poison').hero, 'player');
  assert.equal('poisonEffects' in reloaded.ai.board[0], false);
  const ended = await service.action(user(mover.id), { ...op, operationId: randomUUID(), expectedRevision: hit.revision }, { type: 'endTurn' });
  assert.equal(ended.status, 'won');
  const lost = await service.getMatch(user(waiter.id), id, hit.revision);
  assert.equal(lost.status, 'lost');
  const events = lost.log.at(-1).events;
  const ticks = events.filter(e => e.t === 'damage' && e.cause === 'poison');
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].hero, 'player');
  assert.equal(ticks[0].amount, 5);
  assert.ok(events.indexOf(ticks[0]) < events.findIndex(e => e.t === 'end'));
});

test('letting the turn clock run out forfeits for the side holding the turn', async () => {
  const { service, user, start, seats, advance, RULES } = fixture();
  const id = await start();
  const { mover, waiter } = await seats(id);
  advance(RULES.idleTimeoutMs + 1000);
  const late = await service.getMatch(user(mover.id), id, mover.view.revision);
  assert.equal(late.status, 'lost'); assert.equal(late.endReason, 'timeout');
  assert.match(late.log.at(-1).events[0].text, /^Bạn không đi trong \d+ phút nên bị xử thua\.$/);
  const patient = await service.getMatch(user(waiter.id), id, waiter.view.revision);
  assert.equal(patient.status, 'won');
  assert.equal(patient.log.at(-1).events[0].text, `${NAMES[mover.id]} không đi trong 30 phút nên bị xử thua.`);
});

test('a blocked or removed friendship hides the match from both seats', async () => {
  const open = fixture();
  const id = await open.start();
  const closed = fixture({ blocked: true });
  for (const [key, value] of open.rows) closed.rows.set(key, value);
  await assert.rejects(closed.service.getMatch(closed.user(A), id), code('NOT_FOUND'));
  await assert.rejects(closed.service.action(closed.user(B), { operationId: randomUUID(), expectedRevision: 1, matchId: id }, { type: 'concede' }), code('NOT_FOUND'));
});

test('outcome mapping covers every end state for both seats', () => {
  const { outcomeFor } = fixture();
  const s = (status, winner, endReason) => ({ status, winner, endReason });
  assert.equal(outcomeFor(s('active', null, null), 'player'), 'active');
  assert.equal(outcomeFor(s('conceded', 'ai', 'concede'), 'player'), 'conceded');
  assert.equal(outcomeFor(s('conceded', 'ai', 'concede'), 'ai'), 'won');
  assert.equal(outcomeFor(s('lost', 'ai', 'timeout'), 'player'), 'lost');
  assert.equal(outcomeFor(s('lost', 'ai', 'timeout'), 'ai'), 'won');
  assert.equal(outcomeFor(s('draw', 'draw', 'turnLimit'), 'ai'), 'draw');
  assert.equal(outcomeFor(s('expired', null, 'idle'), 'ai'), 'expired');
});
