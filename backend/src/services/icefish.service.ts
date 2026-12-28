import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { CardGamePlayer, type CardPlayer, type DerbyTicket } from '../models/CardGamePlayer.js';
import { IcefishBet, type IcefishBetDecisionStatus, type IcefishBetDoc } from '../models/IcefishBet.js';
import { ICEFISH_SECRET_FIELDS, IcefishRound, type IcefishRoundDoc } from '../models/IcefishRound.js';
import { cardGameRepository } from '../repositories/cardGame.repository.js';
import { friendshipRepository, pairKeyOf } from '../repositories/friendship.repository.js';
import { AppError, Errors } from '../utils/errors.js';
import { HeldRequests } from '../utils/heldRequests.js';
import { moveStake, revertMove, withdrawSlip, type MoveChange } from './shared/slipEdits.js';
import { commitServerSeed, newServerSeed } from './aviator/logic.js';
import {
  FISH, FISH_BOOSTS, FISH_LADDERS, HELPER_CUTS, ICEFISH_ALGORITHM, ICEFISH_SPOTS, LEAF_BOOSTS, LEAF_PAYS, SCHOOL_SIZE, TIMING, WHEEL, buildScript, isFish,
  landedBoost, parseForce, payoutFor, stakeTotal, timeline, winMultiple,
  type FishBoost, type FishingScript, type IcefishScript, type IcefishSpot, type IcefishStakes, type LeafBoost,
} from './icefish/logic.js';
import { profileOf, profileService, type PublicProfile } from './profile.service.js';

/**
 * Câu Cá Băng (plan/EMBER_ICEFISH.md): shared rounds on the Funky Ember pattern. Each part of a round's script shows
 * only from its mark: the boosts at `revealAt` (betting is closed by then); the wheel's stop when it starts to spin
 * (`spinAt`); the fishing game when it starts (`bonusAt`); the seed with the result. A leaf round's result time shows
 * with the stop; a fish round's only with the fishing game, since how long the reel takes tells how big the fish is.
 * No bet limit beyond the player's balance, and no payout cap.
 */
export interface IcefishOperation { operationId: string; expectedRevision: number }

export type IcefishViewPhase = 'betting' | 'locked' | 'boosts' | 'spinning' | 'fishing' | 'result';

export interface IcefishRoundView {
  id: string;
  phase: IcefishViewPhase;
  serverNow: string;
  openAt: string;
  lockAt: string;
  revealAt: string;
  spinAt: string;
  /** Null until `spinAt`. */
  stopAt: string | null;
  bonusAt: string | null;
  resultAt: string | null;
  endsAt: string | null;
  /** Null until `revealAt`. */
  boosts: { leaf: LeafBoost; fish: FishBoost | null } | null;
  /** Null until `spinAt`. */
  spin: { segment: number; offset: number; outcome: IcefishSpot } | null;
  /** Null until the fishing game starts. */
  fishing: FishingScript | null;
  fairness: { algorithm: string; seedCommit: string; serverSeed: string | null };
}

interface BetView { id: string; roundId: string; stakes: IcefishStakes; amount: number; status: IcefishBetDoc['status']; payout: number; createdAt: string; settledAt: string | null }
interface WinnerView { me: boolean; player: PublicProfile | null; net: number }

const disabled = () => new AppError(503, 'ICEFISH_DISABLED', 'Câu Cá Băng đang tạm dừng.');
const locked = () => new AppError(409, 'ICEFISH_BET_LOCKED', 'Vòng này đã khóa cược.');
const PENDING_DEBIT_TIMEOUT_MS = 60_000;
const MAX_SLIPS_PER_ROUND = 200;
/** Not a betting limit: keeps every stake and payout (a boosted Cá Đỏ can pay 5 000 to 1) a safe integer. */
const MAX_SLIP_AMOUNT = 1_000_000_000;
const WATCH_MAX_WAIT_MS = 25_000;
const HISTORY_ROUNDS = 60;
const MY_ROUNDS = 30;
const MAX_WINNERS = 8;
const CROWD_CACHE_MS = 400;
const watches = new HeldRequests(4, 2_000, () => new AppError(429, 'ICEFISH_WATCH_LIMIT', 'Bạn đang mở quá nhiều màn hình Câu Cá Băng.'));
let crowdCache: { key: string; at: number; players: number; winners: { userId: Types.ObjectId; net: number }[] } | null = null;
let forcedIndex = 0;

const iso = (date: Date) => date.toISOString();

function assertEnabled(): void {
  if (!env.icefish.enabled) throw disabled();
}

function playerState(userId: Types.ObjectId): Promise<CardPlayer | null> {
  return CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
}

function ensureOnboarded(player: CardPlayer | null): asserts player is CardPlayer {
  if (!player?.onboardedAt) throw new AppError(409, 'CARD_NOT_ONBOARDED', 'Hãy mở Ember Duel trước khi chơi Câu Cá Băng.');
}

/** Only the 5 known spots with a stake, in the board's order. */
function stakesOf(raw: Record<string, unknown> | undefined | null): IcefishStakes {
  const stakes: IcefishStakes = {};
  for (const spot of ICEFISH_SPOTS) {
    const value = Number(raw?.[spot] ?? 0);
    if (value) stakes[spot] = value;
  }
  return stakes;
}

function addInto(sum: IcefishStakes, add: IcefishStakes): IcefishStakes {
  for (const spot of ICEFISH_SPOTS) if (add[spot]) sum[spot] = (sum[spot] ?? 0) + add[spot]!;
  return sum;
}

function phaseAt(round: IcefishRoundDoc, now: Date): IcefishViewPhase {
  if (now < round.lockAt) return 'betting';
  if (now < round.revealAt) return 'locked';
  if (now >= round.resultAt) return 'result';
  if (now < round.spinAt) return 'boosts';
  return round.bonusAt && now >= round.bonusAt ? 'fishing' : 'spinning';
}

function roundView(round: IcefishRoundDoc, now: Date): IcefishRoundView {
  const script = round.script;
  const spun = now >= round.spinAt;
  const fishing = Boolean(round.bonusAt && now >= round.bonusAt);
  const done = now >= round.resultAt;
  // How long the reel takes tells how big the fish is, so a fish round's result time waits for the fishing game.
  const timed = isFish(script.outcome) ? fishing : spun;
  return {
    id: String(round._id), phase: phaseAt(round, now), serverNow: iso(now), openAt: iso(round.openAt), lockAt: iso(round.lockAt),
    revealAt: iso(round.revealAt), spinAt: iso(round.spinAt),
    stopAt: spun ? iso(round.stopAt) : null,
    bonusAt: spun && round.bonusAt ? iso(round.bonusAt) : null,
    resultAt: timed ? iso(round.resultAt) : null,
    endsAt: timed ? iso(round.endsAt) : null,
    boosts: now >= round.revealAt ? { leaf: script.leafBoost, fish: script.fishBoost } : null,
    spin: spun ? { segment: script.segment, offset: script.offset, outcome: script.outcome } : null,
    fishing: fishing ? script.fishing ?? null : null,
    fairness: { algorithm: round.algorithm, seedCommit: round.seedCommit, serverSeed: done ? round.serverSeed : null },
  };
}

function betView(bet: IcefishBetDoc): BetView {
  return {
    id: String(bet._id), roundId: bet.roundId, stakes: stakesOf(bet.stakes), amount: bet.amount, status: bet.status, payout: bet.payout,
    createdAt: iso(bet.createdAt), settledAt: bet.settledAt ? iso(bet.settledAt) : null,
  };
}

function configView() {
  const { minBet, bettingMs, chips } = env.icefish;
  return {
    chips: chips.filter(chip => chip >= minBet), minBet, bettingMs, timing: TIMING,
    layout: {
      wheel: WHEEL, leafPays: LEAF_PAYS, leafBoosts: LEAF_BOOSTS, fishBoosts: FISH_BOOSTS, fish: FISH, ladders: FISH_LADDERS, schoolSize: SCHOOL_SIZE, helperCuts: HELPER_CUTS,
      ranges: Object.fromEntries(FISH.map(fish => [fish, [FISH_LADDERS[fish][0], FISH_LADDERS[fish][FISH_LADDERS[fish].length - 1]]])),
    },
  };
}

// ---- Ember movements (the Derby Lửa / Funky Ember two-step decide and finish) ----------------------------------

async function finishDecision(bet: IcefishBetDoc): Promise<IcefishBetDoc> {
  const decision = bet.decision;
  if (!decision || (bet.status !== 'pending' && bet.status !== 'open')) return bet;
  const balanceUpdate = await CardGamePlayer.updateOne({ _id: bet.userId, 'icefishTickets.betId': String(bet._id) }, {
    $pull: { icefishTickets: { betId: String(bet._id) } },
    $inc: { ember: decision.credit, revision: 1 },
  }).exec();
  const final = await IcefishBet.findOneAndUpdate({ _id: bet._id, status: bet.status }, {
    $set: { status: decision.status, payout: decision.credit, settledAt: decision.at },
  }, { new: true }).exec();
  if (final && decision.credit > 0 && balanceUpdate.modifiedCount === 1) {
    await cardGameRepository.log(bet.userId, 'ember', `icefish:${decision.status}:${bet._id}`, {
      source: 'icefish', action: decision.status === 'settled' ? 'payout' : 'refund', betId: String(bet._id), roundId: bet.roundId, amount: decision.credit,
    });
  }
  return final ?? await IcefishBet.findById(bet._id).orFail().exec();
}

async function recordDecision(bet: IcefishBetDoc, status: IcefishBetDecisionStatus, credit: number): Promise<IcefishBetDoc> {
  const decided = await IcefishBet.findOneAndUpdate({ _id: bet._id, status: bet.status, decision: null }, {
    $set: { decision: { status, credit, at: new Date() } },
  }, { new: true }).exec();
  return finishDecision(decided ?? await IcefishBet.findById(bet._id).orFail().exec());
}

function hasTicket(player: CardPlayer | null, bet: IcefishBetDoc): boolean {
  return player?.icefishTickets?.some(ticket => ticket.betId === String(bet._id)) ?? false;
}

async function cancelPending(bet: IcefishBetDoc): Promise<IcefishBetDoc> {
  // Fence a debit still in flight: once the revision moves, it can no longer land.
  await CardGamePlayer.updateOne({ _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount } }, { $inc: { revision: 1 } }).exec();
  const player = await playerState(bet.userId);
  return recordDecision(bet, 'cancelled', hasTicket(player, bet) ? bet.amount : 0);
}

async function debitForBet(bet: IcefishBetDoc): Promise<void> {
  const ticket: DerbyTicket = { betId: String(bet._id), operationId: bet.operationId, fingerprint: bet.fingerprint, roundId: bet.roundId, amount: bet.amount, acceptedAt: new Date() };
  const updated = await CardGamePlayer.updateOne({
    _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount }, 'icefishTickets.betId': { $ne: ticket.betId },
  }, { $inc: { ember: -bet.amount, revision: 1 }, $push: { icefishTickets: ticket } }).exec();
  if (updated.modifiedCount === 1) return;
  const player = await playerState(bet.userId);
  if (hasTicket(player, bet)) return;
  ensureOnboarded(player);
  if (player.revision !== bet.expectedRevision) throw Errors.conflict('Dữ liệu Ember đã thay đổi. Hãy tải lại trước khi cược.');
  if (player.ember < bet.amount) throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', `Cần ${bet.amount.toLocaleString('vi-VN')} Ember, bạn còn ${player.ember.toLocaleString('vi-VN')}.`);
  throw Errors.conflict();
}

async function markOpen(bet: IcefishBetDoc): Promise<IcefishBetDoc> {
  const opened = await IcefishBet.findOneAndUpdate({ _id: bet._id, status: 'pending', decision: null }, { $set: { status: 'open' } }, { new: true }).exec();
  if (opened) {
    crowdCache = null;
    await cardGameRepository.log(bet.userId, 'ember', `icefish:debit:${bet.operationId}`, {
      source: 'icefish', action: 'debit', betId: String(bet._id), roundId: bet.roundId, amount: bet.amount, stakes: bet.stakes,
    });
    return opened;
  }
  return finishDecision(await IcefishBet.findById(bet._id).orFail().exec());
}

// ---- rounds ----------------------------------------------------------------------------------------------------

async function createRound(now: Date): Promise<IcefishRoundDoc> {
  const serverSeed = newServerSeed();
  const id = new Types.ObjectId();
  // Test runs: the next forced round is used up only by a round that really opens (two requests may race to open it).
  // An item that is not a force ("*") leaves its round plain.
  const plan = env.icefish.force.map(item => parseForce(item) ?? undefined);
  const forced = plan.length ? plan[forcedIndex % plan.length] : undefined;
  const script = buildScript(serverSeed, String(id), forced);
  const lockAt = now.getTime() + env.icefish.bettingMs;
  const marks = timeline(script, lockAt);
  try {
    const created = await IcefishRound.create({
      _id: id, phase: 'betting', activeKey: 'active', openAt: now, lockAt: new Date(lockAt), revealAt: new Date(marks.revealAt), spinAt: new Date(marks.spinAt),
      stopAt: new Date(marks.stopAt), bonusAt: marks.bonusAt === null ? null : new Date(marks.bonusAt), resultAt: new Date(marks.resultAt), endsAt: new Date(marks.endsAt),
      settledAt: null, seedCommit: commitServerSeed(serverSeed), serverSeed, algorithm: ICEFISH_ALGORITHM, outcome: script.outcome, script,
    }) as unknown as IcefishRoundDoc;
    if (plan.length) forcedIndex += 1;
    return created;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const active = await IcefishRound.findOne({ activeKey: 'active' }).sort({ createdAt: 1, _id: 1 }).select(ICEFISH_SECRET_FIELDS).exec();
    if (active) return active;
    throw error;
  }
}

async function settleBets(round: IcefishRoundDoc): Promise<void> {
  const roundId = String(round._id);
  const open = await IcefishBet.find({ roundId, status: 'open' }).exec();
  for (const bet of open) await recordDecision(bet, 'settled', payoutFor(stakesOf(bet.stakes), round.script));
  const pending = await IcefishBet.find({ roundId, status: 'pending' }).exec();
  for (const bet of pending) await cancelPending(bet);
}

async function settleRound(round: IcefishRoundDoc, now: Date): Promise<IcefishRoundDoc> {
  let current = round;
  if (current.phase !== 'settled') {
    current = await IcefishRound.findOneAndUpdate({ _id: round._id, phase: 'betting' }, { $set: { phase: 'settled', settledAt: now } }, { new: true })
      .select(ICEFISH_SECRET_FIELDS).exec()
      ?? await IcefishRound.findById(round._id).select(ICEFISH_SECRET_FIELDS).orFail().exec();
  }
  await settleBets(current);
  return current;
}

async function ensureRound(now: Date): Promise<IcefishRoundDoc> {
  const active = await IcefishRound.findOne({ activeKey: 'active' }).sort({ createdAt: 1, _id: 1 }).select(ICEFISH_SECRET_FIELDS).exec();
  if (active) {
    const current = now >= active.resultAt ? await settleRound(active, now) : active;
    if (now < current.endsAt) return current;
    await IcefishRound.updateOne({ _id: current._id, activeKey: 'active' }, { $unset: { activeKey: 1 } }).exec();
  }
  return createRound(now);
}

async function recoverUserBets(userId: Types.ObjectId, now: Date): Promise<void> {
  const bets = await IcefishBet.find({ userId, status: { $in: ['pending', 'open'] } }).exec();
  for (const bet of bets) {
    const round = await IcefishRound.findById(bet.roundId).select(ICEFISH_SECRET_FIELDS).exec();
    if (!round) {
      await (bet.status === 'pending' ? cancelPending(bet) : recordDecision(bet, 'cancelled', bet.amount));
      continue;
    }
    if (bet.status === 'pending') {
      const player = await playerState(userId);
      if (now >= round.lockAt || !player?.onboardedAt || (now.getTime() - bet.createdAt.getTime() >= PENDING_DEBIT_TIMEOUT_MS && !hasTicket(player, bet))) await cancelPending(bet);
      else if (hasTicket(player, bet)) await markOpen(bet);
    } else if (now >= round.resultAt) {
      await settleRound(round, now);
    }
  }
}

// ---- views -----------------------------------------------------------------------------------------------------

/** Everything the player put on the board in their last finished round, for "Đặt lại". */
async function lastStakes(userId: Types.ObjectId, currentRoundId: string): Promise<IcefishStakes | null> {
  const latest = await IcefishBet.findOne({ userId, roundId: { $ne: currentRoundId }, status: { $in: ['open', 'settled'] } }).sort({ createdAt: -1 }).select('roundId').lean<{ roundId: string }>().exec();
  if (!latest) return null;
  const slips = await IcefishBet.find({ userId, roundId: latest.roundId, status: { $in: ['open', 'settled'] } }).select('stakes').lean<{ stakes: IcefishStakes }[]>().exec();
  const total: IcefishStakes = {};
  for (const slip of slips) addInto(total, stakesOf(slip.stakes));
  return stakeTotal(total) > 0 ? total : null;
}

async function roundCrowd(round: IcefishRoundDoc, now: Date) {
  const roundId = String(round._id);
  const done = now >= round.resultAt;
  const key = `${roundId}:${done ? 'r' : 'b'}`;
  if (crowdCache?.key === key && Date.now() - crowdCache.at < CROWD_CACHE_MS) return crowdCache;
  const [players, rows] = await Promise.all([
    IcefishBet.distinct('userId', { roundId, status: { $ne: 'cancelled' } }).exec(),
    done
      ? IcefishBet.aggregate<{ _id: Types.ObjectId; staked: number; paid: number }>([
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
async function crowdView(viewer: Types.ObjectId, round: IcefishRoundDoc, now: Date): Promise<{ players: number; winners: WinnerView[] }> {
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

function cleanStakes(input: Record<string, unknown>): IcefishStakes {
  const { minBet } = env.icefish;
  for (const [key, value] of Object.entries(input ?? {})) {
    if (!ICEFISH_SPOTS.includes(key as IcefishSpot)) throw Errors.unprocessable('Ô cược không hợp lệ.');
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || (value > 0 && value < minBet)) throw Errors.unprocessable(`Mỗi ô cược từ ${minBet} Ember.`);
  }
  const stakes = stakesOf(input);
  const total = stakeTotal(stakes);
  if (total < minBet) throw Errors.unprocessable(`Mỗi ô cược từ ${minBet} Ember.`);
  if (total > MAX_SLIP_AMOUNT) throw Errors.unprocessable('Số Ember quá lớn.');
  return stakes;
}

/** The road's numbers for a round: the boost on the stop, and what one Ember on the winning spot won. */
function roadOf(script: IcefishScript) {
  return { outcome: script.outcome, boost: landedBoost(script), multiple: winMultiple(script, script.outcome) };
}

export const icefishService = {
  async state(userId: Types.ObjectId, now = new Date()) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    const round = await ensureRound(now);
    await recoverUserBets(userId, now);
    const roundId = String(round._id);
    const [bets, last, player, crowd] = await Promise.all([
      IcefishBet.find({ userId, roundId }).sort({ createdAt: 1 }).exec(),
      lastStakes(userId, roundId),
      playerState(userId),
      crowdView(userId, round, now),
    ]);
    ensureOnboarded(player);
    return { round: roundView(round, now), bets: bets.map(betView), lastStakes: last, crowd, ember: player.ember, revision: player.revision, config: configView() };
  },

  /** The road (last results with their boost and multiple) and the player's own recent rounds. */
  async history(userId: Types.ObjectId, now = new Date()) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    const rounds = await IcefishRound.find({ resultAt: { $lte: now } }).sort({ resultAt: -1 }).limit(HISTORY_ROUNDS).select(ICEFISH_SECRET_FIELDS).exec();
    const slips = await IcefishBet.find({ userId, status: { $ne: 'cancelled' } }).sort({ createdAt: -1 }).limit(MY_ROUNDS * 8).exec();
    const byRound = new Map<string, { stakes: IcefishStakes; amount: number; payout: number; open: boolean; at: Date }>();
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
    const mineRounds = byRound.size ? await IcefishRound.find({ _id: { $in: [...byRound.keys()].map(id => new Types.ObjectId(id)) } }).select(ICEFISH_SECRET_FIELDS).exec() : [];
    const roundById = new Map(mineRounds.map(round => [String(round._id), round]));
    return {
      rounds: rounds.map(round => ({ id: String(round._id), ...roadOf(round.script), resultAt: iso(round.resultAt) })),
      mine: [...byRound].map(([roundId, entry]) => {
        const round = roundById.get(roundId);
        const done = round && now >= round.resultAt;
        return { roundId, stakes: entry.stakes, amount: entry.amount, payout: entry.payout, settled: !entry.open, at: iso(entry.at), outcome: done ? round.script.outcome : null };
      }),
    };
  },

  /** One round as the player may see it now (the fairness dialog asks for finished rounds). */
  async round(roundId: string) {
    assertEnabled();
    const round = await IcefishRound.findById(roundId).select(ICEFISH_SECRET_FIELDS).exec();
    if (!round) throw Errors.notFound('Vòng Câu Cá Băng không tồn tại.');
    return { round: roundView(round, new Date()) };
  },

  /** Held until the round's next mark (boosts, spin, fishing, result), at most 25 s, then answers with it. */
  async watch(userId: Types.ObjectId, roundId: string, signal: AbortSignal): Promise<{ round: IcefishRoundView }> {
    assertEnabled();
    const round = await IcefishRound.findById(roundId).select(ICEFISH_SECRET_FIELDS).exec();
    if (!round) throw Errors.notFound('Vòng Câu Cá Băng không tồn tại.');
    const now = Date.now();
    const next = [round.revealAt, round.spinAt, round.bonusAt, round.resultAt]
      .filter((mark): mark is Date => Boolean(mark)).map(mark => mark.getTime()).find(mark => mark > now);
    if (next !== undefined) await watches.waitUntil(String(userId), Math.min(next, now + WATCH_MAX_WAIT_MS), signal);
    return { round: roundView(round, new Date()) };
  },

  async placeBet(userId: Types.ObjectId, op: IcefishOperation, roundId: string, input: Record<string, unknown>, now = new Date()) {
    assertEnabled();
    const stakes = cleanStakes(input);
    const amount = stakeTotal(stakes);
    const fingerprint = createHash('sha256').update(JSON.stringify([op.expectedRevision, roundId, ICEFISH_SPOTS.map(spot => stakes[spot] ?? 0)])).digest('hex');
    let bet: IcefishBetDoc | null = await IcefishBet.findOne({ operationId: op.operationId }).exec();
    if (!bet) {
      ensureOnboarded(await playerState(userId));
      const round = await ensureRound(now);
      if (String(round._id) !== roundId || now >= round.lockAt) throw locked();
      const earlier = await IcefishBet.countDocuments({ userId, roundId, status: { $in: ['pending', 'open'] } }).exec();
      if (earlier >= MAX_SLIPS_PER_ROUND) throw new AppError(422, 'ICEFISH_ROUND_LIMIT', 'Vòng này bạn đã đặt quá nhiều lần.');
      try {
        bet = await IcefishBet.create({ operationId: op.operationId, fingerprint, expectedRevision: op.expectedRevision, userId, roundId, stakes, amount, status: 'pending', payout: 0 });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        bet = await IcefishBet.findOne({ operationId: op.operationId }).exec();
        if (!bet) throw error;
      }
    }
    if (String(bet.userId) !== String(userId)) throw Errors.forbidden();
    if (bet.fingerprint !== fingerprint) throw Errors.conflict('Mã thao tác đã được dùng cho nội dung khác.');
    bet = await finishDecision(bet);
    if (bet.status === 'cancelled') throw locked();
    if (bet.status === 'pending') {
      const round = await IcefishRound.findById(bet.roundId).exec();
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
    const owned = await IcefishBet.findOne({ _id: betId, userId }).select('roundId').lean<{ roundId: string }>().exec();
    if (!owned) throw Errors.notFound('Không tìm thấy lần đặt này.');
    const round = await IcefishRound.findById(owned.roundId).exec();
    if (!round || now >= round.lockAt) throw locked();
    await withdrawSlip(IcefishBet, userId, betId, bet => recordDecision(bet, 'cancelled', bet.amount));
    crowdCache = null;
    return this.state(userId, now);
  },

  /** Moves Ember from one spot to another while betting is open, or undoes an earlier move exactly. */
  async move(userId: Types.ObjectId, op: { operationId: string }, roundId: string, change: MoveChange, now = new Date()) {
    assertEnabled();
    const round = await IcefishRound.findById(roundId).exec();
    if (!round || now >= round.lockAt) throw locked();
    if ('revert' in change) await revertMove(IcefishBet, ICEFISH_SPOTS, { userId, roundId, op: op.operationId, revertOp: change.revert });
    else await moveStake(IcefishBet, ICEFISH_SPOTS, { userId, roundId, op: op.operationId, ...change, minBet: env.icefish.minBet });
    return this.state(userId, now);
  },

  async tick(now = new Date()): Promise<number> {
    if (!env.icefish.enabled) return 0;
    await ensureRound(now);
    let touched = 0;
    const pending = await IcefishBet.find({ status: 'pending' }).exec();
    for (const bet of pending) {
      const owner = await playerState(bet.userId);
      const round = await IcefishRound.findById(bet.roundId).exec();
      if (!round || now >= round.lockAt || !owner?.onboardedAt || (now.getTime() - bet.createdAt.getTime() >= PENDING_DEBIT_TIMEOUT_MS && !hasTicket(owner, bet))) await cancelPending(bet);
      else if (hasTicket(owner, bet)) await markOpen(bet);
      touched += 1;
    }
    const openRounds = await IcefishBet.distinct('roundId', { status: 'open' }).exec();
    for (const roundId of openRounds) {
      const round = Types.ObjectId.isValid(roundId) ? await IcefishRound.findById(roundId).select(ICEFISH_SECRET_FIELDS).exec() : null;
      if (round && now >= round.resultAt) { await settleRound(round, now); touched += 1; }
    }
    return touched;
  },

  /** Ops: per day, rounds and which spot came up, slips, players, Ember staked and paid back. */
  async dailyStats(days = 14) {
    const since = new Date(Date.now() - Math.min(90, Math.max(1, days)) * 86_400_000);
    const day = (field: string) => ({ $dateToString: { format: '%Y-%m-%d', date: field, timezone: 'Asia/Ho_Chi_Minh' } });
    const [slips, rounds] = await Promise.all([
      IcefishBet.aggregate<{ _id: string; slips: number; staked: number; paid: number; maxPaid: number; players: Types.ObjectId[] }>([
        { $match: { status: 'settled', createdAt: { $gte: since } } },
        { $group: { _id: day('$createdAt'), slips: { $sum: 1 }, staked: { $sum: '$amount' }, paid: { $sum: '$payout' }, maxPaid: { $max: '$payout' }, players: { $addToSet: '$userId' } } },
      ]).option({ maxTimeMS: 5000 }).exec(),
      IcefishRound.aggregate<{ _id: { day: string; outcome: string }; rounds: number }>([
        { $match: { phase: 'settled', resultAt: { $gte: since } } },
        { $group: { _id: { day: day('$resultAt'), outcome: '$outcome' }, rounds: { $sum: 1 } } },
      ]).option({ maxTimeMS: 5000 }).exec(),
    ]);
    const dates = [...new Set([...slips.map(row => row._id), ...rounds.map(row => row._id.day)])].sort().reverse();
    return {
      enabled: env.icefish.enabled,
      rows: dates.map(date => {
        const slip = slips.find(row => row._id === date);
        const outcomes: Record<string, number> = {};
        for (const row of rounds.filter(item => item._id.day === date)) outcomes[row._id.outcome] = (outcomes[row._id.outcome] ?? 0) + row.rounds;
        return {
          day: date, rounds: Object.values(outcomes).reduce((sum, count) => sum + count, 0), outcomes,
          fishRounds: Object.entries(outcomes).filter(([outcome]) => isFish(outcome as IcefishSpot)).reduce((sum, [, count]) => sum + count, 0),
          slips: slip?.slips ?? 0, players: slip?.players.length ?? 0, staked: slip?.staked ?? 0, paid: slip?.paid ?? 0, maxPaid: slip?.maxPaid ?? 0,
        };
      }),
    };
  },
};
