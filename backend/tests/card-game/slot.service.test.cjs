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

function fixture({ enabled = true, mistEnabled = true, aviaEnabled = true, maxPayout = 0, maxWinMultiplier = 0, ember = 1000, betLevels = [10, 20, 50, 100, 200] } = {}) {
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
    'config/env.ts': { env: { slot: { enabled, betLevels, maxPayout, maxWinMultiplier, mist: { enabled: mistEnabled, betLevels: [20, 40, 100, 200] }, avia: { enabled: aviaEnabled, betLevels: [10, 20, 50, 100] } } } },
    'models/CardGamePlayer.ts': { CardGamePlayer },
    'models/SlotSeed.ts': { SlotSeed },
    'models/SlotSpin.ts': { SlotSpin },
    'repositories/cardGame.repository.ts': { cardGameRepository: { log: async (id, kind, operationId, payload) => { logs.push({ kind, operationId, payload }); } } },
    'services/slot/rng.ts': rng,
  });
  const service = load('services/slot.service.ts').slotService;
  const engine = base('services/slot/engine.ts');
  const mist = base('services/slot/mist/engine.ts');
  const player = () => CardGamePlayer.rows[0];
  const op = extra => ({ operationId: randomUUID(), expectedRevision: player().revision, ...extra });
  return { service, engine, mist, rng: realRng, op, player, logs, CardGamePlayer, SlotSeed, SlotSpin };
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
  assert.equal(state.math.version, 'ember-slot-v4', 'new spins use the current table');
  assert.equal(state.config.maxWinMultiplier, 0, 'no cap from the table or env');
  assert.equal(state.config.maxPayout, 0);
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

test('a bet of billions is debited and paid to the last Ember', async () => {
  const { service, op, player } = fixture({ betLevels: [10, 20_000_000_000], ember: 60_487_467_575 });
  await service.state(user);
  for (let i = 0; i < 2; i++) assert.equal((await service.spin(user, op(), 20_000_000_000)).spin.payout, 0);
  const win = await service.spin(user, op(), 20_000_000_000);
  assert.equal(win.spin.payout, 1_304_000_000_000, 'the 65.2x of the fixed seeds');
  assert.equal(player().ember, 487_467_575 + 1_304_000_000_000);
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

test('two games share one seed line: Lò Rèn and Sương Đen spins take consecutive nonces, each with its own table', async () => {
  const { service, engine, mist, rng, op, player, logs, SlotSpin } = fixture({ ember: 100_000 });
  const forgeState = await service.state(user);
  const mistState = await service.state(user, 'mist');
  assert.equal(forgeState.config.game, 'forge');
  assert.deepEqual(plain(forgeState.config.modes), ['base', 'buy']);
  assert.equal(mistState.config.game, 'mist');
  assert.deepEqual(plain(mistState.config.modes), ['base', 'ante', 'buy']);
  assert.deepEqual(plain(mistState.config.betLevels), [20, 40, 100, 200]);
  assert.equal(mistState.math.version, 'ember-mist-v2');
  assert.equal(mistState.config.maxWinMultiplier, 0);
  assert.equal(mistState.seed.id, forgeState.seed.id, 'same seed pair');
  assert.equal(player().revision, 1, 'opening the second game creates nothing new');

  const a = await service.spin(user, op(), 10);
  const b = await service.spin(user, op(), 40, 'mist');
  const c = await service.spin(user, op(), 20, 'mist', 'ante');
  const d = await service.spin(user, op(), 10, 'forge', 'base');
  assert.deepEqual([a, b, c, d].map(r => r.spin.fairness.nonce), [0, 1, 2, 3]);
  assert.deepEqual([a, b, c, d].map(r => [r.spin.game, r.spin.mode, r.spin.bet, r.spin.stake]), [['forge', 'base', 10, 10], ['mist', 'base', 40, 40], ['mist', 'ante', 20, 25], ['forge', 'base', 10, 10]]);
  assert.equal(b.spin.fairness.mathVersion, 'ember-mist-v2');
  assert.equal(b.spin.script.game, 'mist');
  assert.equal(b.spin.script.mode, 'base');
  const mistV2 = slotLoader()('services/slot/mist/mathV2.ts').MIST_V2;
  const expectedB = mist.spinMist(rng.seedStream(SERVER_SEED, 'golden', 1), 40, 'base', mistV2);
  assert.deepEqual(plain(b.spin.script), plain(expectedB), 'the Sương Đen script is exactly the engine result for the shared seed and nonce');
  const expectedC = mist.spinMist(rng.seedStream(SERVER_SEED, 'golden', 2), 20, 'ante', mistV2);
  assert.equal(c.spin.payout, expectedC.totalWin);
  assert.equal(c.spin.script.stake, 25);
  const expectedD = engine.spin(rng.seedStream(SERVER_SEED, 'golden', 3), 10);
  assert.deepEqual(plain(d.spin.script), plain(expectedD), 'Lò Rèn keeps using its own engine on the shared nonce line');
  const spent = 10 + 40 + 25 + 10;
  const paid = a.spin.payout + b.spin.payout + c.spin.payout + d.spin.payout;
  assert.equal(player().ember, 100_000 - spent + paid, 'Ante debits 1.25x the bet');
  assert.equal(logs[2].payload.game, 'mist');
  assert.equal(logs[2].payload.mode, 'ante');
  assert.equal(logs[2].payload.stake, 25);
  assert.equal(logs[2].payload.net, c.spin.payout - 25);
  assert.equal(logs[0].payload.net, a.spin.payout - 10);

  // Per-game state and history; the unfiltered history shows both.
  assert.equal((await service.state(user)).last.id, d.spin.id);
  assert.equal((await service.state(user, 'mist')).last.id, c.spin.id);
  assert.deepEqual((await service.history(user, 10, 'mist')).spins.map(s => s.id), [c.spin.id, b.spin.id]);
  assert.deepEqual((await service.history(user, 10, 'forge')).spins.map(s => s.id), [d.spin.id, a.spin.id]);
  assert.equal((await service.history(user, 10)).spins.length, 4);
  const detail = await service.spinById(user, b.spin.id);
  assert.equal(detail.math.version, 'ember-mist-v2');
  assert.equal(detail.math.hash, b.spin.fairness.mathHash);
  assert.equal(detail.math.strips.base.length, 6, 'the mist table comes with its strips for replay');
  assert.equal(SlotSpin.rows.filter(row => row.game === 'mist').length, 2);

  // Validation.
  await assert.rejects(service.spin(user, op(), 10, 'mist'), code('SLOT_BET_INVALID'), 'mist bets are multiples of 20');
  await assert.rejects(service.spin(user, op(), 20, 'mist', 'bonus'), code('SLOT_MODE_INVALID'));
  await assert.rejects(service.spin(user, op(), 10, 'forge', 'ante'), code('SLOT_MODE_INVALID'), 'Lò Rèn has no Ante');
  await assert.rejects(service.spin(user, op(), 20, 'temple'), code('SLOT_GAME_INVALID'));
  await assert.rejects(service.state(user, 'temple'), code('SLOT_GAME_INVALID'));
  assert.equal(player().slot.nonce, 4, 'rejected spins take no nonce');
});

test('buying the feature debits 100x the bet, needs that much Ember, and always opens free spins', async () => {
  const { service, op, player, logs } = fixture({ ember: 2500 });
  await service.state(user, 'mist');
  await assert.rejects(service.spin(user, op(), 40, 'mist', 'buy'), code('CARD_INSUFFICIENT_EMBER'), '4 000 Ember needed');
  assert.equal(player().ember, 2500);
  const bought = await service.spin(user, op(), 20, 'mist', 'buy');
  assert.equal(bought.spin.mode, 'buy');
  assert.equal(bought.spin.stake, 2000);
  assert(bought.spin.script.base.scatters >= 4);
  assert(bought.spin.freeSpins >= 15);
  assert.equal(player().ember, 2500 - 2000 + bought.spin.payout);
  assert.equal(logs[0].payload.stake, 2000);
  assert.equal(logs[0].payload.net, bought.spin.payout - 2000);
  // A replay of the same operation charges nothing more.
  const replayOp = { operationId: randomUUID(), expectedRevision: player().revision };
  const emberBefore = player().ember;
  if (emberBefore >= 2000) {
    const once = await service.spin(user, replayOp, 20, 'mist', 'buy');
    const again = await service.spin(user, replayOp, 20, 'mist', 'buy');
    assert.equal(again.spin.id, once.spin.id);
    assert.equal(player().ember, emberBefore - 2000 + once.spin.payout);
    await assert.rejects(service.spin(user, replayOp, 20, 'mist', 'base'), code('CONFLICT'), 'same operation, different mode');
  }
});

test('spins from before the lobby (no game, mode or stake) read as Lò Rèn base spins staking the bet', async () => {
  const { service, engine, rng, op, player, SlotSpin, SlotSeed } = fixture();
  await service.state(user);
  const fresh = await service.spin(user, op(), 10);
  const row = SlotSpin.rows.find(r => String(r._id) === fresh.spin.id);
  delete row.game; delete row.mode; delete row.stake;
  // A pending legacy spin (crash between create and the Ember write) is still debited by its bet.
  const legacyOp = op();
  const seed = SlotSeed.rows[0];
  await SlotSpin.create({
    userId: user, operationId: legacyOp.operationId, fingerprint: 'x', expectedRevision: legacyOp.expectedRevision, seedId: seed._id, nonce: player().slot.nonce,
    bet: 20, payout: 0, maxMultiplier: 0, freeSpins: 0, capped: false, mathVersion: 'ember-slot-v2', mathHash: 'h', script: { totalWin: 0 }, status: 'pending',
  });
  const emberBefore = player().ember;
  await service.state(user);
  const legacy = SlotSpin.rows.find(r => r.operationId === legacyOp.operationId);
  assert.equal(legacy.status, 'void', 'the write never happened, so recovery voids it');
  assert.equal(player().ember, emberBefore);

  const state = await service.state(user);
  assert.equal(state.last.id, fresh.spin.id);
  assert.equal(state.last.game, 'forge');
  assert.equal(state.last.mode, 'base');
  assert.equal(state.last.stake, 10);
  const history = await service.history(user, 10, 'forge');
  assert.equal(history.spins.length, 1);
  assert.equal((await service.history(user, 10, 'mist')).spins.length, 0);
  const detail = await service.spinById(user, fresh.spin.id);
  assert.equal(detail.math.version, 'ember-slot-v4');
  const replayed = engine.spin(rng.seedStream(SERVER_SEED, detail.spin.fairness.clientSeed, detail.spin.fairness.nonce), 10);
  assert.equal(replayed.totalWin, detail.spin.payout);
  const lobby = await service.lobby(user);
  assert.deepEqual(plain(lobby.games.map(g => g.id)), ['forge', 'mist']);
  assert.equal(lobby.games[0].last.id, fresh.spin.id);
  assert.equal(lobby.games[0].last.stake, 10);
  assert.equal(lobby.games[1].last, null);
  assert.equal(lobby.games[1].card.isNew, true);
  assert.equal(lobby.games[1].enabled, true);
  assert.equal(lobby.ember, player().ember);
});

test('SLOT_MIST_ENABLED=false stops Sương Đen only', async () => {
  const { service, op } = fixture({ mistEnabled: false });
  await service.state(user);
  await assert.rejects(service.state(user, 'mist'), code('SLOT_DISABLED'));
  await assert.rejects(service.spin(user, op(), 20, 'mist'), code('SLOT_DISABLED'));
  const ok = await service.spin(user, op(), 10);
  assert.equal(ok.spin.game, 'forge');
  const lobby = await service.lobby(user);
  assert.equal(lobby.games[1].enabled, false);
  assert.equal(lobby.games[0].enabled, true);
});
test('Aviator Ember 2 runs on the slot seed line, is not in the slot lobby, and Safe Landing debits 50x and always lands', async () => {
  const { service, op, player, logs } = fixture({ ember: 5000 });
  const state = await service.state(user, 'avia');
  assert.equal(state.math.version, 'ember-avia-v1');
  assert.deepEqual(plain(state.config.modes), ['base', 'buy']);
  assert.equal(state.config.maxWinMultiplier, 0, 'no win cap');
  assert.equal(state.last, null);
  const lobby = await service.lobby(user);
  assert.deepEqual(plain(lobby.games.map(game => game.id)), ['forge', 'mist'], 'Aviator Ember 2 lives in the Casino');

  const forge = await service.spin(user, op(), 10);
  const flight = await service.spin(user, op(), 20, 'avia');
  assert.equal(flight.spin.game, 'avia');
  assert.equal(flight.spin.fairness.nonce, forge.spin.fairness.nonce + 1, 'one nonce line for every game');
  assert.equal(flight.spin.stake, 20);
  assert.equal(flight.spin.script.game, 'avia');
  assert.equal(flight.spin.payout, flight.spin.script.totalWin);
  assert.equal(flight.spin.freeSpins, 0);
  await assert.rejects(service.spin(user, op(), 15, 'avia'), code('SLOT_BET_INVALID'));
  await assert.rejects(service.spin(user, op(), 20, 'avia', 'ante'), code('SLOT_MODE_INVALID'));

  const before = player().ember;
  const safe = await service.spin(user, op(), 10, 'avia', 'buy');
  assert.equal(safe.spin.mode, 'buy');
  assert.equal(safe.spin.stake, 500);
  assert.equal(safe.spin.script.landed, true, 'Safe Landing always lands');
  assert.equal(player().ember, before - 500 + safe.spin.payout);
  assert.equal(logs.at(-1).payload.game, 'avia');
  assert.equal(logs.at(-1).payload.stake, 500);
  await assert.rejects(service.spin(user, op(), 1000, 'avia', 'buy'), code('SLOT_BET_INVALID'));

  const history = await service.history(user, 10, 'avia');
  assert.deepEqual(plain(history.spins.map(spin => spin.id)), [safe.spin.id, flight.spin.id]);
  const detail = await service.spinById(user, flight.spin.id);
  assert.equal(detail.math.version, 'ember-avia-v1');
  assert.equal((await service.state(user, 'avia')).last.id, safe.spin.id);
});

test('SLOT_AVIA_ENABLED=false stops Aviator Ember 2 only', async () => {
  const { service, op } = fixture({ aviaEnabled: false });
  await service.state(user);
  await assert.rejects(service.state(user, 'avia'), code('SLOT_DISABLED'));
  await assert.rejects(service.spin(user, op(), 10, 'avia'), code('SLOT_DISABLED'));
  const ok = await service.spin(user, op(), 10);
  assert.equal(ok.spin.game, 'forge');
});