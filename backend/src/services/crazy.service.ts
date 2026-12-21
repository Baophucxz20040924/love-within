import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { CardGamePlayer, type CardPlayer, type DerbyTicket } from '../models/CardGamePlayer.js';
import { CrazyBet, type CrazyBetDecisionStatus, type CrazyBetDoc } from '../models/CrazyBet.js';
import { CrazyPick } from '../models/CrazyPick.js';
import { CRAZY_SECRET_FIELDS, CrazyRound, type CrazyRoundDoc } from '../models/CrazyRound.js';
import { cardGameRepository } from '../repositories/cardGame.repository.js';
import { friendshipRepository, pairKeyOf } from '../repositories/friendship.repository.js';
import { AppError, Errors } from '../utils/errors.js';
import { HeldRequests } from '../utils/heldRequests.js';
import { moveStake, revertMove, withdrawSlip, type MoveChange } from './shared/slipEdits.js';
import { commitServerSeed, newServerSeed } from './aviator/logic.js';
import {
  BIG_WHEEL, CHEST_COUNT, CRAZY_ALGORITHM, CRAZY_SPOTS, FLAPPERS, FLAP_OFFSET, PACHINKO_ROWS, PACHINKO_SLOTS, TIMING, TOP_MULTIPLIERS, WHEEL,
  buildScript, defaultPick, payoutFor, stakeTotal, timeline, winMultiple,
  type BigWheelScript, type CoinScript, type CrazyPicks, type CrazyScript, type CrazySpot, type CrazyStakes, type Flapper, type PachinkoScript, type TopSlot,
} from './crazy/logic.js';
import { profileOf, profileService, type PublicProfile } from './profile.service.js';

/**
 * Crazy Ember (plan/EMBER_WHEEL.md): shared rounds on the Derby Lửa pattern. Each part of a round's script shows only
 * from its mark: the multiplier slot, the wheel stop and the coin or coal scripts at `revealAt` (betting is closed by
 * then), the chests and the big wheel's spins when the pick window closes, the seed with the result. Before the reveal
 * not even the round's later times are shown, since how long a round runs would give its segment away.
 */
export interface CrazyOperation { operationId: string; expectedRevision: number }

export type CrazyViewPhase = 'betting' | 'locked' | 'spinning' | 'bonus' | 'result';

export interface CrazyRoundView {
  id: string;
  phase: CrazyViewPhase;
  serverNow: string;
  openAt: string;
  lockAt: string;
  revealAt: string;
  /** Null until the reveal. */
  stopAt: string | null;
  bonusAt: string | null;
  pickEndsAt: string | null;
  /** Null until the reveal, and while players are still choosing (the length of the big wheel's spins would show). */
  resultAt: string | null;
  endsAt: string | null;
  spin: { segment: number; offset: number; outcome: CrazySpot; top: TopSlot } | null;
  bonus: {
    coin?: CoinScript;
    pachinko?: PachinkoScript;
    /** The grid shows once the pick window closes. */
    chests?: { grid: number[] | null };
    /** Spins and results show once the pick window closes. */
    bigWheel?: BigWheelScript | null;
  } | null;
  fairness: { algorithm: string; seedCommit: string; serverSeed: string | null };
}

interface BetView { id: string; roundId: string; stakes: CrazyStakes; amount: number; status: CrazyBetDoc['status']; payout: number; createdAt: string; settledAt: string | null }
interface WinnerView { me: boolean; player: PublicProfile | null; net: number }

const disabled = () => new AppError(503, 'CRAZY_DISABLED', 'Crazy Ember đang tạm dừng.');
const locked = () => new AppError(409, 'CRAZY_BET_LOCKED', 'Vòng này đã khóa cược.');
const PENDING_DEBIT_TIMEOUT_MS = 60_000;
const MAX_SLIPS_PER_ROUND = 60;
const WATCH_MAX_WAIT_MS = 25_000;
const HISTORY_ROUNDS = 60;
const MY_ROUNDS = 30;
const MAX_WINNERS = 8;
const CROWD_CACHE_MS = 400;
const watches = new HeldRequests(4, 2_000, () => new AppError(429, 'CRAZY_WATCH_LIMIT', 'Bạn đang mở quá nhiều màn hình Crazy Ember.'));
let crowdCache: { key: string; at: number; players: number; winners: { userId: Types.ObjectId; net: number }[] } | null = null;
let forcedIndex = 0;

const ZERO: CrazyStakes = { 1: 0, 2: 0, 5: 0, 10: 0, coin: 0, chests: 0, pachinko: 0, crazy: 0 };
const iso = (date: Date) => date.toISOString();

function assertEnabled(): void {
  if (!env.crazy.enabled) throw disabled();
}

function playerState(userId: Types.ObjectId): Promise<CardPlayer | null> {
  return CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
}

function ensureOnboarded(player: CardPlayer | null): asserts player is CardPlayer {
  if (!player?.onboardedAt) throw new AppError(409, 'CARD_NOT_ONBOARDED', 'Hãy mở Ember Duel trước khi chơi Crazy Ember.');
}

function stakesOf(raw: Partial<CrazyStakes> | undefined): CrazyStakes {
  const stakes = { ...ZERO };
  for (const spot of CRAZY_SPOTS) stakes[spot] = Number(raw?.[spot] ?? 0);
  return stakes;
}

function phaseAt(round: CrazyRoundDoc, now: Date): CrazyViewPhase {
  if (now < round.lockAt) return 'betting';
  if (now < round.revealAt) return 'locked';
  if (now >= round.resultAt) return 'result';
  return round.bonusAt && now >= round.stopAt ? 'bonus' : 'spinning';
}

function roundView(round: CrazyRoundDoc, now: Date): CrazyRoundView {
  const revealed = now >= round.revealAt;
  const picksOpen = Boolean(round.pickEndsAt && now < round.pickEndsAt);
  const picksClosed = !round.pickEndsAt || now >= round.pickEndsAt;
  const script = round.script;
  let bonus: CrazyRoundView['bonus'] = null;
  if (revealed && script.coin) bonus = { coin: script.coin };
  if (revealed && script.pachinko) bonus = { pachinko: script.pachinko };
  if (revealed && script.chests) bonus = { chests: { grid: picksClosed ? script.chests.grid : null } };
  if (revealed && script.bigWheel) bonus = { bigWheel: picksClosed ? script.bigWheel : null };
  const done = now >= round.resultAt;
  return {
    id: String(round._id), phase: phaseAt(round, now), serverNow: iso(now), openAt: iso(round.openAt), lockAt: iso(round.lockAt), revealAt: iso(round.revealAt),
    stopAt: revealed ? iso(round.stopAt) : null,
    bonusAt: revealed && round.bonusAt ? iso(round.bonusAt) : null,
    pickEndsAt: revealed && round.pickEndsAt ? iso(round.pickEndsAt) : null,
    resultAt: revealed && !picksOpen ? iso(round.resultAt) : null,
    endsAt: revealed && !picksOpen ? iso(round.endsAt) : null,
    spin: revealed ? { segment: script.segment, offset: script.offset, outcome: script.outcome, top: script.top } : null,
    bonus,
    fairness: { algorithm: round.algorithm, seedCommit: round.seedCommit, serverSeed: done ? round.serverSeed : null },
  };
}

function betView(bet: CrazyBetDoc): BetView {
  return {
    id: String(bet._id), roundId: bet.roundId, stakes: stakesOf(bet.stakes), amount: bet.amount, status: bet.status, payout: bet.payout,
    createdAt: iso(bet.createdAt), settledAt: bet.settledAt ? iso(bet.settledAt) : null,
  };
}

function configView() {
  const { minBet, maxRoundStake, bettingMs, pickMs } = env.crazy;
  return {
    chips: env.crazy.chips.filter(chip => chip >= minBet && chip <= maxRoundStake),
    minBet, maxRoundStake, bettingMs, pickMs, timing: TIMING,
    layout: {
      wheel: WHEEL, bigWheel: BIG_WHEEL, flappers: FLAPPERS, flapOffset: FLAP_OFFSET, topMultipliers: TOP_MULTIPLIERS,
      chests: CHEST_COUNT, pachinkoSlots: PACHINKO_SLOTS, pachinkoRows: PACHINKO_ROWS,
    },
  };
}

// ---- Ember movements (the Derby Lửa / Aviator two-step decide and finish) --------------------------------------

async function finishDecision(bet: CrazyBetDoc): Promise<CrazyBetDoc> {
  const decision = bet.decision;
  if (!decision || (bet.status !== 'pending' && bet.status !== 'open')) return bet;
  const balanceUpdate = await CardGamePlayer.updateOne({ _id: bet.userId, 'crazyTickets.betId': String(bet._id) }, {
    $pull: { crazyTickets: { betId: String(bet._id) } },
    $inc: { ember: decision.credit, revision: 1 },
  }).exec();
  const final = await CrazyBet.findOneAndUpdate({ _id: bet._id, status: bet.status }, {
    $set: { status: decision.status, payout: decision.credit, settledAt: decision.at },
  }, { new: true }).exec();
  if (final && decision.credit > 0 && balanceUpdate.modifiedCount === 1) {
    await cardGameRepository.log(bet.userId, 'ember', `crazy:${decision.status}:${bet._id}`, {
      source: 'crazy', action: decision.status === 'settled' ? 'payout' : 'refund', betId: String(bet._id), roundId: bet.roundId, amount: decision.credit,
    });
  }
  return final ?? await CrazyBet.findById(bet._id).orFail().exec();
}

async function recordDecision(bet: CrazyBetDoc, status: CrazyBetDecisionStatus, credit: number): Promise<CrazyBetDoc> {
  const decided = await CrazyBet.findOneAndUpdate({ _id: bet._id, status: bet.status, decision: null }, {
    $set: { decision: { status, credit, at: new Date() } },
  }, { new: true }).exec();
  return finishDecision(decided ?? await CrazyBet.findById(bet._id).orFail().exec());
}

function hasTicket(player: CardPlayer | null, bet: CrazyBetDoc): boolean {
  return player?.crazyTickets?.some(ticket => ticket.betId === String(bet._id)) ?? false;
}

async function cancelPending(bet: CrazyBetDoc): Promise<CrazyBetDoc> {
  await CardGamePlayer.updateOne({ _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount } }, { $inc: { revision: 1 } }).exec();
  const player = await playerState(bet.userId);
  return recordDecision(bet, 'cancelled', hasTicket(player, bet) ? bet.amount : 0);
}

async function debitForBet(bet: CrazyBetDoc): Promise<void> {
  const ticket: DerbyTicket = { betId: String(bet._id), operationId: bet.operationId, fingerprint: bet.fingerprint, roundId: bet.roundId, amount: bet.amount, acceptedAt: new Date() };
  const updated = await CardGamePlayer.updateOne({
    _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount }, 'crazyTickets.betId': { $ne: ticket.betId },
  }, { $inc: { ember: -bet.amount, revision: 1 }, $push: { crazyTickets: ticket } }).exec();
  if (updated.modifiedCount === 1) return;
  const player = await playerState(bet.userId);
  if (hasTicket(player, bet)) return;
  ensureOnboarded(player);
  if (player.revision !== bet.expectedRevision) throw Errors.conflict('Dữ liệu Ember đã thay đổi. Hãy tải lại trước khi cược.');
  if (player.ember < bet.amount) throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', `Cần ${bet.amount} Ember, bạn còn ${player.ember}.`);
  throw Errors.conflict();
}

async function markOpen(bet: CrazyBetDoc): Promise<CrazyBetDoc> {
  const opened = await CrazyBet.findOneAndUpdate({ _id: bet._id, status: 'pending', decision: null }, { $set: { status: 'open' } }, { new: true }).exec();
  if (opened) {
    crowdCache = null;
    await cardGameRepository.log(bet.userId, 'ember', `crazy:debit:${bet.operationId}`, {
      source: 'crazy', action: 'debit', betId: String(bet._id), roundId: bet.roundId, amount: bet.amount, stakes: bet.stakes,
    });
    return opened;
  }
  return finishDecision(await CrazyBet.findById(bet._id).orFail().exec());
}

// ---- rounds ----------------------------------------------------------------------------------------------------

async function createRound(now: Date): Promise<CrazyRoundDoc> {
  const serverSeed = newServerSeed();
  const id = new Types.ObjectId();
  // Test runs: the next forced outcome is used up only by a round that really opens (two requests may race to open it).
  const forced = env.crazy.forceOutcomes.length ? env.crazy.forceOutcomes[forcedIndex % env.crazy.forceOutcomes.length] as CrazySpot : undefined;
  const script = buildScript(serverSeed, String(id), forced);
  const lockAt = now.getTime() + env.crazy.bettingMs;
  const marks = timeline(script, lockAt, env.crazy.pickMs);
  const date = (ms: number | null) => (ms === null ? null : new Date(ms));
  try {
    const created = await CrazyRound.create({
      _id: id, phase: 'betting', activeKey: 'active', openAt: now, lockAt: new Date(lockAt), revealAt: date(marks.revealAt), stopAt: date(marks.stopAt),
      bonusAt: date(marks.bonusAt), pickEndsAt: date(marks.pickEndsAt), resultAt: date(marks.resultAt), endsAt: date(marks.endsAt), settledAt: null,
      seedCommit: commitServerSeed(serverSeed), serverSeed, algorithm: CRAZY_ALGORITHM, outcome: script.outcome, script,
    }) as unknown as CrazyRoundDoc;
    if (forced) forcedIndex += 1;
    return created;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const active = await CrazyRound.findOne({ activeKey: 'active' }).sort({ createdAt: 1, _id: 1 }).select(CRAZY_SECRET_FIELDS).exec();
    if (active) return active;
    throw error;
  }
}

/** Each player's chest and flapper: their own pick, or the one the seed gave them. */
async function picksFor(round: CrazyRoundDoc): Promise<(userId: Types.ObjectId) => CrazyPicks> {
  const rows = await CrazyPick.find({ roundId: String(round._id) }).lean<{ userId: Types.ObjectId; kind: 'chest' | 'flap'; value: number }[]>().exec();
  const chosen = new Map(rows.map(row => [`${row.userId}:${row.kind}`, row.value]));
  return userId => ({
    chest: chosen.get(`${userId}:chest`) ?? defaultPick(round.serverSeed, String(round._id), 'chest', String(userId)),
    flap: FLAPPERS[chosen.get(`${userId}:flap`) ?? defaultPick(round.serverSeed, String(round._id), 'flap', String(userId))]!,
  });
}

async function settleBets(round: CrazyRoundDoc): Promise<void> {
  const roundId = String(round._id);
  const open = await CrazyBet.find({ roundId, status: 'open' }).exec();
  if (open.length) {
    const picks = await picksFor(round);
    for (const bet of open) await recordDecision(bet, 'settled', payoutFor(stakesOf(bet.stakes), round.script, picks(bet.userId)));
  }
  const pending = await CrazyBet.find({ roundId, status: 'pending' }).exec();
  for (const bet of pending) await cancelPending(bet);
}

async function settleRound(round: CrazyRoundDoc, now: Date): Promise<CrazyRoundDoc> {
  let current = round;
  if (current.phase !== 'settled') {
    current = await CrazyRound.findOneAndUpdate({ _id: round._id, phase: 'betting' }, { $set: { phase: 'settled', settledAt: now } }, { new: true })
      .select(CRAZY_SECRET_FIELDS).exec()
      ?? await CrazyRound.findById(round._id).select(CRAZY_SECRET_FIELDS).orFail().exec();
  }
  await settleBets(current);
  return current;
}

async function ensureRound(now: Date): Promise<CrazyRoundDoc> {
  const active = await CrazyRound.findOne({ activeKey: 'active' }).sort({ createdAt: 1, _id: 1 }).select(CRAZY_SECRET_FIELDS).exec();
  if (active) {
    const current = now >= active.resultAt ? await settleRound(active, now) : active;
    if (now < current.endsAt) return current;
    await CrazyRound.updateOne({ _id: current._id, activeKey: 'active' }, { $unset: { activeKey: 1 } }).exec();
  }
  return createRound(now);
}

async function recoverUserBets(userId: Types.ObjectId, now: Date): Promise<void> {
  const bets = await CrazyBet.find({ userId, status: { $in: ['pending', 'open'] } }).exec();
  for (const bet of bets) {
    const round = await CrazyRound.findById(bet.roundId).select(CRAZY_SECRET_FIELDS).exec();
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

async function lastStakes(userId: Types.ObjectId, currentRoundId: string): Promise<CrazyStakes | null> {
  const latest = await CrazyBet.findOne({ userId, roundId: { $ne: currentRoundId }, status: { $in: ['open', 'settled'] } }).sort({ createdAt: -1 }).select('roundId').lean<{ roundId: string }>().exec();
  if (!latest) return null;
  const slips = await CrazyBet.find({ userId, roundId: latest.roundId, status: { $in: ['open', 'settled'] } }).select('stakes').lean<{ stakes: CrazyStakes }[]>().exec();
  const total = { ...ZERO };
  for (const slip of slips) for (const spot of CRAZY_SPOTS) total[spot] += Number(slip.stakes[spot] ?? 0);
  return stakeTotal(total) > 0 ? total : null;
}

async function roundCrowd(round: CrazyRoundDoc, now: Date) {
  const roundId = String(round._id);
  const done = now >= round.resultAt;
  const key = `${roundId}:${done ? 'r' : 'b'}`;
  if (crowdCache?.key === key && Date.now() - crowdCache.at < CROWD_CACHE_MS) return crowdCache;
  const [players, rows] = await Promise.all([
    CrazyBet.distinct('userId', { roundId, status: { $ne: 'cancelled' } }).exec(),
    done
      ? CrazyBet.aggregate<{ _id: Types.ObjectId; staked: number; paid: number }>([
        { $match: { roundId, status: 'settled' } },
        { $group: { _id: '$userId', staked: { $sum: '$amount' }, paid: { $sum: '$payout' } } },
      ]).option({ maxTimeMS: 3000 }).exec()
      : Promise.resolve([]),
  ]);
  const winners = rows.map(row => ({ userId: row._id, net: row.paid - row.staked })).filter(row => row.net > 0).sort((a, b) => b.net - a.net).slice(0, MAX_WINNERS);
  crowdCache = { key, at: Date.now(), players: players.length, winners };
  return crowdCache;
}

async function crowdView(viewer: Types.ObjectId, round: CrazyRoundDoc, now: Date): Promise<{ players: number; winners: WinnerView[] }> {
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

/** The player's chest and flapper picks; once the window has closed, the seed's default stands in for a missing one. */
async function picksView(userId: Types.ObjectId, round: CrazyRoundDoc, now: Date): Promise<{ chest: number | null; flap: Flapper | null }> {
  const rows = await CrazyPick.find({ roundId: String(round._id), userId }).lean<{ kind: 'chest' | 'flap'; value: number }[]>().exec();
  let chest = rows.find(row => row.kind === 'chest')?.value ?? null;
  let flapIndex = rows.find(row => row.kind === 'flap')?.value ?? null;
  if (round.pickEndsAt && now >= round.pickEndsAt) {
    chest ??= defaultPick(round.serverSeed, String(round._id), 'chest', String(userId));
    flapIndex ??= defaultPick(round.serverSeed, String(round._id), 'flap', String(userId));
  }
  return { chest, flap: flapIndex === null ? null : FLAPPERS[flapIndex]! };
}

/** The best a player could get from the round's bonus, for the road (the chest and flapper games pay per pick). */
function highlight(script: CrazyScript): number | null {
  const boost = script.top.hit && script.top.spot === script.outcome ? script.top.multiplier : 1;
  if (script.coin) return script.coin[script.coin.side] * boost;
  if (script.pachinko) return script.pachinko.multiplier * boost;
  if (script.chests) return Math.max(...script.chests.grid) * boost;
  if (script.bigWheel) return Math.max(...Object.values(script.bigWheel.results)) * boost;
  return winMultiple(script, script.outcome, { chest: 0, flap: 'gold' });
}

function cleanStakes(input: Partial<Record<CrazySpot, number>>): CrazyStakes {
  const stakes = stakesOf(input);
  const { minBet, maxRoundStake } = env.crazy;
  for (const spot of CRAZY_SPOTS) {
    const value = stakes[spot];
    if (!Number.isSafeInteger(value) || value < 0 || (value > 0 && value < minBet)) throw Errors.unprocessable(`Mỗi ô cược từ ${minBet} Ember.`);
  }
  const total = stakeTotal(stakes);
  if (total < minBet) throw Errors.unprocessable(`Mỗi ô cược từ ${minBet} Ember.`);
  if (total > maxRoundStake) throw new AppError(422, 'CRAZY_ROUND_LIMIT', `Mỗi vòng cược tối đa ${maxRoundStake.toLocaleString('vi-VN')} Ember.`);
  return stakes;
}

export const crazyService = {
  async state(userId: Types.ObjectId, now = new Date()) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    const round = await ensureRound(now);
    await recoverUserBets(userId, now);
    const roundId = String(round._id);
    const [bets, last, player, crowd, picks] = await Promise.all([
      CrazyBet.find({ userId, roundId }).sort({ createdAt: 1 }).exec(),
      lastStakes(userId, roundId),
      playerState(userId),
      crowdView(userId, round, now),
      picksView(userId, round, now),
    ]);
    ensureOnboarded(player);
    return { round: roundView(round, now), bets: bets.map(betView), picks, lastStakes: last, crowd, ember: player.ember, revision: player.revision, config: configView() };
  },

  /** The road (last results, the best multiplier each bonus offered) and the player's own recent rounds. */
  async history(userId: Types.ObjectId) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    const rounds = await CrazyRound.find({ phase: 'settled' }).sort({ resultAt: -1 }).limit(HISTORY_ROUNDS).select(CRAZY_SECRET_FIELDS).exec();
    const slips = await CrazyBet.find({ userId, status: { $ne: 'cancelled' } }).sort({ createdAt: -1 }).limit(MY_ROUNDS * 6).exec();
    const byRound = new Map<string, { stakes: CrazyStakes; amount: number; payout: number; open: boolean; at: Date }>();
    for (const slip of slips) {
      if (!byRound.has(slip.roundId) && byRound.size >= MY_ROUNDS) continue;
      const entry = byRound.get(slip.roundId) ?? { stakes: { ...ZERO }, amount: 0, payout: 0, open: false, at: slip.createdAt };
      for (const spot of CRAZY_SPOTS) entry.stakes[spot] += Number(slip.stakes[spot] ?? 0);
      entry.amount += slip.amount;
      entry.payout += slip.payout;
      entry.open ||= slip.status !== 'settled';
      byRound.set(slip.roundId, entry);
    }
    const mineRounds = byRound.size ? await CrazyRound.find({ _id: { $in: [...byRound.keys()].map(id => new Types.ObjectId(id)) } }).select(CRAZY_SECRET_FIELDS).exec() : [];
    const roundById = new Map(mineRounds.map(round => [String(round._id), round]));
    const now = new Date();
    return {
      rounds: rounds.map(round => ({ id: String(round._id), outcome: round.script.outcome, top: round.script.top, best: highlight(round.script), resultAt: iso(round.resultAt) })),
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
    const round = await CrazyRound.findById(roundId).select(CRAZY_SECRET_FIELDS).exec();
    if (!round) throw Errors.notFound('Vòng Crazy Ember không tồn tại.');
    return { round: roundView(round, new Date()) };
  },

  /**
   * Held until the round's next mark (the reveal, the end of the pick window, the result), at most 25 s, then answers
   * with the round as it stands. A round already past its result answers at once.
   */
  async watch(userId: Types.ObjectId, roundId: string, signal: AbortSignal): Promise<{ round: CrazyRoundView }> {
    assertEnabled();
    const round = await CrazyRound.findById(roundId).select(CRAZY_SECRET_FIELDS).exec();
    if (!round) throw Errors.notFound('Vòng Crazy Ember không tồn tại.');
    const now = Date.now();
    const next = [round.revealAt, round.pickEndsAt, round.resultAt].filter((mark): mark is Date => Boolean(mark)).map(mark => mark.getTime()).find(mark => mark > now);
    if (next !== undefined) await watches.waitUntil(String(userId), Math.min(next, now + WATCH_MAX_WAIT_MS), signal);
    return { round: roundView(round, new Date()) };
  },

  /** A chest (0..107) in Săn Rương or a flapper (0 Xanh, 1 Vàng, 2 Tím) in Lò Lửa Lớn, while the pick window is open. */
  async pick(userId: Types.ObjectId, roundId: string, kind: 'chest' | 'flap', value: number, now = new Date()) {
    assertEnabled();
    const round = await CrazyRound.findById(roundId).select(CRAZY_SECRET_FIELDS).exec();
    if (!round) throw Errors.notFound('Vòng Crazy Ember không tồn tại.');
    const game = kind === 'chest' ? 'chests' : 'crazy';
    if (round.script.outcome !== game || !round.bonusAt || !round.pickEndsAt || now < round.bonusAt || now >= round.pickEndsAt) {
      throw new AppError(409, 'CRAZY_PICK_CLOSED', 'Đã hết giờ chọn.');
    }
    if (!Number.isSafeInteger(value) || value < 0 || value >= (kind === 'chest' ? CHEST_COUNT : FLAPPERS.length)) throw Errors.unprocessable('Lựa chọn không hợp lệ.');
    const backed = await CrazyBet.exists({ userId, roundId, status: 'open', [`stakes.${game}`]: { $gt: 0 } });
    if (!backed) throw new AppError(403, 'CRAZY_NOT_IN_BONUS', 'Chỉ người cược ô này mới được chọn.');
    await CrazyPick.updateOne({ roundId, userId, kind }, { $set: { value } }, { upsert: true }).exec();
    return { picks: await picksView(userId, round, now) };
  },

  async placeBet(userId: Types.ObjectId, op: CrazyOperation, roundId: string, input: Partial<Record<CrazySpot, number>>, now = new Date()) {
    assertEnabled();
    const stakes = cleanStakes(input);
    const amount = stakeTotal(stakes);
    const fingerprint = createHash('sha256').update(JSON.stringify([op.expectedRevision, roundId, CRAZY_SPOTS.map(spot => stakes[spot])])).digest('hex');
    let bet: CrazyBetDoc | null = await CrazyBet.findOne({ operationId: op.operationId }).exec();
    if (!bet) {
      ensureOnboarded(await playerState(userId));
      const round = await ensureRound(now);
      if (String(round._id) !== roundId || now >= round.lockAt) throw locked();
      const earlier = await CrazyBet.find({ userId, roundId, status: { $in: ['pending', 'open'] } }).select('amount').lean<{ amount: number }[]>().exec();
      if (earlier.length >= MAX_SLIPS_PER_ROUND) throw new AppError(422, 'CRAZY_ROUND_LIMIT', 'Vòng này bạn đã đặt quá nhiều lần.');
      if (earlier.reduce((total, slip) => total + slip.amount, 0) + amount > env.crazy.maxRoundStake) {
        throw new AppError(422, 'CRAZY_ROUND_LIMIT', `Mỗi vòng cược tối đa ${env.crazy.maxRoundStake.toLocaleString('vi-VN')} Ember.`);
      }
      try {
        bet = await CrazyBet.create({ operationId: op.operationId, fingerprint, expectedRevision: op.expectedRevision, userId, roundId, stakes, amount, status: 'pending', payout: 0 });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        bet = await CrazyBet.findOne({ operationId: op.operationId }).exec();
        if (!bet) throw error;
      }
    }
    if (String(bet.userId) !== String(userId)) throw Errors.forbidden();
    if (bet.fingerprint !== fingerprint) throw Errors.conflict('Mã thao tác đã được dùng cho nội dung khác.');
    bet = await finishDecision(bet);
    if (bet.status === 'cancelled') throw locked();
    if (bet.status === 'pending') {
      const round = await CrazyRound.findById(bet.roundId).exec();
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
    const owned = await CrazyBet.findOne({ _id: betId, userId }).select('roundId').lean<{ roundId: string }>().exec();
    if (!owned) throw Errors.notFound('Không tìm thấy lần đặt này.');
    const round = await CrazyRound.findById(owned.roundId).exec();
    if (!round || now >= round.lockAt) throw locked();
    await withdrawSlip(CrazyBet, userId, betId, bet => recordDecision(bet, 'cancelled', bet.amount));
    crowdCache = null;
    return this.state(userId, now);
  },

  /**
   * Moves the player's Ember from one spot to another while betting is open (a chip dragged across the table), or
   * undoes an earlier move exactly (`revert`: its operation id).
   */
  async move(userId: Types.ObjectId, op: { operationId: string }, roundId: string, change: MoveChange, now = new Date()) {
    assertEnabled();
    const round = await CrazyRound.findById(roundId).exec();
    if (!round || now >= round.lockAt) throw locked();
    if ('revert' in change) await revertMove(CrazyBet, CRAZY_SPOTS, { userId, roundId, op: op.operationId, revertOp: change.revert });
    else await moveStake(CrazyBet, CRAZY_SPOTS, { userId, roundId, op: op.operationId, ...change, minBet: env.crazy.minBet });
    return this.state(userId, now);
  },

  async tick(now = new Date()): Promise<number> {
    if (!env.crazy.enabled) return 0;
    await ensureRound(now);
    let touched = 0;
    const pending = await CrazyBet.find({ status: 'pending' }).exec();
    for (const bet of pending) {
      const owner = await playerState(bet.userId);
      const round = await CrazyRound.findById(bet.roundId).exec();
      if (!round || now >= round.lockAt || !owner?.onboardedAt || (now.getTime() - bet.createdAt.getTime() >= PENDING_DEBIT_TIMEOUT_MS && !hasTicket(owner, bet))) await cancelPending(bet);
      else if (hasTicket(owner, bet)) await markOpen(bet);
      touched += 1;
    }
    const openRounds = await CrazyBet.distinct('roundId', { status: 'open' }).exec();
    for (const roundId of openRounds) {
      const round = Types.ObjectId.isValid(roundId) ? await CrazyRound.findById(roundId).select(CRAZY_SECRET_FIELDS).exec() : null;
      if (round && now >= round.resultAt) { await settleRound(round, now); touched += 1; }
    }
    return touched;
  },

  /** Ops: per day, rounds and which segment came up, slips, players, Ember staked and paid back. */
  async dailyStats(days = 14) {
    const since = new Date(Date.now() - Math.min(90, Math.max(1, days)) * 86_400_000);
    const day = (field: string) => ({ $dateToString: { format: '%Y-%m-%d', date: field, timezone: 'Asia/Ho_Chi_Minh' } });
    const [slips, rounds] = await Promise.all([
      CrazyBet.aggregate<{ _id: string; slips: number; staked: number; paid: number; maxPaid: number; players: Types.ObjectId[] }>([
        { $match: { status: 'settled', createdAt: { $gte: since } } },
        { $group: { _id: day('$createdAt'), slips: { $sum: 1 }, staked: { $sum: '$amount' }, paid: { $sum: '$payout' }, maxPaid: { $max: '$payout' }, players: { $addToSet: '$userId' } } },
      ]).option({ maxTimeMS: 5000 }).exec(),
      CrazyRound.aggregate<{ _id: { day: string; outcome: string }; rounds: number }>([
        { $match: { phase: 'settled', resultAt: { $gte: since } } },
        { $group: { _id: { day: day('$resultAt'), outcome: '$outcome' }, rounds: { $sum: 1 } } },
      ]).option({ maxTimeMS: 5000 }).exec(),
    ]);
    const dates = [...new Set([...slips.map(row => row._id), ...rounds.map(row => row._id.day)])].sort().reverse();
    return {
      enabled: env.crazy.enabled,
      rows: dates.map(date => {
        const slip = slips.find(row => row._id === date);
        const outcomes = Object.fromEntries(rounds.filter(row => row._id.day === date).map(row => [row._id.outcome, row.rounds]));
        return {
          day: date, rounds: Object.values(outcomes).reduce((sum, count) => sum + count, 0), outcomes,
          slips: slip?.slips ?? 0, players: slip?.players.length ?? 0, staked: slip?.staked ?? 0, paid: slip?.paid ?? 0, maxPaid: slip?.maxPaid ?? 0,
        };
      }),
    };
  },
};
