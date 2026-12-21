import { Schema, model, type Document, type Types } from 'mongoose';
import { slipMovesField, type SlipMove } from '../services/shared/slipEdits.js';
import type { CrazyStakes } from '../services/crazy/logic.js';

/** One Crazy Ember slip: what a player put on each of the eight spots in one request. */
export type CrazyBetStatus = 'pending' | 'open' | 'settled' | 'cancelled';
export type CrazyBetDecisionStatus = 'settled' | 'cancelled';

export interface CrazyBetDecision { status: CrazyBetDecisionStatus; credit: number; at: Date }

export interface CrazyBetDoc extends Document {
  _id: Types.ObjectId;
  operationId: string;
  fingerprint: string;
  expectedRevision: number;
  userId: Types.ObjectId;
  roundId: string;
  stakes: CrazyStakes;
  amount: number;
  status: CrazyBetStatus;
  payout: number;
  decision: CrazyBetDecision | null;
  createdAt: Date;
  settledAt: Date | null;
  /** Moves of Ember between spots made while betting was open (plan/EMBER_SICBO.md, chips moved by drag). */
  moves?: SlipMove[];
}

const stake = { type: Number, required: true, min: 0, default: 0 };
const schema = new Schema<CrazyBetDoc>({
  operationId: { type: String, required: true, unique: true },
  fingerprint: { type: String, required: true },
  expectedRevision: { type: Number, required: true, min: 0 },
  userId: { type: Schema.Types.ObjectId, required: true },
  roundId: { type: String, required: true },
  stakes: { type: new Schema({ 1: stake, 2: stake, 5: stake, 10: stake, coin: stake, chests: stake, pachinko: stake, crazy: stake }, { _id: false }), required: true },
  amount: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ['pending', 'open', 'settled', 'cancelled'], required: true, index: true },
  payout: { type: Number, required: true, min: 0, default: 0 },
  decision: { type: new Schema<CrazyBetDecision>({
    status: { type: String, enum: ['settled', 'cancelled'], required: true },
    credit: { type: Number, required: true, min: 0 },
    at: { type: Date, required: true },
  }, { _id: false }), default: null },
  settledAt: { type: Date, default: null },
  moves: slipMovesField,
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

schema.index({ userId: 1, createdAt: -1 });
schema.index({ roundId: 1, status: 1 });
schema.index({ userId: 1, roundId: 1 });

export const CrazyBet = model<CrazyBetDoc>('CrazyBet', schema);
