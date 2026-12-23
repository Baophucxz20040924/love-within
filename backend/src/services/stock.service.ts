import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { CardGamePlayer, type CardPlayer, type DerbyTicket } from '../models/CardGamePlayer.js';
import { StockBet, type StockBetDecisionStatus, type StockBetDoc } from '../models/StockBet.js';
import { STOCK_SECRET_FIELDS, StockRound, type StockRoundDoc } from '../models/StockRound.js';
import { cardGameRepository } from '../repositories/cardGame.repository.js';
import { friendshipRepository, pairKeyOf } from '../repositories/friendship.repository.js';
import { AppError, Errors } from '../utils/errors.js';
import { HeldRequests } from '../utils/heldRequests.js';
import { moveStake, revertMove, withdrawSlip, type MoveChange } from './shared/slipEdits.js';
import { commitServerSeed, newServerSeed } from './aviator/logic.js';
import {
  OPEN_PRICE, STEPS, STOCK_ALGORITHM, STOCK_SIDES, TIMING, buildScript, closeOf, parseForce, payoutFor, pointsAt, range, stakeTotal, timeline,
  type StockNews, type StockSide, type StockStakes, type StockTier,
} from './stock/logic.js';
import { profileOf, profileService, type PublicProfile } from './profile.service.js';

/**
 * Sàn Ember (plan/EMBER_STOCK.md): shared rounds on the Sicbo Ember pattern. Betting on Lên or Xuống, the opening
 * bell, a trading session whose price path reaches screens point by point (never ahead of the clock), the close.
 * The market's mood shows from `startAt`, a news jump from its own point, the close and the seed at `closeAt`, when
 * the round is paid. Every round runs the same length, so all its times are public from the start. No bet limit
 * beyond the player's balance; each side pays between nothing and twice its stake.
 */
export interface StockOperation { operationId: string; expectedRevision: number }

export type StockViewPhase = 'betting' | 'bell' | 'trading' | 'closed';

export interface StockRoundView {
  id: string;
  phase: StockViewPhase;
  serverNow: string;
  openAt: string;
  lockAt: string;
  startAt: string;
  closeAt: string;
  endsAt: string;
  /** Point i of the path is at `startAt + i × sessionMs / steps`. */
  sessionMs: number;
  steps: number;
  open: number;
  /** Null until `startAt`. */
  tier: StockTier | null;
  /** The path so far: empty before `startAt`, every point from `closeAt`. */
  points: number[];
  /** The news, once its point is public. */
  news: StockNews | null;
  /** Null until `closeAt`. */
  close: number | null;
  fairness: { algorithm: string; seedCommit: string; serverSeed: string | null };
}

interface BetView { id: string; roundId: string; stakes: StockStakes; amount: number; status: StockBetDoc['status']; payout: number; createdAt: string; settledAt: string | null }
interface WinnerView { me: boolean; player: PublicProfile | null; net: number }

const disabled = () => new AppError(503, 'STOCK_DISABLED', 'Sàn Ember đang tạm dừng.');
const locked = () => new AppError(409, 'STOCK_BET_LOCKED', 'Phiên này đã khóa lệnh.');
const PENDING_DEBIT_TIMEOUT_MS = 60_000;
const MAX_SLIPS_PER_ROUND = 200;
/** Not a betting limit: keeps every stake and payout (2× at most) a safe integer. */
const MAX_SLIP_AMOUNT = 1_000_000_000_000;
const WATCH_MAX_WAIT_MS = 25_000;
/** During the session a watch answers about twice a second with the points so far. */
const WATCH_TICK_MS = 500;
const HISTORY_ROUNDS = 50;
const MY_ROUNDS = 30;
const MAX_WINNERS = 8;
const CROWD_CACHE_MS = 400;
/** Every tenth point, for the small charts of past sessions. */
const SPARK_EVERY = 10;
const watches = new HeldRequests(4, 2_000, () => new AppError(429, 'STOCK_WATCH_LIMIT', 'Bạn đang mở quá nhiều màn hình Sàn Ember.'));
let crowdCache: { key: string; at: number; players: number; winners: { userId: Types.ObjectId; net: number }[] } | null = null;
let forcedIndex = 0;

const iso = (date: Date) => date.toISOString();

function assertEnabled(): void {
  if (!env.stock.enabled) throw disabled();
}

function playerState(userId: Types.ObjectId): Promise<CardPlayer | null> {
  return CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
}

function ensureOnboarded(player: CardPlayer | null): asserts player is CardPlayer {
  if (!player?.onboardedAt) throw new AppError(409, 'CARD_NOT_ONBOARDED', 'Hãy mở Ember Duel trước khi chơi Sàn Ember.');
}

/** Only the two sides, with a stake. */
function stakesOf(raw: Record<string, unknown> | undefined | null): StockStakes {
  const stakes: StockStakes = {};
  for (const side of STOCK_SIDES) {
    const value = Number(raw?.[side] ?? 0);
    if (value) stakes[side] = value;
  }
  return stakes;
}

function addInto(sum: StockStakes, add: StockStakes): StockStakes {
  for (const side of STOCK_SIDES) if (add[side]) sum[side] = (sum[side] ?? 0) + add[side]!;
  return sum;
}

function phaseAt(round: StockRoundDoc, now: Date): StockViewPhase {
  if (now < round.lockAt) return 'betting';
  if (now < round.startAt) return 'bell';
  if (now < round.closeAt) return 'trading';
  return 'closed';
}

function shownPoints(round: StockRoundDoc, now: Date): number {
  return now >= round.closeAt ? STEPS + 1 : pointsAt(round.startAt.getTime(), round.sessionMs, now.getTime());
}

function roundView(round: StockRoundDoc, now: Date): StockRoundView {
  const shown = shownPoints(round, now);
  const closed = now >= round.closeAt;
  const news = round.script.news;
  return {
    id: String(round._id), phase: phaseAt(round, now), serverNow: iso(now), openAt: iso(round.openAt), lockAt: iso(round.lockAt),
    startAt: iso(round.startAt), closeAt: iso(round.closeAt), endsAt: iso(round.endsAt), sessionMs: round.sessionMs, steps: STEPS, open: OPEN_PRICE,
    tier: now >= round.startAt ? round.script.tier : null,
    points: round.script.path.slice(0, shown),
    news: news && news.step < shown ? news : null,
    close: closed ? closeOf(round.script) : null,
    fairness: { algorithm: round.algorithm, seedCommit: round.seedCommit, serverSeed: closed ? round.serverSeed : null },
  };
}

function betView(bet: StockBetDoc): BetView {
  return {
    id: String(bet._id), roundId: bet.roundId, stakes: stakesOf(bet.stakes), amount: bet.amount, status: bet.status, payout: bet.payout,
    createdAt: iso(bet.createdAt), settledAt: bet.settledAt ? iso(bet.settledAt) : null,
  };
}

function configView() {
  const { minBet, bettingMs, sessionMs, chips } = env.stock;
  return { chips: chips.filter(chip => chip >= minBet), minBet, bettingMs, sessionMs, steps: STEPS, open: OPEN_PRICE, timing: TIMING };
}

// ---- Ember movements (the Derby Lửa / Sicbo Ember two-step decide and finish) ----------------------------------

async function finishDecision(bet: StockBetDoc): Promise<StockBetDoc> {
  const decision = bet.decision;
  if (!decision || (bet.status !== 'pending' && bet.status !== 'open')) return bet;
  const balanceUpdate = await CardGamePlayer.updateOne({ _id: bet.userId, 'stockTickets.betId': String(bet._id) }, {
    $pull: { stockTickets: { betId: String(bet._id) } },
    $inc: { ember: decision.credit, revision: 1 },
  }).exec();
  const final = await StockBet.findOneAndUpdate({ _id: bet._id, status: bet.status }, {
    $set: { status: decision.status, payout: decision.credit, settledAt: decision.at },
  }, { new: true }).exec();
  if (final && decision.credit > 0 && balanceUpdate.modifiedCount === 1) {
    await cardGameRepository.log(bet.userId, 'ember', `stock:${decision.status}:${bet._id}`, {
      source: 'stock', action: decision.status === 'settled' ? 'payout' : 'refund', betId: String(bet._id), roundId: bet.roundId, amount: decision.credit,
    });
  }
  return final ?? await StockBet.findById(bet._id).orFail().exec();
}

async function recordDecision(bet: StockBetDoc, status: StockBetDecisionStatus, credit: number): Promise<StockBetDoc> {
  const decided = await StockBet.findOneAndUpdate({ _id: bet._id, status: bet.status, decision: null }, {
    $set: { decision: { status, credit, at: new Date() } },
  }, { new: true }).exec();
  return finishDecision(decided ?? await StockBet.findById(bet._id).orFail().exec());
}

function hasTicket(player: CardPlayer | null, bet: StockBetDoc): boolean {
  return player?.stockTickets?.some(ticket => ticket.betId === String(bet._id)) ?? false;
}

async function cancelPending(bet: StockBetDoc): Promise<StockBetDoc> {
  // Fence a debit still in flight: once the revision moves, it can no longer land.
  await CardGamePlayer.updateOne({ _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount } }, { $inc: { revision: 1 } }).exec();
  const player = await playerState(bet.userId);
  return recordDecision(bet, 'cancelled', hasTicket(player, bet) ? bet.amount : 0);
}

async function debitForBet(bet: StockBetDoc): Promise<void> {
  const ticket: DerbyTicket = { betId: String(bet._id), operationId: bet.operationId, fingerprint: bet.fingerprint, roundId: bet.roundId, amount: bet.amount, acceptedAt: new Date() };
  const updated = await CardGamePlayer.updateOne({
    _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount }, 'stockTickets.betId': { $ne: ticket.betId },
  }, { $inc: { ember: -bet.amount, revision: 1 }, $push: { stockTickets: ticket } }).exec();
  if (updated.modifiedCount === 1) return;
  const player = await playerState(bet.userId);
  if (hasTicket(player, bet)) return;
  ensureOnboarded(player);
  if (player.revision !== bet.expectedRevision) throw Errors.conflict('Dữ liệu Ember đã thay đổi. Hãy tải lại trước khi đặt lệnh.');
  if (player.ember < bet.amount) throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', `Cần ${bet.amount.toLocaleString('vi-VN')} Ember, bạn còn ${player.ember.toLocaleString('vi-VN')}.`);
  throw Errors.conflict();
}

async function markOpen(bet: StockBetDoc): Promise<StockBetDoc> {
  const opened = await StockBet.findOneAndUpdate({ _id: bet._id, status: 'pending', decision: null }, { $set: { status: 'open' } }, { new: true }).exec();
  if (opened) {
    crowdCache = null;
    await cardGameRepository.log(bet.userId, 'ember', `stock:debit:${bet.operationId}`, {
      source: 'stock', action: 'debit', betId: String(bet._id), roundId: bet.roundId, amount: bet.amount, stakes: bet.stakes,
    });
    return opened;
  }
  return finishDecision(await StockBet.findById(bet._id).orFail().exec());
}

// ---- rounds ----------------------------------------------------------------------------------------------------

async function createRound(now: Date): Promise<StockRoundDoc> {
  const serverSeed = newServerSeed();
  const id = new Types.ObjectId();
  // Test runs: the next forced round is used up only by a round that really opens (two requests may race to open it).
  // An item that is not a force ("*") leaves its round plain.
  const plan = env.stock.force.map(item => parseForce(item) ?? undefined);
  const forced = plan.length ? plan[forcedIndex % plan.length] : undefined;
  const script = buildScript(serverSeed, String(id), forced);
  const { sessionMs } = env.stock;
  const lockAt = now.getTime() + env.stock.bettingMs;
  const marks = timeline(lockAt, sessionMs);
  try {
    const created = await StockRound.create({
      _id: id, phase: 'betting', activeKey: 'active', openAt: now, lockAt: new Date(lockAt), startAt: new Date(marks.startAt),
      closeAt: new Date(marks.closeAt), endsAt: new Date(marks.endsAt), sessionMs, settledAt: null,
      seedCommit: commitServerSeed(serverSeed), serverSeed, algorithm: STOCK_ALGORITHM, script,
    }) as unknown as StockRoundDoc;
    if (plan.length) forcedIndex += 1;
    return created;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const active = await StockRound.findOne({ activeKey: 'active' }).sort({ createdAt: 1, _id: 1 }).select(STOCK_SECRET_FIELDS).exec();
    if (active) return active;
    throw error;
  }
}

async function settleBets(round: StockRoundDoc): Promise<void> {
  const roundId = String(round._id);
  const close = closeOf(round.script);
  const open = await StockBet.find({ roundId, status: 'open' }).exec();
  for (const bet of open) await recordDecision(bet, 'settled', payoutFor(stakesOf(bet.stakes), close));
  const pending = await StockBet.find({ roundId, status: 'pending' }).exec();
  for (const bet of pending) await cancelPending(bet);
}

async function settleRound(round: StockRoundDoc, now: Date): Promise<StockRoundDoc> {
  let current = round;
  if (current.phase !== 'settled') {
    current = await StockRound.findOneAndUpdate({ _id: round._id, phase: 'betting' }, { $set: { phase: 'settled', settledAt: now } }, { new: true })
      .select(STOCK_SECRET_FIELDS).exec()
      ?? await StockRound.findById(round._id).select(STOCK_SECRET_FIELDS).orFail().exec();
  }
  await settleBets(current);
  return current;
}

async function ensureRound(now: Date): Promise<StockRoundDoc> {
  const active = await StockRound.findOne({ activeKey: 'active' }).sort({ createdAt: 1, _id: 1 }).select(STOCK_SECRET_FIELDS).exec();
  if (active) {
    // Paid at the close; screens hold the winnings until their chart has reached it.
    const current = now >= active.closeAt ? await settleRound(active, now) : active;
    if (now < current.endsAt) return current;
    await StockRound.updateOne({ _id: current._id, activeKey: 'active' }, { $unset: { activeKey: 1 } }).exec();
  }
  return createRound(now);
}

async function recoverUserBets(userId: Types.ObjectId, now: Date): Promise<void> {
  const bets = await StockBet.find({ userId, status: { $in: ['pending', 'open'] } }).exec();
  for (const bet of bets) {
    const round = await StockRound.findById(bet.roundId).select(STOCK_SECRET_FIELDS).exec();
    if (!round) {
      await (bet.status === 'pending' ? cancelPending(bet) : recordDecision(bet, 'cancelled', bet.amount));
      continue;
    }
    if (bet.status === 'pending') {
      const player = await playerState(userId);
      if (now >= round.lockAt || !player?.onboardedAt || (now.getTime() - bet.createdAt.getTime() >= PENDING_DEBIT_TIMEOUT_MS && !hasTicket(player, bet))) await cancelPending(bet);
      else if (hasTicket(player, bet)) await markOpen(bet);
    } else if (now >= round.closeAt) {
      await settleRound(round, now);
    }
  }
}

// ---- views -----------------------------------------------------------------------------------------------------

/** Everything the player put on the board in their last finished round, for "Đặt lại". */
async function lastStakes(userId: Types.ObjectId, currentRoundId: string): Promise<StockStakes | null> {
  const latest = await StockBet.findOne({ userId, roundId: { $ne: currentRoundId }, status: { $in: ['open', 'settled'] } }).sort({ createdAt: -1 }).select('roundId').lean<{ roundId: string }>().exec();
  if (!latest) return null;
  const slips = await StockBet.find({ userId, roundId: latest.roundId, status: { $in: ['open', 'settled'] } }).select('stakes').lean<{ stakes: StockStakes }[]>().exec();
  const total: StockStakes = {};
  for (const slip of slips) addInto(total, stakesOf(slip.stakes));
  return stakeTotal(total) > 0 ? total : null;
}

async function roundCrowd(round: StockRoundDoc, now: Date) {
  const roundId = String(round._id);
  const done = now >= round.closeAt;
  const key = `${roundId}:${done ? 'r' : 'b'}`;
  if (crowdCache?.key === key && Date.now() - crowdCache.at < CROWD_CACHE_MS) return crowdCache;
  const [players, rows] = await Promise.all([
    StockBet.distinct('userId', { roundId, status: { $ne: 'cancelled' } }).exec(),
    done
      ? StockBet.aggregate<{ _id: Types.ObjectId; staked: number; paid: number }>([
        { $match: { roundId, status: 'settled' } },
        { $group: { _id: '$userId', staked: { $sum: '$amount' }, paid: { $sum: '$payout' } } },
      ]).option({ maxTimeMS: 3000 }).exec()
      : Promise.resolve([]),
  ]);
  const winners = rows.map(row => ({ userId: row._id, net: row.paid - row.staked })).filter(row => row.net > 0).sort((a, b) => b.net - a.net).slice(0, MAX_WINNERS);
  crowdCache = { key, at: Date.now(), players: players.length, winners };
  return crowdCache;
}

/** Winners of the round: friends (and the player) by name, anyone else without one. */
async function crowdView(viewer: Types.ObjectId, round: StockRoundDoc, now: Date): Promise<{ players: number; winners: WinnerView[] }> {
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

function cleanStakes(input: Record<string, unknown>): StockStakes {
  const { minBet } = env.stock;
  for (const [key, value] of Object.entries(input ?? {})) {
    if (!STOCK_SIDES.includes(key as StockSide)) throw Errors.unprocessable('Lệnh không hợp lệ.');
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || (value > 0 && value < minBet)) throw Errors.unprocessable(`Mỗi lệnh từ ${minBet} Ember.`);
  }
  const stakes = stakesOf(input);
  const total = stakeTotal(stakes);
  if (total < minBet) throw Errors.unprocessable(`Mỗi lệnh từ ${minBet} Ember.`);
  if (total > MAX_SLIP_AMOUNT) throw Errors.unprocessable('Số Ember quá lớn.');
  return stakes;
}

/** Every tenth point of a finished session, for its small chart. */
const sparkOf = (path: readonly number[]) => path.filter((_, index) => index % SPARK_EVERY === 0 || index === STEPS);

export const stockService = {
  async state(userId: Types.ObjectId, now = new Date()) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    const round = await ensureRound(now);
    await recoverUserBets(userId, now);
    const roundId = String(round._id);
    const [bets, last, player, crowd] = await Promise.all([
      StockBet.find({ userId, roundId }).sort({ createdAt: 1 }).exec(),
      lastStakes(userId, roundId),
      playerState(userId),
      crowdView(userId, round, now),
    ]);
    ensureOnboarded(player);
    return { round: roundView(round, now), bets: bets.map(betView), lastStakes: last, crowd, ember: player.ember, revision: player.revision, config: configView() };
  },

  /** The last 50 sessions (mood, open, low, high, close, a small chart) and the player's own recent rounds. */
  async history(userId: Types.ObjectId, now = new Date()) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    const rounds = await StockRound.find({ closeAt: { $lte: now } }).sort({ closeAt: -1 }).limit(HISTORY_ROUNDS).select(STOCK_SECRET_FIELDS).exec();
    const slips = await StockBet.find({ userId, status: { $ne: 'cancelled' } }).sort({ createdAt: -1 }).limit(MY_ROUNDS * 8).exec();
    const byRound = new Map<string, { stakes: StockStakes; amount: number; payout: number; open: boolean; at: Date }>();
    for (const slip of slips) {
      if (!byRound.has(slip.roundId) && byRound.size >= MY_ROUNDS) continue;
      const entry = byRound.get(slip.roundId) ?? { stakes: {}, amount: 0, payout: 0, open: false, at: slip.createdAt };
      addInto(entry.stakes, stakesOf(slip.stakes));
      entry.amount += slip.amount;
      entry.payout += slip.payout;
      entry.open ||= slip.status !== 'settled';
      if (slip.createdAt < entry.at) entry.at = slip.createdAt;
      byRound.set(slip.roundId, entry);
    }
    const mineRounds = byRound.size ? await StockRound.find({ _id: { $in: [...byRound.keys()].map(id => new Types.ObjectId(id)) } }).select(STOCK_SECRET_FIELDS).exec() : [];
    const roundById = new Map(mineRounds.map(round => [String(round._id), round]));
    return {
      rounds: rounds.map(round => ({
        id: String(round._id), tier: round.script.tier, open: OPEN_PRICE, close: closeOf(round.script), ...range(round.script.path),
        news: round.script.news, spark: sparkOf(round.script.path), closeAt: iso(round.closeAt),
      })),
      mine: [...byRound].map(([roundId, entry]) => {
        const round = roundById.get(roundId);
        const done = round && now >= round.closeAt;
        return { roundId, stakes: entry.stakes, amount: entry.amount, payout: entry.payout, settled: !entry.open, at: iso(entry.at), close: done ? closeOf(round.script) : null };
      }),
    };
  },

  /** One round as the player may see it now (the fairness dialog asks for finished rounds). */
  async round(roundId: string) {
    assertEnabled();
    const round = await StockRound.findById(roundId).select(STOCK_SECRET_FIELDS).exec();
    if (!round) throw Errors.notFound('Phiên Sàn Ember không tồn tại.');
    return { round: roundView(round, new Date()) };
  },

  /**
   * Held until there is more to show, then answers with the round: before the session, its opening (at most 25 s);
   * during it, about twice a second with the points so far; never ahead of the clock.
   */
  async watch(userId: Types.ObjectId, roundId: string, signal: AbortSignal): Promise<{ round: StockRoundView }> {
    assertEnabled();
    const round = await StockRound.findById(roundId).select(STOCK_SECRET_FIELDS).exec();
    if (!round) throw Errors.notFound('Phiên Sàn Ember không tồn tại.');
    const now = Date.now();
    const startAt = round.startAt.getTime();
    const closeAt = round.closeAt.getTime();
    const until = now < startAt ? Math.min(startAt, now + WATCH_MAX_WAIT_MS) : now < closeAt ? Math.min(closeAt, now + WATCH_TICK_MS) : null;
    if (until !== null) await watches.waitUntil(String(userId), until, signal);
    return { round: roundView(round, new Date()) };
  },

  async placeBet(userId: Types.ObjectId, op: StockOperation, roundId: string, input: Record<string, unknown>, now = new Date()) {
    assertEnabled();
    const stakes = cleanStakes(input);
    const amount = stakeTotal(stakes);
    const fingerprint = createHash('sha256').update(JSON.stringify([op.expectedRevision, roundId, STOCK_SIDES.map(side => stakes[side] ?? 0)])).digest('hex');
    let bet: StockBetDoc | null = await StockBet.findOne({ operationId: op.operationId }).exec();
    if (!bet) {
      ensureOnboarded(await playerState(userId));
      const round = await ensureRound(now);
      if (String(round._id) !== roundId || now >= round.lockAt) throw locked();
      const earlier = await StockBet.countDocuments({ userId, roundId, status: { $in: ['pending', 'open'] } }).exec();
      if (earlier >= MAX_SLIPS_PER_ROUND) throw new AppError(422, 'STOCK_ROUND_LIMIT', 'Phiên này bạn đã đặt quá nhiều lệnh.');
      try {
        bet = await StockBet.create({ operationId: op.operationId, fingerprint, expectedRevision: op.expectedRevision, userId, roundId, stakes, amount, status: 'pending', payout: 0 });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        bet = await StockBet.findOne({ operationId: op.operationId }).exec();
        if (!bet) throw error;
      }
    }
    if (String(bet.userId) !== String(userId)) throw Errors.forbidden();
    if (bet.fingerprint !== fingerprint) throw Errors.conflict('Mã thao tác đã được dùng cho nội dung khác.');
    bet = await finishDecision(bet);
    if (bet.status === 'cancelled') throw locked();
    if (bet.status === 'pending') {
      const round = await StockRound.findById(bet.roundId).exec();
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
    const owned = await StockBet.findOne({ _id: betId, userId }).select('roundId').lean<{ roundId: string }>().exec();
    if (!owned) throw Errors.notFound('Không tìm thấy lệnh này.');
    const round = await StockRound.findById(owned.roundId).exec();
    if (!round || now >= round.lockAt) throw locked();
    await withdrawSlip(StockBet, userId, betId, bet => recordDecision(bet, 'cancelled', bet.amount));
    crowdCache = null;
    return this.state(userId, now);
  },

  /** Moves Ember between Lên and Xuống while betting is open (a stack dragged across), or undoes an earlier move. */
  async move(userId: Types.ObjectId, op: { operationId: string }, roundId: string, change: MoveChange, now = new Date()) {
    assertEnabled();
    const round = await StockRound.findById(roundId).exec();
    if (!round || now >= round.lockAt) throw locked();
    if ('revert' in change) await revertMove(StockBet, STOCK_SIDES, { userId, roundId, op: op.operationId, revertOp: change.revert });
    else await moveStake(StockBet, STOCK_SIDES, { userId, roundId, op: op.operationId, ...change, minBet: env.stock.minBet });
    return this.state(userId, now);
  },

  async tick(now = new Date()): Promise<number> {
    if (!env.stock.enabled) return 0;
    await ensureRound(now);
    let touched = 0;
    const pending = await StockBet.find({ status: 'pending' }).exec();
    for (const bet of pending) {
      const owner = await playerState(bet.userId);
      const round = await StockRound.findById(bet.roundId).exec();
      if (!round || now >= round.lockAt || !owner?.onboardedAt || (now.getTime() - bet.createdAt.getTime() >= PENDING_DEBIT_TIMEOUT_MS && !hasTicket(owner, bet))) await cancelPending(bet);
      else if (hasTicket(owner, bet)) await markOpen(bet);
      touched += 1;
    }
    const openRounds = await StockBet.distinct('roundId', { status: 'open' }).exec();
    for (const roundId of openRounds) {
      const round = Types.ObjectId.isValid(roundId) ? await StockRound.findById(roundId).select(STOCK_SECRET_FIELDS).exec() : null;
      if (round && now >= round.closeAt) { await settleRound(round, now); touched += 1; }
    }
    return touched;
  },

  /** Ops: per day, sessions and how many closed up, slips, players, Ember staked and paid back, the biggest payout. */
  async dailyStats(days = 14) {
    const since = new Date(Date.now() - Math.min(90, Math.max(1, days)) * 86_400_000);
    const day = (field: string) => ({ $dateToString: { format: '%Y-%m-%d', date: field, timezone: 'Asia/Ho_Chi_Minh' } });
    const [slips, rounds] = await Promise.all([
      StockBet.aggregate<{ _id: string; slips: number; staked: number; paid: number; maxPaid: number; players: Types.ObjectId[] }>([
        { $match: { status: 'settled', createdAt: { $gte: since } } },
        { $group: { _id: day('$createdAt'), slips: { $sum: 1 }, staked: { $sum: '$amount' }, paid: { $sum: '$payout' }, maxPaid: { $max: '$payout' }, players: { $addToSet: '$userId' } } },
      ]).option({ maxTimeMS: 5000 }).exec(),
      StockRound.aggregate<{ _id: string; rounds: number; ups: number }>([
        { $match: { phase: 'settled', closeAt: { $gte: since } } },
        { $group: { _id: day('$closeAt'), rounds: { $sum: 1 }, ups: { $sum: { $cond: [{ $gt: [{ $arrayElemAt: ['$script.path', STEPS] }, OPEN_PRICE] }, 1, 0] } } } },
      ]).option({ maxTimeMS: 5000 }).exec(),
    ]);
    const dates = [...new Set([...slips.map(row => row._id), ...rounds.map(row => row._id)])].sort().reverse();
    return {
      enabled: env.stock.enabled,
      rows: dates.map(date => {
        const slip = slips.find(row => row._id === date);
        const round = rounds.find(row => row._id === date);
        return {
          day: date, rounds: round?.rounds ?? 0, ups: round?.ups ?? 0,
          slips: slip?.slips ?? 0, players: slip?.players.length ?? 0, staked: slip?.staked ?? 0, paid: slip?.paid ?? 0, maxPaid: slip?.maxPaid ?? 0,
        };
      }),
    };
  },
};
