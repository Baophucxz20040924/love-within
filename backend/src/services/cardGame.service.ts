import { createHash, randomInt, randomUUID } from 'node:crypto';
import type { Types } from 'mongoose';
import { LEGACY_BALANCE_SET_VERSION, SET_VERSION, type CardBalanceSnapshot } from '../config/cardGame/cards.js';
import { AI_DECKS, STARTER_DECK_CARDS, STARTER_DECK_NAME } from '../config/cardGame/decks.js';
import { REWARDS } from '../config/cardGame/economy.js';
import { ONBOARDING_PACK_ID, PACKS_VERSION, PACK_BY_ID } from '../config/cardGame/packs.js';
import { SHRINE_MIN_BURN, SHRINE_TIERS, shrineTierOf, shrineTitle } from '../config/cardGame/shrine.js';
import { DIFFICULTIES, RULES, RULE_VERSION, type Difficulty } from '../config/cardGame/rules.js';
import type { CardPlayer, Deck } from '../models/CardGamePlayer.js';
import type { CardLogKind } from '../models/CardGameLog.js';
import { cardGameRepository } from '../repositories/cardGame.repository.js';
import { friendBlockRepository } from '../repositories/friendSafety.repository.js';
import { AppError, Errors } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { addCopy, buyPacks, catalog, claimQuest, collectionNeedsMigration, collectionView, deckCards, deckProblems, migrateCollection, newDaily, openPack, questsNeedRefill, refillQuests, settleMatch, spinRandomPack, upgradeCard, upgradeQuote, type EconomyRng, type MatchReward } from './cardGame/economy.js';
import { runAiTurn } from './cardGame/engine/ai.js';
import { cloneFormation, DEFAULT_FORMATION, type FormationSnapshot } from './cardGame/engine/formation.js';
import { apply, createMatch } from './cardGame/engine/engine.js';
import { EngineError, type Action, type LogEvent } from './cardGame/engine/types.js';
import { matchView } from './cardGame/engine/view.js';
import { dayKey, matchExpired, nextDayStart } from './cardGame/time.js';
import { getBalanceSnapshot } from './emberDuelBalance.service.js';
import { emberDuelNoticeRepository } from '../repositories/emberDuelNotice.repository.js';
import { profileService, profileOf } from './profile.service.js';

export interface CardOperation { operationId: string; expectedRevision: number; matchId?: string }
export interface WriteResult<T = unknown> { player: PlayerView; result: T }
export type PlayerView = ReturnType<typeof view>;
export interface CardDeckSnapshot { deckName: string; cards: { cardId: string; level: number }[]; formation: FormationSnapshot }
export interface EmberDuelNoticeView {
  id: string; kind: 'gift' | 'announcement'; title: string; body: string;
  packId: string | null; packCount: number | null; banner: boolean;
  createdAt: string; expiresAt: string; claimed: boolean; seen: boolean;
}

const rng: EconomyRng = { int: n => (n <= 1 ? 0 : randomInt(n)) };
const fingerprint = (kind: string, op: CardOperation, payload: unknown) =>
  createHash('sha256').update(JSON.stringify([kind, op.expectedRevision, op.matchId ?? null, payload])).digest('hex');
const conflict = () => new AppError(409, 'CARD_STATE_CHANGED', 'Dữ liệu đã thay đổi. Hãy đồng bộ lại trước khi tiếp tục.');
const copy = (p: CardPlayer): CardPlayer => structuredClone(p);

export function view(p: CardPlayer) {
  return {
    revision: p.revision, serverNow: Date.now(), setVersion: SET_VERSION, packVersion: PACKS_VERSION, ruleVersion: RULE_VERSION, balanceVersion: p.balanceVersion ?? 0,
    onboarded: p.onboardedAt !== null, ember: p.ember, collection: collectionView(p.collection),
    decks: p.decks.map(deck => ({ ...deck, problems: deckProblems(p, deck.cardIds) })), activeDeckId: p.activeDeckId,
    packs: p.packs, packsSinceLegendary: p.packsSinceLegendary, legendaryPityIn: Math.max(0, (PACK_BY_ID.get(ONBOARDING_PACK_ID)?.legendaryPity ?? 100) - p.packsSinceLegendary),
    stats: p.stats, daily: { ...p.daily, freeSpinUsed: p.daily.freeSpinUsed === true, resetsAt: nextDayStart() },
    match: p.match ? matchView(p.match) : null,
    shrine: { burned: p.shrine?.burned ?? 0, burns: p.shrine?.burns ?? 0, title: shrineTitle(p.shrine?.title) },
    recentOperations: p.receipts.map(r => r.operationId),
  };
}
function replay(p: CardPlayer, op: CardOperation, hash: string): WriteResult | null {
  const receipt = p.receipts.find(r => r.operationId === op.operationId);
  if (!receipt) return null;
  if (receipt.fingerprint !== hash) throw Errors.conflict('Mã thao tác đã được sử dụng cho nội dung khác.');
  return { player: view(p), result: receipt.result };
}
function check(p: CardPlayer, op: CardOperation): void {
  if (p.revision !== op.expectedRevision) throw conflict();
  if (p.ruleVersion !== RULE_VERSION) throw conflict();
}
function receipt(p: CardPlayer, op: CardOperation, hash: string, result: unknown): void {
  p.receipts = [...p.receipts, { operationId: op.operationId, fingerprint: hash, result }].slice(-20);
}
function requireOnboarded(p: CardPlayer): void {
  if (!p.onboardedAt) throw new AppError(409, 'CARD_NOT_ONBOARDED', 'Hãy nhận bộ khởi đầu trước.');
}

/** Loads the player and applies time-based transitions (idle match expiry, daily reset, rule upgrades) before any read or write. */
async function settledWithBalance(userId: Types.ObjectId): Promise<{ player: CardPlayer; balance: CardBalanceSnapshot }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const p = await cardGameRepository.get(userId, dayKey());
    const balance = await getBalanceSnapshot();
    const today = dayKey();
    const expired = p.match !== null && matchExpired(p.match);
    const dayChanged = p.daily.dayKey !== today;
    const stale = dayChanged || (p.daily.quests.length === 0 && p.onboardedAt !== null);
    // Boards from before quests refilled may hold claimed rows; give them new quests instead of waiting for tomorrow.
    const refill = !stale && questsNeedRefill(p.daily);
    // A rule change cannot resume a match built under the old rules: close it without reward, keep everything else.
    const outdated = p.ruleVersion !== RULE_VERSION;
    // A stored match from another rule set (or one without a stamp, i.e. older than v4) has a different shape; drop it.
    const foreignMatch = p.match !== null && (p.match.ruleVersion !== RULE_VERSION || !p.match.player?.formation || !p.match.ai?.formation);
    // Any stored entry in an older collection shape (pre-v5, or the short-lived per-copy list) is rewritten once.
    const reshape = collectionNeedsMigration(p.collection);
    const balanceChanged = (p.balanceVersion ?? 0) !== balance.version;
    const staleMatchBalance = p.match?.status === 'active' &&
      ((p.match.setVersion ?? LEGACY_BALANCE_SET_VERSION) !== SET_VERSION || (p.match.balance?.version ?? 0) !== balance.version);
    if (!expired && !stale && !refill && !outdated && !foreignMatch && !reshape && !balanceChanged && !staleMatchBalance) return { player: p, balance };
    const next = copy(p);
    if (next.match && foreignMatch) {
      if (next.match.status === 'active') logger.info('card match dropped after rule change', { userId: String(p._id), matchRule: next.match.ruleVersion ?? null });
      next.match = null;
    } else if (next.match && staleMatchBalance) {
      next.match.status = 'expired'; next.match.endReason = 'balanceChanged'; next.match.endedAt = new Date().toISOString();
      next.match.winner = null;
      next.match.log = [];
    } else if (next.match && expired) {
      next.match.status = 'expired'; next.match.endReason = 'idle'; next.match.endedAt = new Date().toISOString();
      next.match.log = [{ t: 'end', text: 'Trận đấu đã hết hạn vì không có hành động trong 30 phút.' }];
    }
    if (outdated) next.ruleVersion = RULE_VERSION;
    if (balanceChanged) next.balanceVersion = balance.version;
    // v5: one level per copy. Old shared levels stay on every copy, so nobody loses anything.
    if (reshape) next.collection = migrateCollection(next.collection);
    if (stale) {
      next.daily = newDaily(today, rng);
      if (!dayChanged) next.daily.freeSpinUsed = p.daily.freeSpinUsed === true;
    } else if (refill) refillQuests(next.daily, rng);
    if (await cardGameRepository.cas(p, next)) { next.revision = p.revision + 1; return { player: next, balance }; }
  }
  throw conflict();
}
async function settled(userId: Types.ObjectId): Promise<CardPlayer> {
  return (await settledWithBalance(userId)).player;
}

function noticeView(doc: { _id: unknown; kind: 'gift' | 'announcement'; title: string; body: string; packId: string | null; packCount: number | null; banner: boolean; createdAt: Date; expiresAt: Date }, player: CardPlayer): EmberDuelNoticeView {
  const id = String(doc._id);
  return {
    id, kind: doc.kind, title: doc.title, body: doc.body, packId: doc.packId, packCount: doc.packCount,
    banner: doc.banner, createdAt: doc.createdAt.toISOString(), expiresAt: doc.expiresAt.toISOString(),
    claimed: (player.claimedNoticeIds ?? []).includes(id), seen: (player.seenNoticeIds ?? []).includes(id),
  };
}
async function commit<T>(old: CardPlayer, next: CardPlayer, result: T, log?: { kind: CardLogKind; operationId: string; payload: unknown }): Promise<WriteResult<T>> {
  if (!(await cardGameRepository.cas(old, next))) throw conflict();
  next.revision = old.revision + 1;
  if (log) void cardGameRepository.log(old._id, log.kind, log.operationId, log.payload);
  return { player: view(next), result };
}
function takeEvents(p: CardPlayer): LogEvent[] {
  if (!p.match) return [];
  const events = p.match.log;
  p.match.log = [];
  return events;
}
/** Runs once when the match leaves `active`: stats, Ember and quests. */
function finishIfOver(p: CardPlayer): MatchReward | null {
  if (!p.match || p.match.status === 'active' || p.match.endedAt) return null;
  p.match.endedAt = new Date().toISOString();
  return settleMatch(p, p.match);
}

export const cardGameService = {
  async catalog() { return catalog(await getBalanceSnapshot()); },
  async state(userId: Types.ObjectId) { return view(await settled(userId)); },

  async inbox(userId: Types.ObjectId) {
    const player = await settled(userId);
    const notices = (await emberDuelNoticeRepository.listActive()).map(item => noticeView(item, player));
    return {
      notices,
      banner: notices.filter(item => item.kind === 'announcement' && item.banner).slice(0, 5),
      unread: notices.filter(item => item.kind === 'gift' ? !item.claimed : !item.seen).length,
    };
  },

  async markInboxSeen(userId: Types.ObjectId, ids: string[]) {
    const notices = await emberDuelNoticeRepository.listActive();
    const known = new Set(notices.map(item => String(item._id)));
    await cardGameRepository.markNoticesSeen(userId, ids.filter(id => known.has(id)).slice(0, 100));
    return { ok: true } as const;
  },

  async claimGift(userId: Types.ObjectId, op: CardOperation, noticeId: string) {
    const p = await settled(userId), hash = fingerprint('claimGift', op, noticeId);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op);
    const notice = await emberDuelNoticeRepository.get(noticeId);
    if (!notice || notice.kind !== 'gift' || !notice.packId || !notice.packCount || notice.expiresAt.getTime() <= Date.now()) {
      throw new AppError(404, 'CARD_NOTICE_NOT_FOUND', 'Quà này không còn khả dụng.');
    }
    if ((p.claimedNoticeIds ?? []).includes(noticeId)) throw new AppError(409, 'CARD_NOTICE_CLAIMED', 'Bạn đã nhận quà này rồi.');
    const next = copy(p);
    next.packs[notice.packId] = (next.packs[notice.packId] ?? 0) + notice.packCount;
    next.claimedNoticeIds = [...new Set([...(next.claimedNoticeIds ?? []), noticeId])].slice(-500);
    next.seenNoticeIds = [...new Set([...(next.seenNoticeIds ?? []), noticeId])].slice(-500);
    const result = { noticeId, packId: notice.packId, count: notice.packCount };
    receipt(next, op, hash, result);
    return commit(p, next, result, { kind: 'pack', operationId: op.operationId, payload: { action: 'claimGift', noticeId, packId: notice.packId, count: notice.packCount } });
  },

  /** Returns an immutable deck snapshot for a PvP challenge. The live deck remains editable until acceptance. */
  async pvpDeckSnapshot(userId: Types.ObjectId, deckId?: string, formation?: FormationSnapshot): Promise<CardDeckSnapshot> {
    const p = await settled(userId);
    requireOnboarded(p);
    const deck = p.decks.find(d => d.id === (deckId ?? p.activeDeckId));
    if (!deck) throw new AppError(422, 'CARD_DECK_INVALID', 'Hãy chọn một bộ bài trước khi thách đấu.');
    const problems = deckProblems(p, deck.cardIds);
    if (problems.length) throw new AppError(422, 'CARD_DECK_INVALID', problems[0]!, { problems, deckId: deck.id });
    let selectedFormation: FormationSnapshot;
    try { selectedFormation = cloneFormation(formation ?? deck.formation ?? DEFAULT_FORMATION); }
    catch (error) { throw new AppError(422, 'CARD_FORMATION_INVALID', (error as Error).message); }
    return { deckName: deck.name, cards: deckCards(p, deck.cardIds), formation: selectedFormation };
  },

  async onboard(userId: Types.ObjectId, op: CardOperation) {
    const p = await settled(userId), hash = fingerprint('onboard', op, null);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op);
    if (p.onboardedAt) throw new AppError(409, 'CARD_ALREADY_ONBOARDED', 'Bạn đã nhận bộ khởi đầu rồi.');
    const next = copy(p);
    next.onboardedAt = new Date().toISOString();
    const runtimeEnv = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env;
    const testEmber = runtimeEnv?.NODE_ENV === 'test' ? Number(runtimeEnv.CARD_GAME_BROWSER_TEST_STARTER_EMBER) : Number.NaN;
    const onboardingEmber = Number.isSafeInteger(testEmber) && testEmber >= 0 ? testEmber : REWARDS.onboardingEmber;
    next.ember += onboardingEmber;
    for (const cardId of STARTER_DECK_CARDS) addCopy(next, cardId);
    const deck: Deck = { id: randomUUID(), name: STARTER_DECK_NAME, cardIds: [...STARTER_DECK_CARDS], updatedAt: next.onboardedAt };
    next.decks = [deck]; next.activeDeckId = deck.id;
    if (next.daily.quests.length === 0) next.daily = newDaily(dayKey(), rng);
    const gift = buyPacks(next, ONBOARDING_PACK_ID, REWARDS.onboardingPacks, true);
    const result = { ember: onboardingEmber, packId: gift.packId, packs: gift.count, deckId: deck.id };
    receipt(next, op, hash, result);
    return commit(p, next, result, { kind: 'onboard', operationId: op.operationId, payload: { ember: onboardingEmber, packs: gift.count } });
  },

  async claimLogin(userId: Types.ObjectId, op: CardOperation) {
    const p = await settled(userId), hash = fingerprint('claimLogin', op, null);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op); requireOnboarded(p);
    if (p.daily.loginClaimed) throw new AppError(409, 'CARD_ALREADY_CLAIMED', 'Hôm nay bạn đã nhận thưởng đăng nhập.');
    const next = copy(p);
    next.daily.loginClaimed = true;
    next.ember += REWARDS.dailyLogin;
    const result = { ember: REWARDS.dailyLogin };
    receipt(next, op, hash, result);
    return commit(p, next, result, { kind: 'ember', operationId: op.operationId, payload: { source: 'dailyLogin', ember: REWARDS.dailyLogin, dayKey: next.daily.dayKey } });
  },

  async claimQuest(userId: Types.ObjectId, op: CardOperation, questId: string) {
    const p = await settled(userId), hash = fingerprint('claimQuest', op, questId);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op); requireOnboarded(p);
    const next = copy(p);
    const ember = claimQuest(next, questId, rng);
    const result = { ember, questId };
    receipt(next, op, hash, result);
    return commit(p, next, result, { kind: 'ember', operationId: op.operationId, payload: { source: 'quest', questId, ember, dayKey: next.daily.dayKey } });
  },

  async purchaseAndOpen(userId: Types.ObjectId, op: CardOperation, packId: string, count: number) {
    const p = await settled(userId), hash = fingerprint('purchaseAndOpen', op, [packId, count]);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op); requireOnboarded(p);
    const next = copy(p);
    const bought = buyPacks(next, packId, count);
    const opened = openPack(next, packId, rng, count);
    const result = { ...opened, emberSpent: bought.emberSpent };
    receipt(next, op, hash, result);
    return commit(p, next, result, { kind: 'pack', operationId: op.operationId, payload: { action: 'purchaseAndOpen', ...result } });
  },
  async buyPacks(userId: Types.ObjectId, op: CardOperation, packId: string, count: number) {
    const p = await settled(userId), hash = fingerprint('buyPacks', op, [packId, count]);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op); requireOnboarded(p);
    const next = copy(p);
    const result = buyPacks(next, packId, count);
    receipt(next, op, hash, result);
    return commit(p, next, result, { kind: 'pack', operationId: op.operationId, payload: { action: 'buy', packId, count, emberSpent: result.emberSpent } });
  },
  async spinRandomPack(userId: Types.ObjectId, op: CardOperation) {
    const p = await settled(userId), hash = fingerprint('spinRandomPack', op, null);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op); requireOnboarded(p);
    const next = copy(p);
    const result = spinRandomPack(next, rng);
    receipt(next, op, hash, result);
    return commit(p, next, result, { kind: 'pack', operationId: op.operationId, payload: { action: 'spinRandomPack', ...result } });
  },
  /** An owned batch is consumed in one revision-fenced operation. */
  async openPack(userId: Types.ObjectId, op: CardOperation, packId: string, count = 1) {
    const p = await settled(userId), hash = fingerprint('openPack', op, [packId, count]);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op); requireOnboarded(p);
    const next = copy(p);
    const before = next.packsSinceLegendary;
    const result = openPack(next, packId, rng, count);
    receipt(next, op, hash, result);
    return commit(p, next, result, { kind: 'pack', operationId: op.operationId, payload: { action: 'open', packId, count, packsSinceLegendaryBefore: before, cards: result.cards.map(c => ({ cardId: c.cardId, rarity: c.rarity, duplicate: c.wasDuplicate })) } });
  },
  async upgradeQuote(userId: Types.ObjectId, cardId: string, level?: number) {
    return upgradeQuote(await settled(userId), cardId, level);
  },
  /** Merges one +0 copy into the copy at level (default: the best copy that can merge). */
  async upgrade(userId: Types.ObjectId, op: CardOperation, cardId: string, level?: number) {
    const p = await settled(userId), hash = fingerprint('upgrade', op, [cardId, level ?? null]);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op); requireOnboarded(p);
    const next = copy(p);
    const { chance, roll, dropRoll, ...result } = upgradeCard(next, cardId, level, rng);
    receipt(next, op, hash, result);
    return commit(p, next, result, { kind: 'upgrade', operationId: op.operationId, payload: { cardId, fromLevel: result.fromLevel, level: result.level, chance, roll, dropRoll, success: result.success, copiesSpent: result.copiesSpent, emberSpent: result.emberSpent } });
  },

  async saveDeck(userId: Types.ObjectId, op: CardOperation, deckId: string, name: string, cardIds: string[], formation?: FormationSnapshot) {
    const p = await settled(userId), hash = fingerprint('saveDeck', op, [deckId, name, cardIds, formation ?? null]);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op); requireOnboarded(p);
    if (cardIds.length > RULES.deckSize) throw new AppError(422, 'CARD_DECK_INVALID', `Bộ bài tối đa ${RULES.deckSize} lá.`);
    const next = copy(p);
    const problems = deckProblems(next, cardIds).filter(problem => !problem.startsWith('Bộ bài cần đúng'));
    if (problems.length) throw new AppError(422, 'CARD_DECK_INVALID', problems[0]!, { problems });
    let snapshot: FormationSnapshot;
    try { snapshot = cloneFormation(formation ?? next.decks.find(d => d.id === deckId)?.formation ?? DEFAULT_FORMATION); }
    catch (error) { throw new AppError(422, 'CARD_FORMATION_INVALID', (error as Error).message); }
    const existing = next.decks.find(deck => deck.id === deckId);
    const now = new Date().toISOString();
    if (existing) { existing.name = name; existing.cardIds = [...cardIds]; existing.updatedAt = now; existing.formation = snapshot; }
    else {
      if (next.decks.length >= RULES.maxDecks) throw new AppError(422, 'CARD_DECK_LIMIT', `Tối đa ${RULES.maxDecks} bộ bài.`);
      next.decks.push({ id: deckId, name, cardIds: [...cardIds], updatedAt: now, formation: snapshot });
      if (!next.activeDeckId) next.activeDeckId = deckId;
    }
    const result = { deckId, problems: deckProblems(next, cardIds) };
    receipt(next, op, hash, result);
    return commit(p, next, result);
  },
  async deleteDeck(userId: Types.ObjectId, op: CardOperation, deckId: string) {
    const p = await settled(userId), hash = fingerprint('deleteDeck', op, deckId);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op); requireOnboarded(p);
    if (!p.decks.some(deck => deck.id === deckId)) throw Errors.notFound('Không có bộ bài này.');
    const next = copy(p);
    next.decks = next.decks.filter(deck => deck.id !== deckId);
    if (next.activeDeckId === deckId) next.activeDeckId = next.decks[0]?.id ?? null;
    const result = { deckId };
    receipt(next, op, hash, result);
    return commit(p, next, result);
  },
  async activateDeck(userId: Types.ObjectId, op: CardOperation, deckId: string) {
    const p = await settled(userId), hash = fingerprint('activateDeck', op, deckId);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op); requireOnboarded(p);
    if (!p.decks.some(deck => deck.id === deckId)) throw Errors.notFound('Không có bộ bài này.');
    const next = copy(p);
    next.activeDeckId = deckId;
    const result = { deckId };
    receipt(next, op, hash, result);
    return commit(p, next, result);
  },

  async startMatch(userId: Types.ObjectId, op: CardOperation, difficulty: Difficulty, deckId?: string, formation?: FormationSnapshot) {
    const { player: p, balance } = await settledWithBalance(userId);
    const hash = fingerprint('startMatch', op, [difficulty, deckId ?? null, formation ?? null]);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op); requireOnboarded(p);
    if (!DIFFICULTIES.includes(difficulty)) throw Errors.badRequest('Độ khó không hợp lệ.');
    if (p.match?.status === 'active') throw new AppError(409, 'CARD_MATCH_ACTIVE', 'Bạn đang có một trận chưa kết thúc.');
    const deck = p.decks.find(d => d.id === (deckId ?? p.activeDeckId));
    if (!deck) throw new AppError(422, 'CARD_DECK_INVALID', 'Hãy chọn một bộ bài trước khi đấu.');
    const problems = deckProblems(p, deck.cardIds);
    if (problems.length) throw new AppError(422, 'CARD_DECK_INVALID', problems[0]!, { problems, deckId: deck.id });
    const next = copy(p);
    const ai = AI_DECKS[difficulty];
    const aiDeck = ai.decks[randomInt(ai.decks.length)]!;
    const now = new Date().toISOString();
    const selectedFormation = formation ? cloneFormation(formation) : deck.formation;
    next.match = createMatch({ id: randomUUID(), difficulty, seed: randomInt(0, 2 ** 31), now, balance,
      player: { deckName: deck.name, cards: deckCards(next, deck.cardIds), formation: selectedFormation }, ai: { deckName: aiDeck.name, cards: aiDeck.cards.map(cardId => ({ cardId, level: ai.level })) } });
    if (next.match.whoseTurn === 'ai') runAiTurn(next.match);
    next.match.lastActionAt = now;
    const reward = finishIfOver(next);
    const result = { matchId: next.match.id, events: takeEvents(next), reward };
    receipt(next, op, hash, result);
    return commit(p, next, result);
  },

  async action(userId: Types.ObjectId, op: CardOperation, action: Action) {
    const p = await settled(userId), hash = fingerprint('action', op, action);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op); requireOnboarded(p);
    if (!p.match || p.match.id !== op.matchId) throw conflict();
    if (p.match.status !== 'active') throw new AppError(409, 'CARD_MATCH_OVER', 'Trận đấu đã kết thúc.');
    const next = copy(p);
    const match = next.match!;
    match.log = [];
    try { apply(match, 'player', action); }
    catch (error) {
      if (error instanceof EngineError) throw new AppError(422, error.code, error.message);
      throw error;
    }
    if (match.status === 'active' && match.whoseTurn === 'ai') runAiTurn(match);
    match.lastActionAt = new Date().toISOString();
    const reward = finishIfOver(next);
    const result = { events: takeEvents(next), reward };
    receipt(next, op, hash, result);
    const log = reward ? { kind: 'matchEnd' as CardLogKind, operationId: op.operationId, payload: { matchId: match.id, difficulty: match.difficulty, status: match.status, reward, turns: match.turn, stats: match.player.stats } } : undefined;
    return commit(p, next, result, log);
  },

  /** Lò Thiêng: Ember burned here is gone for good. A title just reached is put on at once. */
  async burnEmber(userId: Types.ObjectId, op: CardOperation, amount: number) {
    const p = await settled(userId), hash = fingerprint('burnEmber', op, amount);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op); requireOnboarded(p);
    if (!Number.isSafeInteger(amount) || amount < SHRINE_MIN_BURN) throw Errors.badRequest(`Mỗi lần đốt ít nhất ${SHRINE_MIN_BURN.toLocaleString('vi-VN')} Ember.`);
    if (p.ember < amount) throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', 'Không đủ Ember.');
    const before = p.shrine?.burned ?? 0, burned = before + amount;
    if (!Number.isSafeInteger(burned)) throw Errors.badRequest('Số Ember không hợp lệ.');
    const tier = shrineTierOf(burned);
    const reached = tier && before < tier.burned ? tier : null;
    const next = copy(p);
    next.ember -= amount;
    next.shrine = { burned, burns: (p.shrine?.burns ?? 0) + 1, title: reached?.id ?? p.shrine?.title ?? null };
    const result = { amount, burned, reached: shrineTitle(reached?.id) };
    receipt(next, op, hash, result);
    return commit(p, next, result, { kind: 'ember', operationId: op.operationId, payload: { source: 'shrine', ember: -amount, before: p.ember, after: next.ember, burned, reached: reached?.id ?? null } });
  },
  /** Wears a title the player has reached, or none. */
  async wearTitle(userId: Types.ObjectId, op: CardOperation, titleId: string | null) {
    const p = await settled(userId), hash = fingerprint('wearTitle', op, titleId);
    const done = replay(p, op, hash); if (done) return done;
    check(p, op); requireOnboarded(p);
    const tier = SHRINE_TIERS.find(item => item.id === titleId);
    if (titleId !== null && (!tier || (p.shrine?.burned ?? 0) < tier.burned)) throw new AppError(422, 'CARD_TITLE_LOCKED', 'Bạn chưa mở danh hiệu này.');
    const next = copy(p);
    next.shrine = { burned: p.shrine?.burned ?? 0, burns: p.shrine?.burns ?? 0, title: titleId };
    const result = { title: shrineTitle(titleId) };
    receipt(next, op, hash, result);
    return commit(p, next, result);
  },
  /** The tiers, and the friends who burned most (the viewer included). */
  async shrine(userId: Types.ObjectId) {
    const blocked = await friendBlockRepository.blockedIdsFor(userId);
    const rows = await cardGameRepository.shrineBoard(userId, [...blocked], 20);
    const profiles = await profileService.load(rows.map(r => r._id), { skipMissing: true });
    return {
      minBurn: SHRINE_MIN_BURN, tiers: SHRINE_TIERS,
      board: rows.filter(r => profiles.has(String(r._id))).map(r => ({ player: profileOf(profiles, r._id), burned: r.burned, title: shrineTitle(r.title) })),
    };
  },

  async leaderboard(userId: Types.ObjectId, limit: number, cursor?: string) {
    const scope = `cards:friends:${RULE_VERSION}:${userId}`;
    let after: { wins: number; id: string } | undefined;
    if (cursor) {
      try {
        const a = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
        if (!Array.isArray(a) || a.length !== 3 || a[0] !== scope || !Number.isSafeInteger(a[1]) || a[1] < 0 || !/^[a-f\d]{24}$/.test(a[2])
          || Buffer.from(JSON.stringify(a)).toString('base64url') !== cursor) throw new Error('cursor');
        after = { wins: a[1], id: a[2] };
      } catch { throw Errors.badRequest('Cursor không hợp lệ.'); }
    }
    const blocked = await friendBlockRepository.blockedIdsFor(userId);
    const rows = await cardGameRepository.leaderboard(userId, [...blocked], limit, after);
    const page = rows.slice(0, limit), last = page[page.length - 1];
    const profiles = await profileService.load(page.map(r => r._id), { skipMissing: true });
    return {
      items: page.filter(r => profiles.has(String(r._id))).map(r => ({ player: profileOf(profiles, r._id), wins: r.wins, packs: r.packs, rank: r.rank, title: shrineTitle(r.title) })),
      nextCursor: rows.length > limit && last ? Buffer.from(JSON.stringify([scope, last.wins, String(last._id)])).toString('base64url') : null,
    };
  },
};
