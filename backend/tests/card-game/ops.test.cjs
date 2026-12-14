'use strict';
// Hidden operator tools: the X-Api-Key gate answers 404 for everyone without the key, add-ember tops a balance up
// without touching anything else, and reset-player wipes one account back to never having played.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Types } = require('mongoose');
const { loader } = require('./harness.cjs');
const { RULE_VERSION } = loader()('config/cardGame/rules.ts');

const ID = '000000000000000000000a01';
/** The service runs in its own VM realm, so compare plain copies, not cross-realm object identities. */
const plain = (v) => JSON.parse(JSON.stringify(v));
const played = () => ({
  _id: new Types.ObjectId(ID), revision: 7, ruleVersion: RULE_VERSION, onboardedAt: '2026-11-01T00:00:00.000Z', ember: 40,
  collection: { c001: { byLevel: [2, 1, 0] }, c002: { byLevel: [3, 0, 0] } }, packs: { starter: 2, epic: 1 },
  decks: [{ id: 'd1' }, { id: 'd2' }], activeDeckId: 'd1', packsSinceLegendary: 4,
  stats: { wins: 5, losses: 2, draws: 1 }, daily: { dayKey: '2026-11-30' }, match: { status: 'active' }, receipts: [{ operationId: 'x' }],
});

function fixture({ users = [{ _id: new Types.ObjectId(ID), email: 'bob@test.local' }], player = played() } = {}) {
  const calls = { updates: [], created: [], replaced: [], logs: [], closed: [] };
  let row = player ? { ...player } : null;
  const lean = (value) => ({ lean: () => ({ exec: async () => value }) });
  const overrides = {
    'models/User.ts': { User: { findOne: (q) => ({ select: () => lean(users.find(u => u.email === q.email) ?? null) }) } },
    'models/CardGamePlayer.ts': {
      CardGamePlayer: {
        findById: () => ({ select: () => lean(row), ...lean(row) }),
        create: async (doc) => { calls.created.push(doc); row = { ...doc }; },
        updateOne: (filter, update) => ({ exec: async () => {
          calls.updates.push({ filter, update });
          row = { ...row, ember: row.ember + update.$inc.ember, revision: row.revision + update.$inc.revision };
        } }),
        replaceOne: (filter, doc) => ({ exec: async () => {
          if (filter.revision !== row?.revision) return { modifiedCount: 0 };
          calls.replaced.push(doc); row = { ...doc };
          return { modifiedCount: 1 };
        } }),
      },
    },
    'models/CardGameLog.ts': { CardGameLog: { create: async (doc) => { calls.logs.push(doc); } } },
    'repositories/cardGame.repository.ts': {
      freshPlayer: (userId, dayKey) => ({
        _id: userId, revision: 0, ruleVersion: RULE_VERSION, onboardedAt: null, ember: 0, collection: {}, packs: {}, decks: [],
        activeDeckId: null, packsSinceLegendary: 0, stats: { wins: 0, losses: 0, draws: 0 }, daily: { dayKey }, match: null, receipts: [],
      }),
    },
    'repositories/cardGamePvp.repository.ts': {
      cardGamePvpRepository: { closeAllFor: async (actor, at) => { calls.closed.push({ actor, at }); return 2; } },
    },
  };
  return { calls, read: () => row, ...loader(overrides)('services/opsCardGame.service.ts') };
}

// ── add-ember ──

test('adding Ember tops the balance up instead of replacing it, and audits the change', async () => {
  const f = fixture();
  assert.deepEqual(plain(await f.addEmber('bob@test.local', 1000)), { userId: ID, before: 40, after: 1040, created: false });
  assert.deepEqual(plain(f.calls.updates[0].update), { $inc: { ember: 1000, revision: 1 } }, 'an atomic $inc, never a $set');
  assert.equal(f.read().ember, 1040);
  assert.equal(f.read().revision, 8, 'the revision bump fails any CAS write already in flight');
  assert.equal(f.calls.logs[0].kind, 'ember');
  assert.equal(f.calls.logs[0].payload.source, 'opsAddEmber');
});

test('adding Ember twice keeps accumulating and leaves the collection alone', async () => {
  const f = fixture();
  await f.addEmber('bob@test.local', 500);
  assert.deepEqual(plain(await f.addEmber('bob@test.local', 500)), { userId: ID, before: 540, after: 1040, created: false });
  assert.deepEqual(plain(f.read().collection), plain(played().collection));
  assert.equal(f.read().decks.length, 2);
});

test('adding Ember creates the card-game row for an account that never opened the game', async () => {
  const f = fixture({ player: null });
  assert.deepEqual(plain(await f.addEmber('bob@test.local', 250)), { userId: ID, before: 0, after: 250, created: true });
  assert.equal(f.calls.created.length, 1);
  assert.equal(f.read().ember, 250);
});

test('adding Ember past the ceiling is refused before anything is written', async () => {
  const f = fixture({ player: { ...played(), ember: 99_999_999 } });
  await assert.rejects(f.addEmber('bob@test.local', 1000), (e) => { assert.equal(e.code, 'BAD_REQUEST'); return true; });
  assert.equal(f.calls.updates.length, 0);
  assert.equal(f.read().ember, 99_999_999);
});

// ── reset-player ──

test('resetting wipes Ember, cards, packs, decks, stats and the running match, and reports what was lost', async () => {
  const f = fixture();
  const result = await f.resetPlayer('bob@test.local');
  assert.deepEqual(plain(result), {
    userId: ID, existed: true, duelsClosed: 2,
    removed: { ember: 40, cards: 6, packs: 3, decks: 2, wins: 5, losses: 2, onboarded: true },
  });
  const after = plain(f.read());
  assert.deepEqual(after.collection, {});
  assert.deepEqual(after.packs, {});
  assert.deepEqual(after.decks, []);
  assert.equal(after.ember, 0);
  assert.equal(after.onboardedAt, null);
  assert.equal(after.activeDeckId, null);
  assert.equal(after.match, null);
  assert.deepEqual(after.receipts, []);
  assert.deepEqual(after.stats, { wins: 0, losses: 0, draws: 0 });
  assert.equal(after.revision, 8, 'the revision climbs rather than restarting, so old client copies are stale');
  assert.equal(f.calls.logs[0].payload.source, 'opsResetPlayer');
});

test('resetting closes the open friend duels, because the deck behind them is gone', async () => {
  const f = fixture();
  await f.resetPlayer('bob@test.local');
  assert.equal(f.calls.closed.length, 1);
  assert.equal(f.calls.closed[0].actor, ID);
});

test('resetting preserves funded sports tickets for settlement', async () => {
  const ticket = { betId: 'bet', matchId: 'match', amount: 100 };
  const f = fixture({ player: { ...played(), sportsTickets: [ticket] } });
  await f.resetPlayer('bob@test.local');
  assert.deepEqual(plain(f.read().sportsTickets), [ticket]);
});

test('resetting preserves funded Aviator tickets for crash settlement', async () => {
  const ticket = { betId: 'bet', roundId: 'round', amount: 100 };
  const f = fixture({ player: { ...played(), aviatorTickets: [ticket] } });
  await f.resetPlayer('bob@test.local');
  assert.deepEqual(plain(f.read().aviatorTickets), [ticket]);
});

test('resetting an account that never played still leaves a fresh row and reports nothing lost', async () => {
  const f = fixture({ player: null });
  const result = await f.resetPlayer('bob@test.local');
  assert.equal(result.existed, false);
  assert.deepEqual(plain(result.removed), { ember: 0, cards: 0, packs: 0, decks: 0, wins: 0, losses: 0, onboarded: false });
  assert.equal(f.calls.created.length, 1);
  assert.equal(f.calls.replaced.length, 0);
});

test('both tools refuse an unknown email without touching anything', async () => {
  const f = fixture();
  for (const run of [() => f.addEmber('nobody@test.local', 100), () => f.resetPlayer('nobody@test.local')]) {
    await assert.rejects(run(), (e) => { assert.equal(e.code, 'NOT_FOUND'); return true; });
  }
  assert.equal(f.calls.updates.length + f.calls.replaced.length + f.calls.closed.length, 0);
  assert.equal(f.read().ember, 40);
});

// ── the key gate ──

/** The gate is the whole authorization, so a wrong key must look exactly like a route that does not exist. */
function gate(opsApiKey) {
  const base = loader({ 'config/env.ts': { env: { ops: { opsApiKey } }, isProd: false } });
  const { requireOpsKey } = base('middleware/security.ts');
  return (apiKey) => {
    const sent = [];
    const res = { status: (code) => ({ json: (body) => { sent.push({ code, body }); } }), locals: {}, setHeader() {} };
    let passed = false;
    requireOpsKey({ headers: apiKey === undefined ? {} : { 'x-api-key': apiKey } }, res, () => { passed = true; });
    return { passed, sent: sent[0] };
  };
}

test('the ops key gate passes the exact key and hides the routes from everything else', () => {
  const check = gate('test-ops-key');
  assert.equal(check('test-ops-key').passed, true);
  for (const wrong of [undefined, '', 'test-ops-ke', 'test-ops-keyz', 'TEST-OPS-KEY', 'x'.repeat(600)]) {
    const r = check(wrong);
    assert.equal(r.passed, false, `rejects ${JSON.stringify(wrong)}`);
    assert.equal(r.sent.code, 404);
    assert.equal(r.sent.body.error.code, 'NOT_FOUND');
  }
});

test('an unconfigured key disables the routes entirely, even for an empty header', () => {
  const check = gate('');
  for (const supplied of [undefined, '', 'test-ops-key']) assert.equal(check(supplied).sent.code, 404);
});
