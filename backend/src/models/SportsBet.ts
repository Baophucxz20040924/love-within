import { Schema, model, type Document, type Types } from 'mongoose';

export type SportsBetStatus = 'pending' | 'open' | 'won' | 'lost' | 'cancelled';
export interface SportsBetDecision {
  status: 'won' | 'lost' | 'cancelled';
  credit: number;
  at: Date;
}

export interface SportsBetDoc extends Document {
  _id: Types.ObjectId;
  operationId: string;
  fingerprint: string;
  expectedRevision: number;
  userId: Types.ObjectId;
  matchId: Types.ObjectId;
  pickKey: string;
  amount: number;
  multiplier: number;
  /** Taken on an in-play price while the match was running (Valorant). */
  inPlay: boolean;
  status: SportsBetStatus;
  payout: number;
  createdAt: Date;
  settledAt: Date | null;
  decision: SportsBetDecision | null;
}

const schema = new Schema<SportsBetDoc>({
  operationId: { type: String, required: true, unique: true, index: true },
  fingerprint: { type: String, required: true },
  expectedRevision: { type: Number, min: 0, required: true },
  userId: { type: Schema.Types.ObjectId, required: true, index: true },
  matchId: { type: Schema.Types.ObjectId, ref: 'SportsMatch', required: true, index: true },
  pickKey: { type: String, required: true, trim: true },
  amount: { type: Number, required: true, min: 1 },
  multiplier: { type: Number, required: true, min: 1.01 },
  inPlay: { type: Boolean, default: false },
  status: { type: String, enum: ['pending', 'open', 'won', 'lost', 'cancelled'], default: 'pending', index: true },
  payout: { type: Number, default: 0, min: 0 },
  settledAt: { type: Date, default: null },
  decision: { type: new Schema<SportsBetDecision>({
    status: { type: String, enum: ['won', 'lost', 'cancelled'], required: true },
    credit: { type: Number, min: 0, required: true },
    at: { type: Date, required: true },
  }, { _id: false }), default: null },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

schema.index({ userId: 1, createdAt: -1 });
schema.index({ matchId: 1, status: 1 });

export const SportsBet = model<SportsBetDoc>('SportsBet', schema);
