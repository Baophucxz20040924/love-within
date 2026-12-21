import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { CardGamePlayer, type CardPlayer, type DerbyTicket } from '../models/CardGamePlayer.js';
import { DerbyBet, type DerbyBetDecisionStatus, type DerbyBetDoc } from '../models/DerbyBet.js';
import { DERBY_SECRET_FIELDS, DerbyRound, type DerbyRoundDoc } from '../models/DerbyRound.js';
import { cardGameRepository } from '../repositories/cardGame.repository.js';
import { friendshipRepository, pairKeyOf } from '../repositories/friendship.repository.js';
import { AppError, Errors } from '../utils/errors.js';
import { HeldRequests } from '../utils/heldRequests.js';
import { moveStake, revertMove, withdrawSlip, type MoveChange } from './shared/slipEdits.js';
import { commitServerSeed, newServerSeed } from './aviator/logic.js';
import { DERBY_ALGORITHM, DERBY_SIDES, DRAW_RETURN, SIDE_RETURN, dealRound, payoutFor, stakeTotal, type DerbySide, type DerbyStakes } from './derby/logic.js';
import { profileOf, profileService, type PublicProfile } from './profile.service.js';

/**
 * Derby Lửa (plan/EMBER_DERBY.md): shared rounds on the Aviator pattern. A round opens when the previous one has
 * ended and someone asks; betting closes at `lockAt`, both cards show at `revealAt` and the round settles then. Every
 * slip debits its stakes and parks a ticket on the player in one write; settlement credits and removes the ticket in
 * one write, so a slip is paid exactly once whatever restarts in between.
 */
export interface DerbyOperation {
  operationId: string;
  expectedRevision: number;
}

/** betting until `lockAt`, locked until `revealAt`, revealed (cards and seed public) from then on. */
export type DerbyViewPhase = 'betting' | 'locked' | 'revealed';

export interface DerbyRoundView {
  id: string;
  phase: DerbyViewPhase;
  serverNow: string;
  openAt: string;
  lockAt: string;
  revealAt: string;
  endsAt: string;
  /** Null until the reveal. Ranks 0..12 stand for 2..A. */
  result: { home: number; away: number; winner: DerbySide } | null;
  fairness: { algorithm: string; seedCommit: string; serverSeed: string | null };
}

interface BetView {
  id: string;
  roundId: string;
  stakes: DerbyStakes;
  amount: number;
  status: DerbyBetDoc['status'];
  payout: number;
  createdAt: string;
  settledAt: string | null;
}

/** After the reveal: who came out ahead. Names only for the viewer and accepted, unblocked friends, as in Aviator. */
interface WinnerView { me: boolean; player: PublicProfile | null; net: number }

const disabled = () => new AppError(503, 'DERBY_DISABLED', 'Derby Lửa đang tạm dừng.');
const locked = () => new AppError(409, 'DERBY_BET_LOCKED', 'Vòng này đã khóa cược.');
const bothSides = () => new AppError(422, 'DERBY_BOTH_SIDES', 'Mỗi vòng chỉ cược một trong hai bên Nhà hoặc Khách.');
const PENDING_DEBIT_TIMEOUT_MS = 60_000;
/** Slips one player may send in a round; chips usually merge into a few. */
const MAX_SLIPS_PER_ROUND = 60;
const REVEAL_MAX_WAIT_MS = 25_000;
const HISTORY_ROUNDS = 60;
const MY_ROUNDS = 30;
const MAX_WINNERS = 8;
/** Every player polls the state every couple of seconds; share a round's raw crowd for a moment. */
const CROWD_CACHE_MS = 400;
const reveals = new HeldRequests(4, 2_000, () => new AppError(429, 'DERBY_WATCH_LIMIT', 'Bạn đang mở quá nhiều màn hình Derby Lửa.'));
let crowdCache: { key: string; at: number; players: number; winners: { userId: Types.ObjectId; net: number }[] } | null = null;

function assertEnabled(): void {
  if (!env.derby.enabled) throw disabled();
}

function playerState(userId: Types.ObjectId): Promise<CardPlayer | null> {
  return CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
}

function ensureOnboarded(player: CardPlayer | null): asserts player is CardPlayer {
  if (!player?.onboardedAt) throw new AppError(409, 'CARD_NOT_ONBOARDED', 'Hãy mở Ember Duel trước khi chơi Derby Lửa.');
}

const iso = (date: Date) => date.toISOString();

export function phaseAt(round: Pick<DerbyRoundDoc, 'lockAt' | 'revealAt'>, now: Date): DerbyViewPhase {
  return now < round.lockAt ? 'betting' : now < round.revealAt ? 'locked' : 'revealed';
}

function roundView(round: DerbyRoundDoc, now: Date): DerbyRoundView {
  const phase = phaseAt(round, now);
  const revealed = phase === 'revealed';
  return {
    id: String(round._id), phase, serverNow: iso(now), openAt: iso(round.openAt), lockAt: iso(round.lockAt), revealAt: iso(round.revealAt), endsAt: iso(round.endsAt),
    result: revealed ? { home: round.homeRank, away: round.awayRank, winner: round.winner } : null,
    fairness: { algorithm: round.algorithm, seedCommit: round.seedCommit, serverSeed: revealed ? round.serverSeed : null },
  };
}

function betView(bet: DerbyBetDoc): BetView {
  return {
    id: String(bet._id), roundId: bet.roundId, stakes: { home: bet.stakes.home, draw: bet.stakes.draw, away: bet.stakes.away }, amount: bet.amount,
    status: bet.status, payout: bet.payout, createdAt: iso(bet.createdAt), settledAt: bet.settledAt ? iso(bet.settledAt) : null,
  };
}

function configView() {
  const { minBet, maxRoundStake, bettingMs, lockMs, showMs } = env.derby;
  return {
    chips: env.derby.chips.filter(chip => chip >= minBet && chip <= maxRoundStake),
    minBet, maxRoundStake, bettingMs, lockMs, showMs,
    /** Paid per staked Ember, stake included. On a Hòa, Nhà and Khách stakes get half back. */
    returns: { side: SIDE_RETURN, draw: DRAW_RETURN },
  };
}

// ---- Ember movements: the same two-step decide/finish as Aviator and the sports book ---------------------------

async function finishDecision(bet: DerbyBetDoc): Promise<DerbyBetDoc> {
  const decision = bet.decision;
  if (!decision || (bet.status !== 'pending' && bet.status !== 'open')) return bet;
  // The ticket is the durable debit marker: without it there is nothing to credit, so a retry never pays twice.
  const balanceUpdate = await CardGamePlayer.updateOne({ _id: bet.userId, 'derbyTickets.betId': String(bet._id) }, {
    $pull: { derbyTickets: { betId: String(bet._id) } },
    $inc: { ember: decision.credit, revision: 1 },
  }).exec();
  const final = await DerbyBet.findOneAndUpdate({ _id: bet._id, status: bet.status }, {
    $set: { status: decision.status, payout: decision.credit, settledAt: decision.at },
  }, { new: true }).exec();
  if (final && decision.credit > 0 && balanceUpdate.modifiedCount === 1) {
    await cardGameRepository.log(bet.userId, 'ember', `derby:${decision.status}:${bet._id}`, {
      source: 'derby', action: decision.status === 'settled' ? 'payout' : 'refund', betId: String(bet._id), roundId: bet.roundId, amount: decision.credit,
    });
  }
  return final ?? await DerbyBet.findById(bet._id).orFail().exec();
}

async function recordDecision(bet: DerbyBetDoc, status: DerbyBetDecisionStatus, credit: number): Promise<DerbyBetDoc> {
  const decided = await DerbyBet.findOneAndUpdate({ _id: bet._id, status: bet.status, decision: null }, {
    $set: { decision: { status, credit, at: new Date() } },
  }, { new: true }).exec();
  return finishDecision(decided ?? await DerbyBet.findById(bet._id).orFail().exec());
}

function hasTicket(player: CardPlayer | null, bet: DerbyBetDoc): boolean {
  return player?.derbyTickets?.some(ticket => ticket.betId === String(bet._id)) ?? false;
}

async function cancelPending(bet: DerbyBetDoc): Promise<DerbyBetDoc> {
  // Moving the revision on stops a debit still in flight with the old one; a debit that already landed is refunded.
  await CardGamePlayer.updateOne({ _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount } }, { $inc: { revision: 1 } }).exec();
  const player = await playerState(bet.userId);
  return recordDecision(bet, 'cancelled', hasTicket(player, bet) ? bet.amount : 0);
}

async function debitForBet(bet: DerbyBetDoc): Promise<void> {
  const ticket: DerbyTicket = {
    betId: String(bet._id), operationId: bet.operationId, fingerprint: bet.fingerprint, roundId: bet.roundId, amount: bet.amount, acceptedAt: new Date(),
  };
  const updated = await CardGamePlayer.updateOne({
    _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount },
    'derbyTickets.betId': { $ne: ticket.betId },
  }, { $inc: { ember: -bet.amount, revision: 1 }, $push: { derbyTickets: ticket } }).exec();
  if (updated.modifiedCount === 1) return;
  const player = await playerState(bet.userId);
  if (hasTicket(player, bet)) return;
  ensureOnboarded(player);
  if (player.revision !== bet.expectedRevision) throw Errors.conflict('Dữ liệu Ember đã thay đổi. Hãy tải lại trước khi cược.');
  if (player.ember < bet.amount) throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', `Cần ${bet.amount} Ember, bạn còn ${player.ember}.`);
  throw Errors.conflict();
}

async function markOpen(bet: DerbyBetDoc): Promise<DerbyBetDoc> {
  const opened = await DerbyBet.findOneAndUpdate({ _id: bet._id, status: 'pending', decision: null }, { $set: { status: 'open' } }, { new: true }).exec();
  if (opened) {
    // A new player in the round: the shared crowd count must not wait for the cache to age out.
    crowdCache = null;
    await cardGameRepository.log(bet.userId, 'ember', `derby:debit:${bet.operationId}`, {
      source: 'derby', action: 'debit', betId: String(bet._id), roundId: bet.roundId, amount: bet.amount, stakes: bet.stakes,
    });
    return opened;
  }
  return finishDecision(await DerbyBet.findById(bet._id).orFail().exec());
}

// ---- rounds ----------------------------------------------------------------------------------------------------

async function createRound(now: Date): Promise<DerbyRoundDoc> {
  const serverSeed = newServerSeed();
  const id = new Types.ObjectId();
  const deal = dealRound(serverSeed, String(id));
  const lockAt = new Date(now.getTime() + env.derby.bettingMs);
  const revealAt = new Date(lockAt.getTime() + env.derby.lockMs);
  const endsAt = new Date(revealAt.getTime() + env.derby.showMs);
  try {
    return await DerbyRound.create({
      _id: id, phase: 'betting', activeKey: 'active', openAt: now, lockAt, revealAt, endsAt, settledAt: null,
      seedCommit: commitServerSeed(serverSeed), serverSeed, algorithm: DERBY_ALGORITHM, homeRank: deal.home, awayRank: deal.away, winner: deal.winner,
    }) as unknown as DerbyRoundDoc;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    // Another request opened the round first.
    const active = await DerbyRound.findOne({ activeKey: 'active' }).sort({ createdAt: 1, _id: 1 }).select(DERBY_SECRET_FIELDS).exec();
    if (active) return active;
    throw error;
  }
}

/** Pays every open slip of a revealed round and refunds slips whose debit never completed. Safe to run again. */
async function settleBets(round: DerbyRoundDoc): Promise<void> {
  const roundId = String(round._id);
  const open = await DerbyBet.find({ roundId, status: 'open' }).exec();
  for (const bet of open) await recordDecision(bet, 'settled', payoutFor(bet.stakes, round.winner));
  const pending = await DerbyBet.find({ roundId, status: 'pending' }).exec();
  for (const bet of pending) await cancelPending(bet);
}

async function settleRound(round: DerbyRoundDoc, now: Date): Promise<DerbyRoundDoc> {
  let current = round;
  if (current.phase !== 'settled') {
    current = await DerbyRound.findOneAndUpdate({ _id: round._id, phase: 'betting' }, { $set: { phase: 'settled', settledAt: now } }, { new: true })
      .select(DERBY_SECRET_FIELDS).exec()
      ?? await DerbyRound.findById(round._id).select(DERBY_SECRET_FIELDS).orFail().exec();
  }
  await settleBets(current);
  return current;
}

/** The round on the table now: settles it once its cards are out, and opens the next one once it has ended. */
async function ensureRound(now: Date): Promise<DerbyRoundDoc> {
  const active = await DerbyRound.findOne({ activeKey: 'active' }).sort({ createdAt: 1, _id: 1 }).select(DERBY_SECRET_FIELDS).exec();
  if (active) {
    const current = now >= active.revealAt ? await settleRound(active, now) : active;
    if (now < current.endsAt) return current;
    await DerbyRound.updateOne({ _id: current._id, activeKey: 'active' }, { $unset: { activeKey: 1 } }).exec();
  }
  return createRound(now);
}

async function recoverUserBets(userId: Types.ObjectId, now: Date): Promise<void> {
  const bets = await DerbyBet.find({ userId, status: { $in: ['pending', 'open'] } }).exec();
  for (const bet of bets) {
    const round = await DerbyRound.findById(bet.roundId).select(DERBY_SECRET_FIELDS).exec();
    if (!round) {
      await (bet.status === 'pending' ? cancelPending(bet) : recordDecision(bet, 'cancelled', bet.amount));
      continue;
    }
    if (bet.status === 'pending') {
      const player = await playerState(userId);
      if (now >= round.lockAt || !player?.onboardedAt || (now.getTime() - bet.createdAt.getTime() >= PENDING_DEBIT_TIMEOUT_MS && !hasTicket(player, bet))) await cancelPending(bet);
      else if (hasTicket(player, bet)) await markOpen(bet);
    } else if (now >= round.revealAt) {
      await settleRound(round, now);
    }
  }
}

// ---- views -----------------------------------------------------------------------------------------------------

/** What the player put on each side in the latest earlier round they played, for "Đặt lại". */
async function lastStakes(userId: Types.ObjectId, currentRoundId: string): Promise<DerbyStakes | null> {
  const latest = await DerbyBet.findOne({ userId, roundId: { $ne: currentRoundId }, status: { $in: ['open', 'settled'] } }).sort({ createdAt: -1 }).select('roundId').lean<{ roundId: string }>().exec();
  if (!latest) return null;
  const slips = await DerbyBet.find({ userId, roundId: latest.roundId, status: { $in: ['open', 'settled'] } }).select('stakes').lean<{ stakes: DerbyStakes }[]>().exec();
  const total: DerbyStakes = { home: 0, draw: 0, away: 0 };
  for (const slip of slips) for (const side of DERBY_SIDES) total[side] += slip.stakes[side];
  return stakeTotal(total) > 0 ? total : null;
}

async function roundCrowd(round: DerbyRoundDoc, now: Date) {
  const roundId = String(round._id);
  const revealed = now >= round.revealAt;
  const key = `${roundId}:${revealed ? 'r' : 'b'}`;
  if (crowdCache?.key === key && Date.now() - crowdCache.at < CROWD_CACHE_MS) return crowdCache;
  const [players, rows] = await Promise.all([
    DerbyBet.distinct('userId', { roundId, status: { $ne: 'cancelled' } }).exec(),
    revealed
      ? DerbyBet.aggregate<{ _id: Types.ObjectId; staked: number; paid: number }>([
        { $match: { roundId, status: 'settled' } },
        { $group: { _id: '$userId', staked: { $sum: '$amount' }, paid: { $sum: '$payout' } } },
      ]).option({ maxTimeMS: 3000 }).exec()
      : Promise.resolve([]),
  ]);
  const winners = rows.map(row => ({ userId: row._id, net: row.paid - row.staked })).filter(row => row.net > 0)
    .sort((a, b) => b.net - a.net).slice(0, MAX_WINNERS);
  crowdCache = { key, at: Date.now(), players: players.length, winners };
  return crowdCache;
}

async function crowdView(viewer: Types.ObjectId, round: DerbyRoundDoc, now: Date): Promise<{ players: number; winners: WinnerView[] }> {
  const crowd = await roundCrowd(round, now);
  const viewerId = String(viewer);
  const others = [...new Set(crowd.winners.map(row => String(row.userId)).filter(id => id !== viewerId))];
  const friends = others.length ? await friendshipRepository.acceptedUnblockedPairKeys(others.map(id => [viewer, id] as const)) : new Set<string>();
  const known = (userId: Types.ObjectId) => String(userId) === viewerId || friends.has(pairKeyOf(viewer, userId));
  const named = crowd.winners.filter(row => known(row.userId)).map(row => row.userId);
  const profiles = named.length ? await profileService.load(named) : new Map<string, PublicProfile>();
  return {
    players: crowd.players,
    winners: crowd.winners.map(row => ({ me: String(row.userId) === viewerId, player: known(row.userId) ? profileOf(profiles, row.userId) : null, net: row.net })),
  };
}

function cleanStakes(input: Partial<Record<DerbySide, number>>): DerbyStakes {
  const stakes: DerbyStakes = { home: input.home ?? 0, draw: input.draw ?? 0, away: input.away ?? 0 };
  const { minBet, maxRoundStake } = env.derby;
  for (const side of DERBY_SIDES) {
    const value = stakes[side];
    if (!Number.isSafeInteger(value) || value < 0 || (value > 0 && value < minBet)) throw Errors.unprocessable(`Mỗi cửa cược từ ${minBet} Ember.`);
  }
  const total = stakeTotal(stakes);
  if (total < minBet) throw Errors.unprocessable(`Mỗi cửa cược từ ${minBet} Ember.`);
  if (total > maxRoundStake) throw new AppError(422, 'DERBY_ROUND_LIMIT', `Mỗi vòng cược tối đa ${maxRoundStake.toLocaleString('vi-VN')} Ember.`);
  if (stakes.home > 0 && stakes.away > 0) throw bothSides();
  return stakes;
}

export const derbyService = {
  async state(userId: Types.ObjectId, now = new Date()) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    const round = await ensureRound(now);
    await recoverUserBets(userId, now);
    const roundId = String(round._id);
    const [bets, last, player, crowd] = await Promise.all([
      DerbyBet.find({ userId, roundId }).sort({ createdAt: 1 }).exec(),
      lastStakes(userId, roundId),
      playerState(userId),
      crowdView(userId, round, now),
    ]);
    ensureOnboarded(player);
    return { round: roundView(round, now), bets: bets.map(betView), lastStakes: last, crowd, ember: player.ember, revision: player.revision, config: configView() };
  },

  /** The last results for the road, and the player's own recent rounds with what each paid. */
  async history(userId: Types.ObjectId, now = new Date()) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    const rounds = await DerbyRound.find({ phase: 'settled' }).sort({ revealAt: -1 }).limit(HISTORY_ROUNDS).select(DERBY_SECRET_FIELDS).exec();
    const slips = await DerbyBet.find({ userId, status: { $ne: 'cancelled' } }).sort({ createdAt: -1 }).limit(MY_ROUNDS * 6).exec();
    const byRound = new Map<string, { stakes: DerbyStakes; amount: number; payout: number; open: boolean; at: Date }>();
    for (const slip of slips) {
      const entry = byRound.get(slip.roundId) ?? { stakes: { home: 0, draw: 0, away: 0 }, amount: 0, payout: 0, open: false, at: slip.createdAt };
      if (!byRound.has(slip.roundId) && byRound.size >= MY_ROUNDS) continue;
      for (const side of DERBY_SIDES) entry.stakes[side] += slip.stakes[side];
      entry.amount += slip.amount;
      entry.payout += slip.payout;
      entry.open ||= slip.status !== 'settled';
      byRound.set(slip.roundId, entry);
    }
    const mineRounds = byRound.size
      ? await DerbyRound.find({ _id: { $in: [...byRound.keys()].map(id => new Types.ObjectId(id)) } }).select(DERBY_SECRET_FIELDS).exec()
      : [];
    const roundById = new Map(mineRounds.map(round => [String(round._id), round]));
    return {
      rounds: rounds.map(round => roundView(round, now)),
      mine: [...byRound].map(([roundId, entry]) => {
        const round = roundById.get(roundId);
        const view = round ? roundView(round, now) : null;
        return { roundId, stakes: entry.stakes, amount: entry.amount, payout: entry.payout, settled: !entry.open, at: iso(entry.at), result: view?.result ?? null };
      }),
    };
  },

  /**
   * Held until the round's cards are revealed (at most 25 s; `revealed: false` means ask again). A round already
   * revealed answers at once.
   */
  async reveal(userId: Types.ObjectId, roundId: string, signal: AbortSignal): Promise<{ revealed: boolean; round: DerbyRoundView | null }> {
    assertEnabled();
    const round = await DerbyRound.findById(roundId).select(DERBY_SECRET_FIELDS).exec();
    if (!round) throw Errors.notFound('Vòng Derby Lửa không tồn tại.');
    const revealAt = round.revealAt.getTime();
    if (Date.now() >= revealAt) return { revealed: true, round: roundView(round, new Date()) };
    const reached = await reveals.waitUntil(String(userId), Math.min(revealAt, Date.now() + REVEAL_MAX_WAIT_MS), signal);
    const now = new Date();
    if (!reached || now.getTime() < revealAt) return { revealed: false, round: null };
    return { revealed: true, round: roundView(round, now) };
  },

  async placeBet(userId: Types.ObjectId, op: DerbyOperation, roundId: string, input: Partial<Record<DerbySide, number>>, now = new Date()) {
    assertEnabled();
    const stakes = cleanStakes(input);
    const amount = stakeTotal(stakes);
    const fingerprint = createHash('sha256').update(JSON.stringify([op.expectedRevision, roundId, stakes.home, stakes.draw, stakes.away])).digest('hex');
    let bet: DerbyBetDoc | null = await DerbyBet.findOne({ operationId: op.operationId }).exec();
    if (!bet) {
      ensureOnboarded(await playerState(userId));
      const round = await ensureRound(now);
      if (String(round._id) !== roundId || now >= round.lockAt) throw locked();
      const earlier = await DerbyBet.find({ userId, roundId, status: { $in: ['pending', 'open'] } }).select('stakes amount').lean<{ stakes: DerbyStakes; amount: number }[]>().exec();
      if ((stakes.home > 0 && earlier.some(slip => slip.stakes.away > 0)) || (stakes.away > 0 && earlier.some(slip => slip.stakes.home > 0))) throw bothSides();
      if (earlier.length >= MAX_SLIPS_PER_ROUND) throw new AppError(422, 'DERBY_ROUND_LIMIT', 'Vòng này bạn đã đặt quá nhiều lần.');
      if (earlier.reduce((total, slip) => total + slip.amount, 0) + amount > env.derby.maxRoundStake) {
        throw new AppError(422, 'DERBY_ROUND_LIMIT', `Mỗi vòng cược tối đa ${env.derby.maxRoundStake.toLocaleString('vi-VN')} Ember.`);
      }
      try {
        bet = await DerbyBet.create({ operationId: op.operationId, fingerprint, expectedRevision: op.expectedRevision, userId, roundId, stakes, amount, status: 'pending', payout: 0 });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        bet = await DerbyBet.findOne({ operationId: op.operationId }).exec();
        if (!bet) throw error;
      }
    }
    if (String(bet.userId) !== String(userId)) throw Errors.forbidden();
    if (bet.fingerprint !== fingerprint) throw Errors.conflict('Mã thao tác đã được dùng cho nội dung khác.');
    bet = await finishDecision(bet);
    if (bet.status === 'cancelled') throw locked();
    if (bet.status === 'pending') {
      const round = await DerbyRound.findById(bet.roundId).exec();
      if (!round || now >= round.lockAt) {
        await cancelPending(bet);
        throw locked();
      }
      const player = await playerState(userId);
      if (!hasTicket(player, bet)) await debitForBet(bet);
      bet = await markOpen(bet);
      if (bet.status === 'cancelled') throw locked();
    }
    return { bet: betView(bet), ...(await this.state(userId, now)) };
  },

  /** Takes one of the player's slips back while betting is open; its Ember comes back (the "Hoàn tác" button). */
  async withdraw(userId: Types.ObjectId, betId: string, now = new Date()) {
    assertEnabled();
    const owned = await DerbyBet.findOne({ _id: betId, userId }).select('roundId').lean<{ roundId: string }>().exec();
    if (!owned) throw Errors.notFound('Không tìm thấy lần đặt này.');
    const round = await DerbyRound.findById(owned.roundId).exec();
    if (!round || now >= round.lockAt) throw locked();
    await withdrawSlip(DerbyBet, userId, betId, bet => recordDecision(bet, 'cancelled', bet.amount));
    crowdCache = null;
    return this.state(userId, now);
  },

  /**
   * Moves the player's Ember from one spot to another while betting is open (a chip dragged across the table), or
   * undoes an earlier move exactly (`revert`: its operation id).
   */
  async move(userId: Types.ObjectId, op: { operationId: string }, roundId: string, change: MoveChange, now = new Date()) {
    assertEnabled();
    const round = await DerbyRound.findById(roundId).exec();
    if (!round || now >= round.lockAt) throw locked();
    if ('revert' in change) await revertMove(DerbyBet, DERBY_SIDES, { userId, roundId, op: op.operationId, revertOp: change.revert,
      check: totals => { if (totals.home! > 0 && totals.away! > 0) throw bothSides(); } });
    else await moveStake(DerbyBet, DERBY_SIDES, { userId, roundId, op: op.operationId, ...change, minBet: env.derby.minBet,
      check: totals => { if (totals.home! > 0 && totals.away! > 0) throw bothSides(); } });
    return this.state(userId, now);
  },

  /** Scheduler: settles rounds nobody looked at, and finishes or refunds slips left half-done by a restart. */
  async tick(now = new Date()): Promise<number> {
    if (!env.derby.enabled) return 0;
    await ensureRound(now);
    let touched = 0;
    const pending = await DerbyBet.find({ status: 'pending' }).exec();
    for (const bet of pending) {
      const owner = await playerState(bet.userId);
      const round = await DerbyRound.findById(bet.roundId).exec();
      if (!round || now >= round.lockAt || !owner?.onboardedAt || (now.getTime() - bet.createdAt.getTime() >= PENDING_DEBIT_TIMEOUT_MS && !hasTicket(owner, bet))) await cancelPending(bet);
      else if (hasTicket(owner, bet)) await markOpen(bet);
      touched += 1;
    }
    const openRounds = await DerbyBet.distinct('roundId', { status: 'open' }).exec();
    for (const roundId of openRounds) {
      const round = Types.ObjectId.isValid(roundId) ? await DerbyRound.findById(roundId).select(DERBY_SECRET_FIELDS).exec() : null;
      if (round && now >= round.revealAt) { await settleRound(round, now); touched += 1; }
    }
    return touched;
  },

  /** Ops: per day, rounds played, slips, players, Ember staked and paid back, and how often each side came up. */
  async dailyStats(days = 14) {
    const since = new Date(Date.now() - Math.min(90, Math.max(1, days)) * 86_400_000);
    const day = (field: string) => ({ $dateToString: { format: '%Y-%m-%d', date: field, timezone: 'Asia/Ho_Chi_Minh' } });
    const [slips, rounds] = await Promise.all([
      DerbyBet.aggregate<{ _id: string; slips: number; staked: number; paid: number; players: Types.ObjectId[] }>([
        { $match: { status: 'settled', createdAt: { $gte: since } } },
        { $group: { _id: day('$createdAt'), slips: { $sum: 1 }, staked: { $sum: '$amount' }, paid: { $sum: '$payout' }, players: { $addToSet: '$userId' } } },
      ]).option({ maxTimeMS: 5000 }).exec(),
      DerbyRound.aggregate<{ _id: string; rounds: number; home: number; draw: number; away: number }>([
        { $match: { phase: 'settled', revealAt: { $gte: since } } },
        { $group: {
          _id: day('$revealAt'), rounds: { $sum: 1 },
          home: { $sum: { $cond: [{ $eq: ['$winner', 'home'] }, 1, 0] } },
          draw: { $sum: { $cond: [{ $eq: ['$winner', 'draw'] }, 1, 0] } },
          away: { $sum: { $cond: [{ $eq: ['$winner', 'away'] }, 1, 0] } },
        } },
      ]).option({ maxTimeMS: 5000 }).exec(),
    ]);
    const days_ = [...new Set([...slips.map(row => row._id), ...rounds.map(row => row._id)])].sort().reverse();
    return {
      enabled: env.derby.enabled,
      rows: days_.map(date => {
        const slip = slips.find(row => row._id === date);
        const round = rounds.find(row => row._id === date);
        return {
          day: date, rounds: round?.rounds ?? 0, winners: { home: round?.home ?? 0, draw: round?.draw ?? 0, away: round?.away ?? 0 },
          slips: slip?.slips ?? 0, players: slip?.players.length ?? 0, staked: slip?.staked ?? 0, paid: slip?.paid ?? 0,
        };
      }),
    };
  },
};
