import { Schema, model, type Document, type Types } from 'mongoose';

export type AviatorBetStatus = 'pending' | 'open' | 'cashed_out' | 'lost' | 'cancelled';
export type AviatorBetDecisionStatus = Exclude<AviatorBetStatus, 'pending' | 'open'>;

export interface AviatorBetDecision {
  status: AviatorBetDecisionStatus;
  credit: number;
  multiplierCents: number;
  at: Date;
}

export interface AviatorBetDoc extends Document {
  _id: Types.ObjectId;
  operationId: string;
  fingerprint: string;
  expectedRevision: number;
  userId: Types.ObjectId;
  roundId: string;
  activeKey?: string;
  amount: number;
  autoCashoutCents: number | null;
  status: AviatorBetStatus;
  cashoutMultiplierCents: number | null;
  payout: number;
  decision: AviatorBetDecision | null;
  createdAt: Date;
  settledAt: Date | null;
}

const decisionSchema = new Schema<AviatorBetDecision>({
  status: { type: String, enum: ['cashed_out', 'lost', 'cancelled'], required: true },
  credit: { type: Number, required: true, min: 0 },
  multiplierCents: { type: Number, required: true, min: 0 },
  at: { type: Date, required: true },
}, { _id: false });

const schema = new Schema<AviatorBetDoc>({
  operationId: { type: String, required: true, unique: true },
  fingerprint: { type: String, required: true },
  expectedRevision: { type: Number, required: true, min: 0 },
  userId: { type: Schema.Types.ObjectId, required: true, index: true },
  roundId: { type: String, required: true, index: true },
  activeKey: { type: String, unique: true, sparse: true },
  amount: { type: Number, required: true, min: 1 },
  autoCashoutCents: { type: Number, default: null, min: 101 },
  status: { type: String, enum: ['pending', 'open', 'cashed_out', 'lost', 'cancelled'], required: true, index: true },
  cashoutMultiplierCents: { type: Number, default: null, min: 0 },
  payout: { type: Number, required: true, min: 0, default: 0 },
  decision: { type: decisionSchema, default: null },
  settledAt: { type: Date, default: null },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

schema.index({ userId: 1, createdAt: -1 });
schema.index({ roundId: 1, status: 1 });

export const AviatorBet = model<AviatorBetDoc>('AviatorBet', schema);
