import { Schema, model, type Document, type Types } from 'mongoose';
import type { IcefishScript } from '../services/icefish/logic.js';

/**
 * One Câu Cá Băng round (plan/EMBER_ICEFISH.md). The whole script (boosts, wheel stop, fishing game) is drawn from
 * `serverSeed` when the round opens and kept unselected; the service shows each part only from its mark (`revealAt`,
 * `spinAt`, `bonusAt`, `resultAt`). Times are fixed at creation from the kind of segment the wheel stops on.
 */
export type IcefishRoundPhase = 'betting' | 'settled';

export interface IcefishRoundDoc extends Document {
  _id: Types.ObjectId;
  phase: IcefishRoundPhase;
  activeKey?: string;
  openAt: Date;
  lockAt: Date;
  revealAt: Date;
  spinAt: Date;
  stopAt: Date;
  bonusAt: Date | null;
  resultAt: Date;
  endsAt: Date;
  settledAt: Date | null;
  seedCommit: string;
  serverSeed: string;
  algorithm: string;
  /** Kind of segment the wheel stops on (hidden like the script; used for the road and ops). */
  outcome: string;
  script: IcefishScript;
  createdAt: Date;
  updatedAt: Date;
}

/** Fields hidden until their mark; read them with `.select(ICEFISH_SECRET_FIELDS)`. */
export const ICEFISH_SECRET_FIELDS = '+serverSeed +script +outcome';

const schema = new Schema<IcefishRoundDoc>({
  phase: { type: String, enum: ['betting', 'settled'], required: true },
  activeKey: { type: String, unique: true, sparse: true },
  openAt: { type: Date, required: true },
  lockAt: { type: Date, required: true },
  revealAt: { type: Date, required: true },
  spinAt: { type: Date, required: true },
  stopAt: { type: Date, required: true },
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

export const IcefishRound = model<IcefishRoundDoc>('IcefishRound', schema);