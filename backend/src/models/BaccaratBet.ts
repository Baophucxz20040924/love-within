import { Schema, model, type Document, type Types } from 'mongoose';
import type { BaccaratStakes } from '../services/baccarat.logic.js';
import { slipMovesField, type SlipMove } from '../services/shared/slipEdits.js';
export type BaccaratBetDecisionStatus = 'settled' | 'cancelled';
export interface BaccaratBetDecision { status: BaccaratBetDecisionStatus; credit: number; at: Date }
export interface BaccaratBetDoc extends Document {
  _id: Types.ObjectId;
  operationId: string;
  fingerprint: string;
  expectedRevision: number;
  userId: Types.ObjectId;
  roundId: string;
  stakes: BaccaratStakes;
  amount: number;
  status: 'pending' | 'open' | 'settled' | 'cancelled';
  payout: number;
  decision: BaccaratBetDecision | null;
  createdAt: Date;
  settledAt: Date | null;
  moves?: SlipMove[];
}
const schema = new Schema<BaccaratBetDoc>({
  operationId: { type: String, required: true, unique: true },
  fingerprint: { type: String, required: true },
  expectedRevision: { type: Number, required: true, min: 0 },
  userId: { type: Schema.Types.ObjectId, required: true },
  roundId: { type: String, required: true },
  stakes: { type: Schema.Types.Mixed, required: true },
  amount: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ['pending', 'open', 'settled', 'cancelled'], required: true, index: true },
  payout: { type: Number, default: 0, min: 0 },
  decision: { type: new Schema<BaccaratBetDecision>({
    status: { type: String, enum: ['settled', 'cancelled'], required: true },
    credit: { type: Number, required: true, min: 0 },
    at: { type: Date, required: true },
  }, { _id: false }), default: null },
  createdAt: { type: Date, default: Date.now },
  settledAt: { type: Date, default: null },
  moves: slipMovesField,
}, { versionKey: false, minimize: false });
schema.index({ userId: 1, createdAt: -1 });
schema.index({ roundId: 1, status: 1 });
schema.index({ userId: 1, roundId: 1 });
export const BaccaratBet=model<BaccaratBetDoc>('BaccaratBet',schema);
