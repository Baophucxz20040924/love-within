import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { CardGamePlayer, type CardPlayer, type DerbyTicket } from '../models/CardGamePlayer.js';
import { BaccaratBet, type BaccaratBetDoc, type BaccaratBetDecisionStatus } from '../models/BaccaratBet.js';
import { BaccaratRound, BACCARAT_SECRET_FIELDS, type BaccaratRoundDoc } from '../models/BaccaratRound.js';
import { cardGameRepository } from '../repositories/cardGame.repository.js';
import { AppError, Errors } from '../utils/errors.js';
import { HeldRequests } from '../utils/heldRequests.js';
import { commitServerSeed, newServerSeed } from './aviator/logic.js';
import { moveStake, revertMove, withdrawSlip, type MoveChange } from './shared/slipEdits.js';
import { BACCARAT_ALGORITHM, buildScript, dealMarks, handTotal, payoutFor, revealedHands, stakeTotal, timeline, type BaccaratSide, type BaccaratStakes } from './baccarat.logic.js';

const SIDES: BaccaratSide[] = ['player', 'banker', 'tie', 'playerPair', 'bankerPair'];
const PENDING_TIMEOUT_MS = 60_000;
const MAX_SLIP_AMOUNT = 1_000_000_000_000;
const watches = new HeldRequests(4, 2_000, () => new AppError(429, 'BACCARAT_WATCH_LIMIT', 'Bạn đang mở quá nhiều màn hình Baccarat Ember.'));
const disabled = () => new AppError(503, 'BACCARAT_DISABLED', 'Baccarat Ember đang tạm dừng.');
const locked = () => new AppError(409, 'BACCARAT_BET_LOCKED', 'Vòng này đã khóa cược.');
const iso = (date: Date) => date.toISOString();

function assertEnabled() {
  if (!env.baccarat.enabled) throw disabled();
}

function playerState(userId: Types.ObjectId): Promise<CardPlayer | null> {
  return CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
}

function ensureOnboarded(player: CardPlayer | null): asserts player is CardPlayer {
  if (!player?.onboardedAt) throw new AppError(409, 'CARD_NOT_ONBOARDED', 'Hãy mở Ember Duel trước khi chơi Baccarat Ember.');
}

function cleanStakes(raw: unknown): BaccaratStakes {
  const input = raw as Record<string, unknown> | undefined;
  const stakes: BaccaratStakes = {};
  const { minBet } = env.baccarat;
  for (const [key, value] of Object.entries(input ?? {})) {
    if (!SIDES.includes(key as BaccaratSide)) throw Errors.unprocessable('Ô cược không hợp lệ.');
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || (value > 0 && value < minBet)) {
      throw Errors.unprocessable(`Mỗi ô cược từ ${minBet} Ember.`);
    }
  }
  for (const side of SIDES) {
    const value = Number(input?.[side] ?? 0);
    if (value > 0) stakes[side] = value;
  }
  const amount = stakeTotal(stakes);
  if (amount < minBet) throw Errors.unprocessable(`Mỗi ô cược từ ${minBet} Ember.`);
  if (amount > MAX_SLIP_AMOUNT) throw Errors.unprocessable('Số Ember cược quá lớn.');
  return stakes;
}

function addInto(sum: BaccaratStakes, add: BaccaratStakes) {
  for (const side of SIDES) if (add[side]) sum[side] = (sum[side] ?? 0) + add[side]!;
}

function phaseAt(round: BaccaratRoundDoc, now: Date) {
  if (now < round.lockAt) return 'betting';
  if (now < round.revealAt) return 'locked';
  if (now < round.resultAt) return 'dealing';
  return 'result';
}

function cardMarks(round: BaccaratRoundDoc): readonly number[] {
  // Old rounds have a single reveal and retain their original resultAt.
  return round.algorithm === BACCARAT_ALGORITHM ? dealMarks(round.revealAt.getTime()) : [];
}

function nextTransition(round: BaccaratRoundDoc, now: Date, cards = cardMarks(round)) {
  return [round.lockAt.getTime(), round.revealAt.getTime(), ...cards, round.resultAt.getTime(), round.endsAt.getTime()]
    .find(mark => mark > now.getTime());
}

function roundView(round: BaccaratRoundDoc, now: Date) {
  const phase = phaseAt(round, now);
  const marks = cardMarks(round);
  const next = nextTransition(round, now, marks);
  const result = phase === 'result';
  const hands = result ? round.script : phase === 'dealing' && marks.length
    ? revealedHands(round.script, marks.filter(mark => mark <= now.getTime()).length)
    : null;
  const playerTotal = hands?.player.length ? handTotal(hands.player) : null;
  const bankerTotal = hands?.banker.length ? handTotal(hands.banker) : null;
  return {
    id: String(round._id), phase, serverNow: iso(now), openAt: iso(round.openAt), lockAt: iso(round.lockAt),
    revealAt: iso(round.revealAt), resultAt: iso(round.resultAt), endsAt: iso(round.endsAt),
    nextTransitionAt: next === undefined ? null : iso(new Date(next)),
    player: hands?.player ?? null, banker: hands?.banker ?? null,
    playerTotal, bankerTotal, lightning: now >= round.revealAt ? round.script.lightning : null,
    winner: result ? round.script.winner : null, result: result ? { playerTotal, bankerTotal, winner: round.script.winner } : null,
    fairness: { algorithm: round.algorithm, seedCommit: round.seedCommit, serverSeed: result ? round.serverSeed : null },
  };
}

function betView(bet: BaccaratBetDoc) {
  return { id: String(bet._id), roundId: bet.roundId, stakes: bet.stakes, amount: bet.amount, status: bet.status, payout: bet.payout,
    createdAt: iso(bet.createdAt), settledAt: bet.settledAt ? iso(bet.settledAt) : null };
}

function hasTicket(player: CardPlayer | null, bet: BaccaratBetDoc) {
  return player?.baccaratTickets?.some(ticket => ticket.betId === String(bet._id)) ?? false;
}

async function finishDecision(bet: BaccaratBetDoc): Promise<BaccaratBetDoc> {
  const decision = bet.decision;
  if (!decision || (bet.status !== 'pending' && bet.status !== 'open')) return bet;
  const update = await CardGamePlayer.updateOne({ _id: bet.userId, 'baccaratTickets.betId': String(bet._id) }, {
    $pull: { baccaratTickets: { betId: String(bet._id) } },
    $inc: { ember: decision.credit, revision: 1 },
  }).exec();
  const final = await BaccaratBet.findOneAndUpdate({ _id: bet._id, status: bet.status }, {
    $set: { status: decision.status, payout: decision.credit, settledAt: decision.at },
  }, { new: true }).exec();
  if (final && decision.credit > 0 && update.modifiedCount === 1) {
    await cardGameRepository.log(bet.userId, 'ember', `baccarat:${decision.status}:${bet._id}`, {
      source: 'baccarat', action: decision.status === 'settled' ? 'payout' : 'refund', betId: String(bet._id), roundId: bet.roundId, amount: decision.credit,
    });
  }
  return final ?? await BaccaratBet.findById(bet._id).orFail().exec();
}

async function recordDecision(bet: BaccaratBetDoc, status: BaccaratBetDecisionStatus, credit: number) {
  const decided = await BaccaratBet.findOneAndUpdate({ _id: bet._id, status: bet.status, decision: null }, {
    $set: { decision: { status, credit, at: new Date() } },
  }, { new: true }).exec();
  return finishDecision(decided ?? await BaccaratBet.findById(bet._id).orFail().exec());
}

async function closePending(bet: BaccaratBetDoc, acceptFunded = false) {
  // Invalidate a debit that can still be in flight, then check whether it already won the revision fence.
  await CardGamePlayer.updateOne({ _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount } }, { $inc: { revision: 1 } }).exec();
  const player = await playerState(bet.userId);
  const funded = hasTicket(player, bet);
  if (acceptFunded && funded) return markOpen(bet);
  return recordDecision(bet, 'cancelled', funded ? bet.amount : 0);
}

async function debitForBet(bet: BaccaratBetDoc) {
  const ticket: DerbyTicket = { betId: String(bet._id), operationId: bet.operationId, fingerprint: bet.fingerprint, roundId: bet.roundId, amount: bet.amount, acceptedAt: new Date() };
  const updated = await CardGamePlayer.updateOne({
    _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount }, 'baccaratTickets.betId': { $ne: ticket.betId },
  }, { $inc: { ember: -bet.amount, revision: 1 }, $push: { baccaratTickets: ticket } }).exec();
  if (updated.modifiedCount === 1) return;
  const player = await playerState(bet.userId);
  if (hasTicket(player, bet)) return;
  ensureOnboarded(player);
  if (player.revision !== bet.expectedRevision) throw Errors.conflict('Số dư Ember đã thay đổi. Hãy tải lại trước khi cược.');
  if (player.ember < bet.amount) throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', 'Không đủ Ember.');
  throw Errors.conflict();
}

async function markOpen(bet: BaccaratBetDoc) {
  const opened = await BaccaratBet.findOneAndUpdate({ _id: bet._id, status: 'pending', decision: null }, { $set: { status: 'open' } }, { new: true }).exec();
  if (opened) {
    await cardGameRepository.log(bet.userId, 'ember', `baccarat:debit:${bet.operationId}`, {
      source: 'baccarat', action: 'debit', betId: String(bet._id), roundId: bet.roundId, amount: bet.amount, stakes: bet.stakes,
    });
    return opened;
  }
  return finishDecision(await BaccaratBet.findById(bet._id).orFail().exec());
}

async function settleRound(round: BaccaratRoundDoc, now: Date) {
  let current = round;
  if (current.phase !== 'settled') {
    current = await BaccaratRound.findOneAndUpdate({ _id: round._id, phase: 'betting' }, { $set: { phase: 'settled', settledAt: now } }, { new: true })
      .select(BACCARAT_SECRET_FIELDS).exec() ?? await BaccaratRound.findById(round._id).select(BACCARAT_SECRET_FIELDS).orFail().exec();
  }
  const pending = await BaccaratBet.find({ roundId: String(round._id), status: 'pending' }).exec();
  for (const bet of pending) await recoverPending(bet, current, now);
  const open = await BaccaratBet.find({ roundId: String(round._id), status: 'open' }).exec();
  for (const bet of open) await recordDecision(bet, 'settled', payoutFor(bet.stakes, current.script, current.algorithm));
  return current;
}

async function createRound(now: Date): Promise<BaccaratRoundDoc> {
  const seed = newServerSeed();
  const id = new Types.ObjectId();
  const lockAt = now.getTime() + env.baccarat.bettingMs;
  const marks = timeline(lockAt);
  try {
    return await BaccaratRound.create({ _id: id, phase: 'betting', activeKey: 'active', openAt: now, lockAt: new Date(lockAt),
      revealAt: new Date(marks.revealAt), resultAt: new Date(marks.resultAt), endsAt: new Date(marks.endsAt), settledAt: null,
      seedCommit: commitServerSeed(seed), serverSeed: seed, algorithm: BACCARAT_ALGORITHM, script: buildScript(seed, String(id)) }) as unknown as BaccaratRoundDoc;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const active = await BaccaratRound.findOne({ activeKey: 'active' }).select(BACCARAT_SECRET_FIELDS).exec();
    if (active) return active;
    throw error;
  }
}

async function ensureRound(now: Date): Promise<BaccaratRoundDoc> {
  const active = await BaccaratRound.findOne({ activeKey: 'active' }).select(BACCARAT_SECRET_FIELDS).exec();
  if (active) {
    const current = now >= active.resultAt ? await settleRound(active, now) : active;
    if (now < current.endsAt) return current;
    await BaccaratRound.updateOne({ _id: current._id, activeKey: 'active' }, { $unset: { activeKey: 1 } }).exec();
  } else {
    // Rounds written before the lifecycle fix released their key at settlement. Finish the display before opening another.
    const recent = await BaccaratRound.findOne({ phase: 'settled', endsAt: { $gt: now } }).sort({ endsAt: -1 }).select(BACCARAT_SECRET_FIELDS).exec();
    if (recent) return recent;
  }
  // Older releases stored a present null key. Sparse indexes still include that value, so remove it before reuse.
  await BaccaratRound.updateMany({ activeKey: { $type: 10 } }, { $unset: { activeKey: 1 } }).exec();
  return createRound(now);
}

async function recoverPending(bet: BaccaratBetDoc, round: BaccaratRoundDoc, now: Date) {
  const player = await playerState(bet.userId);
  if (hasTicket(player, bet)) return markOpen(bet);
  if (now >= round.lockAt || !player?.onboardedAt || now.getTime() - bet.createdAt.getTime() >= PENDING_TIMEOUT_MS) return closePending(bet, true);
  return bet;
}

async function recoverLegacyCredits(player: CardPlayer) {
  const ids = (player.baccaratTickets ?? []).map(ticket => ticket.betId).filter(id => Types.ObjectId.isValid(id));
  if (!ids.length) return;
  const bets = await BaccaratBet.find({ _id: { $in: ids }, userId: player._id, status: 'settled', decision: null }).exec();
  for (const bet of bets) {
    await CardGamePlayer.updateOne({ _id: player._id, 'baccaratTickets.betId': String(bet._id) }, {
      $pull: { baccaratTickets: { betId: String(bet._id) } },
      $inc: { ember: bet.payout, revision: 1 },
    }).exec();
  }
}

async function recoverBets(userId: Types.ObjectId | null, now: Date) {
  const filter = { ...(userId ? { userId } : {}), status: { $in: ['pending', 'open'] } };
  const bets = await BaccaratBet.find(filter).exec();
  for (const bet of bets) {
    if (bet.decision) { await finishDecision(bet); continue; }
    const round = await BaccaratRound.findById(bet.roundId).select(BACCARAT_SECRET_FIELDS).exec();
    if (!round) { await (bet.status === 'pending' ? closePending(bet) : recordDecision(bet, 'cancelled', bet.amount)); continue; }
    if (now >= round.resultAt) await settleRound(round, now);
    else if (bet.status === 'pending') await recoverPending(bet, round, now);
  }
  return bets.length;
}

async function lastStakes(userId: Types.ObjectId, currentRoundId: string) {
  const latest = await BaccaratBet.findOne({ userId, roundId: { $ne: currentRoundId }, status: { $in: ['open', 'settled'] } }).sort({ createdAt: -1 }).exec();
  if (!latest) return null;
  const slips = await BaccaratBet.find({ userId, roundId: latest.roundId, status: { $in: ['open', 'settled'] } }).exec();
  const total: BaccaratStakes = {};
  for (const slip of slips) addInto(total, slip.stakes);
  return stakeTotal(total) > 0 ? total : null;
}

export const baccaratService = {
  async state(userId: Types.ObjectId, now = new Date()) {
    assertEnabled();
    const initialPlayer = await playerState(userId);
    ensureOnboarded(initialPlayer);
    const round = await ensureRound(now);
    await recoverLegacyCredits(initialPlayer);
    await recoverBets(userId, now);
    const roundId = String(round._id);
    const [bets, last, player] = await Promise.all([
      BaccaratBet.find({ userId, roundId, status: { $in: ['open', 'settled'] } }).sort({ createdAt: 1, _id: 1 }).exec(), lastStakes(userId, roundId), playerState(userId),
    ]);
    ensureOnboarded(player);
    const { minBet, bettingMs } = env.baccarat;
    const chips = [...new Set([minBet, ...env.baccarat.chips.filter(chip => chip >= minBet)])].sort((a, b) => a - b);
    return { round: roundView(round, now), bets: bets.map(betView), lastStakes: last, balance: player.ember, ember: player.ember,
      revision: player.revision, config: { minBet, bettingMs, chips } };
  },
  async history(userId: Types.ObjectId, now = new Date()) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    await recoverBets(userId, now);
    const [rows, bets] = await Promise.all([
      BaccaratRound.find({ resultAt: { $lte: now } }).sort({ resultAt: -1 }).limit(100).select(BACCARAT_SECRET_FIELDS).exec(),
      BaccaratBet.find({ userId, status: { $ne: 'cancelled' } }).sort({ createdAt: -1 }).limit(240).exec(),
    ]);
    const mine = new Map<string, { roundId: string; stakes: BaccaratStakes; amount: number; payout: number; status: string; at: string; result: string | null }>();
    for (const bet of bets) {
      if (!mine.has(bet.roundId) && mine.size >= 30) continue;
      const entry = mine.get(bet.roundId) ?? { roundId: bet.roundId, stakes: {}, amount: 0, payout: 0, status: 'settled', at: iso(bet.createdAt), result: null };
      addInto(entry.stakes, bet.stakes);
      entry.amount += bet.amount;
      entry.payout += bet.payout;
      if (bet.status !== 'settled') entry.status = bet.status;
      if (iso(bet.createdAt) < entry.at) entry.at = iso(bet.createdAt);
      entry.result = rows.find(row => String(row._id) === entry.roundId)?.script.winner ?? null;
      mine.set(bet.roundId, entry);
    }
    return { rounds: rows.map(row => roundView(row, now)), mine: [...mine.values()] };
  },
  async round(id: string) {
    assertEnabled();
    const round = await BaccaratRound.findById(id).select(BACCARAT_SECRET_FIELDS).exec();
    if (!round) throw Errors.notFound('Vòng Baccarat Ember không tồn tại.');
    return { round: roundView(round, new Date()) };
  },
  async watch(userId: Types.ObjectId, id: string, signal: AbortSignal) {
    assertEnabled();
    const round = await BaccaratRound.findById(id).select(BACCARAT_SECRET_FIELDS).exec();
    if (!round) throw Errors.notFound('Vòng Baccarat Ember không tồn tại.');
    const now = new Date();
    const next = nextTransition(round, now);
    if (next !== undefined) await watches.waitUntil(String(userId), Math.min(next, now.getTime() + 25_000), signal);
    const updatedAt = new Date();
    if (!signal.aborted && updatedAt >= round.resultAt) await settleRound(round, updatedAt);
    return { round: roundView(round, updatedAt) };
  },
  async withdraw(userId: Types.ObjectId, betId: string, now = new Date()) {
    assertEnabled();
    await withdrawSlip(BaccaratBet, userId, betId, async bet => {
      const round = await BaccaratRound.findById(bet.roundId).select('lockAt').lean().exec();
      if (!round || now >= round.lockAt) throw locked();
      const cancelled = await recordDecision(bet, 'cancelled', bet.amount);
      if (cancelled.status !== 'cancelled') throw locked();
    });
    return this.state(userId);
  },
  async move(userId: Types.ObjectId, op: { operationId: string }, roundId: string, change: MoveChange, now = new Date()) {
    assertEnabled();
    const round = await BaccaratRound.findById(roundId).exec();
    if (!round || now >= round.lockAt) throw locked();
    if ('revert' in change) await revertMove(BaccaratBet, SIDES, { userId, roundId, op: op.operationId, revertOp: change.revert });
    else await moveStake(BaccaratBet, SIDES, { userId, roundId, op: op.operationId, ...change, minBet: env.baccarat.minBet });
    return this.state(userId, now);
  },
  async placeBet(userId: Types.ObjectId, op: { operationId: string; expectedRevision: number }, roundId: string, input: unknown, now = new Date()) {
    assertEnabled();
    const stakes = cleanStakes(input);
    const amount = stakeTotal(stakes);
    // The ordered stakes object preserves fingerprints of operations sent before the lifecycle fix.
    const fingerprint = createHash('sha256').update(JSON.stringify([roundId, stakes, op.expectedRevision])).digest('hex');
    let bet: BaccaratBetDoc | null = await BaccaratBet.findOne({ operationId: op.operationId }).exec();
    if (!bet) {
      ensureOnboarded(await playerState(userId));
      const round = await ensureRound(now);
      if (String(round._id) !== roundId || now >= round.lockAt) throw locked();
      try {
        bet = await BaccaratBet.create({ operationId: op.operationId, fingerprint, expectedRevision: op.expectedRevision, userId, roundId, stakes, amount, status: 'pending', payout: 0 });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        bet = await BaccaratBet.findOne({ operationId: op.operationId }).exec();
        if (!bet) throw error;
      }
    }
    if (String(bet.userId) !== String(userId)) throw Errors.forbidden();
    if (bet.fingerprint !== fingerprint) throw Errors.conflict('Mã thao tác đã được dùng cho nội dung khác.');
    bet = await finishDecision(bet);
    if (bet.status === 'cancelled') throw locked();
    if (bet.status === 'pending') {
      const round = await BaccaratRound.findById(bet.roundId).exec();
      if (!round) { await closePending(bet); throw locked(); }
      const player = await playerState(userId);
      if (!hasTicket(player, bet)) {
        if (Math.max(Date.now(), now.getTime()) >= round.lockAt.getTime()) {
          bet = await closePending(bet, true);
        } else {
          try {
            await debitForBet(bet);
          } catch (error) {
            if (error instanceof AppError) await closePending(bet, true);
            throw error;
          }
        }
      }
      if (bet.status === 'pending') bet = await markOpen(bet);
      if (bet.status === 'cancelled') throw locked();
    }
    return { bet: betView(bet), ...(await this.state(userId, now)) };
  },
  async tick(now = new Date()) {
    if (!env.baccarat.enabled) return 0;
    await ensureRound(now);
    return recoverBets(null, now);
  },
  async dailyStats(days = 14) {
    const since = new Date(Date.now() - Math.min(90, Math.max(1, days)) * 86_400_000);
    const day = (field: string) => ({ $dateToString: { format: '%Y-%m-%d', date: field, timezone: 'Asia/Ho_Chi_Minh' } });
    const [bets, rounds] = await Promise.all([
      BaccaratBet.aggregate<{ _id: string; slips: number; staked: number; paid: number; maxPaid: number; players: Types.ObjectId[] }>([
        { $match: { status: 'settled', createdAt: { $gte: since } } },
        { $group: { _id: day('$createdAt'), slips: { $sum: 1 }, staked: { $sum: '$amount' }, paid: { $sum: '$payout' }, maxPaid: { $max: '$payout' }, players: { $addToSet: '$userId' } } },
      ]).option({ maxTimeMS: 5000 }).exec(),
      BaccaratRound.aggregate<{ _id: string; rounds: number; ties: number }>([
        { $match: { phase: 'settled', resultAt: { $gte: since } } },
        { $group: { _id: day('$resultAt'), rounds: { $sum: 1 }, ties: { $sum: { $cond: [{ $eq: ['$script.winner', 'tie'] }, 1, 0] } } } },
      ]).option({ maxTimeMS: 5000 }).exec(),
    ]);
    const dates = [...new Set([...bets.map(row => row._id), ...rounds.map(row => row._id)])].sort().reverse();
    return { enabled: env.baccarat.enabled, rows: dates.map(dayKey => {
      const bet = bets.find(row => row._id === dayKey);
      const round = rounds.find(row => row._id === dayKey);
      return { day: dayKey, rounds: round?.rounds ?? 0, ties: round?.ties ?? 0, slips: bet?.slips ?? 0, players: bet?.players.length ?? 0, staked: bet?.staked ?? 0, paid: bet?.paid ?? 0, maxPaid: bet?.maxPaid ?? 0 };
    }) };
  },
};
