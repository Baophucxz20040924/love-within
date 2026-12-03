import { createHash, randomInt, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { LEGACY_BALANCE_SET_VERSION, SET_VERSION, cardDef } from '../config/cardGame/cards.js';
import { RULES, RULE_VERSION } from '../config/cardGame/rules.js';
import { CardGamePlayer } from '../models/CardGamePlayer.js';
import type { Duel, DuelLogEntry } from '../models/CardGameMatch.js';
import { DUEL_LOG_KEEP, cardGamePvpRepository as repo } from '../repositories/cardGamePvp.repository.js';
import { friendshipRepository, pairKeyOf } from '../repositories/friendship.repository.js';
import { userRepository } from '../repositories/user.repository.js';
import { AppError, Errors } from '../utils/errors.js';
import { cardGameService, type CardOperation } from './cardGame.service.js';
import { apply, createMatch } from './cardGame/engine/engine.js';
import type { FormationSnapshot } from './cardGame/engine/formation.js';
import { EngineError, type Action, type LogEvent, type MatchState, type MatchStatus, type Side } from './cardGame/engine/types.js';
import { matchViewForSide, remapTarget } from './cardGame/engine/view.js';
import { getBalanceSnapshot } from './emberDuelBalance.service.js';
import { realtimeAudience } from './realtimeAudience.service.js';

const RECEIPT_KEEP = 64;
const missing = () => Errors.notFound('Không tìm thấy lời mời hoặc trận đấu.');
const conflict = () => new AppError(409, 'CARD_STATE_CHANGED', 'Trạng thái vừa thay đổi. Hãy thử lại.');
const occupied = () => Errors.conflict('Một người chơi đang trong trận PvP khác.');
const fingerprint = (payload: unknown) => createHash('sha256').update(JSON.stringify(payload)).digest('hex');
const duplicate = (error: unknown) => (error as { code?: number })?.code === 11000;
const opponent = (row: Duel, me: string) => row.participants.find(id => id !== me)!;
/** The challenger plays the engine's 'player' seat, the recipient the 'ai' seat. */
const seatOf = (row: Duel, me: string): Side => (row.participants[0] === me ? 'player' : 'ai');
function notify(row: Duel) {
  for (const id of row.participants) void realtimeAudience.own(id, 'friends', ['friend-card-pvp']);
}

/** Renders the engine's side tokens for one viewer: their own side reads "Bạn", the other side the opponent's name. */
export function renderText(text: string, viewer: Side, opponentName: string): string {
  return text.replace(/\{([SsHh]):(player|ai)\}/g, (_token, kind: string, side: string) => {
    const own = side === viewer;
    if (kind === 'S') return own ? 'Bạn' : opponentName;
    if (kind === 's') return own ? 'bạn' : opponentName;
    if (kind === 'H') return own ? 'Tướng của bạn' : `Tướng của ${opponentName}`;
    return own ? 'tướng của bạn' : `tướng của ${opponentName}`;
  });
}

/** One viewer's copy of raw engine events: seats become player/ai, tokens are rendered and the opponent's drawn or set cards stay hidden. */
export function eventsFor(raw: LogEvent[], viewer: Side, opponentName: string): LogEvent[] {
  const flip = (side: Side): Side => (side === viewer ? 'player' : 'ai');
  return raw.map(event => {
    const out: LogEvent = { ...event, text: renderText(event.text, viewer, opponentName) };
    if (event.side) out.side = flip(event.side);
    if (event.hero) out.hero = flip(event.hero);
    if (event.source) out.source = { ...event.source, side: flip(event.source.side) };
    if (event.target) out.target = { ...event.target, side: flip(event.target.side) };
    if (event.t === 'draw' || event.t === 'set') {
      if (event.side !== viewer) {
        delete out.cardId; delete out.iids; delete out.level; delete out.target;
        if (event.t === 'set') delete out.source;
      }
      else if (event.cardId) out.text = event.t === 'draw' ? `Bạn rút ${cardDef(event.cardId).name}.` : `Bạn úp bẫy ${cardDef(event.cardId).name}.`;
    }
    return out;
  });
}

/** The result as one participant sees it: the side that conceded reads `conceded`, a forfeit by timeout reads `lost`. */
export function outcomeFor(state: MatchState, viewer: Side): MatchStatus {
  if (state.status === 'active') return 'active';
  if (state.winner === null) return 'expired';
  if (state.winner === 'draw') return 'draw';
  if (state.winner === viewer) return 'won';
  return state.endReason === 'concede' ? 'conceded' : 'lost';
}

async function requirePair(me: string, target: string) {
  const [allowed, member] = await Promise.all([
    friendshipRepository.acceptedUnblockedPairKeys([[me, target]]), userRepository.isFriendsMember(target),
  ]);
  if (!member || !allowed.has(pairKeyOf(me, target))) throw missing();
}

async function load(me: string, id: string) {
  const balance = await getBalanceSnapshot();
  await repo.expire([me], new Date(), balance.version);
  const row = await repo.get(id, me);
  if (!row) throw missing();
  await requirePair(me, opponent(row, me));
  return { row, balance };
}

function replay(row: Duel, receipt: Duel['receipts'][number]) {
  const previous = row.receipts.find(r => r.id === receipt.id && r.actor === receipt.actor);
  if (previous && previous.hash !== receipt.hash) throw conflict();
  return Boolean(previous);
}

function withLog(row: Duel, list: LogEvent[]): DuelLogEntry[] {
  return [...(row.events ?? []), { revision: row.revision + 1, list }].slice(-DUEL_LOG_KEEP);
}

async function save(row: Duel, changes: Partial<Duel>, receipt: Duel['receipts'][number]) {
  const next = { ...row, ...changes, revision: row.revision + 1, receipts: [...row.receipts, receipt].slice(-RECEIPT_KEEP) };
  try {
    if (await repo.cas(row, next)) { notify(next); return next; }
  } catch (error) { if (duplicate(error)) throw occupied(); throw error; }
  const { row: current } = await load(receipt.actor, row._id);
  if (replay(current, receipt)) return current;
  throw conflict();
}

async function opponentOf(row: Duel, me: string) {
  const id = opponent(row, me);
  const names = await userRepository.findDisplayNames([new Types.ObjectId(id)]);
  return { id, displayName: names.get(id) ?? 'Đối thủ', avatarUrl: null };
}

/** Perspective view plus the per-revision event log after `since` (all kept revisions when omitted). */
function render(row: Duel, me: string, rival: Awaited<ReturnType<typeof opponentOf>>, since?: number) {
  if (!row.state) throw missing();
  const side = seatOf(row, me);
  const log = (row.events ?? []).filter(entry => since === undefined || entry.revision > since)
    .map(entry => ({ revision: entry.revision, events: eventsFor(entry.list, side, rival.displayName) }));
  return {
    ...matchViewForSide(row.state, side), status: outcomeFor(row.state, side), expiresAt: new Date(row.expiresAt).getTime(),
    revision: row.revision, serverNow: Date.now(), opponent: rival, log,
  };
}

export const cardGamePvpService = {
  async listChallenges(user: Types.ObjectId) {
    const me = String(user);
    const balance = await getBalanceSnapshot();
    await repo.expire([me], new Date(), balance.version);
    const rows = await repo.list(me);
    const ids = await friendshipRepository.friendIds(me);
    const allowed = await friendshipRepository.acceptedUnblockedPairKeys(ids.map(id => [me, id] as const));
    const friends = ids.filter(id => allowed.has(pairKeyOf(me, id)));
    const [onboarded, busy, members] = await Promise.all([
      CardGamePlayer.distinct('_id', { _id: { $in: friends }, onboardedAt: { $ne: null } }),
      repo.busy([me, ...friends.map(String)], balance.version),
      userRepository.findMembersByName(friends, '', Math.max(1, friends.length)),
    ]);
    const ready = new Set(onboarded.map(String));
    const names = new Map(members.map(u => [String(u._id), u.displayName]));
    const challenges = rows.flatMap(row => {
      const id = opponent(row, me);
      if (!names.has(id)) return [];
      return [{ id: row._id, role: row.participants[0] === me ? 'sent' : 'received', opponent: { id, displayName: names.get(id)! },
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
    const balance = await getBalanceSnapshot();
    await repo.expire(participants, now, balance.version);
    if ((await repo.busy(participants, balance.version)).length) throw occupied();
    if (!await CardGamePlayer.exists({ _id: target, onboardedAt: { $ne: null } })) throw missing();
    const offeredDeck = await cardGameService.pvpDeckSnapshot(user, deckId, formation);
    const row: Duel = { _id: randomUUID(), participants, pair: pairKeyOf(me, target), status: 'pending', state: null, ruleVersion: RULE_VERSION, setVersion: SET_VERSION, balanceVersion: balance.version,
      revision: 0, offeredDeck, createdAt: now, expiresAt: new Date(now.getTime() + 15 * 60_000), creationKey, receipts: [receipt], events: [] };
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
    const { row, balance } = await load(me, id);
    if (row.participants[1] !== me) throw missing();
    const receipt = { actor: me, id: op.operationId, hash: fingerprint(['respond', op.expectedRevision, accept, deckId, formation]) };
    if (replay(row, receipt)) return { matchId: accept ? id : null };
    if (row.status !== 'pending' || !row.offeredDeck || row.revision !== op.expectedRevision ||
      (row.setVersion ?? LEGACY_BALANCE_SET_VERSION) !== SET_VERSION || (row.balanceVersion ?? 0) !== balance.version) throw conflict();
    if (accept) {
      await repo.expire(row.participants, new Date(), balance.version);
      const deck = await cardGameService.pvpDeckSnapshot(user, deckId, formation);
      const now = new Date();
      const state = createMatch({ id, difficulty: 'normal', seed: randomInt(2 ** 31), now: now.toISOString(), balance, player: row.offeredDeck, ai: deck, pvp: true });
      // Who goes first and the opening turn stay readable for both players.
      const opening = state.log;
      state.log = [];
      await save(row, { status: 'active', offeredDeck: null, state, expiresAt: new Date(now.getTime() + RULES.idleTimeoutMs), events: withLog(row, opening) }, receipt);
    } else await save(row, { status: 'closed', offeredDeck: null }, receipt);
    return { matchId: accept ? id : null };
  },

  async getMatch(user: Types.ObjectId, id: string, since?: number) {
    const me = String(user);
    const { row } = await load(me, id);
    return render(row, me, await opponentOf(row, me), since);
  },

  async action(user: Types.ObjectId, op: CardOperation & { matchId: string }, input: Action) {
    const me = String(user);
    const { row, balance } = await load(me, op.matchId);
    const rival = await opponentOf(row, me);
    const receipt = { actor: me, id: op.operationId, hash: fingerprint(['action', op.expectedRevision, input]) };
    if (replay(row, receipt)) return { ...render(row, me, rival, row.revision), events: [] as LogEvent[] };
    if (!row.state || row.status !== 'active' || row.revision !== op.expectedRevision ||
      (row.state.setVersion ?? LEGACY_BALANCE_SET_VERSION) !== SET_VERSION || (row.state.balance?.version ?? 0) !== balance.version) throw conflict();
    const state = structuredClone(row.state);
    // Matches created before per-viewer text get it from their next action on.
    state.pvp = true;
    state.log = [];
    const side = seatOf(row, me);
    if (input.type !== 'concede' && state.whoseTurn !== side) throw Errors.conflict('Chưa đến lượt của bạn.');
    const action = 'targetId' in input && input.targetId ? { ...input, targetId: remapTarget(input.targetId, side) } : input;
    try { apply(state, side, action); }
    catch (e) { if (e instanceof EngineError) throw new AppError(422, e.code, e.message); throw e; }
    const raw = state.log;
    const now = new Date();
    state.log = [];
    state.lastActionAt = now.toISOString();
    const active = state.status === 'active';
    if (!active) state.endedAt = state.lastActionAt;
    const saved = await save(row, { state, status: active ? 'active' : 'closed', expiresAt: new Date(now.getTime() + RULES.idleTimeoutMs), events: withLog(row, raw) }, receipt);
    return { ...render(saved, me, rival, saved.revision), events: eventsFor(raw, side, rival.displayName) };
  },
};
