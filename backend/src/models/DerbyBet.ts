import { Schema, model, type Document, type Types } from 'mongoose';
import { slipMovesField, type SlipMove } from '../services/shared/slipEdits.js';
import type { DerbyStakes } from '../services/derby/logic.js';

/**
 * One Derby Lửa slip: what a player put on Nhà, Hòa and Khách in one request (a chip, "Đặt lại" or "Gấp đôi").
 * A player may send several slips in a round; the service keeps Nhà and Khách from both being backed.
 */
export type DerbyBetStatus = 'pending' | 'open' | 'settled' | 'cancelled';
export type DerbyBetDecisionStatus = 'settled' | 'cancelled';

export interface DerbyBetDecision {
  status: DerbyBetDecisionStatus;
  credit: number;
  at: Date;
}

export interface DerbyBetDoc extends Document {
  _id: Types.ObjectId;
  operationId: string;
  fingerprint: string;
  expectedRevision: number;
  userId: Types.ObjectId;
  roundId: string;
  stakes: DerbyStakes;
  /** Sum of the stakes, debited at once. */
  amount: number;
  status: DerbyBetStatus;
  payout: number;
  decision: DerbyBetDecision | null;
  createdAt: Date;
  settledAt: Date | null;
  /** Moves of Ember between spots made while betting was open (plan/EMBER_SICBO.md, chips moved by drag). */
  moves?: SlipMove[];
}

const decisionSchema = new Schema<DerbyBetDecision>({
  status: { type: String, enum: ['settled', 'cancelled'], required: true },
  credit: { type: Number, required: true, min: 0 },
  at: { type: Date, required: true },
}, { _id: false });

const stakesSchema = new Schema<DerbyStakes>({
  home: { type: Number, required: true, min: 0 },
  draw: { type: Number, required: true, min: 0 },
  away: { type: Number, required: true, min: 0 },
}, { _id: false });

const schema = new Schema<DerbyBetDoc>({
  operationId: { type: String, required: true, unique: true },
  fingerprint: { type: String, required: true },
  expectedRevision: { type: Number, required: true, min: 0 },
  userId: { type: Schema.Types.ObjectId, required: true },
  roundId: { type: String, required: true },
  stakes: { type: stakesSchema, required: true },
  amount: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ['pending', 'open', 'settled', 'cancelled'], required: true, index: true },
  payout: { type: Number, required: true, min: 0, default: 0 },
  decision: { type: decisionSchema, default: null },
  settledAt: { type: Date, default: null },
  moves: slipMovesField,
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

schema.index({ userId: 1, createdAt: -1 });
schema.index({ roundId: 1, status: 1 });
schema.index({ userId: 1, roundId: 1 });

export const DerbyBet = model<DerbyBetDoc>('DerbyBet', schema);
