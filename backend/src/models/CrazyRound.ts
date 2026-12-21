import { Schema, model, type Document, type Types } from 'mongoose';
import type { CrazyScript } from '../services/crazy/logic.js';

/**
 * One Crazy Ember round (plan/EMBER_WHEEL.md). The whole script (multiplier slot, wheel stop, bonus game) is drawn
 * from `serverSeed` when the round opens and kept unselected; the service shows each part only from its mark
 * (`revealAt`, `pickEndsAt`, `resultAt`). Times are fixed at creation from the script's length.
 */
export type CrazyRoundPhase = 'betting' | 'settled';

export interface CrazyRoundDoc extends Document {
  _id: Types.ObjectId;
  phase: CrazyRoundPhase;
  activeKey?: string;
  openAt: Date;
  lockAt: Date;
  revealAt: Date;
  stopAt: Date;
  bonusAt: Date | null;
  pickEndsAt: Date | null;
  resultAt: Date;
  endsAt: Date;
  settledAt: Date | null;
  seedCommit: string;
  serverSeed: string;
  algorithm: string;
  /** Kind of segment the wheel stops on (hidden like the script; used for the road and ops). */
  outcome: string;
  script: CrazyScript;
  createdAt: Date;
  updatedAt: Date;
}

/** Fields hidden until their mark; read them with `.select(CRAZY_SECRET_FIELDS)`. */
export const CRAZY_SECRET_FIELDS = '+serverSeed +script +outcome';

const schema = new Schema<CrazyRoundDoc>({
  phase: { type: String, enum: ['betting', 'settled'], required: true },
  activeKey: { type: String, unique: true, sparse: true },
  openAt: { type: Date, required: true },
  lockAt: { type: Date, required: true },
  revealAt: { type: Date, required: true },
  stopAt: { type: Date, required: true },
  bonusAt: { type: Date, default: null },
  pickEndsAt: { type: Date, default: null },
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

export const CrazyRound = model<CrazyRoundDoc>('CrazyRound', schema);
