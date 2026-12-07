'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader } = require('./harness.cjs');

const actor = { userId: '000000000000000000000001', credentialVersion: 2 };
const plain = (value) => JSON.parse(JSON.stringify(value));
const status = (code) => (error) => error.status === code;

function fixture() {
  const published = [{ _id: 'older:19', set: 'older', version: 19, overrides: [{ cardId: 'c001', cost: 9 }] }];
  const load = loader({
    'services/credential.service.ts': { credentialService: { async assertAdmin(userId, credentialVersion) {
      if (userId !== actor.userId || credentialVersion !== actor.credentialVersion) throw Object.assign(new Error('Denied'), { status: 401 });
    } } },
    'models/EmberDuelBalance.ts': { EmberDuelBalance: {
      findOne: (filter) => ({ read: (preference) => ({ sort: (sort) => ({ lean: () => ({ exec: async () => {
        assert.equal(preference, 'primary');
        const set = filter?.set;
        if (typeof set === 'string') {
          assert.deepEqual(plain(sort), { version: -1 });
          return published.filter(row => row.set === set).sort((a, b) => b.version - a.version)[0] ?? null;
        }
        assert.deepEqual(plain(sort), { createdAt: -1, version: -1 });
        const excluded = set?.$ne;
        const pattern = set?.$regex;
        return published.filter(row => (!excluded || row.set !== excluded) && (!pattern || pattern.test(row.set)))
          .sort((a, b) => (b.createdAt?.valueOf?.() ?? 0) - (a.createdAt?.valueOf?.() ?? 0) || b.version - a.version)[0] ?? null;
      } }) }) }) }),
      async create(row) {
        if (published.some(other => other._id === row._id)) throw Object.assign(new Error('Duplicate revision'), { code: 11000 });
        published.push(row);
      },
    } },
  });
  return { ...load('services/emberDuelBalance.service.ts'), published };
}

test('admin balance validates the exact override shape and integer bounds', () => {
  const { adminBalanceSchema: schema } = fixture();
  for (const override of [null, { cost: 1 }, { cost: 10 }, { attack: 0, health: 1 }, { attack: 1000, health: 1000 }]) {
    assert.ok(schema.safeParse({ cardId: 'c001', expectedVersion: 0, override }).success);
  }
  for (const override of [undefined, {}, { cost: 0 }, { cost: 11 }, { cost: '2' }, { attack: -1 }, { attack: 1.5 },
    { health: 0 }, { health: 1001 }, { attack: 1, keywords: [] }, { attack: null }]) {
    assert.equal(schema.safeParse({ cardId: 'c001', expectedVersion: 0, override }).success, false, JSON.stringify(override));
  }
  for (const expectedVersion of [-1, 0.5, '0', Number.MAX_SAFE_INTEGER]) {
    assert.equal(schema.safeParse({ cardId: 'c001', expectedVersion, override: null }).success, false);
  }
});

test('admin balance rejects unauthorized callers, unknown cards, and spell stats', async () => {
  const { emberDuelBalanceService: balance, published } = fixture();
  const input = { cardId: 'c001', expectedVersion: 0, override: { cost: 2 } };
  const invalidActor = { ...actor, credentialVersion: 1 };
  await assert.rejects(balance.get(invalidActor), status(401));
  await assert.rejects(balance.update(invalidActor, input), status(401));
  await assert.rejects(balance.update(actor, { ...input, cardId: '__proto__' }), status(400));
  await assert.rejects(balance.update(actor, { ...input, cardId: 'c004', override: { attack: 0 } }), status(400));
  await assert.rejects(balance.update(actor, { ...input, expectedSet: 'older' }), status(409));
  assert.equal(published.length, 1);
});

test('save replaces a card override, reset restores its base, and revisions preserve the author and other overrides', async () => {
  const { emberDuelBalanceService: balance, getBalanceSnapshot, published } = fixture();
  const snapshot = await balance.get(actor);
  const base = snapshot.cards.find(card => card.id === 'c001').base;
  assert.equal(snapshot.lastChange, null);
  assert.ok(snapshot.cards.some(card => card.token && card.text));
  assert.deepEqual(plain(await getBalanceSnapshot()), { version: 0, overrides: {} });

  const save = (cardId, expectedVersion, override) => balance.update(actor, { cardId, expectedVersion, override });
  const changed = await save('c001', 0, { attack: 0, health: 99 });
  const firstCard = changed.cards.find(card => card.id === 'c001');
  assert.deepEqual(plain(firstCard.effective), { cost: base.cost, attack: 0, health: 99 });
  assert.deepEqual({ ...plain(changed.lastChange), at: undefined }, { actorId: actor.userId, cardId: 'c001', action: 'save', at: undefined });
  assert.equal(changed.lastChange.at, published[1].createdAt.toISOString());
  await save('c004', 1, { cost: 5 });
  await save('c001', 2, { health: 90 });
  assert.deepEqual(plain(await getBalanceSnapshot()), { version: 3, overrides: { c001: { health: 90 }, c004: { cost: 5 } } });

  const reset = await save('c001', 3, null);
  const resetCard = reset.cards.find(card => card.id === 'c001');
  assert.equal(resetCard.override, null);
  assert.deepEqual(plain(resetCard.effective), plain(base));
  assert.deepEqual(plain(await getBalanceSnapshot()), { version: 4, overrides: { c004: { cost: 5 } } });
  assert.equal(published[4].action, 'reset');
  assert.equal(published[4].actorId, actor.userId);
  assert.deepEqual(plain(published[1].overrides), [{ cardId: 'c001', attack: 0, health: 99 }]);
});

test('two edits with the same expected version create a single revision', async () => {
  const { emberDuelBalanceService: balance, getBalanceSnapshot, published } = fixture();
  const results = await Promise.allSettled([
    balance.update(actor, { cardId: 'c001', expectedVersion: 0, override: { cost: 3 } }),
    balance.update(actor, { cardId: 'c004', expectedVersion: 0, override: { cost: 5 } }),
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const rejection = results.find(result => result.status === 'rejected').reason;
  assert.equal(rejection.status, 409);
  assert.equal(rejection.details.currentVersion, 1);
  assert.equal(published.length, 2);
  assert.equal((await getBalanceSnapshot()).version, 1);

  await assert.rejects(balance.update(actor, { cardId: 'c001', expectedVersion: 0, override: null }), status(409));
  assert.equal(published.length, 2);
});

test('base values are normalized away and no-op writes require the current version', async () => {
  const { emberDuelBalanceService: balance, published } = fixture();
  const initial = await balance.get(actor);
  const base = initial.cards.find(card => card.id === 'c001').base;
  const save = (expectedVersion, override) => balance.update(actor, { cardId: 'c001', expectedVersion, override });

  assert.equal((await save(0, null)).version, 0);
  assert.equal((await save(0, { ...base })).version, 0);
  assert.equal(published.length, 1);

  const saved = await save(0, { cost: base.cost, health: base.health + 1 });
  assert.equal(saved.version, 1);
  assert.deepEqual(plain(saved.cards.find(card => card.id === 'c001').override), { health: base.health + 1 });
  assert.equal((await save(1, { attack: base.attack, health: base.health + 1 })).version, 1);
  await assert.rejects(save(0, { health: base.health + 1 }), status(409));
  assert.equal(published.length, 2);

  const reset = await save(1, { ...base });
  assert.equal(reset.version, 2);
  assert.equal(reset.lastChange.action, 'reset');
  assert.equal(reset.cards.find(card => card.id === 'c001').override, null);
});

test('balance overrides carry across a card-set deploy before the first new-set edit', async () => {
  const { emberDuelBalanceService: balance, published } = fixture();
  published[0] = {
    _id: 'core-v7:19', set: 'core-v7', version: 19,
    overrides: [{ cardId: 'c001', cost: 9 }], actorId: { toString: () => actor.userId },
    cardId: 'c001', action: 'save', createdAt: new Date('2026-01-01T00:00:00Z'),
  };
  const carried = await balance.get(actor);
  assert.equal(carried.version, 19);
  assert.deepEqual(plain(carried.cards.find(card => card.id === 'c001').override), { cost: 9 });

  const updated = await balance.update(actor, { cardId: 'c004', expectedVersion: 19, override: { cost: 5 } });
  assert.equal(updated.version, 20);
  assert.deepEqual(plain(updated.cards.find(card => card.id === 'c001').override), { cost: 9 });
  assert.deepEqual(plain(updated.cards.find(card => card.id === 'c004').override), { cost: 5 });
  assert.equal(published.at(-1).set, 'core-v10');
});
