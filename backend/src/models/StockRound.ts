import { Schema, model, type Document, type Types } from 'mongoose';
import type { StockScript } from '../services/stock/logic.js';

/**
 * One Sàn Ember round (plan/EMBER_STOCK.md). The price path is drawn from `serverSeed` when the round opens and kept
 * unselected; the service shows the market's mood from `startAt`, the path point by point as the session runs, and
 * the close and the seed at `closeAt`. Every round has the same length, so its times are public from the start.
 */
export type StockRoundPhase = 'betting' | 'settled';

export interface StockRoundDoc extends Document {
  _id: Types.ObjectId;
  phase: StockRoundPhase;
  activeKey?: string;
  openAt: Date;
  lockAt: Date;
  startAt: Date;
  closeAt: Date;
  endsAt: Date;
  /** Kept with the round, so its points keep their times if the config changes. */
  sessionMs: number;
  settledAt: Date | null;
  seedCommit: string;
  serverSeed: string;
  algorithm: string;
  script: StockScript;
  createdAt: Date;
  updatedAt: Date;
}

/** Fields hidden until their mark; read them with `.select(STOCK_SECRET_FIELDS)`. */
export const STOCK_SECRET_FIELDS = '+serverSeed +script';

const schema = new Schema<StockRoundDoc>({
  phase: { type: String, enum: ['betting', 'settled'], required: true },
  activeKey: { type: String, unique: true, sparse: true },
  openAt: { type: Date, required: true },
  lockAt: { type: Date, required: true },
  startAt: { type: Date, required: true },
  closeAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  sessionMs: { type: Number, required: true, min: 1 },
  settledAt: { type: Date, default: null },
  seedCommit: { type: String, required: true },
  serverSeed: { type: String, required: true, select: false },
  algorithm: { type: String, required: true },
  script: { type: Schema.Types.Mixed, required: true, select: false },
}, { timestamps: true, versionKey: false, minimize: false });

schema.index({ phase: 1, closeAt: -1 });
schema.index({ closeAt: -1 });

export const StockRound = model<StockRoundDoc>('StockRound', schema);
