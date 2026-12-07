'use strict';
// Real HTTP against a freshly spawned dev server (local .env: loopback MongoDB, mock providers). Not part of `test:card-game`.
// Usage: node tests/card-game/e2e.cjs   (needs backend/.env configured for development and a reachable MongoDB)
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const assert = require('node:assert/strict');

const PORT = 4123;
const BASE = `http://127.0.0.1:${PORT}/api`;
const cwd = path.resolve(__dirname, '../..');

async function main() {
  const child = spawn(process.execPath, [require.resolve('tsx/cli'), 'src/server.ts'], { cwd, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', d => { logs += d; });
  child.stderr.on('data', d => { logs += d; });
  const stop = () => { try { if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/f', '/t']); else child.kill('SIGTERM'); } catch { /* already gone */ } };
  try {
    const deadline = Date.now() + 60_000;
    for (;;) {
      try { const r = await fetch(`${BASE}/health`); if (r.ok) break; } catch { /* not yet */ }
      if (Date.now() > deadline) throw new Error(`server did not start:\n${logs.slice(-2000)}`);
      await new Promise(r => setTimeout(r, 500));
    }
    const email = `cards-e2e-${Date.now()}@test.local`;
    const password = 'CardsE2e!2026pass';
    let r = await fetch(`${BASE}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, displayName: 'Card Tester' }) });
    const registered = await r.json().catch(() => ({}));
    assert.equal(r.status, 201, `register: ${JSON.stringify(registered)}`);
    const tokens = registered.data;
    const access = tokens.accessToken ?? tokens.tokens?.accessToken;
    assert(access, 'access token');
    const api = async (method, p, body) => {
      const res = await fetch(`${BASE}${p}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${access}` }, body: body ? JSON.stringify(body) : undefined });
      const json = await res.json().catch(() => ({}));
      return { status: res.status, ...json };
    };
    let rev = 0;
    const op = (extra = {}) => ({ operationId: randomUUID(), expectedRevision: rev, ...extra });
    const write = async (p, body) => { const res = await api('POST', p, body); assert(res.status < 300, `${p}: ${res.status} ${JSON.stringify(res.error)}`); rev = res.data.player.revision; return res.data; };

    r = await api('GET', '/friends/cards/state');
    assert.equal(r.status, 403, 'not a friends member yet');
    r = await api('POST', '/friends/join', {});
    assert(r.status < 300, `join ${r.status}`);
    const catalog = await api('GET', '/friends/cards/catalog');
    assert.equal(catalog.data.cards.length, 135); assert.equal(catalog.data.setVersion, 'core-v10'); assert.equal(catalog.data.packVersion, 'packs-v8'); assert.equal(catalog.data.packs.length, 8); assert.equal(catalog.data.upgradeSteps.length, 10); assert.deepEqual(catalog.data.levelBonus.minion.legendary, { attack: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10], health: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10] }); assert.equal(catalog.data.upgradeSteps[0].chance, undefined, 'catalog carries no odds'); assert.equal(catalog.data.rules.heroHp, 250);
    assert.equal(catalog.data.rules.poisonDamagePerStack, 5);
    r = await api('GET', '/friends/cards/state');
    assert.equal(r.data.onboarded, false); rev = r.data.revision;
    const onboarded = await write('/friends/cards/onboard', op());
    assert.equal(onboarded.player.ember, 300); assert.equal(onboarded.result.packs, 2); assert.equal(onboarded.player.packs.core, 2);
    const login = await write('/friends/cards/daily/claim-login', op());
    assert.equal(login.player.ember, 340);
    const bought = await write('/friends/cards/packs/buy', op({ packId: 'ember', count: 1 }));
    assert.equal(bought.player.ember, 340 - 230); assert.equal(bought.player.packs.ember, 1);
    const pack = await write('/friends/cards/packs/open', op({ packId: 'ember' }));
    assert.equal(pack.result.cards.length, 5); assert.equal(pack.result.remaining, 0);
    await write('/friends/cards/packs/open', op({ packId: 'core' })); await write('/friends/cards/packs/open', op({ packId: 'core' }));
    // Merge ("ghép thẻ"): main copy at a level + one +0 copy of the same card. A card you own once has nothing to eat.
    const latest = await api('GET', '/friends/cards/state');
    const single = Object.entries(latest.data.collection).find(([, e]) => e.copies === 1);
    const unowned = catalog.data.cards.find(c => !c.token && !latest.data.collection[c.id]);
    const blockedId = (single ?? [unowned.id])[0];
    const quote = await api('GET', `/friends/cards/cards/${blockedId}/upgrade-quote?level=0`);
    assert.equal(quote.data.chance, undefined, 'odds are hidden'); assert.equal(quote.data.level, 0);
    assert.equal(quote.data.inDecks, undefined, 'decks no longer reserve copies'); assert.equal(quote.data.materials, 0);
    assert.equal(quote.data.canAfford, false);
    const blocked = await api('POST', '/friends/cards/cards/upgrade', op({ cardId: blockedId, level: 0 }));
    assert.equal(blocked.status, 422); assert.equal(blocked.error.code, 'CARD_UPGRADE_BLOCKED');
    const badLevel = await api('GET', `/friends/cards/cards/${blockedId}/upgrade-quote?level=99`);
    assert.equal(badLevel.status, 400, 'level is validated');
    // The starter deck runs pairs; two +0 copies of a starter card can merge and the deck stays valid on the one copy left.
    const spare = Object.entries(latest.data.collection).find(([, e]) => e.byLevel[0] >= 2);
    assert(spare, 'onboarding gives two copies of the starter pairs');
    const up = await write('/friends/cards/cards/upgrade', op({ cardId: spare[0], level: 0 }));
    assert.equal(up.result.chance, undefined); assert.equal(up.player.collection[spare[0]].byLevel[1], up.result.success ? 1 : 0);
    assert.equal(up.player.collection[spare[0]].copies, spare[1].copies - 1, 'one +0 copy was the material');
    assert.deepEqual(up.player.decks.find(d => d.id === up.player.activeDeckId).problems, [], 'the starter deck is still valid');
    // stale revision -> 409
    const stale = await api('POST', '/friends/cards/daily/claim-quest', { operationId: randomUUID(), expectedRevision: 0, questId: 'q-win-1' });
    assert.equal(stale.status, 409, JSON.stringify(stale));
    // deck draft
    const deckId = randomUUID();
    const res = await fetch(`${BASE}/friends/cards/decks/${deckId}`, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${access}` }, body: JSON.stringify({ ...op(), name: 'Nháp', cardIds: ['c001', 'c002'] }) });
    const draft = await res.json(); assert.equal(res.status, 200, JSON.stringify(draft)); rev = draft.data.player.revision;
    assert.match(draft.data.result.problems[0], /20/);
    // a whole match
    const start = await write('/friends/cards/match/start', op({ difficulty: 'easy' }));
    let match = start.player.match;
    assert.equal(match.status, 'active'); assert.equal(match.ai.hand, undefined);
    let steps = 0, last = null;
    while (match.status === 'active' && steps++ < 300) {
      const legal = match.legal;
      let action = { type: 'endTurn' };
      if (legal.playable.length) { const i = legal.playable[0]; const t = legal.targets[i]; action = { type: 'play', handIndex: i, position: 'attack', ...(t ? { targetId: t.includes('h:ai') ? 'h:ai' : t[0] } : {}) }; }
      else if (legal.positions.length) action = { type: 'position', iid: legal.positions[0] };
      else { const a = Object.entries(legal.attackers)[0]; if (a) action = { type: 'attack', attackerIid: Number(a[0]), targetId: a[1].includes('h:ai') ? 'h:ai' : a[1][0] }; }
      last = await write('/friends/cards/match/action', op({ matchId: match.id, action }));
      match = last.player.match;
    }
    assert(['won', 'lost', 'draw'].includes(match.status), match.status);
    assert(last.result.reward, 'reward on the final action');
    const board = await api('GET', '/friends/cards/leaderboard');
    assert.equal(board.status, 200);
    console.log(JSON.stringify({ ok: true, outcome: match.status, turns: match.player.turns, steps, ember: last.player.ember, reward: last.result.reward, boardItems: board.data.items.length }));
  } finally { stop(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
