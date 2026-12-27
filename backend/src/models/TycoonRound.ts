import { Schema, model, type Document, type Types } from 'mongoose';
import type { TycoonScript } from '../services/tycoon/logic.js';

/**
 * One Tỷ Phú Ember round (plan/EMBER_TYCOON.md). The whole script (the stops, the Cơ Hội cards, the board game) is
 * drawn from `serverSeed` when the round opens and kept unselected; the service shows each part only from its mark
 * (`spinAt`, `chanceAt`, `respinAt`, `chance2At`, `bonusAt`, `resultAt`). Times are fixed at creation from the script.
 */
export type TycoonRoundPhase = 'betting' | 'settled';

export interface TycoonRoundDoc extends Document {
  _id: Types.ObjectId;
  phase: TycoonRoundPhase;
  activeKey?: string;
  openAt: Date;
  lockAt: Date;
  spinAt: Date;
  stopAt: Date;
  /** The first stop's Cơ Hội card turns over. */
  chanceAt: Date | null;
  /** The respin after a multiplier card, and its stop. */
  respinAt: Date | null;
  restopAt: Date | null;
  /** The respin stopped on Cơ Hội again: its cash card turns over. */
  chance2At: Date | null;
  bonusAt: Date | null;
  resultAt: Date;
  endsAt: Date;
  settledAt: Date | null;
  seedCommit: string;
  serverSeed: string;
  algorithm: string;
  /** The last stop (hidden like the script; used for the road and ops). */
  outcome: string;
  script: TycoonScript;
  createdAt: Date;
  updatedAt: Date;
}

/** Fields hidden until their mark; read them with `.select(TYCOON_SECRET_FIELDS)`. */
export const TYCOON_SECRET_FIELDS = '+serverSeed +script +outcome';

const schema = new Schema<TycoonRoundDoc>({
  phase: { type: String, enum: ['betting', 'settled'], required: true },
  activeKey: { type: String, unique: true, sparse: true },
  openAt: { type: Date, required: true },
  lockAt: { type: Date, required: true },
  spinAt: { type: Date, required: true },
  stopAt: { type: Date, required: true },
  chanceAt: { type: Date, default: null },
  respinAt: { type: Date, default: null },
  restopAt: { type: Date, default: null },
  chance2At: { type: Date, default: null },
  bonusAt: { type: Date, default: null },
  resultAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  settledAt: { type: Date, default: null },
  seedCommit: { type: String, required: true },
  serverSeed: { type: String, required: true, select: false },
  algorithm: { type: String, required: true },
  outcome: { type: String, required: true, select: false },
  script: { type: Schema.Types.Mixed, required: true, select: false },
}, { timestamps: true, versionKey: false, minimize: false });

schema.index({ phase: 1, resultAt: -1 });

export const TycoonRound = model<TycoonRoundDoc>('TycoonRound', schema);