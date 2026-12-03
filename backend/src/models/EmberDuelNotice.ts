import { Schema, model, type Document, type Types } from 'mongoose';

export const EMBER_DUEL_NOTICE_KINDS = ['gift', 'announcement'] as const;
export type EmberDuelNoticeKind = (typeof EMBER_DUEL_NOTICE_KINDS)[number];

export interface EmberDuelNoticeDoc extends Document {
  _id: Types.ObjectId;
  kind: EmberDuelNoticeKind;
  title: string;
  body: string;
  packId: string | null;
  packCount: number | null;
  banner: boolean;
  actorId: Types.ObjectId;
  createdAt: Date;
  expiresAt: Date;
}

const schema = new Schema<EmberDuelNoticeDoc>({
  kind: { type: String, enum: EMBER_DUEL_NOTICE_KINDS, required: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  body: { type: String, required: true, trim: true, maxlength: 500 },
  packId: { type: String, default: null, maxlength: 40 },
  packCount: { type: Number, default: null, min: 1, max: 100 },
  banner: { type: Boolean, default: false },
  actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  createdAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });

schema.index({ expiresAt: 1 });
schema.index({ createdAt: -1 });
schema.index({ banner: 1, expiresAt: 1, createdAt: -1 });
schema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 86_400 });

export const EmberDuelNotice = model<EmberDuelNoticeDoc>('EmberDuelNotice', schema);
