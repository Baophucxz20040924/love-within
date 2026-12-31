'use strict';
// Service layer with an in-memory CAS repository: idempotency, revision fence, onboarding, economy and whole matches.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { Types } = require('mongoose');
const { loader } = require('./harness.cjs');

const plain = (v) => JSON.parse(JSON.stringify(v));
const user = new Types.ObjectId('000000000000000000000001');

function fixture(nowFn = () => Date.now()) {
  let stored = null;
  let balance = { version: 0, overrides: {} };
  const logs = [];
  const notices = [];
  const base = loader();
  const { RULE_VERSION } = base('config/cardGame/rules.ts');
  const freshPlayer = (id, dayKey) => ({ _id: id, revision: 0, ruleVersion: RULE_VERSION, onboardedAt: null, ember: 0, collection: {}, packs: {}, decks: [], activeDeckId: null, packsSinceLegendary: 0,
    stats: { wins: 0, losses: 0, draws: 0, conceded: 0, packsOpened: 0, packsBought: 0, upgradesOk: 0, upgradesFail: 0, firstWin: { easy: false, normal: false, hard: false } },
    daily: { dayKey, loginClaimed: false, quests: [] }, match: null, receipts: [] });
  const repository = {
    get: async (id, dayKey) => { if (!stored) stored = freshPlayer(id, dayKey); return structuredClone(stored); },
    cas: async (old, next) => { if (stored.revision !== old.revision) return false; stored = structuredClone({ ...next, revision: old.revision + 1 }); return true; },
    log: async (id, kind, operationId, payload) => { logs.push({ kind, operationId, payload }); },
    markNoticesSeen: async (id, ids) => { if (stored) stored.seenNoticeIds = [...new Set([...(stored.seenNoticeIds ?? []), ...ids])]; },
    leaderboard: async () => [],
    shrineBoard: async () => [],
  };
  const FakeDate = class extends Date { constructor(...a) { super(...(a.length ? a : [nowFn()])); } static now() { return nowFn(); } };
  const load = loader({
    'repositories/cardGame.repository.ts': { cardGameRepository: repository },
    'repositories/friendSafety.repository.ts': { friendBlockRepository: { blockedIdsFor: async () => new Set() } },
    'services/emberDuelBalance.service.ts': { getBalanceSnapshot: async () => structuredClone(balance) },
    'services/profile.service.ts': { profileService: { load: async () => new Map() }, profileOf: () => null },
    'repositories/emberDuelNotice.repository.ts': { emberDuelNoticeRepository: {
      listActive: async () => structuredClone(notices.filter(item => item.expiresAt.getTime() > Date.now())),
      get: async id => structuredClone(notices.find(item => String(item._id) === id) ?? null),
    } },
  }, { Date: FakeDate });
  const service = load('services/cardGame.service.ts').cardGameService;
  const engine = base('services/cardGame/engine/engine.ts');
  const op = (extra = {}) => ({ operationId: randomUUID(), expectedRevision: stored?.revision ?? 0, ...extra });
  return { service, engine, op, get: () => stored, set: fn => { fn(stored); }, setBalance: snapshot => { balance = snapshot; }, logs, notices };
}
const code = (c) => (e) => { assert.equal(e.code, c, e.message); return true; };

test('state creates the player lazily and hides nothing it should show', async () => {
  const { service, get } = fixture();
  const s = await service.state(user);
  assert.equal(s.onboarded, false); assert.equal(s.ember, 0); assert.equal(s.revision, 0);
  assert.equal(get().revision, 0);
  assert.equal(s.setVersion, 'core-v10'); assert.equal(s.packVersion, 'packs-v8');
  assert.equal(s.daily.freeSpinUsed, false, 'a legacy daily row exposes the default');
});

test('global gifts appear in the Ember Duel inbox and claiming is idempotent', async () => {
  const { service, op, notices, get } = fixture();
  await service.state(user);
  const now = new Date(Date.now());
  notices.push({ _id: '0000000000000000000000a1', kind: 'gift', title: 'Quà toàn server', body: 'Mừng bản cập nhật.', packId: 'core', packCount: 2, banner: false, createdAt: now, expiresAt: new Date(now.getTime() + 86_400_000) });
  notices.push({ _id: '0000000000000000000000a2', kind: 'announcement', title: 'Cập nhật', body: 'Có banner mới.', packId: null, packCount: null, banner: true, createdAt: now, expiresAt: new Date(now.getTime() + 86_400_000) });
  const inbox = await service.inbox(user);
  assert.equal(inbox.unread, 2); assert.equal(inbox.banner.length, 1); assert.equal(inbox.notices[0].claimed, false);
  const first = op();
  const claimed = await service.claimGift(user, first, '0000000000000000000000a1');
  assert.equal(claimed.result.count, 2); assert.deepEqual(get().packs, { core: 2 });
  assert.equal((await service.inbox(user)).unread, 1);
  const replay = await service.claimGift(user, first, '0000000000000000000000a1');
  assert.deepEqual(plain(replay.result), plain(claimed.result)); assert.deepEqual(get().packs, { core: 2 });
  await service.markInboxSeen(user, ['0000000000000000000000a2']);
  assert.equal((await service.inbox(user)).unread, 0);
});

test('onboarding grants starter deck, ember and two unopened packs; replay returns the same result; a second onboarding is refused', async () => {
  const { service, op, get, logs } = fixture();
  const first = op();
  const r = await service.onboard(user, first);
  assert.equal(r.player.onboarded, true);
  assert.equal(r.player.decks.length, 1); assert.deepEqual(plain(r.player.decks[0].problems), []);
  assert.equal(r.player.activeDeckId, r.player.decks[0].id);
  assert.equal(r.result.packs, 2); assert.equal(r.result.packId, 'core'); assert.deepEqual(plain(r.player.packs), { core: 2 });
  assert.equal(r.player.ember, 300);
  assert.equal(Object.values(r.player.collection).reduce((s, e) => s + e.copies, 0), 20, 'cards stay inside the packs until opened');
  assert.equal(r.player.daily.quests.length, 3);
  assert.equal(get().revision, 1);
  const again = await service.onboard(user, first);
  assert.deepEqual(plain(again.result), plain(r.result), 'replay returns the stored result');
  assert.equal(get().revision, 1, 'replay writes nothing');
  await assert.rejects(service.onboard(user, { ...first, expectedRevision: 1, operationId: randomUUID() }), code('CARD_ALREADY_ONBOARDED'));
  await assert.rejects(service.onboard(user, { operationId: first.operationId, expectedRevision: 5 }), code('CONFLICT'), 'same operation id with a different fingerprint');
  assert.equal(logs.filter(l => l.kind === 'onboard').length, 1);
});

test('revision fence: a stale expectedRevision is rejected without side effects', async () => {
  const { service, op, get } = fixture();
  await service.onboard(user, op());
  const stale = { operationId: randomUUID(), expectedRevision: 0 };
  await assert.rejects(service.claimLogin(user, stale), code('CARD_STATE_CHANGED'));
  assert.equal(get().daily.loginClaimed, false);
  const fresh = await service.claimLogin(user, op());
  assert.equal(fresh.player.ember, 340); assert.equal(fresh.result.ember, 40);
  await assert.rejects(service.claimLogin(user, op()), code('CARD_ALREADY_CLAIMED'));
});

test('Lò Thiêng: burned Ember goes once, titles follow the total, only reached ones can be worn', async () => {
  const { service, op, get, set, logs } = fixture();
  await service.state(user);
  await assert.rejects(service.burnEmber(user, op(), 1_000_000), code('CARD_NOT_ONBOARDED'));
  await service.onboard(user, op());
  await assert.rejects(service.burnEmber(user, op(), 1_000_000), code('CARD_INSUFFICIENT_EMBER'));
  set(p => { p.ember = 380_000_000_000; });
  for (const bad of [0, -5, 999_999, 1_000_000.5]) await assert.rejects(service.burnEmber(user, op(), bad), code('BAD_REQUEST'));
  const first = op();
  const small = await service.burnEmber(user, first, 99_000_000);
  assert.equal(small.result.reached, null); assert.equal(small.player.shrine.title, null);
  await service.burnEmber(user, first, 99_000_000);
  assert.equal(get().ember, 380_000_000_000 - 99_000_000, 'a replay burns nothing more');
  const ash = await service.burnEmber(user, op(), 1_000_000);
  assert.equal(ash.result.reached.id, 'ash', 'the total counts, not one burn');
  const big = await service.burnEmber(user, op(), 299_900_000_000);
  assert.equal(big.result.reached.id, 'phoenix'); assert.equal(big.player.shrine.burned, 300_000_000_000);
  assert.equal(big.player.ember, 80_000_000_000);
  await assert.rejects(service.wearTitle(user, op(), 'king'), code('CARD_TITLE_LOCKED'));
  const top = await service.burnEmber(user, op(), 50_000_000_000);
  assert.equal(top.result.reached.id, 'king', '350 billion is the top title'); assert.equal(top.player.ember, 30_000_000_000);
  assert.equal((await service.wearTitle(user, op(), 'ash')).player.shrine.title.name, 'Tàn Tro');
  const more = await service.burnEmber(user, op(), 1_000_000);
  assert.equal(more.result.reached, null); assert.equal(more.player.shrine.title.id, 'ash', 'a burn that reaches nothing new keeps the chosen title');
  assert.equal((await service.wearTitle(user, op(), null)).player.shrine.title, null);
  await assert.rejects(service.wearTitle(user, op(), 'nope'), code('CARD_TITLE_LOCKED'));
  set(p => { p.shrine.burned = 1_000_000_000; });
  await assert.rejects(service.wearTitle(user, op(), 'king'), code('CARD_TITLE_LOCKED'));
  assert.equal(logs.filter(l => l.payload?.source === 'shrine').length, 5);
});

test('everything but state and onboarding requires onboarding', async () => {
  const { service, op } = fixture();
  await service.state(user);
  await assert.rejects(service.claimLogin(user, op()), code('CARD_NOT_ONBOARDED'));
  await assert.rejects(service.buyPacks(user, op(), 'core', 1), code('CARD_NOT_ONBOARDED'));
  await assert.rejects(service.openPack(user, op(), 'core'), code('CARD_NOT_ONBOARDED'));
  await assert.rejects(service.startMatch(user, op(), 'easy'), code('CARD_NOT_ONBOARDED'));
});

test('packs and upgrades through the service are idempotent and logged', async () => {
  const { service, op, get, set, logs } = fixture();
  await service.onboard(user, op());
  const buy = op();
  const b = await service.buyPacks(user, buy, 'ember', 1);
  assert.equal(b.player.ember, 300 - 230); assert.deepEqual(plain(b.player.packs), { core: 2, ember: 1 });
  const buyReplay = await service.buyPacks(user, buy, 'ember', 1);
  assert.deepEqual(plain(buyReplay.result), plain(b.result)); assert.equal(buyReplay.player.ember, 70, 'replay charges nothing');
  await assert.rejects(service.buyPacks(user, op(), 'core', 10), code('CARD_INSUFFICIENT_EMBER'));
  const open = op();
  const r = await service.openPack(user, open, 'ember');
  assert.equal(r.result.cards.length, 5); assert.equal(r.result.remaining, 0); assert(r.result.cards.every(c => c.rarity));
  assert.deepEqual(plain(r.player.packs), { core: 2 });
  const replay = await service.openPack(user, open, 'ember');
  assert.deepEqual(plain(replay.result), plain(r.result), 'replay returns the same five cards');
  assert.equal(replay.player.stats.packsOpened, 1);
  await assert.rejects(service.openPack(user, op(), 'ember'), code('CARD_NO_PACK'));
  await service.openPack(user, op(), 'core'); await service.openPack(user, op(), 'core');
  const one = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], two = [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  assert.deepEqual(plain(get().packs), {});  set(p => { p.collection.c001 = { byLevel: [...one] }; }); // packs may have added copies: pin a single copy
  const quote = await service.upgradeQuote(user, 'c001');
  assert.equal(quote.chance, undefined, 'odds never leave the server'); assert.equal(quote.nextLevel, 1); assert.equal(quote.failFloor, 0); assert.equal(quote.materials, 0, 'one copy is the main card, nothing to eat');
  assert.equal(quote.canAfford, false);
  await assert.rejects(service.upgrade(user, op(), 'c001'), code('CARD_UPGRADE_BLOCKED'));
  // One single copy still backs the starter deck's two slots.
  assert.deepEqual(plain(get().decks[0].cardIds.filter(id => id === 'c001')).length, 2); assert.deepEqual(plain((await service.state(user)).decks[0].problems), []);
  // Give the player a second +0 copy, then the merge goes through; the main copy is chosen by level.
  set(p => { p.collection.c001 = { byLevel: [...two] }; });
  await assert.rejects(service.upgrade(user, op(), 'c001', 3), code('CARD_UPGRADE_BLOCKED'));
  const up = await service.upgrade(user, op(), 'c001', 0);
  assert.equal(up.result.chance, undefined); assert.equal(up.result.roll, undefined); assert.deepEqual(plain(up.player.collection.c001.byLevel.slice(0, 2)), up.result.success ? [0, 1] : [1, 0], '+1 can miss (95%); a miss at +0 stays at base'); assert.equal(up.player.collection.c001.copies, 1, 'the +0 material is consumed either way'); assert.equal(typeof logs.find(l => l.kind === 'upgrade').payload.roll, 'number', 'the roll is logged server-side');
  assert.equal(logs.find(l => l.kind === 'upgrade').payload.fromLevel, 0);
  assert.equal(logs.filter(l => l.kind === 'pack').length, 4); assert.equal(logs.filter(l => l.kind === 'upgrade').length, 1);
  assert.equal(get().receipts.length, 6);
});

test('daily free pack spin is revision-fenced, idempotent and resets at midnight in Vietnam', async () => {
  let now = Date.UTC(2026, 0, 10, 16, 59, 59, 999);
  const { service, op, get, set, logs } = fixture(() => now);
  const packs = loader()('config/cardGame/packs.ts');
  await service.onboard(user, op());
  set(p => { p.ember = packs.RANDOM_PACK_PRICE; });
  const spin = op();
  const competingSpin = op();
  const [first, rejected] = await Promise.allSettled([service.spinRandomPack(user, spin), service.spinRandomPack(user, competingSpin)]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.reason.code, 'CARD_STATE_CHANGED');
  const result = first.value;
  assert.equal(result.result.count, 1);
  assert.equal(result.result.emberSpent, 0);
  assert.equal(result.player.ember, packs.RANDOM_PACK_PRICE);
  assert.equal(result.player.daily.freeSpinUsed, true);
  assert.equal(Object.values(result.player.packs).reduce((sum, count) => sum + count, 0), 3);
  assert.equal(get().stats.packsBought, 3, 'onboarding packs plus the random spin');
  const replay = await service.spinRandomPack(user, spin);
  assert.deepEqual(plain(replay.result), plain(result.result));
  assert.equal(get().revision, result.player.revision);
  assert.equal(logs.filter(l => l.kind === 'pack' && l.payload.action === 'spinRandomPack').length, 1);
  set(p => { p.daily.quests = []; });
  const repaired = await service.state(user);
  assert.equal(repaired.daily.quests.length, 3);
  assert.equal(repaired.daily.freeSpinUsed, true, 'same-day quest repair preserves the consumed spin');
  const paid = await service.spinRandomPack(user, op());
  assert.equal(paid.result.emberSpent, packs.RANDOM_PACK_PRICE);
  assert.equal(paid.player.ember, 0);
  await assert.rejects(service.spinRandomPack(user, op()), code('CARD_INSUFFICIENT_EMBER'));
  now += 1;
  const reset = await service.state(user);
  assert.equal(reset.daily.dayKey, '2026-01-11');
  assert.equal(reset.daily.freeSpinUsed, false);
  const priorDayReplay = await service.spinRandomPack(user, spin);
  assert.deepEqual(plain(priorDayReplay.result), plain(result.result));
  assert.equal(priorDayReplay.player.daily.freeSpinUsed, false);
  const nextDay = await service.spinRandomPack(user, op());
  assert.equal(nextDay.result.emberSpent, 0);
  assert.equal(nextDay.player.daily.freeSpinUsed, true);
});

test('decks: save drafts, reject unowned cards, limit five, activate and delete', async () => {
  const { service, op } = fixture();
  await service.onboard(user, op());
  const id = randomUUID();
  const draft = await service.saveDeck(user, op(), id, 'Thử', ['c001', 'c002']);
  assert.match(draft.result.problems[0], /đúng 20 lá/);
  assert.equal(draft.player.decks.length, 2);
  await assert.rejects(service.saveDeck(user, op(), id, 'Thử', ['c046']), code('CARD_DECK_INVALID'));
  await assert.rejects(service.saveDeck(user, op(), id, 'Thử', ['c001', 'c001', 'c001']), code('CARD_DECK_INVALID'));
  await assert.rejects(service.startMatch(user, op(), 'easy', id), code('CARD_DECK_INVALID'), 'drafts cannot start a match');
  for (let i = 0; i < 3; i++) await service.saveDeck(user, op(), randomUUID(), `Bộ ${i}`, []);
  await assert.rejects(service.saveDeck(user, op(), randomUUID(), 'Bộ 6', []), code('CARD_DECK_LIMIT'));
  const activated = await service.activateDeck(user, op(), id);
  assert.equal(activated.player.activeDeckId, id);
  const deleted = await service.deleteDeck(user, op(), id);
  assert.notEqual(deleted.player.activeDeckId, id);
  assert.equal(deleted.player.decks.length, 4);
  await assert.rejects(service.deleteDeck(user, op(), id), code('NOT_FOUND'));
});

async function playOut(service, engine, op, get, pick) {
  let guard = 0, last = null;
  while (get().match.status === 'active' && guard++ < 400) {
    const view = (await service.state(user)).match;
    assert.equal(view.whoseTurn, 'player', 'the service always returns on the player turn');
    const legal = view.legal;
    const action = pick(legal, view);
    last = await service.action(user, op({ matchId: view.id }), action);
    assert.equal(last.player.match.ai.hand, undefined);
    assert(Array.isArray(last.result.events) && last.result.events.length > 0, 'actions always report events');
  }
  return last;
}
const aggressive = (legal) => {
  if (legal.playable.length) { const i = legal.playable[0]; const t = legal.targets[i]; return { type: 'play', handIndex: i, position: 'attack', ...(t ? { targetId: t.includes('h:ai') ? 'h:ai' : t[0] } : {}) }; }
  if (legal.positions.length) return { type: 'position', iid: legal.positions[0] };
  const attackers = Object.entries(legal.attackers);
  if (attackers.length) { const [iid, targets] = attackers[0]; return { type: 'attack', attackerIid: Number(iid), targetId: targets.includes('h:ai') ? 'h:ai' : targets[0] }; }
  return { type: 'endTurn' };
};

test('a full match through the service: start, actions, AI replies, settlement and reward', async () => {
  const { service, engine, op, get, logs } = fixture();
  await service.onboard(user, op());
  const emberBefore = get().ember;
  const start = await service.startMatch(user, op(), 'easy');
  assert.equal(start.player.match.status, 'active');
  assert.equal(start.player.match.whoseTurn, 'player');
  assert(start.result.events.length > 0);
  await assert.rejects(service.startMatch(user, op(), 'easy'), code('CARD_MATCH_ACTIVE'));
  await assert.rejects(service.action(user, op({ matchId: randomUUID() }), { type: 'endTurn' }), code('CARD_STATE_CHANGED'));
  await assert.rejects(service.action(user, op({ matchId: start.result.matchId }), { type: 'attack', attackerIid: 999, targetId: 'h:ai' }), code('CARD_ILLEGAL_ACTION'));
  const last = await playOut(service, engine, op, get, aggressive);
  const match = get().match;
  assert(['won', 'lost', 'draw'].includes(match.status), match.status);
  assert(last.result.reward, 'the final action carries the reward');
  assert.equal(last.result.reward.outcome, match.status);
  const expected = match.status === 'won' ? 50 + 100 : 10;
  assert.equal(get().ember, emberBefore + expected);
  assert.equal(logs.filter(l => l.kind === 'matchEnd').length, 1);
  assert.equal(match.endedAt !== null, true);
  await assert.rejects(service.action(user, op({ matchId: match.id }), { type: 'endTurn' }), code('CARD_MATCH_OVER'));
  const next = await service.startMatch(user, op(), 'normal');
  assert.equal(next.player.match.status, 'active', 'a finished match does not block the next one');
});

test('concede pays nothing and idle matches expire on the next read', async () => {
  let now = Date.UTC(2026, 0, 10, 3, 0);
  const { service, op, get } = fixture(() => now);
  await service.onboard(user, op());
  const start = await service.startMatch(user, op(), 'hard');
  const ember = get().ember;
  const c = await service.action(user, op({ matchId: start.result.matchId }), { type: 'concede' });
  assert.equal(c.player.match.status, 'conceded'); assert.equal(c.result.reward.ember, 0); assert.equal(get().ember, ember);
  assert.equal(get().stats.conceded, 1);
  await service.startMatch(user, op(), 'easy');
  now += 31 * 60_000;
  const s = await service.state(user);
  assert.equal(s.match.status, 'expired');
  assert.equal(get().ember, ember, 'expiry pays nothing');
  assert.equal(get().stats.losses, 0);
  const again = await service.startMatch(user, op(), 'easy');
  assert.equal(again.player.match.status, 'active');
});

test('publishing a card balance expires the old AI match once and uses the new values in the next match', async () => {
  const { service, op, get, set, setBalance, logs } = fixture();
  await service.onboard(user, op());
  const old = await service.startMatch(user, op(), 'easy');
  assert.equal(old.player.match.balanceVersion, 0);
  set(p => { delete p.match.balance; });
  assert.equal((await service.state(user)).match.status, 'active', 'unstamped matches use the baseline');
  const oldAction = op({ matchId: old.result.matchId });
  const ember = get().ember;

  setBalance({ version: 1, overrides: { c001: { cost: 5, attack: 0, health: 79 } } });
  const catalog = await service.catalog();
  const card = catalog.cards.find(card => card.id === 'c001');
  assert.equal(catalog.balanceVersion, 1);
  assert.deepEqual([card.cost, card.attack, card.health], [5, 0, 79]);
  await assert.rejects(service.action(user, oldAction, { type: 'endTurn' }), code('CARD_STATE_CHANGED'));
  const changed = await service.state(user);
  assert.equal(changed.balanceVersion, 1);
  assert.equal(changed.match.id, old.result.matchId);
  assert.equal(changed.match.status, 'expired');
  assert.equal(changed.match.winner, null);
  assert.equal(changed.match.endReason, 'balanceChanged');
  assert.equal(changed.ember, ember);
  assert.equal(changed.stats.wins + changed.stats.losses + changed.stats.draws, 0);
  assert.equal((await service.state(user)).revision, changed.revision);
  assert.equal(logs.filter(entry => entry.kind === 'matchEnd').length, 0);

  const next = await service.startMatch(user, op(), 'easy');
  assert.equal(next.player.match.balanceVersion, 1);
  set(p => {
    p.match.player.hand = [{ iid: 9000, cardId: 'c001', level: 0 }];
    p.match.player.mana = 4;
  });
  assert.deepEqual(plain((await service.state(user)).match.legal.playable), []);
  set(p => { p.match.player.mana = 5; });
  const played = await service.action(user, op({ matchId: next.result.matchId }), { type: 'play', handIndex: 0 });
  const minion = played.player.match.player.board[0];
  assert.equal(played.player.match.player.mana, 0);
  assert.deepEqual([minion.attack, minion.health], [0, 79]);
});

test('the daily block resets with the Vietnam day; a claimed quest is replaced, so quests keep paying all day', async () => {
  let now = Date.UTC(2026, 0, 10, 16, 0); // 23:00 in Vietnam
  const { service, op, get, set } = fixture(() => now);
  await service.onboard(user, op());
  await service.claimLogin(user, op());
  assert.equal(get().daily.dayKey, '2026-01-10');
  const emberBefore = get().ember;
  let lastClaimed = null;
  for (let i = 0; i < 6; i++) {
    lastClaimed = get().daily.quests[0].id;
    set(p => { p.daily.quests[0].progress = p.daily.quests[0].target; });
    const q = await service.claimQuest(user, op(), lastClaimed);
    assert.equal(q.result.ember, 30);
    assert.equal(q.player.daily.quests.length, 3);
    assert.notEqual(q.player.daily.quests[0].id, lastClaimed, 'the claimed slot holds a new quest');
    assert.equal(q.player.daily.quests[0].progress, 0); assert.equal(q.player.daily.quests[0].claimed, false);
  }
  assert.equal(get().ember, emberBefore + 6 * 30, 'six quests in one day, six payouts');
  await assert.rejects(service.claimQuest(user, op(), lastClaimed), code('NOT_FOUND'));
  // A board stored before quests refilled: the claimed row is swapped on the next read and the swap is stored.
  set(p => { p.daily.quests[1].claimed = true; p.daily.fullRewardWins = 3; p.daily.lossRewards = 5; });
  const legacyId = get().daily.quests[1].id, revision = get().revision;
  const refreshed = await service.state(user);
  assert.notEqual(refreshed.daily.quests[1].id, legacyId);
  assert.equal(refreshed.daily.quests.some(x => x.claimed), false);
  assert.equal(get().revision, revision + 1); assert.equal(get().daily.quests.some(x => x.claimed), false);
  await service.state(user);
  assert.equal(get().revision, revision + 1, 'a clean board is read without a write');
  now += 2 * 3600_000; // 01:00 next day
  const s = await service.state(user);
  assert.equal(s.daily.dayKey, '2026-01-11'); assert.equal(s.daily.loginClaimed, false);
  assert.equal(s.daily.quests.every(x => x.progress === 0 && !x.claimed), true);
  assert.equal(s.daily.resetsAt, Date.UTC(2026, 0, 11, 17, 0));
});

test('v5 collection migration: an old shared level is kept on every copy, decks play the best copies, nothing is lost', async () => {
  const { service, op, get, set } = fixture();
  await service.onboard(user, op());
  set(p => { p.ruleVersion = 4; p.collection.c001 = { copies: 3, level: 2, pity: 0 }; p.collection.c002 = { copies: 2, level: 0, pity: 0 }; });
  const s = await service.state(user);
  assert.deepEqual(plain(s.collection.c001), { copies: 3, byLevel: [0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0] });
  assert.deepEqual(plain(get().collection.c001), { byLevel: [0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0] }, 'stored in the new shape');
  assert.equal(get().ruleVersion, s.ruleVersion);
  const start = await service.startMatch(user, op(), 'easy');
  const levels = [...start.player.match.player.hand, ...get().match.player.deck].filter(c => c.cardId === 'c001').map(c => c.level);
  assert.deepEqual(levels, [2, 2], 'every deck slot plays the best level you own');
});
test('rule change: a player stored under an older rule set with an old-shape match reads fine; the match is dropped without reward', async () => {
  const { service, op, get, set } = fixture();
  await service.onboard(user, op());
  const start = await service.startMatch(user, op(), 'easy');
  assert.equal(start.player.match.ruleVersion, undefined, 'the view does not need to expose it');
  assert.equal(typeof get().match.ruleVersion, 'number');
  const ember = get().ember;
  // Simulate what production had: rule 1 player, minions without keywords, no 	raps, no match rule stamp.
  set(p => {
    p.ruleVersion = 1;
    delete p.match.ruleVersion;
    p.match.player.board = [{ iid: 1, cardId: 'c001', attack: 2, health: 3, maxHealth: 3 }];
    delete p.match.player.traps; delete p.match.ai.traps;
  });
  const s = await service.state(user);
  assert.equal(s.ruleVersion, get().ruleVersion);
  assert.equal(s.match, null, 'the foreign match is gone');
  assert.equal(get().ember, ember, 'nothing paid');
  assert.equal(get().stats.losses + get().stats.conceded, 0);
  const again = await service.startMatch(user, op(), 'easy');
  assert.equal(again.player.match.status, 'active');
  // A finished match from another rule set is dropped too, and the view survives an old-shape board on a current-rule player.
  set(p => { p.match.ruleVersion = 3; });
  assert.equal((await service.state(user)).match, null);
});
test('purchase-open batch is atomic, replayable, and keeps legacy gifts', async () => {
  const { service, op, get, set } = fixture();
  await service.onboard(user, op());
  set(p => { p.ember = 2000; });
  const operation = op(), revision = get().revision;
  const result = await service.purchaseAndOpen(user, operation, 'core', 10);
  assert.equal(result.result.cards.length, 50);
  assert.equal(result.player.ember, 2000 - 1950);
  assert.equal(result.player.packs.core, 2);
  assert.equal(result.player.stats.packsOpened, 10);
  assert.equal(get().revision, revision + 1);
  const replayed = await service.purchaseAndOpen(user, operation, 'core', 10);
  assert.deepEqual(plain(replayed.result), plain(result.result));
  assert.equal(get().revision, revision + 1);
  await assert.rejects(service.purchaseAndOpen(user, operation, 'core', 1), code('CONFLICT'));
  set(p => { p.ember = 0; });
  const before = plain(get());
  await assert.rejects(service.purchaseAndOpen(user, op(), 'core', 1), code('CARD_INSUFFICIENT_EMBER'));
  assert.deepEqual(plain(get()), before);
});

test('deck formation snapshots persist and old mana-only v7 matches retire safely', async () => {
  const { service, op, get, set } = fixture();
  await service.onboard(user, op());
  const deck = get().decks[0];
  const formation = loader()('services/cardGame/engine/formation.ts').cloneFormation(loader()('services/cardGame/engine/formation.ts').DEFAULT_FORMATION);
  const saved = await service.saveDeck(user, op(), deck.id, deck.name, deck.cardIds, formation);
  assert.equal(saved.player.decks[0].formation.slots.length, 5);
  await service.startMatch(user, op(), 'easy');
  const matchFormation = plain(get().match.player.formation);
  formation.presetName = 'Changed';
  await service.saveDeck(user, op(), deck.id, deck.name, deck.cardIds, formation);
  assert.deepEqual(plain(get().match.player.formation), matchFormation);
  const stats = plain(get().stats), ember = get().ember;
  set(p => { delete p.match.player.formation; });
  const settled = await service.state(user);
  assert.equal(settled.match, null);
  assert.equal(settled.ember, ember);
  assert.deepEqual(plain(settled.stats), stats);
});
