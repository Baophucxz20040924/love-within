'use strict';
// Ember Slot service against an in-memory fake of the three Mongoose models: idempotency, revision fence, Ember
// checks, parallel spins, crash recovery on both branches, seed rotation and the kill switch. No DB.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { Types } = require('mongoose');
const { slotLoader } = require('./slot.harness.cjs');
const { fakeModel } = require('./slot.fakeDb.cjs');

const user = new Types.ObjectId('000000000000000000000001');
const SERVER_SEED = 'a'.repeat(64);
const code = c => e => { assert.equal(e.code, c, e.message); return true; };
const plain = value => JSON.parse(JSON.stringify(value));

function fixture({ enabled = true, maxPayout = 1_000_000, ember = 1000 } = {}) {
  const base = slotLoader();
  const realRng = base('services/slot/rng.ts');
  // Fixed seeds make every spin reproducible: with client seed "golden", nonces 0 and 1 lose and nonce 2 wins 652 on bet 10.
  const rng = { ...realRng, newServerSeed: () => SERVER_SEED, newClientSeed: () => 'golden' };
  const CardGamePlayer = fakeModel('CardGamePlayer');
  const SlotSeed = fakeModel('SlotSeed', { hidden: ['serverSeed'], timestamps: true });
  const SlotSpin = fakeModel('SlotSpin', { timestamps: true, unique: [{ fields: ['operationId'] }, { fields: ['seedId', 'nonce'], partial: { status: { $in: ['pending', 'settled'] } } }] });
  CardGamePlayer.rows.push({ _id: user, revision: 0, ruleVersion: 1, onboardedAt: '2026-12-01T00:00:00.000Z', ember, collection: {}, packs: {}, decks: [], receipts: [] });
  const logs = [];
  const load = slotLoader({
    'config/env.ts': { env: { slot: { enabled, betLevels: [10, 20, 50, 100, 200], maxPayout, maxWinMultiplier: 5000 } } },
    'models/CardGamePlayer.ts': { CardGamePlayer },
    'models/SlotSeed.ts': { SlotSeed },
    'models/SlotSpin.ts': { SlotSpin },
    'repositories/cardGame.repository.ts': { cardGameRepository: { log: async (id, kind, operationId, payload) => { logs.push({ kind, operationId, payload }); } } },
    'services/slot/rng.ts': rng,
  });
  const service = load('services/slot.service.ts').slotService;
  const engine = base('services/slot/engine.ts');
  const player = () => CardGamePlayer.rows[0];
  const op = extra => ({ operationId: randomUUID(), expectedRevision: player().revision, ...extra });
  return { service, engine, rng: realRng, op, player, logs, CardGamePlayer, SlotSeed, SlotSpin };
}

test('state creates the seed pair lazily, bumps the revision once and never exposes the server seed', async () => {
  const { service, player, rng, SlotSeed } = fixture();
  const state = await service.state(user);
  assert.equal(player().revision, 1, 'setting the pointer is a revision bump');
  assert.equal(player().slot.nonce, 0);
  assert.equal(state.seed.id, player().slot.seedId);
  assert.equal(state.seed.commit, rng.commitServerSeed(SERVER_SEED));
  assert.equal(state.seed.clientSeed, 'golden');
  assert.equal(state.seed.nonce, 0);
  assert.equal(state.last, null);
  assert.equal(state.ember, 1000);
  assert.equal(state.revision, 1);
  assert.equal(state.math.version, 'ember-slot-v2', 'new spins use the current table');
  assert.deepEqual(plain(state.config.betLevels), [10, 20, 50, 100, 200]);
  assert(!JSON.stringify(state).includes(SERVER_SEED), 'server seed stays hidden while the pair is active');
  const again = await service.state(user);
  assert.equal(player().revision, 1, 'a second read creates nothing');
  assert.equal(again.seed.id, state.seed.id);
  assert.equal(SlotSeed.rows.length, 1);
});

test('spin: one atomic Ember write, nonce and revision move together, replay returns the stored outcome', async () => {
  const { service, engine, rng, op, player, logs } = fixture();
  await service.state(user);
  const first = op();
  const lose = await service.spin(user, first, 10);
  assert.equal(lose.spin.bet, 10);
  assert.equal(lose.spin.payout, 0);
  assert.equal(lose.spin.status, 'settled');
  assert.equal(lose.spin.fairness.nonce, 0);
  assert.equal(lose.spin.fairness.serverSeed, null);
  assert.equal(lose.ember, 990);
  assert.equal(lose.revision, 2);
  assert.equal(lose.seed.nonce, 1);
  assert.equal(player().slot.nonce, 1);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].kind, 'ember');
  assert.equal(logs[0].payload.source, 'slot');
  assert.equal(logs[0].payload.net, -10);

  const replay = await service.spin(user, first, 10);
  assert.equal(replay.spin.id, lose.spin.id);
  assert.equal(replay.ember, 990, 'a replay charges nothing');
  assert.equal(player().slot.nonce, 1);
  assert.equal(logs.length, 1);
  await assert.rejects(service.spin(user, { operationId: first.operationId, expectedRevision: 2 }, 20), code('CONFLICT'), 'same operation id, different content');

  await service.spin(user, op(), 10);
  const win = await service.spin(user, op(), 10);
  assert.equal(win.spin.payout, 652);
  assert.equal(win.spin.fairness.nonce, 2);
  assert.equal(win.ember, 990 - 10 - 10 + 652);
  assert.equal(win.spin.maxMultiplier, 16);
  const expected = engine.spin(rng.seedStream(SERVER_SEED, 'golden', 2), 10);
  assert.deepEqual(plain(win.spin.script), plain(expected), 'the stored script is exactly what the engine produces for seed, client seed and nonce');
  assert.equal(win.spin.script.mathHash, win.spin.fairness.mathHash);
  const state = await service.state(user);
  assert.equal(state.last.id, win.spin.id);
  assert.equal(state.seed.nonce, 3);
});

test('a stale revision, a bet outside the levels or too little Ember change nothing', async () => {
  const { service, op, player, SlotSpin } = fixture({ ember: 15 });
  await service.state(user);
  await assert.rejects(service.spin(user, { operationId: randomUUID(), expectedRevision: 0 }, 10), code('CONFLICT'));
  await assert.rejects(service.spin(user, op(), 15), code('SLOT_BET_INVALID'));
  await assert.rejects(service.spin(user, op(), 20), code('CARD_INSUFFICIENT_EMBER'));
  assert.equal(player().ember, 15);
  assert.equal(player().slot.nonce, 0);
  assert.equal(SlotSpin.rows.length, 0, 'nothing pending is left behind');
  const ok = await service.spin(user, op(), 10);
  assert.equal(ok.ember, 5);
  await assert.rejects(service.spin(user, op(), 10), code('CARD_INSUFFICIENT_EMBER'));
});

test('two spins racing on the same revision: exactly one applies', async () => {
  const { service, op, player, SlotSpin, logs } = fixture();
  await service.state(user);
  const shared = player().revision;
  const results = await Promise.allSettled([
    service.spin(user, { operationId: randomUUID(), expectedRevision: shared }, 10),
    service.spin(user, { operationId: randomUUID(), expectedRevision: shared }, 10),
  ]);
  const fulfilled = results.filter(r => r.status === 'fulfilled');
  const rejected = results.filter(r => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert(['CONFLICT', 'SLOT_SPIN_VOID'].includes(rejected[0].reason.code), rejected[0].reason.message);
  assert.equal(player().ember, 990);
  assert.equal(player().slot.nonce, 1);
  assert.equal(SlotSpin.rows.filter(row => row.status === 'settled').length, 1);
  assert.equal(SlotSpin.rows.filter(row => row.status === 'pending').length, 0);
  assert.equal(logs.length, 1);
});

test('recovery A: the Ember write landed but the process died before settling; the next read settles it', async () => {
  const { service, op, player, SlotSpin, logs } = fixture();
  await service.state(user);
  let crashOnce = true;
  SlotSpin.hooks.beforeWrite = async kind => { if (kind === 'findOneAndUpdate' && crashOnce) { crashOnce = false; throw new Error('process died'); } };
  await assert.rejects(service.spin(user, op(), 10), /process died/);
  assert.equal(player().ember, 990, 'the atomic write applied');
  assert.equal(player().slot.nonce, 1);
  assert.equal(SlotSpin.rows[0].status, 'pending');
  assert.equal(logs.length, 0);
  const state = await service.state(user);
  assert.equal(SlotSpin.rows[0].status, 'settled');
  assert.equal(logs.length, 1, 'the Ember log is written on recovery');
  assert.equal(state.last.id, String(SlotSpin.rows[0]._id));
  assert.equal(player().ember, 990, 'no second debit or credit');
  assert.equal(player().revision, 2);
});

test('recovery B: the process died before the Ember write; the spin is voided, fenced, and its nonce is reused', async () => {
  const { service, op, player, SlotSpin, CardGamePlayer, logs } = fixture();
  await service.state(user);
  let crashOnce = true;
  CardGamePlayer.hooks.beforeWrite = async kind => { if (kind === 'updateOne' && crashOnce) { crashOnce = false; throw new Error('process died'); } };
  const failed = op();
  await assert.rejects(service.spin(user, failed, 10), /process died/);
  assert.equal(player().ember, 1000);
  assert.equal(player().slot.nonce, 0);
  assert.equal(SlotSpin.rows[0].status, 'pending');
  const revisionBefore = player().revision;
  await service.state(user);
  assert.equal(SlotSpin.rows[0].status, 'void');
  assert.equal(player().ember, 1000, 'a void spin costs nothing');
  assert.equal(player().slot.nonce, 0);
  assert.equal(player().revision, revisionBefore + 1, 'the fence bump makes the stale write impossible');
  assert.equal(logs.length, 0);
  await assert.rejects(service.spin(user, failed, 10), code('SLOT_SPIN_VOID'), 'retrying the dead operation reports the void');
  const next = await service.spin(user, op(), 10);
  assert.equal(next.spin.fairness.nonce, 0, 'the nonce the void spin claimed is free again');
  assert.equal(next.spin.status, 'settled');
  assert.equal(player().ember, 990);
});

test('rotating the seed reveals the old server seed and every earlier spin becomes verifiable', async () => {
  const { service, engine, rng, op, player, SlotSeed } = fixture();
  const state = await service.state(user);
  await service.spin(user, op(), 10);
  await service.spin(user, op(), 10);
  const win = await service.spin(user, op(), 20);
  assert.equal(win.spin.payout, 1304, 'nonce 2 wins 65.2x the bet');
  assert(!JSON.stringify(await service.history(user, 10)).includes(SERVER_SEED));

  await assert.rejects(service.rotateSeed(user, 'bad seed!'), code('UNPROCESSABLE'));
  const rotated = await service.rotateSeed(user, 'my-seed_2');
  assert.equal(rotated.revealed.id, state.seed.id);
  assert.equal(rotated.revealed.serverSeed, SERVER_SEED);
  assert.equal(rng.commitServerSeed(rotated.revealed.serverSeed), rotated.revealed.commit, 'the revealed seed matches the commit shown before the spins');
  assert.equal(rotated.revealed.nonceEnd, 3);
  assert.equal(rotated.seed.clientSeed, 'my-seed_2');
  assert.equal(rotated.seed.nonce, 0);
  assert.notEqual(rotated.seed.id, state.seed.id);
  assert.equal(player().slot.seedId, rotated.seed.id);
  assert.equal(player().slot.nonce, 0);
  assert.equal(SlotSeed.rows.find(row => String(row._id) === state.seed.id).status, 'revealed');

  const history = await service.history(user, 10);
  assert.equal(history.spins.length, 3);
  assert.equal(history.spins[0].fairness.serverSeed, SERVER_SEED, 'history now carries the revealed seed');
  const detail = await service.spinById(user, history.spins[0].id);
  assert.equal(detail.math.version, detail.spin.fairness.mathVersion, 'the spin comes with the table it was made with');
  assert.equal(detail.math.hash, detail.spin.fairness.mathHash);
  const replayed = engine.spin(rng.seedStream(detail.spin.fairness.serverSeed, detail.spin.fairness.clientSeed, detail.spin.fairness.nonce), detail.spin.bet);
  assert.equal(replayed.totalWin, detail.spin.payout);
  assert.deepEqual(plain(replayed), plain(detail.spin.script));
  assert.equal(detail.spin.fairness.mathHash, replayed.mathHash);

  const fresh = await service.spin(user, op(), 10);
  assert.equal(fresh.spin.fairness.seedId, rotated.seed.id);
  assert.equal(fresh.spin.fairness.nonce, 0);
  assert.equal(fresh.spin.fairness.serverSeed, null);
  await assert.rejects(service.spinById(user, '0000000000000000000000ff'), code('NOT_FOUND'));
});

test('the hard payout cap from env clamps a spin and marks it capped', async () => {
  const { service, op } = fixture({ maxPayout: 50 });
  await service.state(user);
  await service.spin(user, op(), 10);
  await service.spin(user, op(), 10);
  const win = await service.spin(user, op(), 10);
  assert.equal(win.spin.script.totalWin, 652, 'the script keeps the math result');
  assert.equal(win.spin.payout, 50);
  assert.equal(win.spin.capped, true);
  assert.equal(win.ember, 1000 - 30 + 50);
});

test('the kill switch answers 503 everywhere', async () => {
  const { service, op } = fixture({ enabled: false });
  await assert.rejects(service.state(user), code('SLOT_DISABLED'));
  await assert.rejects(service.spin(user, op(), 10), code('SLOT_DISABLED'));
  await assert.rejects(service.history(user), code('SLOT_DISABLED'));
  await assert.rejects(service.rotateSeed(user), code('SLOT_DISABLED'));
});

test('a player who has not onboarded cannot open the slot', async () => {
  const { service, op, CardGamePlayer } = fixture();
  CardGamePlayer.rows[0].onboardedAt = null;
  await assert.rejects(service.state(user), code('CARD_NOT_ONBOARDED'));
  await assert.rejects(service.spin(user, op(), 10), code('CARD_NOT_ONBOARDED'));
});
