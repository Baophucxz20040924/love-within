import { Schema, model, type Document, type Types } from 'mongoose';

export type SlotSeedStatus = 'active' | 'revealed';

/**
 * One provably fair seed pair per player. The server seed stays hidden (`select: false`) while the pair is active;
 * only its SHA-256 commit is public. Rotating reveals the old seed so every spin made with it can be recomputed.
 */
export interface SlotSeedDoc extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  serverSeed: string;
  commit: string;
  clientSeed: string;
  status: SlotSeedStatus;
  algorithm: string;
  /** Spins made with this pair, fixed at rotation. Nonces 0..nonceEnd-1 belong to it. */
  nonceEnd: number | null;
  createdAt: Date;
  revealedAt: Date | null;
}

const schema = new Schema<SlotSeedDoc>({
  userId: { type: Schema.Types.ObjectId, required: true, index: true },
  serverSeed: { type: String, required: true, select: false },
  commit: { type: String, required: true },
  clientSeed: { type: String, required: true },
  status: { type: String, enum: ['active', 'revealed'], required: true },
  algorithm: { type: String, required: true },
  nonceEnd: { type: Number, default: null, min: 0 },
  revealedAt: { type: Date, default: null },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

schema.index({ userId: 1, createdAt: -1 });

export const SlotSeed = model<SlotSeedDoc>('SlotSeed', schema);
