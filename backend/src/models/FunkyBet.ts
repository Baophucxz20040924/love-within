import { Schema, model, type Document, type Types } from 'mongoose';
import { slipMovesField, type SlipMove } from '../services/shared/slipEdits.js';
import type { FunkyStakes } from '../services/funky/logic.js';

/** One Funky Ember slip: what a player put on each spot in one request (only spots with a stake are stored). */
export type FunkyBetStatus = 'pending' | 'open' | 'settled' | 'cancelled';
export type FunkyBetDecisionStatus = 'settled' | 'cancelled';

export interface FunkyBetDecision { status: FunkyBetDecisionStatus; credit: number; at: Date }

export interface FunkyBetDoc extends Document {
  _id: Types.ObjectId;
  operationId: string;
  fingerprint: string;
  expectedRevision: number;
  userId: Types.ObjectId;
  roundId: string;
  stakes: FunkyStakes;
  amount: number;
  status: FunkyBetStatus;
  payout: number;
  decision: FunkyBetDecision | null;
  createdAt: Date;
  settledAt: Date | null;
  /** Moves of Ember between spots made while betting was open (plan/EMBER_FUNKY.md, chips moved by drag). */
  moves?: SlipMove[];
}

const schema = new Schema<FunkyBetDoc>({
  operationId: { type: String, required: true, unique: true },
  fingerprint: { type: String, required: true },
  expectedRevision: { type: Number, required: true, min: 0 },
  userId: { type: Schema.Types.ObjectId, required: true },
  roundId: { type: String, required: true },
  // Checked by the service against the 17 spot names before it is stored.
  stakes: { type: Schema.Types.Mixed, required: true },
  amount: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ['pending', 'open', 'settled', 'cancelled'], required: true, index: true },
  payout: { type: Number, required: true, min: 0, default: 0 },
  decision: { type: new Schema<FunkyBetDecision>({
    status: { type: String, enum: ['settled', 'cancelled'], required: true },
    credit: { type: Number, required: true, min: 0 },
    at: { type: Date, required: true },
  }, { _id: false }), default: null },
  settledAt: { type: Date, default: null },
  moves: slipMovesField,
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false, minimize: false });

schema.index({ userId: 1, createdAt: -1 });
schema.index({ roundId: 1, status: 1 });
schema.index({ userId: 1, roundId: 1 });

export const FunkyBet = model<FunkyBetDoc>('FunkyBet', schema);
