import { Schema, model, type Document, type Types } from 'mongoose';

export type SlotSpinStatus = 'pending' | 'settled' | 'void';

export type SlotSpinGame = 'forge' | 'mist' | 'avia';
export type SlotSpinMode = 'base' | 'ante' | 'buy';

/**
 * One Ember Slot spin, of either game. Created `pending` with its full script before the single atomic Ember write,
 * then `settled` once the player's balance, revision and seed nonce moved together, or `void` when that write lost
 * (stale revision, not enough Ember, nonce taken). Kept 90 days; CardGameLog is the long-term Ember trail.
 * Rows from before the lobby have no `game`, `mode` or `stake`: they are Lò Rèn base spins staking `bet`.
 */
export interface SlotSpinDoc extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  operationId: string;
  fingerprint: string;
  expectedRevision: number;
  seedId: Types.ObjectId;
  nonce: number;
  game?: SlotSpinGame;
  mode?: SlotSpinMode;
  /** Bet level the paytable applies to. */
  bet: number;
  /** Ember actually debited: `bet`, 1.25x for Ante, 100x for a bought feature. */
  stake?: number;
  payout: number;
  maxMultiplier: number;
  freeSpins: number;
  capped: boolean;
  mathVersion: string;
  mathHash: string;
  /** SlotSpinResult (Lò Rèn) or MistSpinResult (Sương Đen) from the engine, stored as-is. */
  script: unknown;
  status: SlotSpinStatus;
  createdAt: Date;
  settledAt: Date | null;
}

const schema = new Schema<SlotSpinDoc>({
  userId: { type: Schema.Types.ObjectId, required: true, index: true },
  operationId: { type: String, required: true, unique: true },
  fingerprint: { type: String, required: true },
  expectedRevision: { type: Number, required: true, min: 0 },
  seedId: { type: Schema.Types.ObjectId, required: true },
  nonce: { type: Number, required: true, min: 0 },
  game: { type: String, enum: ['forge', 'mist', 'avia'] },
  mode: { type: String, enum: ['base', 'ante', 'buy'] },
  bet: { type: Number, required: true, min: 1 },
  stake: { type: Number, min: 1 },
  payout: { type: Number, required: true, min: 0 },
  maxMultiplier: { type: Number, required: true, min: 0 },
  freeSpins: { type: Number, required: true, min: 0 },
  capped: { type: Boolean, required: true, default: false },
  mathVersion: { type: String, required: true },
  mathHash: { type: String, required: true },
  script: { type: Schema.Types.Mixed, required: true },
  status: { type: String, enum: ['pending', 'settled', 'void'], required: true, index: true },
  settledAt: { type: Date, default: null },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false, minimize: false });

/** One nonce per seed: two concurrent spins can never both claim the same random stream. Void spins free their nonce. */
schema.index({ seedId: 1, nonce: 1 }, { unique: true, partialFilterExpression: { status: { $in: ['pending', 'settled'] } } });
schema.index({ userId: 1, createdAt: -1 });
schema.index({ userId: 1, game: 1, createdAt: -1 });
schema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });

export const SlotSpin = model<SlotSpinDoc>('SlotSpin', schema);
