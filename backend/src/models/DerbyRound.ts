import { Schema, model, type Document, type Types } from 'mongoose';
import type { DerbySide } from '../services/derby/logic.js';

/**
 * One Derby Lửa round (plan/EMBER_DERBY.md). Times are fixed when the round opens: betting until `lockAt`, cards
 * revealed at `revealAt`, the next round may open from `endsAt`. The cards are dealt at creation from `serverSeed`
 * and stay unselected (like the seed) until the reveal.
 */
export type DerbyRoundPhase = 'betting' | 'settled';

export interface DerbyRoundDoc extends Document {
  _id: Types.ObjectId;
  phase: DerbyRoundPhase;
  /** "active" while this is the round on the table; unset when the next one may open. */
  activeKey?: string;
  openAt: Date;
  lockAt: Date;
  revealAt: Date;
  endsAt: Date;
  settledAt: Date | null;
  seedCommit: string;
  serverSeed: string;
  algorithm: string;
  homeRank: number;
  awayRank: number;
  winner: DerbySide;
  createdAt: Date;
  updatedAt: Date;
}

/** Fields hidden until the reveal; read them with `.select(DERBY_SECRET_FIELDS)`. */
export const DERBY_SECRET_FIELDS = '+serverSeed +homeRank +awayRank +winner';

const schema = new Schema<DerbyRoundDoc>({
  phase: { type: String, enum: ['betting', 'settled'], required: true },
  activeKey: { type: String, unique: true, sparse: true },
  openAt: { type: Date, required: true },
  lockAt: { type: Date, required: true },
  revealAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  settledAt: { type: Date, default: null },
  seedCommit: { type: String, required: true },
  serverSeed: { type: String, required: true, select: false },
  algorithm: { type: String, required: true },
  homeRank: { type: Number, required: true, min: 0, max: 12, select: false },
  awayRank: { type: Number, required: true, min: 0, max: 12, select: false },
  winner: { type: String, enum: ['home', 'draw', 'away'], required: true, select: false },
}, { timestamps: true, versionKey: false });

schema.index({ phase: 1, revealAt: -1 });

export const DerbyRound = model<DerbyRoundDoc>('DerbyRound', schema);
