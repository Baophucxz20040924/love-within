'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Types } = require('mongoose');
const { loader } = require('./harness.cjs');

function fixture(user = { _id: new Types.ObjectId('000000000000000000000001'), email: 'player@example.com', role: 'user' }) {
  let row = { _id: user._id, revision: 0, packs: {}, receipts: [] };
  const logs = [];
  const users = new Map([[user.email, user]]);
  const load = loader({
    'repositories/user.repository.ts': { userRepository: { findRecoveryByEmail: async email => users.get(email) ?? null } },
    'repositories/cardGame.repository.ts': {
      cardGameRepository: {
        get: async () => structuredClone(row),
        cas: async (previous, next) => {
          if (row.revision !== previous.revision) return false;
          row = structuredClone({ ...next, revision: previous.revision + 1 });
          return true;
        },
        log: async (...args) => logs.push(args),
      },
    },
    'services/credential.service.ts': {
      credentialService: { assertAdmin: async () => {} },
      normalizeEmail: email => email.toLowerCase().trim(),
      isAppAccount: account => account.role !== 'admin' && account.email !== 'admin@phucxz.com',
    },
  });
  return { service: load('services/adminPackGift.service.ts').adminPackGiftService, get: () => row, logs, users };
}

test('admin pack gift grants golden packs and replays an operation without duplication', async () => {
  const { service, get, logs } = fixture();
  const actor = { userId: '000000000000000000000099', credentialVersion: 0 };
  const input = { email: ' PLAYER@EXAMPLE.COM ', packId: 'golden-legendary', count: 2, operationId: 'pack-gift-001' };
  const first = await service.gift(actor, input);
  assert.deepEqual(JSON.parse(JSON.stringify(first)), { email: 'player@example.com', packId: 'golden-legendary', count: 2, owned: 2 });
  assert.equal(get().packs['golden-legendary'], 2);
  assert.equal(get().revision, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(await service.gift(actor, input))), JSON.parse(JSON.stringify(first)));
  assert.equal(get().packs['golden-legendary'], 2);
  assert.equal(get().revision, 1);
  assert.equal(logs.length, 1);
  await assert.rejects(service.gift(actor, { ...input, count: 3 }), error => error.code === 'CONFLICT');
});

test('admin pack gift rejects unknown and administrator accounts', async () => {
  const actor = { userId: '000000000000000000000099', credentialVersion: 0 };
  const unknown = fixture();
  await assert.rejects(unknown.service.gift(actor, { email: 'missing@example.com', packId: 'core', count: 1, operationId: 'pack-gift-002' }), error => error.code === 'NOT_FOUND');
  const admin = fixture({ _id: new Types.ObjectId('000000000000000000000002'), email: 'admin@phucxz.com', role: 'admin' });
  await assert.rejects(admin.service.gift(actor, { email: 'ADMIN@PHUCXZ.COM', packId: 'core', count: 1, operationId: 'pack-gift-003' }), error => error.code === 'NOT_FOUND');
});
