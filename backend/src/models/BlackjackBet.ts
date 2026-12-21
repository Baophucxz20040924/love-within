import { Schema, model, type Document, type Types } from 'mongoose';

/**
 * One Ember Blackjack debit (plan/EMBER_BLACKJACK.md §5.2): a main bet or a side bet on a seat, or a double, a split
 * or an insurance on a hand. Money moves like Derby Lửa and Crazy Ember: a ticket on CardGamePlayer with the debit
 * (revision fence), then a two-step decide-and-finish payout or refund.
 */
export type BlackjackBetKind = 'main' | 'pairs' | 'plus3' | 'double' | 'split' | 'insurance';
export const BLACKJACK_BET_KINDS: readonly BlackjackBetKind[] = ['main', 'pairs', 'plus3', 'double', 'split', 'insurance'];
export type BlackjackBetStatus = 'pending' | 'open' | 'settled' | 'cancelled';
export type BlackjackBetDecisionStatus = 'settled' | 'cancelled';

export interface BlackjackBetDecision { status: BlackjackBetDecisionStatus; credit: number; at: Date }

export interface BlackjackBetDoc extends Document {
  _id: Types.ObjectId;
  operationId: string;
  fingerprint: string;
  expectedRevision: number;
  /** Doubles, splits and insurance: the round revision the move was made on (it can only apply to that one). */
  roundRevision: number | null;
  userId: Types.ObjectId;
  tableId: string;
  roundId: string;
  seat: number;
  /** Doubles, splits and insurance: the hand they belong to (a split: the new hand). */
  hand: number | null;
  kind: BlackjackBetKind;
  amount: number;
  status: BlackjackBetStatus;
  payout: number;
  decision: BlackjackBetDecision | null;
  createdAt: Date;
  settledAt: Date | null;
}

const schema = new Schema<BlackjackBetDoc>({
  operationId: { type: String, required: true, unique: true },
  fingerprint: { type: String, required: true },
  expectedRevision: { type: Number, required: true, min: 0 },
  roundRevision: { type: Number, default: null },
  userId: { type: Schema.Types.ObjectId, required: true },
  tableId: { type: String, required: true },
  roundId: { type: String, required: true },
  seat: { type: Number, required: true, min: 0 },
  hand: { type: Number, default: null },
  kind: { type: String, enum: BLACKJACK_BET_KINDS, required: true },
  amount: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ['pending', 'open', 'settled', 'cancelled'], required: true, index: true },
  payout: { type: Number, required: true, min: 0, default: 0 },
  decision: { type: new Schema<BlackjackBetDecision>({
    status: { type: String, enum: ['settled', 'cancelled'], required: true },
    credit: { type: Number, required: true, min: 0 },
    at: { type: Date, required: true },
  }, { _id: false }), default: null },
  settledAt: { type: Date, default: null },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

schema.index({ roundId: 1, status: 1 });
schema.index({ userId: 1, roundId: 1 });
schema.index({ userId: 1, tableId: 1, createdAt: -1 });

export const BlackjackBet = model<BlackjackBetDoc>('BlackjackBet', schema);
