import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { CardGamePlayer, type CardPlayer, type DerbyTicket } from '../models/CardGamePlayer.js';
import { FunkyBet, type FunkyBetDecisionStatus, type FunkyBetDoc } from '../models/FunkyBet.js';
import { FunkyPick } from '../models/FunkyPick.js';
import { FUNKY_SECRET_FIELDS, FunkyRound, type FunkyRoundDoc } from '../models/FunkyRound.js';
import { FunkySteer, type FunkySteerDoc } from '../models/FunkySteer.js';
import { cardGameRepository } from '../repositories/cardGame.repository.js';
import { friendshipRepository, pairKeyOf } from '../repositories/friendship.repository.js';
import { AppError, Errors } from '../utils/errors.js';
import { HeldRequests } from '../utils/heldRequests.js';
import { moveStake, revertMove, withdrawSlip, type MoveChange } from './shared/slipEdits.js';
import { commitServerSeed, newServerSeed } from './aviator/logic.js';
import {
  ARROWS, BLACKS_TO_END, COLORS, DISCO_FLOOR, DOUBLE_SQUARES, FUNKY_ALGORITHM, FUNKY_SPOTS, FUNKY_STEERED_ALGORITHM, LETTERS, LETTER_PAYS, LIGHT_MULTIPLIERS,
  MAX_BALLS, MAX_STEPS, RUNGS, TIMING, VIP_FLOOR, WHEEL, buildScript, defaultPick, isBonus, landedLight, parseForce, payoutFor, stakeTotal, steeredScript, timeline,
  winMultiple,
  type BarScript, type DiscoScript, type FunkyPicks, type FunkyScript, type FunkySpot, type FunkyStakes, type LadderScript, type Light, type PickKind,
} from './funky/logic.js';
import { profileOf, profileService, type PublicProfile } from './profile.service.js';

/**
 * Funky Ember (plan/EMBER_FUNKY.md): shared rounds on the Crazy Ember pattern. Each part of a round's script shows only
 * from its mark: the stage lights at `revealAt` (betting is closed by then); the wheel's stop when it starts to spin
 * (`spinAt`); a dance floor and its steps when the dance starts (`bonusAt`); the glasses and the ladder balls when the
 * pick window closes; the seed with the result. A mark whose time would give a script away (how long a dance or a
 * ladder runs) shows with that script. No bet limit beyond the player's balance, and no payout cap.
 */
export interface FunkyOperation { operationId: string; expectedRevision: number }

export type FunkyViewPhase = 'betting' | 'locked' | 'lights' | 'spinning' | 'bonus' | 'result';

export interface FunkyRoundView {
  id: string;
  phase: FunkyViewPhase;
  serverNow: string;
  openAt: string;
  lockAt: string;
  revealAt: string;
  spinAt: string;
  /** Null until `spinAt`. */
  stopAt: string | null;
  bonusAt: string | null;
  pickEndsAt: string | null;
  /** Null until it gives nothing away: for a dance until it starts, for a ladder until the picks close. */
  resultAt: string | null;
  endsAt: string | null;
  /** Null until `revealAt`. */
  lights: Light[] | null;
  /** Null until `spinAt`. */
  spin: { segment: number; offset: number; outcome: FunkySpot } | null;
  bonus: {
    /** Glass values once the picks close. */
    bar?: BarScript | null;
    /** The balls once the picks close. */
    ladder?: LadderScript | null;
    /** The floor and the steps once the dance starts. */
    disco?: DiscoScript | null;
  } | null;
  fairness: { algorithm: string; seedCommit: string; serverSeed: string | null };
}

interface BetView { id: string; roundId: string; stakes: FunkyStakes; amount: number; status: FunkyBetDoc['status']; payout: number; createdAt: string; settledAt: string | null }
interface WinnerView { me: boolean; player: PublicProfile | null; net: number }

const disabled = () => new AppError(503, 'FUNKY_DISABLED', 'Funky Ember đang tạm dừng.');
const locked = () => new AppError(409, 'FUNKY_BET_LOCKED', 'Vòng này đã khóa cược.');
const PENDING_DEBIT_TIMEOUT_MS = 60_000;
const MAX_SLIPS_PER_ROUND = 200;
/** Not a betting limit: keeps every stake and payout (a lit VIP dance can pay several million to 1) a safe integer. */
const MAX_SLIP_AMOUNT = 1_000_000_000;
const WATCH_MAX_WAIT_MS = 25_000;
const HISTORY_ROUNDS = 60;
const MY_ROUNDS = 30;
const MAX_WINNERS = 8;
const CROWD_CACHE_MS = 400;
const watches = new HeldRequests(4, 2_000, () => new AppError(429, 'FUNKY_WATCH_LIMIT', 'Bạn đang mở quá nhiều màn hình Funky Ember.'));
let crowdCache: { key: string; at: number; players: number; winners: { userId: Types.ObjectId; net: number }[] } | null = null;
let forcedIndex = 0;

const iso = (date: Date) => date.toISOString();

function assertEnabled(): void {
  if (!env.funky.enabled) throw disabled();
}

function playerState(userId: Types.ObjectId): Promise<CardPlayer | null> {
  return CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
}

function ensureOnboarded(player: CardPlayer | null): asserts player is CardPlayer {
  if (!player?.onboardedAt) throw new AppError(409, 'CARD_NOT_ONBOARDED', 'Hãy mở Ember Duel trước khi chơi Funky Ember.');
}

/** Only the 17 known spots with a stake, in the board's order. */
function stakesOf(raw: Record<string, unknown> | undefined | null): FunkyStakes {
  const stakes: FunkyStakes = {};
  for (const spot of FUNKY_SPOTS) {
    const value = Number(raw?.[spot] ?? 0);
    if (value) stakes[spot] = value;
  }
  return stakes;
}

function addInto(sum: FunkyStakes, add: FunkyStakes): FunkyStakes {
  for (const spot of FUNKY_SPOTS) if (add[spot]) sum[spot] = (sum[spot] ?? 0) + add[spot]!;
  return sum;
}

function phaseAt(round: FunkyRoundDoc, now: Date): FunkyViewPhase {
  if (now < round.lockAt) return 'betting';
  if (now < round.revealAt) return 'locked';
  if (now >= round.resultAt) return 'result';
  if (now < round.spinAt) return 'lights';
  return round.bonusAt && now >= round.stopAt ? 'bonus' : 'spinning';
}

/** When the round's result time may show: it would tell how long a dance or a ladder runs. */
function resultShowsAt(round: FunkyRoundDoc): Date {
  const script = round.script;
  if (script.ladder) return round.pickEndsAt!;
  if (script.disco) return round.bonusAt!;
  return round.spinAt;
}

function roundView(round: FunkyRoundDoc, now: Date): FunkyRoundView {
  const script = round.script;
  const spun = now >= round.spinAt;
  const picksClosed = Boolean(round.pickEndsAt && now >= round.pickEndsAt);
  const danced = Boolean(round.bonusAt && now >= round.bonusAt);
  let bonus: FunkyRoundView['bonus'] = null;
  if (spun && script.bar) bonus = { bar: picksClosed ? script.bar : null };
  if (spun && script.ladder) bonus = { ladder: picksClosed ? script.ladder : null };
  if (spun && script.disco) bonus = { disco: danced ? script.disco : null };
  const timed = now >= resultShowsAt(round);
  const done = now >= round.resultAt;
  return {
    id: String(round._id), phase: phaseAt(round, now), serverNow: iso(now), openAt: iso(round.openAt), lockAt: iso(round.lockAt),
    revealAt: iso(round.revealAt), spinAt: iso(round.spinAt),
    stopAt: spun ? iso(round.stopAt) : null,
    bonusAt: spun && round.bonusAt ? iso(round.bonusAt) : null,
    pickEndsAt: spun && round.pickEndsAt ? iso(round.pickEndsAt) : null,
    resultAt: timed ? iso(round.resultAt) : null,
    endsAt: timed ? iso(round.endsAt) : null,
    lights: now >= round.revealAt ? script.lights : null,
    spin: spun ? { segment: script.segment, offset: script.offset, outcome: script.outcome } : null,
    bonus,
    fairness: { algorithm: round.algorithm, seedCommit: round.seedCommit, serverSeed: done ? round.serverSeed : null },
  };
}

function betView(bet: FunkyBetDoc): BetView {
  return {
    id: String(bet._id), roundId: bet.roundId, stakes: stakesOf(bet.stakes), amount: bet.amount, status: bet.status, payout: bet.payout,
    createdAt: iso(bet.createdAt), settledAt: bet.settledAt ? iso(bet.settledAt) : null,
  };
}

function configView() {
  const { minBet, bettingMs, pickMs, chips } = env.funky;
  return {
    chips: chips.filter(chip => chip >= minBet), minBet, bettingMs, pickMs, timing: TIMING,
    layout: {
      wheel: WHEEL, letters: LETTERS, letterPays: LETTER_PAYS, lightMultipliers: LIGHT_MULTIPLIERS, colors: COLORS, rungs: RUNGS,
      blacksToEnd: BLACKS_TO_END, maxBalls: MAX_BALLS, arrows: ARROWS, maxSteps: MAX_STEPS, doubleSquares: DOUBLE_SQUARES,
      discoFloor: DISCO_FLOOR, vipFloor: VIP_FLOOR,
    },
  };
}

// ---- Ember movements (the Derby Lửa / Crazy Ember two-step decide and finish) ----------------------------------

async function finishDecision(bet: FunkyBetDoc): Promise<FunkyBetDoc> {
  const decision = bet.decision;
  if (!decision || (bet.status !== 'pending' && bet.status !== 'open')) return bet;
  const balanceUpdate = await CardGamePlayer.updateOne({ _id: bet.userId, 'funkyTickets.betId': String(bet._id) }, {
    $pull: { funkyTickets: { betId: String(bet._id) } },
    $inc: { ember: decision.credit, revision: 1 },
  }).exec();
  const final = await FunkyBet.findOneAndUpdate({ _id: bet._id, status: bet.status }, {
    $set: { status: decision.status, payout: decision.credit, settledAt: decision.at },
  }, { new: true }).exec();
  if (final && decision.credit > 0 && balanceUpdate.modifiedCount === 1) {
    await cardGameRepository.log(bet.userId, 'ember', `funky:${decision.status}:${bet._id}`, {
      source: 'funky', action: decision.status === 'settled' ? 'payout' : 'refund', betId: String(bet._id), roundId: bet.roundId, amount: decision.credit,
    });
  }
  return final ?? await FunkyBet.findById(bet._id).orFail().exec();
}

async function recordDecision(bet: FunkyBetDoc, status: FunkyBetDecisionStatus, credit: number): Promise<FunkyBetDoc> {
  const decided = await FunkyBet.findOneAndUpdate({ _id: bet._id, status: bet.status, decision: null }, {
    $set: { decision: { status, credit, at: new Date() } },
  }, { new: true }).exec();
  return finishDecision(decided ?? await FunkyBet.findById(bet._id).orFail().exec());
}

function hasTicket(player: CardPlayer | null, bet: FunkyBetDoc): boolean {
  return player?.funkyTickets?.some(ticket => ticket.betId === String(bet._id)) ?? false;
}

async function cancelPending(bet: FunkyBetDoc): Promise<FunkyBetDoc> {
  // Fence a debit still in flight: once the revision moves, it can no longer land.
  await CardGamePlayer.updateOne({ _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount } }, { $inc: { revision: 1 } }).exec();
  const player = await playerState(bet.userId);
  return recordDecision(bet, 'cancelled', hasTicket(player, bet) ? bet.amount : 0);
}

async function debitForBet(bet: FunkyBetDoc): Promise<void> {
  const ticket: DerbyTicket = { betId: String(bet._id), operationId: bet.operationId, fingerprint: bet.fingerprint, roundId: bet.roundId, amount: bet.amount, acceptedAt: new Date() };
  const updated = await CardGamePlayer.updateOne({
    _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount }, 'funkyTickets.betId': { $ne: ticket.betId },
  }, { $inc: { ember: -bet.amount, revision: 1 }, $push: { funkyTickets: ticket } }).exec();
  if (updated.modifiedCount === 1) return;
  const player = await playerState(bet.userId);
  if (hasTicket(player, bet)) return;
  ensureOnboarded(player);
  if (player.revision !== bet.expectedRevision) throw Errors.conflict('Dữ liệu Ember đã thay đổi. Hãy tải lại trước khi cược.');
  if (player.ember < bet.amount) throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', `Cần ${bet.amount.toLocaleString('vi-VN')} Ember, bạn còn ${player.ember.toLocaleString('vi-VN')}.`);
  throw Errors.conflict();
}

async function markOpen(bet: FunkyBetDoc): Promise<FunkyBetDoc> {
  const opened = await FunkyBet.findOneAndUpdate({ _id: bet._id, status: 'pending', decision: null }, { $set: { status: 'open' } }, { new: true }).exec();
  if (opened) {
    crowdCache = null;
    await cardGameRepository.log(bet.userId, 'ember', `funky:debit:${bet.operationId}`, {
      source: 'funky', action: 'debit', betId: String(bet._id), roundId: bet.roundId, amount: bet.amount, stakes: bet.stakes,
    });
    return opened;
  }
  return finishDecision(await FunkyBet.findById(bet._id).orFail().exec());
}

// ---- rounds ----------------------------------------------------------------------------------------------------

/** A script and the marks that follow from it, as a round stores them. */
function scriptFields(script: FunkyScript, lockAt: number) {
  const marks = timeline(script, lockAt, env.funky.pickMs);
  const date = (ms: number | null) => (ms === null ? null : new Date(ms));
  return {
    script, outcome: script.outcome, revealAt: date(marks.revealAt), spinAt: date(marks.spinAt), stopAt: date(marks.stopAt), bonusAt: date(marks.bonusAt),
    pickEndsAt: date(marks.pickEndsAt), resultAt: date(marks.resultAt), endsAt: date(marks.endsAt),
  };
}

async function createRound(now: Date): Promise<FunkyRoundDoc> {
  const serverSeed = newServerSeed();
  const id = new Types.ObjectId();
  // Test runs: the next forced round is used up only by a round that really opens (two requests may race to open it).
  // An item that is not a force ("*") leaves its round plain.
  const plan = env.funky.force.map(item => parseForce(item) ?? undefined);
  const forced = plan.length ? plan[forcedIndex % plan.length] : undefined;
  const script = buildScript(serverSeed, String(id), forced);
  const lockAt = now.getTime() + env.funky.bettingMs;
  try {
    const created = await FunkyRound.create({
      _id: id, phase: 'betting', activeKey: 'active', openAt: now, lockAt: new Date(lockAt), ...scriptFields(script, lockAt),
      settledAt: null, seedCommit: commitServerSeed(serverSeed), serverSeed, algorithm: FUNKY_ALGORITHM,
    }) as unknown as FunkyRoundDoc;
    if (plan.length) forcedIndex += 1;
    return created;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const active = await FunkyRound.findOne({ activeKey: 'active' }).sort({ createdAt: 1, _id: 1 }).select(FUNKY_SECRET_FIELDS).exec();
    if (active) return active;
    throw error;
  }
}

/**
 * Holds a round against the players an operator steers the game away from (models/FunkySteer.ts): the first read once
 * the bets are in, before anything of the round has shown, replaces a script that would pay them. It happens once per
 * round, and every read of a script goes through here, so everyone sees the same one.
 */
async function steerRound(round: FunkyRoundDoc, now: Date): Promise<FunkyRoundDoc> {
  if (round.phase === 'settled' || round.steeredAt || now < round.revealAt) return round;
  const steers = (await FunkySteer.find({ stoppedAt: null, createdAt: { $lte: round.openAt } }).lean<FunkySteerDoc[]>().exec())
    .filter(steer => steer.played.length < steer.rounds);
  if (!steers.length) return round;
  const roundId = String(round._id);
  const steered = new Set(steers.map(steer => String(steer._id)));
  const slips = await FunkyBet.find({ roundId, status: { $in: ['pending', 'open'] } }).select('userId stakes')
    .lean<{ userId: Types.ObjectId; stakes: FunkyStakes }[]>().exec();
  const targets = slips.filter(slip => steered.has(String(slip.userId)));
  const others = slips.filter(slip => !steered.has(String(slip.userId)));
  const sum = (list: typeof slips) => list.reduce<FunkyStakes>((all, slip) => addInto(all, stakesOf(slip.stakes)), {});
  const script = steeredScript(round.serverSeed, roundId, round.script, sum(targets), sum(others));
  const changed = script === round.script ? {} : { ...scriptFields(script, round.lockAt.getTime()), algorithm: FUNKY_STEERED_ALGORITHM };
  const held = await FunkyRound.findOneAndUpdate({ _id: round._id, phase: 'betting', steeredAt: null }, { $set: { steeredAt: now, ...changed } }, { new: true })
    .select(FUNKY_SECRET_FIELDS).exec();
  if (!held) return FunkyRound.findById(round._id).select(FUNKY_SECRET_FIELDS).orFail().exec();
  await FunkySteer.updateMany({ _id: { $in: targets.map(slip => slip.userId) }, createdAt: { $lte: round.openAt } }, { $push: { played: roundId } }).exec();
  return held;
}

async function loadRound(roundId: string, now: Date): Promise<FunkyRoundDoc | null> {
  const round = await FunkyRound.findById(roundId).select(FUNKY_SECRET_FIELDS).exec();
  return round && steerRound(round, now);
}

async function activeRound(now: Date): Promise<FunkyRoundDoc | null> {
  const round = await FunkyRound.findOne({ activeKey: 'active' }).sort({ createdAt: 1, _id: 1 }).select(FUNKY_SECRET_FIELDS).exec();
  return round && steerRound(round, now);
}

/** Each player's glass and ladder: their own pick, or the one the seed gave them. */
async function picksFor(round: FunkyRoundDoc): Promise<(userId: Types.ObjectId) => FunkyPicks> {
  const rows = await FunkyPick.find({ roundId: String(round._id) }).lean<{ userId: Types.ObjectId; kind: PickKind; value: number }[]>().exec();
  const chosen = new Map(rows.map(row => [`${row.userId}:${row.kind}`, row.value]));
  return userId => ({
    glass: chosen.get(`${userId}:glass`) ?? defaultPick(round.serverSeed, String(round._id), 'glass', String(userId)),
    ladder: chosen.get(`${userId}:ladder`) ?? defaultPick(round.serverSeed, String(round._id), 'ladder', String(userId)),
  });
}

async function settleBets(round: FunkyRoundDoc): Promise<void> {
  const roundId = String(round._id);
  const open = await FunkyBet.find({ roundId, status: 'open' }).exec();
  if (open.length) {
    const picks = await picksFor(round);
    for (const bet of open) await recordDecision(bet, 'settled', payoutFor(stakesOf(bet.stakes), round.script, picks(bet.userId)));
  }
  const pending = await FunkyBet.find({ roundId, status: 'pending' }).exec();
  for (const bet of pending) await cancelPending(bet);
}

async function settleRound(round: FunkyRoundDoc, now: Date): Promise<FunkyRoundDoc> {
  let current = round;
  if (current.phase !== 'settled') {
    current = await FunkyRound.findOneAndUpdate({ _id: round._id, phase: 'betting' }, { $set: { phase: 'settled', settledAt: now } }, { new: true })
      .select(FUNKY_SECRET_FIELDS).exec()
      ?? await FunkyRound.findById(round._id).select(FUNKY_SECRET_FIELDS).orFail().exec();
  }
  await settleBets(current);
  return current;
}

async function ensureRound(now: Date): Promise<FunkyRoundDoc> {
  const active = await activeRound(now);
  if (active) {
    const current = now >= active.resultAt ? await settleRound(active, now) : active;
    if (now < current.endsAt) return current;
    await FunkyRound.updateOne({ _id: current._id, activeKey: 'active' }, { $unset: { activeKey: 1 } }).exec();
  }
  return createRound(now);
}

async function recoverUserBets(userId: Types.ObjectId, now: Date): Promise<void> {
  const bets = await FunkyBet.find({ userId, status: { $in: ['pending', 'open'] } }).exec();
  for (const bet of bets) {
    const round = await loadRound(bet.roundId, now);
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
async function lastStakes(userId: Types.ObjectId, currentRoundId: string): Promise<FunkyStakes | null> {
  const latest = await FunkyBet.findOne({ userId, roundId: { $ne: currentRoundId }, status: { $in: ['open', 'settled'] } }).sort({ createdAt: -1 }).select('roundId').lean<{ roundId: string }>().exec();
  if (!latest) return null;
  const slips = await FunkyBet.find({ userId, roundId: latest.roundId, status: { $in: ['open', 'settled'] } }).select('stakes').lean<{ stakes: FunkyStakes }[]>().exec();
  const total: FunkyStakes = {};
  for (const slip of slips) addInto(total, stakesOf(slip.stakes));
  return stakeTotal(total) > 0 ? total : null;
}

async function roundCrowd(round: FunkyRoundDoc, now: Date) {
  const roundId = String(round._id);
  const done = now >= round.resultAt;
  const key = `${roundId}:${done ? 'r' : 'b'}`;
  if (crowdCache?.key === key && Date.now() - crowdCache.at < CROWD_CACHE_MS) return crowdCache;
  const [players, rows] = await Promise.all([
    FunkyBet.distinct('userId', { roundId, status: { $ne: 'cancelled' } }).exec(),
    done
      ? FunkyBet.aggregate<{ _id: Types.ObjectId; staked: number; paid: number }>([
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
async function crowdView(viewer: Types.ObjectId, round: FunkyRoundDoc, now: Date): Promise<{ players: number; winners: WinnerView[] }> {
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

/** The player's glass and ladder; once the window has closed, the seed's default stands in for a missing one. */
async function picksView(userId: Types.ObjectId, round: FunkyRoundDoc, now: Date): Promise<{ glass: number | null; ladder: number | null }> {
  const rows = await FunkyPick.find({ roundId: String(round._id), userId }).lean<{ kind: PickKind; value: number }[]>().exec();
  let glass = rows.find(row => row.kind === 'glass')?.value ?? null;
  let ladder = rows.find(row => row.kind === 'ladder')?.value ?? null;
  if (round.pickEndsAt && now >= round.pickEndsAt) {
    glass ??= defaultPick(round.serverSeed, String(round._id), 'glass', String(userId));
    ladder ??= defaultPick(round.serverSeed, String(round._id), 'ladder', String(userId));
  }
  return { glass, ladder };
}

/** The best a player could get from the round, for the road (the glass and ladder games pay per pick). */
function highlight(script: FunkyScript): number {
  const light = landedLight(script);
  if (script.bar) return Math.max(...script.bar.values) * light;
  if (script.ladder) return Math.max(...script.ladder.results) * light;
  if (script.disco) return script.disco.total * light;
  return winMultiple(script, script.outcome, { glass: 0, ladder: 0 });
}

function cleanStakes(input: Record<string, unknown>): FunkyStakes {
  const { minBet } = env.funky;
  for (const [key, value] of Object.entries(input ?? {})) {
    if (!FUNKY_SPOTS.includes(key as FunkySpot)) throw Errors.unprocessable('Ô cược không hợp lệ.');
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || (value > 0 && value < minBet)) throw Errors.unprocessable(`Mỗi ô cược từ ${minBet} Ember.`);
  }
  const stakes = stakesOf(input);
  const total = stakeTotal(stakes);
  if (total < minBet) throw Errors.unprocessable(`Mỗi ô cược từ ${minBet} Ember.`);
  if (total > MAX_SLIP_AMOUNT) throw Errors.unprocessable('Số Ember quá lớn.');
  return stakes;
}

export const funkyService = {
  async state(userId: Types.ObjectId, now = new Date()) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    const round = await ensureRound(now);
    await recoverUserBets(userId, now);
    const roundId = String(round._id);
    const [bets, last, player, crowd, picks] = await Promise.all([
      FunkyBet.find({ userId, roundId }).sort({ createdAt: 1 }).exec(),
      lastStakes(userId, roundId),
      playerState(userId),
      crowdView(userId, round, now),
      picksView(userId, round, now),
    ]);
    ensureOnboarded(player);
    return { round: roundView(round, now), bets: bets.map(betView), picks, lastStakes: last, crowd, ember: player.ember, revision: player.revision, config: configView() };
  },

  /** The road (last results, the light on the stop, the best a bonus offered) and the player's own recent rounds. */
  async history(userId: Types.ObjectId, now = new Date()) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    // The round now playing may still have to be steered; every other one is settled.
    await activeRound(now);
    const rounds = await FunkyRound.find({ resultAt: { $lte: now } }).sort({ resultAt: -1 }).limit(HISTORY_ROUNDS).select(FUNKY_SECRET_FIELDS).exec();
    const slips = await FunkyBet.find({ userId, status: { $ne: 'cancelled' } }).sort({ createdAt: -1 }).limit(MY_ROUNDS * 8).exec();
    const byRound = new Map<string, { stakes: FunkyStakes; amount: number; payout: number; open: boolean; at: Date }>();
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
    const mineRounds = byRound.size ? await FunkyRound.find({ _id: { $in: [...byRound.keys()].map(id => new Types.ObjectId(id)) } }).select(FUNKY_SECRET_FIELDS).exec() : [];
    const roundById = new Map(mineRounds.map(round => [String(round._id), round]));
    return {
      rounds: rounds.map(round => ({
        id: String(round._id), outcome: round.script.outcome, light: landedLight(round.script), best: highlight(round.script), resultAt: iso(round.resultAt),
      })),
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
    const now = new Date();
    const round = await loadRound(roundId, now);
    if (!round) throw Errors.notFound('Vòng Funky Ember không tồn tại.');
    return { round: roundView(round, now) };
  },

  /** Held until the round's next mark (lights, spin, dance, picks closing, result), at most 25 s, then answers with it. */
  async watch(userId: Types.ObjectId, roundId: string, signal: AbortSignal): Promise<{ round: FunkyRoundView }> {
    assertEnabled();
    const asked = new Date();
    const round = await loadRound(roundId, asked);
    if (!round) throw Errors.notFound('Vòng Funky Ember không tồn tại.');
    const now = asked.getTime();
    const next = [round.revealAt, round.spinAt, round.bonusAt, round.pickEndsAt, round.resultAt]
      .filter((mark): mark is Date => Boolean(mark)).map(mark => mark.getTime()).find(mark => mark > now);
    if (next !== undefined) await watches.waitUntil(String(userId), Math.min(next, now + WATCH_MAX_WAIT_MS), signal);
    // Read again for the time it answers: the bets may have closed since, and the round been steered.
    const woken = new Date();
    return { round: roundView(await loadRound(roundId, woken) ?? round, woken) };
  },

  /** A glass (0 Xanh, 1 Vàng, 2 Tím) in Quầy Lửa or a ladder in Leo Thang, while the pick window is open. */
  async pick(userId: Types.ObjectId, roundId: string, kind: PickKind, value: number, now = new Date()) {
    assertEnabled();
    const round = await loadRound(roundId, now);
    if (!round) throw Errors.notFound('Vòng Funky Ember không tồn tại.');
    const game: FunkySpot = kind === 'glass' ? 'bar' : 'ladder';
    if (round.script.outcome !== game || !round.bonusAt || !round.pickEndsAt || now < round.bonusAt || now >= round.pickEndsAt) {
      throw new AppError(409, 'FUNKY_PICK_CLOSED', 'Đã hết giờ chọn.');
    }
    if (!Number.isSafeInteger(value) || value < 0 || value >= COLORS.length) throw Errors.unprocessable('Lựa chọn không hợp lệ.');
    const backed = await FunkyBet.exists({ userId, roundId, status: 'open', [`stakes.${game}`]: { $gt: 0 } });
    if (!backed) throw new AppError(403, 'FUNKY_NOT_IN_BONUS', 'Chỉ người cược ô này mới được chọn.');
    await FunkyPick.updateOne({ roundId, userId, kind }, { $set: { value } }, { upsert: true }).exec();
    return { picks: await picksView(userId, round, now) };
  },

  async placeBet(userId: Types.ObjectId, op: FunkyOperation, roundId: string, input: Record<string, unknown>, now = new Date()) {
    assertEnabled();
    const stakes = cleanStakes(input);
    const amount = stakeTotal(stakes);
    const fingerprint = createHash('sha256').update(JSON.stringify([op.expectedRevision, roundId, FUNKY_SPOTS.map(spot => stakes[spot] ?? 0)])).digest('hex');
    let bet: FunkyBetDoc | null = await FunkyBet.findOne({ operationId: op.operationId }).exec();
    if (!bet) {
      ensureOnboarded(await playerState(userId));
      const round = await ensureRound(now);
      if (String(round._id) !== roundId || now >= round.lockAt) throw locked();
      const earlier = await FunkyBet.countDocuments({ userId, roundId, status: { $in: ['pending', 'open'] } }).exec();
      if (earlier >= MAX_SLIPS_PER_ROUND) throw new AppError(422, 'FUNKY_ROUND_LIMIT', 'Vòng này bạn đã đặt quá nhiều lần.');
      try {
        bet = await FunkyBet.create({ operationId: op.operationId, fingerprint, expectedRevision: op.expectedRevision, userId, roundId, stakes, amount, status: 'pending', payout: 0 });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        bet = await FunkyBet.findOne({ operationId: op.operationId }).exec();
        if (!bet) throw error;
      }
    }
    if (String(bet.userId) !== String(userId)) throw Errors.forbidden();
    if (bet.fingerprint !== fingerprint) throw Errors.conflict('Mã thao tác đã được dùng cho nội dung khác.');
    bet = await finishDecision(bet);
    if (bet.status === 'cancelled') throw locked();
    if (bet.status === 'pending') {
      const round = await FunkyRound.findById(bet.roundId).exec();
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
    const owned = await FunkyBet.findOne({ _id: betId, userId }).select('roundId').lean<{ roundId: string }>().exec();
    if (!owned) throw Errors.notFound('Không tìm thấy lần đặt này.');
    const round = await FunkyRound.findById(owned.roundId).exec();
    if (!round || now >= round.lockAt) throw locked();
    await withdrawSlip(FunkyBet, userId, betId, bet => recordDecision(bet, 'cancelled', bet.amount));
    crowdCache = null;
    return this.state(userId, now);
  },

  /** Moves Ember from one spot to another while betting is open, or undoes an earlier move exactly. */
  async move(userId: Types.ObjectId, op: { operationId: string }, roundId: string, change: MoveChange, now = new Date()) {
    assertEnabled();
    const round = await FunkyRound.findById(roundId).exec();
    if (!round || now >= round.lockAt) throw locked();
    if ('revert' in change) await revertMove(FunkyBet, FUNKY_SPOTS, { userId, roundId, op: op.operationId, revertOp: change.revert });
    else await moveStake(FunkyBet, FUNKY_SPOTS, { userId, roundId, op: op.operationId, ...change, minBet: env.funky.minBet });
    return this.state(userId, now);
  },

  async tick(now = new Date()): Promise<number> {
    if (!env.funky.enabled) return 0;
    await ensureRound(now);
    let touched = 0;
    const pending = await FunkyBet.find({ status: 'pending' }).exec();
    for (const bet of pending) {
      const owner = await playerState(bet.userId);
      const round = await FunkyRound.findById(bet.roundId).exec();
      if (!round || now >= round.lockAt || !owner?.onboardedAt || (now.getTime() - bet.createdAt.getTime() >= PENDING_DEBIT_TIMEOUT_MS && !hasTicket(owner, bet))) await cancelPending(bet);
      else if (hasTicket(owner, bet)) await markOpen(bet);
      touched += 1;
    }
    const openRounds = await FunkyBet.distinct('roundId', { status: 'open' }).exec();
    for (const roundId of openRounds) {
      const round = Types.ObjectId.isValid(roundId) ? await loadRound(roundId, now) : null;
      if (round && now >= round.resultAt) { await settleRound(round, now); touched += 1; }
    }
    return touched;
  },

  /** Ops: per day, rounds and which kind of segment came up, slips, players, Ember staked and paid back. */
  async dailyStats(days = 14) {
    const since = new Date(Date.now() - Math.min(90, Math.max(1, days)) * 86_400_000);
    const day = (field: string) => ({ $dateToString: { format: '%Y-%m-%d', date: field, timezone: 'Asia/Ho_Chi_Minh' } });
    const [slips, rounds] = await Promise.all([
      FunkyBet.aggregate<{ _id: string; slips: number; staked: number; paid: number; maxPaid: number; players: Types.ObjectId[] }>([
        { $match: { status: 'settled', createdAt: { $gte: since } } },
        { $group: { _id: day('$createdAt'), slips: { $sum: 1 }, staked: { $sum: '$amount' }, paid: { $sum: '$payout' }, maxPaid: { $max: '$payout' }, players: { $addToSet: '$userId' } } },
      ]).option({ maxTimeMS: 5000 }).exec(),
      FunkyRound.aggregate<{ _id: { day: string; outcome: string }; rounds: number }>([
        { $match: { phase: 'settled', resultAt: { $gte: since } } },
        { $group: { _id: { day: day('$resultAt'), outcome: '$outcome' }, rounds: { $sum: 1 } } },
      ]).option({ maxTimeMS: 5000 }).exec(),
    ]);
    const dates = [...new Set([...slips.map(row => row._id), ...rounds.map(row => row._id.day)])].sort().reverse();
    const kindOf = (outcome: string) => (outcome === '1' || isBonus(outcome as FunkySpot) ? outcome : 'letter');
    return {
      enabled: env.funky.enabled,
      rows: dates.map(date => {
        const slip = slips.find(row => row._id === date);
        const outcomes: Record<string, number> = {};
        for (const row of rounds.filter(item => item._id.day === date)) outcomes[kindOf(row._id.outcome)] = (outcomes[kindOf(row._id.outcome)] ?? 0) + row.rounds;
        return {
          day: date, rounds: Object.values(outcomes).reduce((sum, count) => sum + count, 0), outcomes,
          slips: slip?.slips ?? 0, players: slip?.players.length ?? 0, staked: slip?.staked ?? 0, paid: slip?.paid ?? 0, maxPaid: slip?.maxPaid ?? 0,
        };
      }),
    };
  },
};
