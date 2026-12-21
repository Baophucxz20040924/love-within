import { Schema, type Model, type Types, type UpdateQuery } from 'mongoose';
import { AppError, Errors } from '../../utils/errors.js';

/**
 * Changing a round's slips while betting is open (Derby Lửa, Crazy Ember, Sicbo Ember): taking a slip back (its
 * Ember refunded through the game's own decide-and-finish step) and moving Ember from one spot to another. A move
 * changes no balance: each slip keeps its amount and only its spread over the spots changes, so the payout at the
 * result, worked out from the slips' stakes, follows the move.
 */
export interface SlipMove { op: string; from: string; to: string; amount: number }

/** Kept on a slip: the moves that touched it, so a retried move is not applied twice. */
export const slipMovesField = {
  type: [new Schema<SlipMove>({
    op: { type: String, required: true }, from: { type: String, required: true }, to: { type: String, required: true }, amount: { type: Number, required: true, min: 1 },
  }, { _id: false })],
  default: undefined,
};

interface EditableSlip {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  roundId: string;
  status: string;
  amount: number;
  stakes: object;
  moves?: SlipMove[];
}

const stakeOf = (slip: EditableSlip, spot: string) => Number((slip.stakes as Record<string, unknown>)[spot] ?? 0);

/**
 * Takes one slip back. Answers quietly for a slip already taken back (a retry). `refund` is the game's decision step
 * (cancelled, the whole amount back). The caller has checked that betting is still open.
 */
export async function withdrawSlip<T extends EditableSlip>(Bet: Model<T>, userId: Types.ObjectId, betId: string, refund: (bet: T) => Promise<unknown>): Promise<T> {
  const bet = await Bet.findOne({ _id: betId, userId }).exec();
  if (!bet) throw Errors.notFound('Không tìm thấy lần đặt này.');
  if (bet.status === 'cancelled') return bet;
  if (bet.status !== 'open') throw new AppError(409, 'BET_NOT_OPEN', bet.status === 'pending' ? 'Lần đặt này đang được xử lý, thử lại sau một chút.' : 'Lần đặt này đã khóa.');
  await refund(bet);
  return bet;
}

export interface MoveRequest {
  userId: Types.ObjectId;
  roundId: string;
  op: string;
  from: string;
  to: string;
  amount: number;
  minBet: number;
  /** Rejects a spread the game does not allow (Derby Lửa: Nhà and Khách together). Gets the totals after the move. */
  check?: (totals: Record<string, number>) => void;
}

/**
 * Moves `amount` of the player's Ember on `from` to `to`, across their open slips of the round (newest first). The
 * spot left behind keeps nothing or at least the minimum bet. A retry of the same operation moves only what is left.
 */
export async function moveStake<T extends EditableSlip>(Bet: Model<T>, spots: readonly string[], request: MoveRequest): Promise<void> {
  const { userId, roundId, op, from, to, amount, minBet } = request;
  if (from === to || !spots.includes(from) || !spots.includes(to)) throw Errors.unprocessable('Ô cược không hợp lệ.');
  if (!Number.isSafeInteger(amount) || amount < minBet) throw Errors.unprocessable(`Mỗi ô cược từ ${minBet} Ember.`);
  for (let attempt = 0; attempt < 5; attempt++) {
    const slips = await Bet.find({ userId, roundId, status: 'open' }).sort({ createdAt: -1, _id: -1 }).exec() as T[];
    const done = slips.flatMap(slip => slip.moves ?? []).filter(move => move.op === op).reduce((sum, move) => sum + move.amount, 0);
    let left = amount - done;
    if (left <= 0) return;
    if (done === 0) {
      const totals = Object.fromEntries(spots.map(spot => [spot, slips.reduce((sum, slip) => sum + stakeOf(slip, spot), 0)]));
      const remainder = totals[from]! - amount;
      if (remainder < 0) throw Errors.unprocessable('Ô này không còn đủ Ember để chuyển.');
      if (remainder > 0 && remainder < minBet) throw Errors.unprocessable(`Mỗi ô cược từ ${minBet} Ember.`);
      request.check?.({ ...totals, [from]: remainder, [to]: totals[to]! + amount });
    }
    let raced = false;
    for (const slip of slips) {
      const has = stakeOf(slip, from);
      if (has <= 0 || slip.moves?.some(move => move.op === op)) continue;
      const take = Math.min(has, left);
      const updated = await Bet.updateOne(
        { _id: slip._id, status: 'open', decision: null, [`stakes.${from}`]: has, 'moves.op': { $ne: op } },
        { $inc: { [`stakes.${from}`]: -take, [`stakes.${to}`]: take }, $push: { moves: { op, from, to, amount: take } } } as UpdateQuery<T>,
      ).exec();
      if (updated.modifiedCount !== 1) { raced = true; break; }
      left -= take;
      if (left === 0) return;
    }
    if (!raced) throw Errors.unprocessable('Ô này không còn đủ Ember để chuyển.');
  }
  throw Errors.conflict();
}

export interface RevertRequest {
  userId: Types.ObjectId;
  roundId: string;
  op: string;
  /** The move to undo. */
  revertOp: string;
  check?: (totals: Record<string, number>) => void;
}

/**
 * Undoes one earlier move exactly: every slip it touched gets back what it gave, so later undos (of the slips
 * themselves) find them as they were. Applied once per `op`, like a move.
 */
export async function revertMove<T extends EditableSlip>(Bet: Model<T>, spots: readonly string[], request: RevertRequest): Promise<void> {
  const { userId, roundId, op, revertOp } = request;
  for (let attempt = 0; attempt < 5; attempt++) {
    const slips = await Bet.find({ userId, roundId, status: 'open' }).exec() as T[];
    const touched = slips.flatMap(slip => (slip.moves ?? []).filter(move => move.op === revertOp).map(move => ({ slip, move })));
    if (!touched.length) throw Errors.unprocessable('Không còn lần chuyển này để hoàn tác.');
    const left = touched.filter(({ slip }) => !slip.moves?.some(move => move.op === op));
    if (!left.length) return;
    if (left.length === touched.length) {
      const totals = Object.fromEntries(spots.map(spot => [spot, slips.reduce((sum, slip) => sum + stakeOf(slip, spot), 0)]));
      for (const { move } of touched) { totals[move.to]! -= move.amount; totals[move.from]! += move.amount; }
      if (Object.values(totals).some(value => value < 0)) throw Errors.unprocessable('Không hoàn tác được lần chuyển này.');
      request.check?.(totals);
    }
    let raced = false;
    for (const { slip, move } of left) {
      const has = stakeOf(slip, move.to);
      if (has < move.amount) throw Errors.unprocessable('Không hoàn tác được lần chuyển này.');
      const updated = await Bet.updateOne(
        { _id: slip._id, status: 'open', decision: null, [`stakes.${move.to}`]: has, 'moves.op': { $ne: op } },
        { $inc: { [`stakes.${move.to}`]: -move.amount, [`stakes.${move.from}`]: move.amount }, $push: { moves: { op, from: move.to, to: move.from, amount: move.amount } } } as UpdateQuery<T>,
      ).exec();
      if (updated.modifiedCount !== 1) { raced = true; break; }
    }
    if (!raced) return;
  }
  throw Errors.conflict();
}

/** A move asked for by the client: Ember from one spot to another, or the exact undo of an earlier move. */
export type MoveChange = { from: string; to: string; amount: number } | { revert: string };
