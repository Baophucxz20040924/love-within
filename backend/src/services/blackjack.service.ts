import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { BlackjackBet, type BlackjackBetDecisionStatus, type BlackjackBetDoc, type BlackjackBetKind } from '../models/BlackjackBet.js';
import { BLACKJACK_SECRET_FIELDS, BlackjackRound, type BlackjackRoundDoc, type SeatPot } from '../models/BlackjackRound.js';
import { BlackjackTable, type BlackjackTableDoc } from '../models/BlackjackTable.js';
import { CardGamePlayer, type CardPlayer, type DerbyTicket } from '../models/CardGamePlayer.js';
import { cardGameRepository } from '../repositories/cardGame.repository.js';
import { friendshipRepository, pairKeyOf } from '../repositories/friendship.repository.js';
import { AppError, Errors } from '../utils/errors.js';
import { HeldRequests } from '../utils/heldRequests.js';
import { commitServerSeed, newServerSeed } from './aviator/logic.js';
import {
  BLACKJACK_ALGORITHM, PAIR_PAYS, PLUS3_PAYS, RuleError, TIMING,
  act, allowedActions, deal, forceShoe, handValue, insuranceCost, insuranceReturn, isBlackjack, mainReturn, nextMark, pairKind, plus3Kind, runClock, shuffleShoe, sideReturn,
  type ActionType, type Clock, type Play, type SeatStake,
} from './blackjack/logic.js';
import { profileService, type PublicProfile } from './profile.service.js';

/**
 * Ember Blackjack (plan/EMBER_BLACKJACK.md): shared tables on the Derby Lửa / Crazy Ember money pattern. A player
 * joining goes to the lowest-numbered open table with a free box; when every table is full the next number opens.
 * The server decides every step on the times it stored: the betting clock (or "Chia luôn" from everyone seated),
 * insurance, each decision, the dealer, the result. Any request (the held watch, the minute job) moves a round on
 * to now; every change wakes the watches on the table so each screen sees it at once.
 *
 * Bets join a round in the same write that counts them (`accepted`, `pot`), so a bet that misses the deal is
 * refunded instead of lost. Moves go through the round's `revision` (CAS): a stale screen gets 409 and reloads.
 * Other players show by name only to their friends; everyone else sees "Người chơi khác" and an opaque key.
 */
export interface BlackjackOperation { operationId: string; expectedRevision: number }
export type SideKind = 'main' | 'pairs' | 'plus3';
export interface BetInput { roundId: string; seat: number; kind: SideKind; amount: number }
export interface MoveInput { roundId: string; roundRevision: number; hand: number; action: ActionType }

type TableRow = BlackjackTableDoc;
type RoundRow = BlackjackRoundDoc;

const disabled = () => new AppError(503, 'BLACKJACK_DISABLED', 'Ember Blackjack đang tạm dừng.');
const missingTable = () => Errors.notFound('Không tìm thấy bàn Blackjack.');
const stale = () => new AppError(409, 'BLACKJACK_STALE', 'Bàn vừa thay đổi. Hãy xem lại rồi thử lại.');
const locked = () => new AppError(409, 'BLACKJACK_BET_LOCKED', 'Vòng này đã khóa cược.');
const closed = () => new AppError(409, 'BLACKJACK_TABLE_CLOSED', 'Bàn này đã đóng.');
const PENDING_DEBIT_TIMEOUT_MS = 60_000;
/** Held watches answer at least this often, so a player with the table open is seen well inside `awayMs`. */
const WATCH_MAX_WAIT_MS = 20_000;
/** A player's "seen" time is written at most this often. */
const SEEN_EVERY_MS = 3_000;
const MAX_SLIPS_PER_ROUND = 200;
/** Bets stop this long before the betting clock runs out, so none is still on its way when the cards go out. */
const LAST_CALL_MS = 300;
const HISTORY_ROUNDS = 20;
const FUNDED: readonly ActionType[] = ['double', 'split', 'insurance'];
const watches = new HeldRequests(4, 2_000, () => new AppError(429, 'BLACKJACK_WATCH_LIMIT', 'Bạn đang mở quá nhiều màn hình Blackjack.'));
let forcedIndex = 0;

const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);
const ms = (date: Date | null | undefined) => (date ? date.getTime() : null);
const at = (value: number | null) => (value === null ? null : new Date(value));
const same = (a: Types.ObjectId | string, b: Types.ObjectId | string) => String(a) === String(b);
const fingerprintOf = (payload: unknown) => createHash('sha256').update(JSON.stringify(payload)).digest('hex');
const range = (n: number) => Array.from({ length: n }, (_, index) => index);
const clock = (): Clock => ({ turnMs: env.blackjack.turnMs, insuranceMs: env.blackjack.insuranceMs });

function assertEnabled(): void {
  if (!env.blackjack.enabled) throw disabled();
}

function playerState(userId: Types.ObjectId): Promise<CardPlayer | null> {
  return CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
}

function ensureOnboarded(player: CardPlayer | null): asserts player is CardPlayer {
  if (!player?.onboardedAt) throw new AppError(409, 'CARD_NOT_ONBOARDED', 'Hãy mở Ember Duel trước khi chơi Blackjack.');
}

const loadRound = (id: Types.ObjectId | string) => BlackjackRound.findById(id).select(BLACKJACK_SECRET_FIELDS).lean<RoundRow>().exec();
const loadTable = (id: Types.ObjectId | string) => BlackjackTable.findById(id).lean<TableRow>().exec();
const activeOf = (tableId: Types.ObjectId | string) => BlackjackRound.findOne({ activeKey: String(tableId) }).select(BLACKJACK_SECRET_FIELDS).lean<RoundRow>().exec();
const shoeOf = (round: RoundRow) => forceShoe(shuffleShoe(round.serverSeed, String(round._id)), round.forced);
const potOf = (round: RoundRow, seat: number): SeatPot => {
  const pot = round.pot?.[String(seat)];
  return { main: pot?.main ?? 0, pairs: pot?.pairs ?? 0, plus3: pot?.plus3 ?? 0 };
};

/** Seats with a main bet this round, for the deal. */
function seatsOf(round: RoundRow): SeatStake[] {
  return Object.keys(round.pot ?? {}).map(Number).filter(seat => potOf(round, seat).main > 0)
    .map(seat => ({ seat, userId: round.owners[String(seat)]!, stake: potOf(round, seat).main }));
}

function playOf(round: RoundRow): Play {
  return {
    phase: round.phase, cursor: round.cursor ?? 0, dealer: [...(round.dealer ?? [])], hands: structuredClone(round.hands ?? []),
    turn: round.turn ? { hand: round.turn.hand, endsAt: round.turn.endsAt.getTime() } : null,
    dealtAt: ms(round.dealtAt), decideAt: ms(round.decideAt), insuranceEndsAt: ms(round.insuranceEndsAt), dealerAt: ms(round.dealerAt), resultAt: ms(round.resultAt),
    peeked: Boolean(round.peeked), log: [...(round.log ?? [])],
  };
}

function playFields(play: Play) {
  return {
    phase: play.phase, cursor: play.cursor, dealer: play.dealer, hands: play.hands, turn: play.turn ? { hand: play.turn.hand, endsAt: new Date(play.turn.endsAt) } : null,
    dealtAt: at(play.dealtAt), decideAt: at(play.decideAt), insuranceEndsAt: at(play.insuranceEndsAt), dealerAt: at(play.dealerAt), resultAt: at(play.resultAt),
    peeked: play.peeked, log: play.log,
  };
}

function ruleError(error: unknown): never {
  if (error instanceof RuleError) throw new AppError(409, error.code, error.message);
  throw error;
}

/** Something on the table changed: every held watch on it answers now. */
function wake(tableId: Types.ObjectId | string): void {
  watches.wake(String(tableId));
}

// ---- Ember movements (the Derby Lửa / Crazy Ember two-step decide and finish) ---------------------------------

function hasTicket(player: CardPlayer | null, bet: BlackjackBetDoc): boolean {
  return player?.blackjackTickets?.some(ticket => ticket.betId === String(bet._id)) ?? false;
}

async function finishDecision(bet: BlackjackBetDoc): Promise<BlackjackBetDoc> {
  const decision = bet.decision;
  if (!decision || (bet.status !== 'pending' && bet.status !== 'open')) return bet;
  const balanceUpdate = await CardGamePlayer.updateOne({ _id: bet.userId, 'blackjackTickets.betId': String(bet._id) }, {
    $pull: { blackjackTickets: { betId: String(bet._id) } },
    $inc: { ember: decision.credit, revision: 1 },
  }).exec();
  const final = await BlackjackBet.findOneAndUpdate({ _id: bet._id, status: bet.status }, {
    $set: { status: decision.status, payout: decision.credit, settledAt: decision.at },
  }, { new: true }).exec();
  if (final && decision.credit > 0 && balanceUpdate.modifiedCount === 1) {
    await cardGameRepository.log(bet.userId, 'ember', `blackjack:${decision.status}:${bet._id}`, {
      source: 'blackjack', action: decision.status === 'settled' ? 'payout' : 'refund', betId: String(bet._id), roundId: bet.roundId, kind: bet.kind, amount: decision.credit,
    });
  }
  return final ?? await BlackjackBet.findById(bet._id).orFail().exec();
}

async function recordDecision(bet: BlackjackBetDoc, status: BlackjackBetDecisionStatus, credit: number): Promise<BlackjackBetDoc> {
  const decided = await BlackjackBet.findOneAndUpdate({ _id: bet._id, status: bet.status, decision: null }, {
    $set: { decision: { status, credit, at: new Date() } },
  }, { new: true }).exec();
  return finishDecision(decided ?? await BlackjackBet.findById(bet._id).orFail().exec());
}

/** Burns the revision the debit was fenced on (so a late debit cannot land), then refunds whatever was taken. */
async function cancelPending(bet: BlackjackBetDoc): Promise<BlackjackBetDoc> {
  await CardGamePlayer.updateOne({ _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount } }, { $inc: { revision: 1 } }).exec();
  const player = await playerState(bet.userId);
  return recordDecision(bet, 'cancelled', hasTicket(player, bet) ? bet.amount : 0);
}

async function debitForBet(bet: BlackjackBetDoc): Promise<void> {
  const ticket: DerbyTicket = { betId: String(bet._id), operationId: bet.operationId, fingerprint: bet.fingerprint, roundId: bet.roundId, amount: bet.amount, acceptedAt: new Date() };
  const updated = await CardGamePlayer.updateOne({
    _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount }, 'blackjackTickets.betId': { $ne: ticket.betId },
  }, { $inc: { ember: -bet.amount, revision: 1 }, $push: { blackjackTickets: ticket } }).exec();
  if (updated.modifiedCount === 1) return;
  const player = await playerState(bet.userId);
  if (hasTicket(player, bet)) return;
  ensureOnboarded(player);
  if (player.ember < bet.amount) throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', `Cần ${bet.amount.toLocaleString('vi-VN')} Ember, bạn còn ${player.ember.toLocaleString('vi-VN')}.`);
  if (player.revision !== bet.expectedRevision) throw Errors.conflict('Dữ liệu Ember đã thay đổi. Hãy tải lại rồi thử lại.');
  throw Errors.conflict();
}

async function markOpen(bet: BlackjackBetDoc): Promise<BlackjackBetDoc> {
  const opened = await BlackjackBet.findOneAndUpdate({ _id: bet._id, status: 'pending', decision: null }, { $set: { status: 'open' } }, { new: true }).exec();
  if (opened) {
    await cardGameRepository.log(bet.userId, 'ember', `blackjack:debit:${bet.operationId}`, {
      source: 'blackjack', action: 'debit', betId: String(bet._id), roundId: bet.roundId, kind: bet.kind, seat: bet.seat, amount: bet.amount,
    });
    return opened;
  }
  return finishDecision(await BlackjackBet.findById(bet._id).orFail().exec());
}

// ---- tables and seats --------------------------------------------------------------------------------------

const seatsOfUser = (table: TableRow, userId: Types.ObjectId | string) => table.seats.filter(seat => same(seat.userId, userId)).map(seat => seat.index).sort((a, b) => a - b);
const seatedUsers = (table: TableRow) => [...new Set(table.seats.map(seat => String(seat.userId)))];

/** Free boxes a player could take: nobody sits there, and nobody else holds bets on it in the round still running. */
function freeSeats(table: TableRow, round: RoundRow | null, userId: Types.ObjectId | string): number[] {
  const taken = new Set(table.seats.map(seat => seat.index));
  const owners = round && round.phase !== 'settled' ? round.owners ?? {} : {};
  return range(env.blackjack.tableSeats).filter(index => !taken.has(index) && (!owners[String(index)] || owners[String(index)] === String(userId)));
}

/** Changes a table through its revision, retrying a few times when someone else changed it first. */
async function updateTable(tableId: Types.ObjectId | string, change: (table: TableRow) => Record<string, unknown> | null): Promise<TableRow> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const table = await loadTable(tableId);
    if (!table) throw missingTable();
    const update = change(table);
    if (!update) return table;
    const { $inc, ...rest } = update as { $inc?: Record<string, number> };
    const saved = await BlackjackTable.findOneAndUpdate({ _id: table._id, revision: table.revision }, { ...rest, $inc: { ...$inc, revision: 1 } }, { new: true }).lean<TableRow>().exec();
    if (saved) { wake(saved._id); return saved; }
  }
  throw stale();
}

/**
 * The update that takes these players off the table (all their boxes). The last one out closes it and frees its
 * number. Hands already dealt stay in the round and stand on their clock.
 */
function removeUsers(table: TableRow, gone: ReadonlySet<string>, now: Date, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const seats = table.seats.filter(seat => !gone.has(String(seat.userId)));
  const unset: Record<string, 1> = {};
  for (const userId of gone) { unset[`seen.${userId}`] = 1; unset[`misses.${userId}`] = 1; }
  if (!seats.length) return { $set: { ...extra, seats: [], status: 'closed', closedAt: now }, $unset: { ...unset, numberKey: 1 } };
  return { $set: { ...extra, seats }, $unset: unset };
}

/** Records that the player is at the table now (at most every few seconds). */
async function touch(table: TableRow, userId: Types.ObjectId, now: Date): Promise<TableRow> {
  if (table.status !== 'open' || !seatsOfUser(table, userId).length) return table;
  const key = String(userId);
  const last = table.seen?.[key] ? new Date(table.seen[key]).getTime() : 0;
  if (now.getTime() - last < SEEN_EVERY_MS) return table;
  await BlackjackTable.updateOne({ _id: table._id, 'seats.userId': userId }, { $set: { [`seen.${key}`]: now } }).exec();
  return { ...table, seen: { ...table.seen, [key]: now } } as TableRow;
}

/** Players whose last request is older than `awayMs` (or who never came back after sitting down). */
function awayUsers(table: TableRow, now: Date): Set<string> {
  const limit = now.getTime() - env.blackjack.awayMs;
  const away = new Set<string>();
  for (const seat of table.seats) {
    const key = String(seat.userId);
    const seen = table.seen?.[key] ? new Date(table.seen[key]).getTime() : 0;
    if (Math.max(seen, seat.joinedAt.getTime()) < limit) away.add(key);
  }
  return away;
}

/** Frees the boxes of everyone who has been away too long. */
async function sweep(table: TableRow, now: Date): Promise<TableRow> {
  if (table.status !== 'open' || !awayUsers(table, now).size) return table;
  return updateTable(table._id, current => {
    if (current.status !== 'open') return null;
    const gone = awayUsers(current, now);
    return gone.size ? removeUsers(current, gone, now) : null;
  });
}

/**
 * After a dealt round: a player who sat through it (seated before the deal) without a bet gets a miss, one who bet
 * starts again from zero; `missedRounds` misses in a row and the player's boxes are freed.
 */
async function countMisses(tableId: Types.ObjectId | string, round: RoundRow, now: Date): Promise<TableRow> {
  const dealtAt = ms(round.dealtAt);
  const played = new Set(Object.values(round.owners ?? {}));
  return updateTable(tableId, current => {
    if (current.status !== 'open' || dealtAt === null) return null;
    const since = new Map<string, number>();
    for (const seat of current.seats) {
      const key = String(seat.userId);
      since.set(key, Math.min(since.get(key) ?? Number.POSITIVE_INFINITY, seat.joinedAt.getTime()));
    }
    const set: Record<string, unknown> = {};
    const gone = new Set<string>();
    for (const [key, joined] of since) {
      if (joined >= dealtAt) continue;
      const before = current.misses?.[key] ?? 0;
      const misses = played.has(key) ? 0 : before + 1;
      if (misses >= env.blackjack.missedRounds) gone.add(key);
      else if (misses !== before) set[`misses.${key}`] = misses;
    }
    if (gone.size) return removeUsers(current, gone, now, set);
    return Object.keys(set).length ? { $set: set } : null;
  });
}

// ---- rounds ----------------------------------------------------------------------------------------------------

async function createRound(table: TableRow, now: Date): Promise<RoundRow> {
  const serverSeed = newServerSeed();
  const id = new Types.ObjectId();
  // Test runs: the next forced shoe is used up only by a round that really opens (two requests may race to open it).
  const forced = forcedIndex < env.blackjack.testShoe.length ? env.blackjack.testShoe[forcedIndex]! : null;
  try {
    await BlackjackRound.create({
      // The betting clock runs from the moment the round opens.
      _id: id, tableId: String(table._id), activeKey: String(table._id), phase: 'betting', openAt: now, bettingEndsAt: new Date(now.getTime() + env.blackjack.bettingMs),
      seedCommit: commitServerSeed(serverSeed), serverSeed, algorithm: BLACKJACK_ALGORITHM, forced: forced?.length ? forced : null,
      cursor: 0, dealer: [], hands: [], pot: {}, owners: {}, accepted: [], ready: [], log: [], revision: 0,
    });
    if (forced) forcedIndex += 1;
    return (await loadRound(id))!;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const active = await activeOf(table._id);
    if (active) return active;
    throw error;
  }
}

/** Everyone seated has a main bet in the round and pressed "Chia luôn". */
function everyoneReady(round: RoundRow, table: TableRow | null): boolean {
  if (!table) return false;
  const seated = seatedUsers(table);
  const betting = new Set(Object.values(round.owners ?? {}));
  const ready = new Set(round.ready ?? []);
  return seated.length > 0 && seated.every(key => betting.has(key) && ready.has(key));
}

/** What has to happen next at `now` on the stored marks, as the fields to write; null when nothing is due. */
function progress(round: RoundRow, table: TableRow | null, now: number): Record<string, unknown> | null {
  if (round.phase === 'betting') {
    const seats = seatsOf(round);
    const ends = ms(round.bettingEndsAt);
    const { bettingMs } = env.blackjack;
    let dealAt: number | null = null;
    if (!seats.length) {
      // Nobody has bet: an open table starts its betting clock over, window after window, until someone does.
      if (table?.status !== 'open') return null;
      if (ends === null) return { bettingEndsAt: new Date(now + bettingMs) };
      if (now < ends) return null;
      return { bettingEndsAt: new Date(ends + (Math.floor((now - ends) / bettingMs) + 1) * bettingMs) };
    }
    if (ends !== null && now >= ends) dealAt = ends;
    else if (ends === null) return { bettingEndsAt: new Date(now + bettingMs) };
    else if (everyoneReady(round, table)) dealAt = now;
    if (dealAt === null) return null;
    const play = playOf(round);
    const shoe = shoeOf(round);
    deal(play, seats, shoe, dealAt, clock());
    runClock(play, now, shoe, clock());
    return playFields(play);
  }
  if (round.phase === 'insurance' || round.phase === 'playing') {
    const play = playOf(round);
    const mark = nextMark(play);
    if (mark === null || now < mark) return null;
    runClock(play, now, shoeOf(round), clock());
    return playFields(play);
  }
  if (round.phase === 'dealer' && round.resultAt && now >= round.resultAt.getTime()) {
    return { phase: 'settled', settledAt: round.resultAt, endsAt: new Date(round.resultAt.getTime() + env.blackjack.showMs) };
  }
  return null;
}

/** Moves the round on to `now` (each step a CAS write), then pays out a settled round's bets (once). */
async function advance(round: RoundRow, table: TableRow | null, now: Date): Promise<RoundRow> {
  let current = round;
  for (let attempt = 0; attempt < 8; attempt++) {
    const change = progress(current, table, now.getTime());
    if (!change) break;
    const saved = await BlackjackRound.findOneAndUpdate({ _id: current._id, revision: current.revision }, { $set: change, $inc: { revision: 1 } }, { new: true })
      .select(BLACKJACK_SECRET_FIELDS).lean<RoundRow>().exec();
    if (saved) { current = saved; wake(current.tableId); }
    else current = (await loadRound(current._id))!;
  }
  if (current.phase === 'settled') await settleBets(current, now);
  return current;
}

/**
 * The table's round at `now` (opening the next one once the last has shown its result, after counting who sat it
 * out), and the one before it while betting.
 */
async function activeRound(table: TableRow, now: Date): Promise<{ table: TableRow; round: RoundRow; last: RoundRow | null }> {
  const tableId = String(table._id);
  let round = await activeOf(tableId);
  if (!round) {
    const latest = await BlackjackRound.findOne({ tableId }).sort({ _id: -1 }).select(BLACKJACK_SECRET_FIELDS).lean<RoundRow>().exec();
    if (latest && table.status !== 'open') return { table, round: await advance(latest, table, now), last: null };
    round = await createRound(table, now);
  }
  round = await advance(round, table, now);
  if (round.phase === 'settled' && round.endsAt && now >= round.endsAt && table.status === 'open') {
    const unset = await BlackjackRound.updateOne({ _id: round._id, activeKey: tableId }, { $unset: { activeKey: 1 } }).exec();
    let current = table;
    if (unset.modifiedCount === 1) current = await countMisses(tableId, round, now);
    if (current.status !== 'open') return { table: current, round, last: null };
    const next = await createRound(current, now);
    wake(tableId);
    return { table: current, round: next, last: round };
  }
  if (round.phase !== 'betting') return { table, round, last: null };
  const last = await BlackjackRound.findOne({ tableId, _id: { $lt: round._id }, phase: 'settled' }).sort({ _id: -1 }).select(BLACKJACK_SECRET_FIELDS).lean<RoundRow>().exec();
  return { table, round, last };
}

/** What a bet pays back by the round's cards, stake included; null when the bet has nothing to stand on (refund). */
function payoutOf(bet: BlackjackBetDoc, round: RoundRow): number | null {
  const hands = round.hands ?? [];
  const seatHand = hands.find(hand => hand.seat === bet.seat && hand.splitFrom === null);
  const own = hands.find(hand => hand.id === bet.hand);
  switch (bet.kind) {
    case 'main': return seatHand ? mainReturn(bet.amount, seatHand.result) : null;
    case 'double':
    case 'split': return own ? mainReturn(bet.amount, own.result) : null;
    case 'insurance': return seatHand ? insuranceReturn(bet.amount, round.dealer) : null;
    case 'pairs': {
      if (!seatHand?.first) return null;
      const kind = pairKind(seatHand.first);
      return sideReturn(bet.amount, kind ? PAIR_PAYS[kind] : null);
    }
    case 'plus3': {
      if (!seatHand?.first) return null;
      const kind = plus3Kind(seatHand.first, round.dealer[0]);
      return sideReturn(bet.amount, kind ? PLUS3_PAYS[kind] : null);
    }
  }
}

async function settleBets(round: RoundRow, now: Date): Promise<void> {
  const roundId = String(round._id);
  const accepted = new Set(round.accepted ?? []);
  const pending = await BlackjackBet.find({ roundId, status: 'pending' }).exec();
  for (const bet of pending) await recoverPending(bet, round, now);
  const open = await BlackjackBet.find({ roundId, status: 'open' }).exec();
  for (const bet of open) {
    const payout = accepted.has(String(bet._id)) ? payoutOf(bet, round) : null;
    await recordDecision(bet, payout === null ? 'cancelled' : 'settled', payout ?? bet.amount);
  }
}

const bettingOpen = (round: RoundRow, now: Date) => round.phase === 'betting' && round.bettingEndsAt !== null && now.getTime() < round.bettingEndsAt.getTime() - LAST_CALL_MS;

/**
 * Counts a funded main or side bet into its round: one write that checks the round still takes bets (its betting
 * window is still open) and the box is the player's this round, adds the bet to `accepted` and its amount to the
 * box's pot (bumping the revision, so a deal racing it retries with the bet in). Safe to repeat.
 */
async function joinRound(bet: BlackjackBetDoc, now: Date): Promise<boolean> {
  const betId = String(bet._id);
  const seat = String(bet.seat);
  const owner = String(bet.userId);
  const filter: Record<string, unknown> = {
    _id: new Types.ObjectId(bet.roundId), phase: 'betting', accepted: { $ne: betId }, bettingEndsAt: { $gt: now },
    $or: [{ [`owners.${seat}`]: { $exists: false } }, { [`owners.${seat}`]: owner }],
  };
  const joined = await BlackjackRound.updateOne(filter, {
    $push: { accepted: betId }, $inc: { revision: 1, [`pot.${seat}.${bet.kind}`]: bet.amount }, $set: { [`owners.${seat}`]: owner },
  }).exec();
  if (joined.modifiedCount === 1) return true;
  const round = await BlackjackRound.findById(bet.roundId).select('accepted').lean<{ accepted: string[] }>().exec();
  return round?.accepted.includes(betId) ?? false;
}

/** A bet stuck half-way (a restart, a lost answer): opened if its round counts it, otherwise refunded. */
async function recoverPending(bet: BlackjackBetDoc, round: RoundRow | null, now: Date): Promise<void> {
  const player = await playerState(bet.userId);
  const ticket = hasTicket(player, bet);
  const counted = round?.accepted?.includes(String(bet._id)) ?? false;
  if (counted && ticket) { await markOpen(bet); return; }
  const old = now.getTime() - bet.createdAt.getTime() >= PENDING_DEBIT_TIMEOUT_MS;
  if (!round || !player?.onboardedAt || (!ticket && old)) { await cancelPending(bet); return; }
  if (!ticket) return;
  if (bet.kind === 'main' || bet.kind === 'pairs' || bet.kind === 'plus3') {
    if (round.phase === 'betting' && await joinRound(bet, now)) await markOpen(bet);
    else if (round.phase !== 'betting') await cancelPending(bet);
    return;
  }
  // A funded move applies only on the revision it was made on (insurance: while insurance is open); once the round
  // has moved past that, it never will.
  const gone = bet.kind === 'insurance' ? round.phase !== 'insurance' : round.revision !== bet.roundRevision || round.phase === 'dealer' || round.phase === 'settled';
  if (gone) await cancelPending(bet);
}

// ---- views -----------------------------------------------------------------------------------------------------

function configView() {
  const { minBet, bettingMs, insuranceMs, turnMs, showMs, tableSeats, seatsPerPlayer, awayMs, missedRounds } = env.blackjack;
  return {
    chips: env.blackjack.chips.filter(chip => chip >= minBet),
    minBet, bettingMs, insuranceMs, turnMs, showMs, seats: tableSeats, seatsPerPlayer, awayMs, missedRounds,
    timing: TIMING, pays: { pairs: PAIR_PAYS, plus3: PLUS3_PAYS },
  };
}

function betView(bet: BlackjackBetDoc) {
  return {
    id: String(bet._id), roundId: bet.roundId, seat: bet.seat, hand: bet.hand, kind: bet.kind, amount: bet.amount, status: bet.status, payout: bet.payout,
    createdAt: iso(bet.createdAt), settledAt: iso(bet.settledAt),
  };
}

/** How the viewer sees the people at a table: an opaque key each (stable at that table), names for friends only. */
interface Viewer { id: string; key: (userId: string) => string; profile: (userId: string) => PublicProfile | null }

async function viewerFor(userId: Types.ObjectId, tableId: string, people: readonly string[]): Promise<Viewer> {
  const me = String(userId);
  const others = [...new Set(people.filter(id => id !== me))];
  const friends = others.length ? await friendshipRepository.acceptedUnblockedPairKeys(others.map(id => [userId, id] as const)) : new Set<string>();
  const known = [me, ...others.filter(id => friends.has(pairKeyOf(me, id)))];
  const profiles = await profileService.load(known.map(id => new Types.ObjectId(id)));
  return {
    id: me,
    key: id => createHash('sha256').update(`blackjack:${tableId}:${id}`).digest('hex').slice(0, 16),
    profile: id => (known.includes(id) ? profiles.get(id) ?? { id, displayName: 'Người chơi', avatarUrl: null } : null),
  };
}

const peopleOf = (round: RoundRow | null) => (round ? [...(round.hands ?? []).map(hand => hand.userId), ...Object.values(round.owners ?? {})] : []);

/**
 * A round as anyone at the table may see it now: the hole card stays face down (null) until the dealer plays, the
 * seed until the round is settled. Hand results come with the dealer's cards; the result shows from `resultAt`.
 */
function roundView(round: RoundRow, viewer: Viewer, now: Date, withDealt = false) {
  const play = playOf(round);
  const dealt = play.dealtAt !== null;
  const revealed = round.phase === 'dealer' || round.phase === 'settled';
  const settled = round.phase === 'settled';
  const up = play.dealer[0];
  const dealer = !dealt ? [] : revealed ? play.dealer : [up!, null];
  const pot = Object.fromEntries(Object.keys(round.pot ?? {}).map(seat => {
    const owner = round.owners?.[seat];
    return [seat, { ...potOf(round, Number(seat)), player: owner ? viewer.key(owner) : null }];
  }));
  const hands = play.hands.map(hand => {
    const value = handValue(hand.cards);
    return {
      id: hand.id, seat: hand.seat, player: viewer.key(hand.userId), cards: hand.cards, total: value.total, soft: value.soft, base: hand.base, stake: hand.stake,
      doubled: hand.doubled, splitFrom: hand.splitFrom, fromSplit: hand.fromSplit, done: hand.done, insurance: hand.insurance,
      blackjack: isBlackjack(hand.cards, hand.fromSplit), result: revealed ? hand.result : null,
      side: hand.first ? { pairs: pairKind(hand.first), plus3: plus3Kind(hand.first, up) } : null,
      insuranceCost: hand.splitFrom === null ? insuranceCost(hand) : 0,
      actions: hand.userId === viewer.id ? allowedActions(play, hand.id) : [],
    };
  });
  const dealerValue = revealed ? handValue(play.dealer) : up === undefined ? null : handValue([up]);
  return {
    id: String(round._id), tableId: round.tableId, phase: round.phase, revision: round.revision, serverNow: now.toISOString(),
    openAt: iso(round.openAt), bettingEndsAt: iso(round.bettingEndsAt), dealtAt: iso(round.dealtAt), decideAt: iso(round.decideAt),
    insuranceEndsAt: iso(round.insuranceEndsAt), turn: round.turn ? { hand: round.turn.hand, endsAt: round.turn.endsAt.toISOString() } : null,
    dealerAt: iso(round.dealerAt), resultAt: iso(round.resultAt), endsAt: iso(round.endsAt), settledAt: iso(round.settledAt),
    peeked: play.peeked, pot, hands, ready: (round.ready ?? []).map(viewer.key),
    dealer: { cards: dealer, total: dealerValue?.total ?? null, soft: dealerValue?.soft ?? false, blackjack: revealed ? isBlackjack(play.dealer, false) : null },
    fairness: {
      algorithm: round.algorithm, seedCommit: round.seedCommit, serverSeed: settled ? round.serverSeed : null, testShoe: Boolean(round.forced?.length),
      dealt: settled && withDealt ? shoeOf(round).slice(0, round.cursor) : null,
    },
  };
}

function tableView(table: TableRow, round: RoundRow, viewer: Viewer) {
  const live = round.phase !== 'settled';
  return {
    id: String(table._id), number: table.number, status: table.status, size: env.blackjack.tableSeats, seatsPerPlayer: env.blackjack.seatsPerPlayer,
    mySeats: seatsOfUser(table, viewer.id),
    seats: range(env.blackjack.tableSeats).map(index => {
      const taken = table.seats.find(seat => seat.index === index);
      const owner = live ? round.owners?.[String(index)] : undefined;
      return {
        index, player: taken ? viewer.key(String(taken.userId)) : null, me: taken ? same(taken.userId, viewer.id) : false,
        /** Empty, but someone who left still has bets on it this round. */
        held: !taken && Boolean(owner) && owner !== viewer.id,
      };
    }),
  };
}

/** The player's main and side bets on their latest finished round (any table), box by box, for "Đặt lại". */
async function lastStakes(userId: Types.ObjectId, currentRoundId: string): Promise<{ main: number; pairs: number; plus3: number }[] | null> {
  const latest = await BlackjackBet.findOne({ userId, roundId: { $ne: currentRoundId }, kind: 'main', status: 'settled' }).sort({ createdAt: -1 }).select('roundId').lean<{ roundId: string }>().exec();
  if (!latest) return null;
  const bets = await BlackjackBet.find({ userId, roundId: latest.roundId, kind: { $in: ['main', 'pairs', 'plus3'] }, status: 'settled' }).select('seat kind amount').lean<{ seat: number; kind: SideKind; amount: number }[]>().exec();
  const bySeat = new Map<number, { main: number; pairs: number; plus3: number }>();
  for (const bet of bets) {
    const entry = bySeat.get(bet.seat) ?? { main: 0, pairs: 0, plus3: 0 };
    entry[bet.kind] += bet.amount;
    bySeat.set(bet.seat, entry);
  }
  return [...bySeat].sort((a, b) => a[0] - b[0]).map(([, stakes]) => stakes);
}

async function stateFor(userId: Types.ObjectId, start: TableRow, now: Date) {
  const swept = await sweep(await touch(start, userId, now), now);
  const { table, round, last } = await activeRound(swept, now);
  const tableId = String(table._id);
  const roundId = String(round._id);
  const viewer = await viewerFor(userId, tableId, [...table.seats.map(seat => String(seat.userId)), ...peopleOf(round), ...peopleOf(last)]);
  const [bets, lastBets, previous, player] = await Promise.all([
    BlackjackBet.find({ userId, roundId }).sort({ createdAt: 1 }).exec(),
    last ? BlackjackBet.find({ userId, roundId: String(last._id) }).sort({ createdAt: 1 }).exec() : Promise.resolve([]),
    lastStakes(userId, roundId),
    playerState(userId),
  ]);
  ensureOnboarded(player);
  const people = new Set([...table.seats.map(seat => String(seat.userId)), ...peopleOf(round), ...peopleOf(last)]);
  return {
    me: viewer.key(viewer.id),
    table: tableView(table, round, viewer), round: roundView(round, viewer, now), last: last ? roundView(last, viewer, now) : null,
    bets: bets.map(betView), lastBets: lastBets.map(betView), lastStakes: previous,
    players: Object.fromEntries([...people].map(id => [viewer.key(id), viewer.profile(id)])),
    ember: player.ember, revision: player.revision, config: configView(),
    version: `${table.revision}.${roundId}.${round.revision}`, serverNow: now.toISOString(),
  };
}

async function tableFor(tableId: string): Promise<TableRow> {
  if (!Types.ObjectId.isValid(tableId)) throw missingTable();
  const table = await loadTable(tableId);
  if (!table) throw missingTable();
  return table;
}

/** The next moment the table moves without anyone (a clock, the result, the next round), after `now`. */
function upcoming(round: RoundRow, table: TableRow, now: number): number | null {
  let mark: number | null;
  if (round.phase === 'betting') mark = table.status === 'open' || round.accepted?.length ? ms(round.bettingEndsAt) : null;
  else if (round.phase === 'settled') mark = table.status === 'open' ? ms(round.endsAt) : null;
  else mark = nextMark(playOf(round));
  return mark !== null && mark > now ? mark : null;
}

function cleanAmount(amount: number): void {
  const { minBet } = env.blackjack;
  if (!Number.isSafeInteger(amount) || amount < minBet) throw Errors.unprocessable(`Mỗi cược từ ${minBet.toLocaleString('vi-VN')} Ember.`);
}

/** A non-funded move (hit, stand, no insurance) through the round's revision. Insurance answers retry on a fresh copy. */
async function applyMove(userId: Types.ObjectId, round: RoundRow, input: MoveInput, op: BlackjackOperation, now: Date): Promise<void> {
  let current = round;
  for (let attempt = 0; attempt < 6; attempt++) {
    const play = playOf(current);
    try {
      act(play, input.hand, input.action, now.getTime(), shoeOf(current), clock(), { by: String(userId), op: op.operationId });
    } catch (error) { ruleError(error); }
    const saved = await BlackjackRound.updateOne({ _id: current._id, revision: current.revision }, { $set: playFields(play), $inc: { revision: 1 } }).exec();
    if (saved.modifiedCount === 1) return;
    if (input.action !== 'no-insurance') throw stale();
    current = (await loadRound(current._id))!;
    if (current.log?.some(entry => entry.op === op.operationId)) return;
  }
  throw stale();
}

/**
 * A funded move (double, split, insurance): the bet is created and debited first, then joins the round in the same
 * CAS write as the move. If the move cannot land any more (the clock ran out, the screen was stale), it is refunded.
 */
async function applyFunded(userId: Types.ObjectId, bet: BlackjackBetDoc, input: MoveInput, now: Date): Promise<BlackjackBetDoc> {
  const betId = String(bet._id);
  for (let attempt = 0; attempt < 6; attempt++) {
    const round = await loadRound(bet.roundId);
    if (!round) { await cancelPending(bet); throw stale(); }
    if (round.accepted?.includes(betId)) return markOpen(bet);
    const insurance = input.action === 'insurance';
    const play = playOf(round);
    const stillOn = insurance ? round.phase === 'insurance' : round.revision === input.roundRevision;
    if (!stillOn || !allowedActions(play, input.hand).includes(input.action)) { await cancelPending(bet); throw stale(); }
    act(play, input.hand, input.action, now.getTime(), shoeOf(round), clock(), { by: String(userId), op: bet.operationId, bet: betId });
    const saved = await BlackjackRound.updateOne({ _id: round._id, revision: round.revision, accepted: { $ne: betId } }, {
      $set: playFields(play), $push: { accepted: betId }, $inc: { revision: 1 },
    }).exec();
    if (saved.modifiedCount === 1) return markOpen(bet);
    if (!insurance) {
      const after = await loadRound(bet.roundId);
      if (after?.accepted?.includes(betId)) return markOpen(bet);
      await cancelPending(bet);
      throw stale();
    }
  }
  await cancelPending(bet);
  throw stale();
}

export const blackjackService = {
  /**
   * Sits the player down: at their own table if they already sit at one, else in the first free box of the
   * lowest-numbered open table with room (away players are cleared first), else at a new table with the next free
   * number. Safe to repeat.
   */
  async join(userId: Types.ObjectId, now = new Date()) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    const key = String(userId);
    for (let attempt = 0; attempt < 10; attempt++) {
      const mine = await BlackjackTable.findOne({ status: 'open', 'seats.userId': userId }).sort({ number: 1 }).lean<TableRow>().exec();
      if (mine) {
        await touch(mine, userId, now);
        return { tableId: String(mine._id), number: mine.number };
      }
      const open = await BlackjackTable.find({ status: 'open' }).sort({ number: 1 }).limit(200).lean<TableRow[]>().exec();
      let raced = false;
      for (const candidate of open) {
        const table = await sweep(candidate, now);
        if (table.status !== 'open') continue;
        const free = freeSeats(table, await activeOf(table._id), userId);
        if (!free.length) continue;
        const seated = await BlackjackTable.findOneAndUpdate({ _id: table._id, revision: table.revision, status: 'open', 'seats.userId': { $ne: userId } }, {
          $push: { seats: { index: free[0], userId, joinedAt: now } }, $set: { [`seen.${key}`]: now }, $unset: { [`misses.${key}`]: 1 }, $inc: { revision: 1 },
        }, { new: true }).lean<TableRow>().exec();
        if (seated) { wake(seated._id); return { tableId: String(seated._id), number: seated.number }; }
        raced = true;
        break;
      }
      if (raced) continue;
      const used = new Set(open.map(table => table.number));
      let number = 1;
      while (used.has(number)) number += 1;
      try {
        const created = await BlackjackTable.create({ number, numberKey: String(number), seats: [{ index: 0, userId, joinedAt: now }], seen: { [key]: now }, misses: {}, status: 'open', revision: 0 });
        await createRound((await loadTable(created._id))!, now);
        return { tableId: String(created._id), number };
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
    }
    throw stale();
  },

  /** A table as it stands now. Any member may look at any table; names show for friends only. */
  async table(userId: Types.ObjectId, tableId: string, now = new Date()) {
    assertEnabled();
    return stateFor(userId, await tableFor(tableId), now);
  },

  /**
   * Held until the table's next mark or until something on it changes (at most 20 s), then the table as it stands.
   * `version` is the one on screen: a table already past it answers at once.
   */
  async watch(userId: Types.ObjectId, tableId: string, version: string | undefined, signal: AbortSignal) {
    assertEnabled();
    const state = await stateFor(userId, await tableFor(tableId), new Date());
    if (version !== undefined && version !== state.version) return state;
    const [table, round] = await Promise.all([loadTable(tableId), loadRound(state.round.id)]);
    const now = Date.now();
    const mark = table && round ? upcoming(round, table, now) : null;
    await watches.waitUntil(String(userId), Math.min(mark ?? Number.POSITIVE_INFINITY, now + WATCH_MAX_WAIT_MS), signal, tableId);
    if (signal.aborted) return state;
    return stateFor(userId, await tableFor(tableId), new Date());
  },

  /** Takes one more free box at the player's table (or a first one at a table they are looking at). */
  async takeSeat(userId: Types.ObjectId, tableId: string, index: number, now = new Date()) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    const table = await tableFor(tableId);
    if (table.status !== 'open') throw closed();
    if (index >= env.blackjack.tableSeats) throw Errors.unprocessable('Ô không hợp lệ.');
    const elsewhere = await BlackjackTable.exists({ status: 'open', 'seats.userId': userId, _id: { $ne: table._id } }).exec();
    if (elsewhere) throw new AppError(409, 'BLACKJACK_OTHER_TABLE', 'Bạn đang ngồi ở bàn khác.');
    const round = await activeOf(table._id);
    const key = String(userId);
    await updateTable(table._id, current => {
      if (current.status !== 'open') throw closed();
      const mine = seatsOfUser(current, userId);
      if (mine.includes(index)) return null;
      if (mine.length >= env.blackjack.seatsPerPlayer) throw new AppError(422, 'BLACKJACK_SEAT_LIMIT', `Mỗi người ngồi tối đa ${env.blackjack.seatsPerPlayer} ô.`);
      if (!freeSeats(current, round, userId).includes(index)) throw new AppError(409, 'BLACKJACK_SEAT_TAKEN', 'Ô này đã có người.');
      return { $push: { seats: { index, userId, joinedAt: now } }, $set: { [`seen.${key}`]: now } };
    });
    return this.table(userId, tableId, now);
  },

  /** Gives up one box that holds no bet in the round still running. The last box is the same as leaving. */
  async releaseSeat(userId: Types.ObjectId, tableId: string, index: number, now = new Date()) {
    assertEnabled();
    const table = await tableFor(tableId);
    const round = await activeOf(table._id);
    if (round && round.phase !== 'settled' && round.owners?.[String(index)] === String(userId)) {
      throw new AppError(409, 'BLACKJACK_SEAT_BUSY', 'Ô này đang có cược ở ván này.');
    }
    await updateTable(table._id, current => {
      if (!current.seats.some(seat => seat.index === index && same(seat.userId, userId))) return null;
      const seats = current.seats.filter(seat => seat.index !== index);
      return seats.some(seat => same(seat.userId, userId)) ? { $set: { seats } } : removeUsers(current, new Set([String(userId)]), now);
    });
    return this.table(userId, tableId, now);
  },

  /** Leaves the table (every box). Hands already dealt stand on their clock and settle as usual. */
  async leave(userId: Types.ObjectId, tableId: string, now = new Date()) {
    assertEnabled();
    const table = await tableFor(tableId);
    await updateTable(table._id, current => (seatsOfUser(current, userId).length ? removeUsers(current, new Set([String(userId)]), now) : null));
    return { left: true };
  },

  /** A main bet or a side bet (Perfect Pairs, 21+3) on one of the player's boxes while betting is open. No maximum. */
  async placeBet(userId: Types.ObjectId, op: BlackjackOperation, tableId: string, input: BetInput, now = new Date()) {
    assertEnabled();
    const fingerprint = fingerprintOf(['bet', op.expectedRevision, tableId, input.roundId, input.seat, input.kind, input.amount]);
    let bet: BlackjackBetDoc | null = await BlackjackBet.findOne({ operationId: op.operationId }).exec();
    if (!bet) {
      ensureOnboarded(await playerState(userId));
      cleanAmount(input.amount);
      const table = await touch(await tableFor(tableId), userId, now);
      if (table.status !== 'open') throw closed();
      if (!seatsOfUser(table, userId).includes(input.seat)) throw new AppError(403, 'BLACKJACK_NOT_YOUR_SEAT', 'Bạn chỉ đặt được ở ô mình đang ngồi.');
      const { round } = await activeRound(table, now);
      if (String(round._id) !== input.roundId || !bettingOpen(round, now)) throw locked();
      const owner = round.owners?.[String(input.seat)];
      if (owner && owner !== String(userId)) throw new AppError(409, 'BLACKJACK_SEAT_TAKEN', 'Ô này đã có cược của người khác.');
      if (input.kind !== 'main' && potOf(round, input.seat).main === 0) throw Errors.unprocessable('Hãy đặt cược chính trước khi đặt cược phụ.');
      const slips = await BlackjackBet.countDocuments({ userId, roundId: input.roundId, status: { $in: ['pending', 'open'] } }).exec();
      if (slips >= MAX_SLIPS_PER_ROUND) throw new AppError(422, 'BLACKJACK_ROUND_LIMIT', 'Ván này bạn đã đặt quá nhiều lần.');
      try {
        bet = await BlackjackBet.create({
          operationId: op.operationId, fingerprint, expectedRevision: op.expectedRevision, roundRevision: null, userId, tableId, roundId: input.roundId,
          seat: input.seat, hand: null, kind: input.kind, amount: input.amount, status: 'pending', payout: 0,
        });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        bet = await BlackjackBet.findOne({ operationId: op.operationId }).exec();
        if (!bet) throw error;
      }
    }
    if (!same(bet.userId, userId)) throw Errors.forbidden();
    if (bet.fingerprint !== fingerprint) throw Errors.conflict('Mã thao tác đã được dùng cho nội dung khác.');
    bet = await finishDecision(bet);
    if (bet.status === 'cancelled') throw locked();
    if (bet.status === 'pending') {
      const player = await playerState(userId);
      if (!hasTicket(player, bet)) await debitForBet(bet);
      if (!(await joinRound(bet, now))) {
        await cancelPending(bet);
        throw locked();
      }
      bet = await markOpen(bet);
      if (bet.status === 'cancelled') throw locked();
      wake(tableId);
    }
    return { bet: betView(bet), ...(await this.table(userId, tableId, now)) };
  },

  /** "Chia luôn": the player is ready. Once everyone seated has a bet in and is ready, the cards go out at once. */
  async ready(userId: Types.ObjectId, tableId: string, roundId: string, now = new Date()) {
    assertEnabled();
    const table = await touch(await tableFor(tableId), userId, now);
    const { round } = await activeRound(table, now);
    if (String(round._id) !== roundId) throw stale();
    if (round.phase === 'betting') {
      if (!Object.values(round.owners ?? {}).includes(String(userId))) throw Errors.unprocessable('Hãy đặt cược trước khi chia bài.');
      const marked = await BlackjackRound.updateOne({ _id: round._id, phase: 'betting', ready: { $ne: String(userId) } }, { $push: { ready: String(userId) }, $inc: { revision: 1 } }).exec();
      if (marked.modifiedCount === 1) wake(tableId);
    }
    return this.table(userId, tableId, now);
  },

  /** A move on one of the player's hands: hit, stand, double, split, insurance or no insurance. */
  async move(userId: Types.ObjectId, op: BlackjackOperation, tableId: string, input: MoveInput, now = new Date()) {
    assertEnabled();
    const table = await touch(await tableFor(tableId), userId, now);
    const funded = FUNDED.includes(input.action);
    const fingerprint = fingerprintOf(['move', op.expectedRevision, tableId, input.roundId, input.roundRevision, input.hand, input.action]);
    let bet: BlackjackBetDoc | null = funded ? await BlackjackBet.findOne({ operationId: op.operationId }).exec() : null;
    if (bet) {
      if (!same(bet.userId, userId)) throw Errors.forbidden();
      if (bet.fingerprint !== fingerprint) throw Errors.conflict('Mã thao tác đã được dùng cho nội dung khác.');
    } else {
      const replay = await BlackjackRound.exists({ _id: Types.ObjectId.isValid(input.roundId) ? input.roundId : null, 'log.op': op.operationId }).exec();
      if (replay) return this.table(userId, tableId, now);
      const { round } = await activeRound(table, now);
      if (String(round._id) !== input.roundId) throw stale();
      const hand = (round.hands ?? []).find(item => item.id === input.hand);
      if (!hand || hand.userId !== String(userId)) throw Errors.forbidden('Đây không phải tay của bạn.');
      const insurancePhase = input.action === 'insurance' || input.action === 'no-insurance';
      if (!insurancePhase && round.revision !== input.roundRevision) throw stale();
      if (!allowedActions(playOf(round), input.hand).includes(input.action)) {
        if (round.phase === 'playing' && round.turn?.hand !== input.hand) throw new AppError(409, 'BLACKJACK_NOT_YOUR_TURN', 'Chưa tới lượt tay này.');
        throw new AppError(409, 'BLACKJACK_ACTION_NOT_ALLOWED', 'Tay này không làm được việc đó lúc này.');
      }
      if (!funded) {
        await applyMove(userId, round, input, op, now);
        wake(tableId);
        return this.table(userId, tableId, now);
      }
      ensureOnboarded(await playerState(userId));
      const amount = input.action === 'insurance' ? insuranceCost(hand) : hand.base;
      const handId = input.action === 'split' ? Math.max(...round.hands.map(item => item.id)) + 1 : hand.id;
      try {
        bet = await BlackjackBet.create({
          operationId: op.operationId, fingerprint, expectedRevision: op.expectedRevision, roundRevision: input.roundRevision, userId, tableId, roundId: input.roundId,
          seat: hand.seat, hand: handId, kind: input.action as BlackjackBetKind, amount, status: 'pending', payout: 0,
        });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        bet = await BlackjackBet.findOne({ operationId: op.operationId }).orFail().exec();
        if (bet.fingerprint !== fingerprint) throw Errors.conflict('Mã thao tác đã được dùng cho nội dung khác.');
      }
    }
    bet = await finishDecision(bet);
    if (bet.status === 'cancelled') throw stale();
    if (bet.status === 'pending') {
      const player = await playerState(userId);
      if (!hasTicket(player, bet)) await debitForBet(bet);
      bet = await applyFunded(userId, bet, input, now);
      wake(tableId);
    }
    return this.table(userId, tableId, now);
  },

  /** The player's last rounds (any table): the dealer's cards, their hands, what they staked and got back. */
  async history(userId: Types.ObjectId) {
    assertEnabled();
    const bets = await BlackjackBet.find({ userId, status: { $in: ['settled', 'open'] } }).sort({ createdAt: -1 }).limit(HISTORY_ROUNDS * 12)
      .select('roundId amount payout status').lean<{ roundId: string; amount: number; payout: number; status: string }[]>().exec();
    const byRound = new Map<string, { staked: number; paid: number; open: boolean }>();
    for (const bet of bets) {
      if (!byRound.has(bet.roundId) && byRound.size >= HISTORY_ROUNDS) continue;
      const entry = byRound.get(bet.roundId) ?? { staked: 0, paid: 0, open: false };
      entry.staked += bet.amount;
      entry.paid += bet.payout;
      entry.open ||= bet.status !== 'settled';
      byRound.set(bet.roundId, entry);
    }
    const rounds = byRound.size ? await BlackjackRound.find({ _id: { $in: [...byRound.keys()].map(id => new Types.ObjectId(id)) } }).select(BLACKJACK_SECRET_FIELDS).lean<RoundRow[]>().exec() : [];
    const now = new Date();
    const self: Viewer = { id: String(userId), key: () => 'me', profile: () => null };
    return {
      rounds: rounds.filter(round => round.phase === 'settled').sort((a, b) => (b.settledAt?.getTime() ?? 0) - (a.settledAt?.getTime() ?? 0)).map(round => {
        const entry = byRound.get(String(round._id))!;
        const view = roundView({ ...round, hands: (round.hands ?? []).filter(hand => hand.userId === String(userId)) } as RoundRow, self, now);
        return { id: view.id, settledAt: view.settledAt, dealer: view.dealer, hands: view.hands, staked: entry.staked, paid: entry.paid, net: entry.paid - entry.staked, settled: !entry.open };
      }),
    };
  },

  /** One round for the fairness check: once settled, the seed and every card that left the shoe, in order. */
  async round(userId: Types.ObjectId, roundId: string) {
    assertEnabled();
    const round = await loadRound(roundId);
    if (!round) throw Errors.notFound('Ván Blackjack không tồn tại.');
    const viewer = await viewerFor(userId, round.tableId, peopleOf(round));
    return { round: roundView(round, viewer, new Date(), true) };
  },

  /** The minute job: away players lose their boxes, rounds nobody is watching move on, half-done bets finish. */
  async tick(now = new Date()): Promise<number> {
    if (!env.blackjack.enabled) return 0;
    let touched = 0;
    const tables = await BlackjackTable.find({ status: 'open' }).sort({ number: 1 }).limit(200).lean<TableRow[]>().exec();
    for (const table of tables) {
      const swept = await sweep(table, now);
      await activeRound(swept, now);
      touched += 1;
    }
    const due = await BlackjackRound.find({
      activeKey: { $type: 'string' },
      $or: [{ phase: { $in: ['insurance', 'playing', 'dealer'] } }, { phase: 'betting', bettingEndsAt: { $lte: now }, 'accepted.0': { $exists: true } }],
    }).select(BLACKJACK_SECRET_FIELDS).limit(500).lean<RoundRow[]>().exec();
    for (const round of due) { await advance(round, await loadTable(round.tableId), now); touched += 1; }
    const pending = await BlackjackBet.find({ status: 'pending' }).limit(500).exec();
    for (const bet of pending) {
      const round = Types.ObjectId.isValid(bet.roundId) ? await loadRound(bet.roundId) : null;
      await recoverPending(bet, round, now);
      touched += 1;
    }
    const openRounds = await BlackjackBet.distinct('roundId', { status: 'open' }).exec();
    for (const roundId of openRounds) {
      const round = Types.ObjectId.isValid(roundId) ? await loadRound(roundId) : null;
      if (round) { const moved = await advance(round, await loadTable(round.tableId), now); if (moved.phase === 'settled') touched += 1; }
    }
    return touched;
  },

  /** Ops: per day, rounds, hands, bets, players, Ember staked and paid back by bet kind, the biggest payout. */
  async dailyStats(days = 14) {
    const since = new Date(Date.now() - Math.min(90, Math.max(1, days)) * 86_400_000);
    const day = (field: string) => ({ $dateToString: { format: '%Y-%m-%d', date: field, timezone: 'Asia/Ho_Chi_Minh' } });
    const [bets, rounds, open] = await Promise.all([
      BlackjackBet.aggregate<{ _id: string; bets: number; staked: number; paid: number; maxPaid: number; players: Types.ObjectId[]; byKind: { kind: string; amount: number; payout: number }[] }>([
        { $match: { status: 'settled', createdAt: { $gte: since } } },
        { $group: {
          _id: day('$createdAt'), bets: { $sum: 1 }, staked: { $sum: '$amount' }, paid: { $sum: '$payout' }, maxPaid: { $max: '$payout' }, players: { $addToSet: '$userId' },
          byKind: { $push: { kind: '$kind', amount: '$amount', payout: '$payout' } },
        } },
      ]).option({ maxTimeMS: 5000 }).exec(),
      BlackjackRound.aggregate<{ _id: string; rounds: number; hands: number; tables: string[] }>([
        { $match: { phase: 'settled', settledAt: { $gte: since } } },
        { $group: { _id: day('$settledAt'), rounds: { $sum: 1 }, hands: { $sum: { $size: { $ifNull: ['$hands', []] } } }, tables: { $addToSet: '$tableId' } } },
      ]).option({ maxTimeMS: 5000 }).exec(),
      BlackjackTable.countDocuments({ status: 'open' }).exec(),
    ]);
    const dates = [...new Set([...bets.map(row => row._id), ...rounds.map(row => row._id)])].sort().reverse();
    return {
      enabled: env.blackjack.enabled,
      openTables: open,
      rows: dates.map(date => {
        const row = bets.find(item => item._id === date);
        const played = rounds.find(item => item._id === date);
        const kinds: Record<string, { staked: number; paid: number }> = {};
        for (const item of row?.byKind ?? []) {
          const entry = kinds[item.kind] ?? { staked: 0, paid: 0 };
          entry.staked += item.amount;
          entry.paid += item.payout;
          kinds[item.kind] = entry;
        }
        return {
          day: date, rounds: played?.rounds ?? 0, hands: played?.hands ?? 0, tables: played?.tables.length ?? 0,
          bets: row?.bets ?? 0, players: row?.players.length ?? 0, staked: row?.staked ?? 0, paid: row?.paid ?? 0, maxPaid: row?.maxPaid ?? 0, byKind: kinds,
        };
      }),
    };
  },
};

export type BlackjackState = Awaited<ReturnType<typeof blackjackService.table>>;
