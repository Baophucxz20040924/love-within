import { createHash, randomInt, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { RULES, RULE_VERSION } from '../config/cardGame/rules.js';
import { CardGamePlayer } from '../models/CardGamePlayer.js';
import type { Duel } from '../models/CardGameMatch.js';
import { cardGamePvpRepository as repo } from '../repositories/cardGamePvp.repository.js';
import { friendshipRepository, pairKeyOf } from '../repositories/friendship.repository.js';
import { userRepository } from '../repositories/user.repository.js';
import { Errors } from '../utils/errors.js';
import { cardGameService, type CardOperation } from './cardGame.service.js';
import { apply, createMatch } from './cardGame/engine/engine.js';
import type { FormationSnapshot } from './cardGame/engine/formation.js';
import { EngineError, type Action } from './cardGame/engine/types.js';
import { matchViewForSide, remapTarget } from './cardGame/engine/view.js';
import { realtimeAudience } from './realtimeAudience.service.js';
import { AppError } from '../utils/errors.js';

const missing = () => Errors.notFound('Không tìm thấy lời mời hoặc trận đấu.');
const conflict = () => new AppError(409, 'CARD_STATE_CHANGED', 'Trạng thái vừa thay đổi. Hãy thử lại.');
const occupied = () => Errors.conflict('Một người chơi đang trong trận PvP khác.');
const fingerprint = (payload: unknown) => createHash('sha256').update(JSON.stringify(payload)).digest('hex');
const duplicate = (error: unknown) => (error as { code?: number })?.code === 11000;
const opponent = (row: Duel, me: string) => row.participants.find(id => id !== me)!;
function notify(row: Duel) {
  for (const id of row.participants) void realtimeAudience.own(id, 'friends', ['friend-card-pvp']);
}

async function requirePair(me: string, target: string) {
  const [allowed, member] = await Promise.all([
    friendshipRepository.acceptedUnblockedPairKeys([[me, target]]), userRepository.isFriendsMember(target),
  ]);
  if (!member || !allowed.has(pairKeyOf(me, target))) throw missing();
}

async function load(me: string, id: string) {
  await repo.expire([me], new Date());
  const row = await repo.get(id, me);
  if (!row) throw missing();
  await requirePair(me, opponent(row, me));
  return row;
}

function replay(row: Duel, receipt: Duel['receipts'][number]) {
  const previous = row.receipts.find(r => r.id === receipt.id && r.actor === receipt.actor);
  if (previous && previous.hash !== receipt.hash) throw conflict();
  return Boolean(previous);
}

async function save(row: Duel, changes: Partial<Duel>, receipt: Duel['receipts'][number]) {
  const next = { ...row, ...changes, revision: row.revision + 1, receipts: [...row.receipts, receipt] };
  try {
    if (await repo.cas(row, next)) { notify(next); return next; }
  } catch (error) { if (duplicate(error)) throw occupied(); throw error; }
  const current = await load(receipt.actor, row._id);
  if (replay(current, receipt)) return current;
  throw conflict();
}

async function view(row: Duel, me: string) {
  if (!row.state) throw missing();
  const side = row.participants[0] === me ? 'player' : 'ai';
  const id = opponent(row, me);
  const names = await userRepository.findDisplayNames([new Types.ObjectId(id)]);
  const base = matchViewForSide(row.state, side);
  const status = base.status === 'active' ? 'active' : base.winner === 'player' ? 'won' : base.winner === 'ai' ? 'lost' : base.status;
  return { ...base, status, revision: row.revision, opponent: { id, displayName: names.get(id) ?? 'Đối thủ', avatarUrl: null } };
}

export const cardGamePvpService = {
  async listChallenges(user: Types.ObjectId) {
    const me = String(user);
    await repo.expire([me], new Date());
    const rows = await repo.list(me);
    const ids = await friendshipRepository.friendIds(me);
    const allowed = await friendshipRepository.acceptedUnblockedPairKeys(ids.map(id => [me, id] as const));
    const friends = ids.filter(id => allowed.has(pairKeyOf(me, id)));
    const [onboarded, busy, members] = await Promise.all([
      CardGamePlayer.distinct('_id', { _id: { $in: friends }, onboardedAt: { $ne: null } }),
      repo.busy([me, ...friends.map(String)]),
      userRepository.findMembersByName(friends, '', Math.max(1, friends.length)),
    ]);
    const ready = new Set(onboarded.map(String));
    const names = new Map(members.map(u => [String(u._id), u.displayName]));
    const challenges = rows.flatMap(row => {
      const id = opponent(row, me);
      if (!names.has(id)) return [];
      return [{ id: row._id, role: row.participants[0] === me ? 'sent' : 'received', opponent: names.get(id)!,
        status: row.status === 'active' ? 'accepted' : 'pending', revision: row.revision, active: row.status === 'active',
        matchId: row.status === 'active' ? row._id : null, expiresAt: row.expiresAt.toISOString() }];
    });
    const pending = new Set(rows.map(row => opponent(row, me)));
    return { challenges, friends: members.filter(u => ready.has(String(u._id)) && !busy.includes(String(u._id)) && !pending.has(String(u._id)))
      .map(u => ({ id: String(u._id), displayName: u.displayName })) };
  },

  async createChallenge(user: Types.ObjectId, target: string, op: CardOperation, deckId?: string, formation?: FormationSnapshot) {
    const me = String(user);
    await requirePair(me, target);
    const creationKey = me + ':' + op.operationId;
    const receipt = { actor: me, id: op.operationId, hash: fingerprint(['offer', target, deckId, formation, op.expectedRevision]) };
    const existing = await repo.byCreation(creationKey);
    if (existing && replay(existing, receipt)) return { id: existing._id };
    const participants = [me, target];
    const now = new Date();
    await repo.expire(participants, now);
    if ((await repo.busy(participants)).length) throw occupied();
    if (!await CardGamePlayer.exists({ _id: target, onboardedAt: { $ne: null } })) throw missing();
    const offeredDeck = await cardGameService.pvpDeckSnapshot(user, deckId, formation);
    const row: Duel = { _id: randomUUID(), participants, pair: pairKeyOf(me, target), status: 'pending', state: null, ruleVersion: RULE_VERSION,
      revision: 0, offeredDeck, createdAt: now, expiresAt: new Date(now.getTime() + 15 * 60_000), creationKey, receipts: [receipt] };
    try { await repo.create(row); }
    catch (error) {
      if (!duplicate(error)) throw error;
      const previous = await repo.byCreation(creationKey);
      if (previous && replay(previous, receipt)) return { id: previous._id };
      throw Errors.conflict('Lời thách đấu giữa hai bạn đang chờ phản hồi.');
    }
    notify(row);
    return { id: row._id };
  },

  async respond(user: Types.ObjectId, id: string, op: CardOperation, accept: boolean, deckId?: string, formation?: FormationSnapshot) {
    const me = String(user);
    const row = await load(me, id);
    if (row.participants[1] !== me) throw missing();
    const receipt = { actor: me, id: op.operationId, hash: fingerprint(['respond', op.expectedRevision, accept, deckId, formation]) };
    if (replay(row, receipt)) return { matchId: accept ? id : null };
    if (row.status !== 'pending' || !row.offeredDeck || row.revision !== op.expectedRevision) throw conflict();
    if (accept) {
      await repo.expire(row.participants, new Date());
      const deck = await cardGameService.pvpDeckSnapshot(user, deckId, formation);
      const now = new Date();
      const state = createMatch({ id, difficulty: 'normal', seed: randomInt(2 ** 31), now: now.toISOString(), player: row.offeredDeck, ai: deck });
      state.log = [];
      await save(row, { status: 'active', offeredDeck: null, state, expiresAt: new Date(now.getTime() + RULES.idleTimeoutMs) }, receipt);
    } else await save(row, { status: 'closed', offeredDeck: null }, receipt);
    return { matchId: accept ? id : null };
  },

  async getMatch(user: Types.ObjectId, id: string) { return view(await load(String(user), id), String(user)); },

  async action(user: Types.ObjectId, op: CardOperation & { matchId: string }, input: Action) {
    const me = String(user);
    const row = await load(me, op.matchId);
    const receipt = { actor: me, id: op.operationId, hash: fingerprint(['action', op.expectedRevision, input]) };
    if (replay(row, receipt)) return view(row, me);
    if (!row.state || row.status !== 'active' || row.revision !== op.expectedRevision) throw conflict();
    const state = structuredClone(row.state);
    const side = row.participants[0] === me ? 'player' : 'ai';
    if (input.type !== 'concede' && state.whoseTurn !== side) throw Errors.conflict('Chưa đến lượt của bạn.');
    const action = 'targetId' in input && input.targetId ? { ...input, targetId: remapTarget(input.targetId, side) } : input;
    try { apply(state, side, action); }
    catch (e) { if (e instanceof EngineError) throw new AppError(422, e.code, e.message); throw e; }
    const events = state.log.map(event => {
      const perspective = {
        ...event,
        side: event.side === side ? 'player' : event.side ? 'ai' : event.side,
        hero: event.hero === side ? 'player' : event.hero ? 'ai' : event.hero,
      };
      if (event.cardId && event.side && event.side !== side) {
        const safe = { ...perspective };
        delete safe.cardId;
        return safe;
      }
      return perspective;
    });
    const now = new Date();
    state.log = [];
    state.lastActionAt = now.toISOString();
    const active = state.status === 'active';
    if (!active) state.endedAt = state.lastActionAt;
    return { ...(await view(await save(row, { state, status: active ? 'active' : 'closed', expiresAt: new Date(now.getTime() + RULES.idleTimeoutMs) }, receipt), me)), events };
  },
};
