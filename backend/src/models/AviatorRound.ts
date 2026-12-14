import { Schema, model, type Document, type Types } from 'mongoose';

export type AviatorRoundPhase = 'waiting' | 'running' | 'crashed';

export interface AviatorRoundDoc extends Document {
  _id: Types.ObjectId;
  phase: AviatorRoundPhase;
  activeKey?: string;
  openAt: Date;
  startAt: Date;
  crashAt: Date;
  settledAt: Date | null;
  crashCents: number;
  seedCommit: string;
  serverSeed: string;
  nonce: number;
  algorithm: string;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<AviatorRoundDoc>({
  phase: { type: String, enum: ['waiting', 'running', 'crashed'], required: true, index: true },
  // A sparse unique key gives all API workers one active round without a process-local lock.
  activeKey: { type: String, unique: true, sparse: true },
  openAt: { type: Date, required: true },
  startAt: { type: Date, required: true },
  crashAt: { type: Date, required: true },
  settledAt: { type: Date, default: null, index: true },
  crashCents: { type: Number, required: true, min: 100 },
  seedCommit: { type: String, required: true },
  serverSeed: { type: String, required: true, select: false },
  nonce: { type: Number, required: true, min: 0 },
  algorithm: { type: String, required: true },
}, { timestamps: true, versionKey: false });

schema.index({ phase: 1, createdAt: -1 });

export const AviatorRound = model<AviatorRoundDoc>('AviatorRound', schema);
