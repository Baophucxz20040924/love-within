import { Schema, model, type Document, type Types } from 'mongoose';
import type { FunkyScript } from '../services/funky/logic.js';

/**
 * One Funky Ember round (plan/EMBER_FUNKY.md). The whole script (stage lights, wheel stop, bonus game) is drawn from
 * `serverSeed` when the round opens and kept unselected; the service shows each part only from its mark (`revealAt`,
 * `spinAt`, `bonusAt`, `pickEndsAt`, `resultAt`). Times are fixed at creation from the script's length. An operator's
 * steer (models/FunkySteer.ts) can replace the script once, after betting closes and before anything of it shows.
 */
export type FunkyRoundPhase = 'betting' | 'settled';

export interface FunkyRoundDoc extends Document {
  _id: Types.ObjectId;
  phase: FunkyRoundPhase;
  activeKey?: string;
  openAt: Date;
  lockAt: Date;
  revealAt: Date;
  spinAt: Date;
  stopAt: Date;
  bonusAt: Date | null;
  pickEndsAt: Date | null;
  resultAt: Date;
  endsAt: Date;
  settledAt: Date | null;
  /** When the round was checked against the steered players (missing: nobody was steered). */
  steeredAt?: Date | null;
  seedCommit: string;
  serverSeed: string;
  algorithm: string;
  /** Kind of segment the wheel stops on (hidden like the script; used for the road and ops). */
  outcome: string;
  script: FunkyScript;
  createdAt: Date;
  updatedAt: Date;
}

/** Fields hidden until their mark; read them with `.select(FUNKY_SECRET_FIELDS)`. */
export const FUNKY_SECRET_FIELDS = '+serverSeed +script +outcome';

const schema = new Schema<FunkyRoundDoc>({
  phase: { type: String, enum: ['betting', 'settled'], required: true },
  activeKey: { type: String, unique: true, sparse: true },
  openAt: { type: Date, required: true },
  lockAt: { type: Date, required: true },
  revealAt: { type: Date, required: true },
  spinAt: { type: Date, required: true },
  stopAt: { type: Date, required: true },
  bonusAt: { type: Date, default: null },
  pickEndsAt: { type: Date, default: null },
  resultAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  settledAt: { type: Date, default: null },
  steeredAt: { type: Date },
  seedCommit: { type: String, required: true },
  serverSeed: { type: String, required: true, select: false },
  algorithm: { type: String, required: true },
  outcome: { type: String, required: true, select: false },
  script: { type: Schema.Types.Mixed, required: true, select: false },
}, { timestamps: true, versionKey: false, minimize: false });

schema.index({ phase: 1, resultAt: -1 });

export const FunkyRound = model<FunkyRoundDoc>('FunkyRound', schema);
