import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { CardGamePlayer, type AviatorTicket, type CardPlayer } from '../models/CardGamePlayer.js';
import { AviatorBet, type AviatorBetDecisionStatus, type AviatorBetDoc } from '../models/AviatorBet.js';
import { AviatorRound, type AviatorRoundDoc, type AviatorRoundPhase } from '../models/AviatorRound.js';
import { cardGameRepository } from '../repositories/cardGame.repository.js';
import { friendshipRepository, pairKeyOf } from '../repositories/friendship.repository.js';
import { AppError, Errors } from '../utils/errors.js';
import { HeldRequests } from '../utils/heldRequests.js';
import { AVIATOR_ALGORITHM, commitServerSeed, crashDurationMs, deriveCrashCents, multiplierAt, newServerSeed, payoutFor } from './aviator/logic.js';
import { profileOf, profileService, type PublicProfile } from './profile.service.js';

export interface AviatorOperation {
  operationId: string;
  expectedRevision: number;
}

interface RoundView {
  id: string;
  phase: AviatorRoundPhase;
  serverNow: string;
  openAt: string;
  startAt: string;
  /** Null while the round is running: its end is the crash time, which must stay secret until it happens. */
  phaseEndsAt: string | null;
  currentMultiplier: number;
  crashMultiplier: number | null;
  fairness: { algorithm: string; seedCommit: string; nonce: number; serverSeed: string | null };
}

interface BetView {
  id: string;
  roundId: string;
  amount: number;
  autoCashoutMultiplier: number | null;
  status: AviatorBetDoc['status'];
  cashoutMultiplier: number | null;
  payout: number;
  createdAt: string;
  settledAt: string | null;
}

/**
 * Someone who cashed out in the shared round. Like the Ember Duel leaderboard, a name and photo are
 * shown only for the viewer and accepted, unblocked friends; everyone else stays anonymous
 * (player: null). Stakes and payouts are never shared.
 */
interface CashoutView {
  id: string;
  multiplier: number;
  at: string;
  me: boolean;
  player: PublicProfile | null;
}

interface CrowdView {
  /** Bets in the round that were not cancelled, from every player. */
  players: number;
  cashouts: CashoutView[];
}

interface CrowdRow { betId: string; userId: Types.ObjectId; cents: number; at: Date }

const disabled =() => new AppError(503, 'AVIATOR_DISABLED', 'Ember Aviator đang tạm dừng.');
const locked = () => new AppError(409, 'AVIATOR_BET_LOCKED', 'Vòng này đã đóng cược.');
const crashed = () => new AppError(409, 'AVIATOR_CRASHED', 'Máy bay đã rơi trước khi cash out.');
const notStarted = () => new AppError(409, 'AVIATOR_NOT_STARTED', 'Máy bay chưa cất cánh.');
const PENDING_DEBIT_TIMEOUT_MS = 60_000;
/** Every player polls the state about once a second; share the round's raw crowd for a moment. */
const CROWD_CACHE_MS = 400;
const MAX_CROWD_CASHOUTS = 60;
let crowdCache: { roundId: string; at: number; players: number; rows: CrowdRow[] } | null = null;

/**
 * Landing watches: a request held open until its round crashes, so every screen learns of the crash
 * when it happens instead of at the next poll (a poll every 800 ms let the plane fly well past the crash).
 * The answer never leaves before the crash time, so it reveals nothing a running round keeps secret.
 * A watch ends after LANDING_MAX_WAIT_MS at most, under common proxy idle timeouts; the client asks again.
 */
const LANDING_MAX_WAIT_MS = 25_000;
const landings = new HeldRequests(4, 2_000, () => new AppError(429, 'AVIATOR_WATCH_LIMIT', 'Bạn đang mở quá nhiều màn hình Aviator.'));

function assertEnabled(): void {
  if (!env.aviator.enabled) throw disabled();
}

function playerState(userId: Types.ObjectId): Promise<CardPlayer | null> {
  return CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
}

function ensureOnboarded(player: CardPlayer | null): asserts player is CardPlayer {
  if (!player?.onboardedAt) throw new AppError(409, 'CARD_NOT_ONBOARDED', 'Hãy mở Ember Duel trước khi chơi Aviator.');
}

function multiplierNumber(cents: number | null): number | null {
  return cents === null ? null : cents / 100;
}

function betView(bet: AviatorBetDoc): BetView {
  return {
    id: String(bet._id), roundId: bet.roundId, amount: bet.amount,
    autoCashoutMultiplier: multiplierNumber(bet.autoCashoutCents), status: bet.status,
    cashoutMultiplier: multiplierNumber(bet.cashoutMultiplierCents), payout: bet.payout,
    createdAt: bet.createdAt.toISOString(), settledAt: bet.settledAt?.toISOString() ?? null,
  };
}

function roundView(round: AviatorRoundDoc, now: Date): RoundView {
  const current = round.phase === 'crashed' ? round.crashCents : round.phase === 'waiting' ? 100 : multiplierAt(now, round.startAt, round.crashCents);
  // Never expose `crashAt` while running: with the public growth curve it reveals the crash multiplier.
  const phaseEndsAt = round.phase === 'waiting' ? round.startAt : round.phase === 'running' ? null : new Date((round.settledAt ?? now).getTime() + env.aviator.cooldownMs);
  return {
    id: String(round._id), phase: round.phase, serverNow: now.toISOString(), openAt: round.openAt.toISOString(), startAt: round.startAt.toISOString(),
    phaseEndsAt: phaseEndsAt?.toISOString() ?? null, currentMultiplier: current / 100, crashMultiplier: round.phase === 'crashed' ? round.crashCents / 100 : null,
    fairness: { algorithm: round.algorithm, seedCommit: round.seedCommit, nonce: round.nonce, serverSeed: round.phase === 'crashed' ? round.serverSeed : null },
  };
}

/**
 * The crashed view of a round whose crash time has passed, even if no request has stored the crash yet.
 * The seed stays hidden until the stored round reveals it; the next state read brings it.
 */
function landedView(round: AviatorRoundDoc, now: Date): RoundView {
  if (round.phase === 'crashed') return roundView(round, now);
  const view = roundView(round, now);
  const crash = round.crashCents / 100;
  return {
    ...view, phase: 'crashed', currentMultiplier: crash, crashMultiplier: crash,
    phaseEndsAt: new Date(round.crashAt.getTime() + env.aviator.cooldownMs).toISOString(),
  };
}

async function createRound(now: Date): Promise<AviatorRoundDoc> {
  const serverSeed = newServerSeed();
  const id = new Types.ObjectId();
  const roundId = String(id);
  const startAt = new Date(now.getTime() + env.aviator.waitingMs);
  const crashCents = deriveCrashCents(serverSeed, roundId, 0, env.aviator.houseEdgeBps, env.aviator.maxMultiplierCents);
  const crashAt = new Date(startAt.getTime() + crashDurationMs(crashCents));
  try {
    return await AviatorRound.create({
      _id: id, phase: 'waiting', activeKey: 'active', openAt: now, startAt, crashAt, crashCents,
      seedCommit: commitServerSeed(serverSeed), serverSeed, nonce: 0, algorithm: AVIATOR_ALGORITHM,
    }) as unknown as AviatorRoundDoc;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const active = await AviatorRound.findOne({ activeKey: 'active' })
      .sort({ createdAt: 1, _id: 1 }).select('+serverSeed').exec();
    if (active) return active;
    throw error;
  }
}

async function finishDecision(bet: AviatorBetDoc): Promise<AviatorBetDoc> {
  const decision = bet.decision;
  if (!decision || (bet.status !== 'pending' && bet.status !== 'open')) return bet;
  // The ticket is the durable debit marker. If a process died after crediting but
  // before finalizing the bet, the missing ticket prevents a second credit.
  const balanceUpdate = await CardGamePlayer.updateOne({ _id: bet.userId, 'aviatorTickets.betId': String(bet._id) }, {
    $pull: { aviatorTickets: { betId: String(bet._id) } },
    $inc: { ember: decision.credit, revision: 1 },
  }).exec();
  const final = await AviatorBet.findOneAndUpdate({ _id: bet._id, status: bet.status }, {
    $set: { status: decision.status, cashoutMultiplierCents: decision.multiplierCents || null, payout: decision.credit, settledAt: decision.at },
    $unset: { activeKey: 1 },
  }, { new: true }).exec();
  if (final && decision.credit > 0 && balanceUpdate.modifiedCount === 1) {
    await cardGameRepository.log(bet.userId, 'ember', `aviator:${decision.status}:${bet._id}`, {
      source: 'aviator', action: decision.status === 'cashed_out' ? 'payout' : 'refund', betId: String(bet._id), amount: decision.credit,
    });
  }
  return final ?? await AviatorBet.findById(bet._id).orFail().exec();
}

async function recordDecision(bet: AviatorBetDoc, status: AviatorBetDecisionStatus, credit: number, multiplierCents: number): Promise<AviatorBetDoc> {
  const decided = await AviatorBet.findOneAndUpdate({ _id: bet._id, status: bet.status, decision: null }, {
    $set: { decision: { status, credit, multiplierCents, at: new Date() } },
  }, { new: true }).exec();
  return finishDecision(decided ?? await AviatorBet.findById(bet._id).orFail().exec());
}

function hasTicket(player: CardPlayer | null, bet: AviatorBetDoc): boolean {
  return player?.aviatorTickets?.some(ticket => ticket.betId === String(bet._id)) ?? false;
}

async function cancelPending(bet: AviatorBetDoc): Promise<AviatorBetDoc> {
  await CardGamePlayer.updateOne({ _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount } }, { $inc: { revision: 1 } }).exec();
  const player = await playerState(bet.userId);
  return recordDecision(bet, 'cancelled', hasTicket(player, bet) ? bet.amount : 0, 0);
}

async function debitForBet(bet: AviatorBetDoc): Promise<void> {
  const ticket: AviatorTicket = {
    betId: String(bet._id), operationId: bet.operationId, fingerprint: bet.fingerprint, roundId: bet.roundId,
    amount: bet.amount, autoCashoutCents: bet.autoCashoutCents, acceptedAt: new Date(),
  };
  const updated = await CardGamePlayer.updateOne({
    _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount },
    'aviatorTickets.betId': { $ne: ticket.betId },
  }, { $inc: { ember: -bet.amount, revision: 1 }, $push: { aviatorTickets: ticket } }).exec();
  if (updated.modifiedCount === 1) return;
  const player = await playerState(bet.userId);
  if (hasTicket(player, bet)) return;
  ensureOnboarded(player);
  if (player.revision !== bet.expectedRevision) throw Errors.conflict('Dữ liệu Ember đã thay đổi. Hãy tải lại trước khi cược.');
  if (player.ember < bet.amount) throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', `Cần ${bet.amount} Ember, bạn còn ${player.ember}.`);
  throw Errors.conflict();
}

async function markOpen(bet: AviatorBetDoc): Promise<AviatorBetDoc> {
  const opened = await AviatorBet.findOneAndUpdate({ _id: bet._id, status: 'pending', decision: null }, { $set: { status: 'open' } }, { new: true }).exec();
  if (opened) {
    await cardGameRepository.log(bet.userId, 'ember', `aviator:debit:${bet.operationId}`, {
      source: 'aviator', action: 'debit', betId: String(bet._id), roundId: bet.roundId, amount: bet.amount, autoCashoutMultiplier: multiplierNumber(bet.autoCashoutCents),
    });
    return opened;
  }
  return finishDecision(await AviatorBet.findById(bet._id).orFail().exec());
}

async function settleRound(round: AviatorRoundDoc): Promise<void> {
  const auto = await AviatorBet.find({ roundId: String(round._id), status: 'open', autoCashoutCents: { $ne: null, $lte: round.crashCents } }).exec();
  for (const bet of auto) await recordDecision(bet, 'cashed_out', payoutFor(bet.amount, bet.autoCashoutCents!, env.aviator.maxPayout), bet.autoCashoutCents!);
  const open = await AviatorBet.find({ roundId: String(round._id), status: 'open' }).exec();
  for (const bet of open) await recordDecision(bet, 'lost', 0, round.crashCents);
  const pending = await AviatorBet.find({ roundId: String(round._id), status: 'pending' }).exec();
  for (const bet of pending) await cancelPending(bet);
}

/** Refund bets attached to a round created by an older algorithm. */
async function refundLegacyBets(round: AviatorRoundDoc): Promise<void> {
  const bets = await AviatorBet.find({ roundId: String(round._id), status: { $in: ['pending', 'open'] } }).exec();
  for (const bet of bets) {
    const player = await playerState(bet.userId);
    await recordDecision(bet, 'cancelled', hasTicket(player, bet) ? bet.amount : 0, 0);
  }
}

/** Retire a round created by an older algorithm before it can accept or settle more bets. */
async function retireLegacyRound(round: AviatorRoundDoc, now: Date): Promise<void> {
  const retired = await AviatorRound.findOneAndUpdate(
    { _id: round._id, activeKey: 'active' },
    { $set: { phase: 'crashed', settledAt: now }, $unset: { activeKey: 1 } },
    { new: true },
  ).select('+serverSeed').exec();
  if (!retired) return;
  await refundLegacyBets(retired);
}

async function autoCashout(round: AviatorRoundDoc, now: Date): Promise<void> {
  const currentCents = multiplierAt(now, round.startAt, round.crashCents);
  const bets = await AviatorBet.find({ roundId: String(round._id), status: 'open', autoCashoutCents: { $ne: null, $lte: currentCents } }).exec();
  for (const bet of bets) await recordDecision(bet, 'cashed_out', payoutFor(bet.amount, bet.autoCashoutCents!, env.aviator.maxPayout), bet.autoCashoutCents!);
}

async function advanceRound(round: AviatorRoundDoc, now: Date): Promise<AviatorRoundDoc> {
  let current = round;
  if (current.phase === 'waiting' && current.startAt <= now) {
    current = await AviatorRound.findOneAndUpdate({ _id: current._id, phase: 'waiting', activeKey: 'active', startAt: { $lte: now } }, { $set: { phase: 'running' } }, { new: true }).select('+serverSeed').exec()
      ?? await AviatorRound.findById(current._id).select('+serverSeed').orFail().exec();
  }
  if (current.phase === 'running' && current.crashAt <= now) {
    current = await AviatorRound.findOneAndUpdate({ _id: current._id, phase: 'running', activeKey: 'active', crashAt: { $lte: now } }, { $set: { phase: 'crashed', settledAt: now }, $unset: { activeKey: 1 } }, { new: true }).select('+serverSeed').exec()
      ?? await AviatorRound.findById(current._id).select('+serverSeed').orFail().exec();
  }
  if (current.phase === 'running') await autoCashout(current, now);
  if (current.phase === 'crashed') await settleRound(current);
  return current;
}

async function ensureRound(now: Date): Promise<AviatorRoundDoc> {
  // `activeKey` is a sparse unique index in normal operation. The sort keeps
  // recovery deterministic if an index was added after older duplicate rows
  // were written or if a replica briefly exposes more than one candidate.
  let active = await AviatorRound.findOne({ activeKey: 'active' })
    .sort({ createdAt: 1, _id: 1 }).select('+serverSeed').exec();
  if (active) {
    if (active.algorithm !== AVIATOR_ALGORITHM) {
      await retireLegacyRound(active, now);
    } else {
      return advanceRound(active, now);
    }
  }
  const latest = await AviatorRound.findOne({ phase: 'crashed' })
    .sort({ settledAt: -1, _id: -1 }).select('+serverSeed').exec();
  if (latest?.settledAt && now.getTime() < latest.settledAt.getTime() + env.aviator.cooldownMs) {
    if (latest.algorithm !== AVIATOR_ALGORITHM) await refundLegacyBets(latest);
    else await settleRound(latest);
    return latest;
  }
  const created = await createRound(now);
  return advanceRound(created, now);
}

async function recoverUserBets(userId: Types.ObjectId, now: Date): Promise<void> {
  const bets = await AviatorBet.find({ userId, status: { $in: ['pending', 'open'] } }).exec();
  for (const bet of bets) {
    const round = await AviatorRound.findById(bet.roundId).select('+serverSeed').exec();
    if (!round) {
      await cancelPending(bet);
      continue;
    }
    if (bet.status === 'pending') {
      const player = await playerState(userId);
      if (round.phase !== 'waiting' || round.activeKey !== 'active' || round.startAt <= now || !player?.onboardedAt || (now.getTime() - bet.createdAt.getTime() >= PENDING_DEBIT_TIMEOUT_MS && !hasTicket(player, bet))) await cancelPending(bet);
      else if (hasTicket(player, bet)) await markOpen(bet);
    } else if (round.phase === 'crashed') {
      await settleRound(round);
    }
  }
}

/** Cash outs and player count of a round, shared by every viewer for CROWD_CACHE_MS. */
async function roundCrowd(roundId: string): Promise<{ players: number; rows: CrowdRow[] }> {
  const now = Date.now();
  if (crowdCache?.roundId === roundId && now - crowdCache.at < CROWD_CACHE_MS) return crowdCache;
  const [cashed, players] = await Promise.all([
    AviatorBet.find({ roundId, status: 'cashed_out' }).sort({ settledAt: -1, _id: -1 }).limit(MAX_CROWD_CASHOUTS)
      .select('_id userId cashoutMultiplierCents settledAt')
      .lean<Pick<AviatorBetDoc, '_id' | 'userId' | 'cashoutMultiplierCents' | 'settledAt'>[]>().exec(),
    AviatorBet.countDocuments({ roundId, status: { $ne: 'cancelled' } }).exec(),
  ]);
  const rows = cashed.reverse().map(bet => ({ betId: String(bet._id), userId: bet.userId, cents: bet.cashoutMultiplierCents ?? 100, at: bet.settledAt ?? new Date(now) }));
  crowdCache = { roundId, at: now, players, rows };
  return crowdCache;
}

/** The round's crowd as one viewer may see it: names only for themselves and their friends. */
async function crowdView(viewer: Types.ObjectId, roundId: string, ownBets: AviatorBetDoc[]): Promise<CrowdView> {
  const crowd = await roundCrowd(roundId);
  const viewerId = String(viewer);
  const rows = [...crowd.rows];
  // The viewer's own cash out may be newer than the shared snapshot.
  for (const bet of ownBets) {
    if (bet.status === 'cashed_out' && !rows.some(row => row.betId === String(bet._id))) {
      rows.push({ betId: String(bet._id), userId: bet.userId, cents: bet.cashoutMultiplierCents ?? 100, at: bet.settledAt ?? new Date() });
    }
  }
  rows.sort((a, b) => a.at.getTime() - b.at.getTime());
  const others = [...new Set(rows.map(row => String(row.userId)).filter(id => id !== viewerId))];
  const friends = others.length ? await friendshipRepository.acceptedUnblockedPairKeys(others.map(id => [viewer, id] as const)) : new Set<string>();
  const known = (userId: Types.ObjectId) => String(userId) === viewerId || friends.has(pairKeyOf(viewer, userId));
  const named = rows.filter(row => known(row.userId)).map(row => row.userId);
  const profiles = named.length ? await profileService.load(named) : new Map<string, PublicProfile>();
  return {
    players: Math.max(crowd.players, ownBets.filter(bet => bet.status !== 'cancelled').length),
    cashouts: rows.map(row => ({
      id: row.betId, multiplier: row.cents / 100, at: row.at.toISOString(), me: String(row.userId) === viewerId,
      player: known(row.userId) ? profileOf(profiles, row.userId) : null,
    })),
  };
}

export const aviatorService = {
  async state(userId: Types.ObjectId, now = new Date()) {
    assertEnabled();
    const player = await playerState(userId);
    ensureOnboarded(player);
    const round = await ensureRound(now);
    await recoverUserBets(userId, now);
    const bets = await AviatorBet.find({ userId, roundId: String(round._id) }).sort({ createdAt: 1 }).exec();
    const [currentPlayer, crowd] = await Promise.all([playerState(userId), crowdView(userId, String(round._id), bets)]);
    ensureOnboarded(currentPlayer);
    return { round: roundView(round, now), bets: bets.map(betView), crowd, ember: currentPlayer.ember, revision: currentPlayer.revision };
  },

  async history(userId: Types.ObjectId, limit = 20) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    const rounds = await AviatorRound.find({ phase: 'crashed' }).sort({ settledAt: -1 }).limit(Math.min(50, Math.max(1, limit))).select('+serverSeed').exec();
    const bets = await AviatorBet.find({ userId, roundId: { $in: rounds.map(round => String(round._id)) } }).exec();
    const byRound = new Map<string, BetView[]>(rounds.map(round => [String(round._id), []]));
    for (const bet of bets) byRound.get(bet.roundId)?.push(betView(bet));
    return { rounds: rounds.map(round => ({ ...roundView(round, round.settledAt ?? new Date()), bets: byRound.get(String(round._id)) ?? [] })) };
  },

  /**
   * Answers when the round crashes (with its crashed view) or after LANDING_MAX_WAIT_MS (`landed: false`,
   * ask again), whichever comes first. A round that has already crashed answers at once.
   */
  async landing(userId: Types.ObjectId, roundId: string, signal: AbortSignal): Promise<{ landed: boolean; round: RoundView | null }> {
    assertEnabled();
    const round = await AviatorRound.findById(roundId).select('+serverSeed').exec();
    if (!round) throw Errors.notFound('Vòng Aviator không tồn tại.');
    const crashAt = round.crashAt.getTime();
    if (round.phase === 'crashed' || Date.now() >= crashAt) return { landed: true, round: landedView(round, new Date()) };
    const reached = await landings.waitUntil(String(userId), Math.min(crashAt, Date.now() + LANDING_MAX_WAIT_MS), signal);
    const now = new Date();
    if (!reached || now.getTime() < crashAt) return { landed: false, round: null };
    return { landed: true, round: landedView(round, now) };
  },

  async placeBet(userId: Types.ObjectId, op: AviatorOperation, roundId: string, amount: number, autoCashoutMultiplier?: number | null) {
    assertEnabled();
    const autoCashoutCents = autoCashoutMultiplier == null ? null : Math.round(autoCashoutMultiplier * 100);
    if (!Number.isSafeInteger(amount) || amount < env.aviator.minBet || amount > env.aviator.maxBet) throw Errors.unprocessable(`Mức cược phải từ ${env.aviator.minBet} đến ${env.aviator.maxBet} Ember.`);
    if (autoCashoutCents !== null && (!Number.isSafeInteger(autoCashoutCents) || autoCashoutCents < 101 || autoCashoutCents > env.aviator.maxMultiplierCents)) throw Errors.unprocessable('Mốc auto cash out không hợp lệ.');
    const fingerprint = createHash('sha256').update(JSON.stringify([op.expectedRevision, roundId, amount, autoCashoutCents])).digest('hex');
    let bet: AviatorBetDoc | null = await AviatorBet.findOne({ operationId: op.operationId }).exec();
    if (!bet) {
      ensureOnboarded(await playerState(userId));
      const round = await ensureRound(new Date());
      if (String(round._id) !== roundId || round.phase !== 'waiting' || round.activeKey !== 'active') throw locked();
      const outstanding = await AviatorBet.exists({ userId, roundId, status: { $in: ['pending', 'open'] } });
      if (outstanding) throw Errors.conflict('Mỗi vòng chỉ nhận một cược đang mở cho mỗi người chơi.');
      try {
        bet = await AviatorBet.create({ operationId: op.operationId, fingerprint, expectedRevision: op.expectedRevision, userId, roundId, activeKey: `${userId}:${roundId}`, amount, autoCashoutCents, status: 'pending', payout: 0 });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        bet = await AviatorBet.findOne({ operationId: op.operationId }).exec();
        if (!bet) {
          const activeBet = await AviatorBet.findOne({ userId, roundId, status: { $in: ['pending', 'open'] } }).exec();
          if (activeBet) throw Errors.conflict('Mỗi vòng chỉ nhận một cược đang mở cho mỗi người chơi.');
        }
        if (!bet) throw error;
      }
    }
    if (!bet) throw Errors.internal('Không thể tạo cược Aviator.');
    if (String(bet.userId) !== String(userId)) throw Errors.forbidden();
    if (bet.fingerprint !== fingerprint) throw Errors.conflict('Mã thao tác đã được dùng cho nội dung khác.');
    bet = await finishDecision(bet);
    if (bet.status === 'cancelled') throw locked();
    if (bet.status !== 'pending') return { bet: betView(bet), ...(await this.state(userId)) };
    const round = await AviatorRound.findOne({ _id: bet.roundId, phase: 'waiting', activeKey: 'active' }).select('+serverSeed').exec();
    if (!round || round.startAt <= new Date()) {
      bet = await cancelPending(bet);
      throw locked();
    }
    const player = await playerState(userId);
    if (!hasTicket(player, bet)) await debitForBet(bet);
    if (!await AviatorRound.exists({ _id: bet.roundId, phase: 'waiting', activeKey: 'active', startAt: { $gt: new Date() } })) {
      bet = await cancelPending(bet);
      throw locked();
    }
    bet = await markOpen(bet);
    if (bet.status === 'cancelled') throw locked();
    return { bet: betView(bet), ...(await this.state(userId)) };
  },

  async cashout(userId: Types.ObjectId, _op: AviatorOperation, betId: string, roundId: string) {
    assertEnabled();
    if (!Types.ObjectId.isValid(betId)) throw Errors.notFound('Cược Aviator không tồn tại.');
    let bet = await AviatorBet.findById(betId).exec();
    if (!bet || String(bet.userId) !== String(userId) || bet.roundId !== roundId) throw Errors.notFound('Cược Aviator không tồn tại.');
    if (bet.status === 'cashed_out') return { bet: betView(bet), ...(await this.state(userId)) };
    if (bet.status !== 'open') throw crashed();
    const now = new Date();
    const flying = { _id: roundId, phase: 'running', activeKey: 'active', crashAt: { $gt: now } };
    let round = await AviatorRound.findOne(flying).select('+serverSeed').exec();
    if (!round) {
      // Just after take-off the stored phase can still read `waiting` until a poll or
      // the job advances it. Advance first so an early cash out is not mistaken for a crash.
      await ensureRound(now);
      bet = await AviatorBet.findById(betId).orFail().exec();
      if (bet.status === 'cashed_out') return { bet: betView(bet), ...(await this.state(userId)) };
      if (bet.status !== 'open') throw crashed();
      round = await AviatorRound.findOne(flying).select('+serverSeed').exec();
      if (!round) {
        if (await AviatorRound.exists({ _id: roundId, phase: 'waiting', startAt: { $gt: now } })) throw notStarted();
        throw crashed();
      }
    }
    const multiplierCents = multiplierAt(now, round.startAt, round.crashCents);
    const payout = payoutFor(bet.amount, multiplierCents, env.aviator.maxPayout);
    const settled = await recordDecision(bet, 'cashed_out', payout, multiplierCents);
    return { bet: betView(settled), ...(await this.state(userId)) };
  },

  async tick(now = new Date()): Promise<number> {
    if (!env.aviator.enabled) return 0;
    const round = await ensureRound(now);
    const pending = await AviatorBet.find({ status: 'pending' }).exec();
    for (const bet of pending) {
      const owner = await playerState(bet.userId);
      const linkedRound = await AviatorRound.findById(bet.roundId).select('+serverSeed').exec();
      if (!linkedRound || linkedRound.phase !== 'waiting' || linkedRound.activeKey !== 'active' || linkedRound.startAt <= now || !owner?.onboardedAt || (now.getTime() - bet.createdAt.getTime() >= PENDING_DEBIT_TIMEOUT_MS && !hasTicket(owner, bet))) await cancelPending(bet);
      else if (hasTicket(owner, bet)) await markOpen(bet);
    }
    return round.phase === 'crashed' ? 1 : 0;
  },
};
