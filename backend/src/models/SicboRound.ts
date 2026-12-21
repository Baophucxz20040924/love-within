import { Schema, model, type Document, type Types } from 'mongoose';
import type { SicboScript } from '../services/sicbo/logic.js';

/**
 * One Sicbo Ember round (plan/EMBER_SICBO.md). The dice and the lightning strikes are drawn from `serverSeed` when the
 * round opens and kept unselected; the service shows the strikes from `revealAt`, the dice and the seed from `landAt`
 * (under the bowl; it opens by itself at `resultAt`). Every round has the same length, so its times are public from
 * the start.
 */
export type SicboRoundPhase = 'betting' | 'settled';

export interface SicboRoundDoc extends Document {
  _id: Types.ObjectId;
  phase: SicboRoundPhase;
  activeKey?: string;
  openAt: Date;
  lockAt: Date;
  revealAt: Date;
  rollAt: Date;
  landAt: Date;
  resultAt: Date;
  endsAt: Date;
  settledAt: Date | null;
  seedCommit: string;
  serverSeed: string;
  algorithm: string;
  script: SicboScript;
  createdAt: Date;
  updatedAt: Date;
}

/** Fields hidden until their mark; read them with `.select(SICBO_SECRET_FIELDS)`. */
export const SICBO_SECRET_FIELDS = '+serverSeed +script';

const schema = new Schema<SicboRoundDoc>({
  phase: { type: String, enum: ['betting', 'settled'], required: true },
  activeKey: { type: String, unique: true, sparse: true },
  openAt: { type: Date, required: true },
  lockAt: { type: Date, required: true },
  revealAt: { type: Date, required: true },
  rollAt: { type: Date, required: true },
  landAt: { type: Date, required: true },
  resultAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  settledAt: { type: Date, default: null },
  seedCommit: { type: String, required: true },
  serverSeed: { type: String, required: true, select: false },
  algorithm: { type: String, required: true },
  script: { type: Schema.Types.Mixed, required: true, select: false },
}, { timestamps: true, versionKey: false, minimize: false });

schema.index({ phase: 1, resultAt: -1 });
schema.index({ landAt: -1 });

export const SicboRound = model<SicboRoundDoc>('SicboRound', schema);
