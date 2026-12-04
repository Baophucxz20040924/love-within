import { Schema, model, type Types } from 'mongoose';

export type CardLogKind = 'onboard' | 'pack' | 'upgrade' | 'matchEnd' | 'ember' | 'adminGift';
/** Append-only audit trail for everything that changes Ember or the collection. Kept 180 days. */
export interface CardLog {
  userId: Types.ObjectId;
  kind: CardLogKind;
  operationId: string;
  payload: unknown;
  createdAt: Date;
}

const schema = new Schema<CardLog>({
  userId: { type: Schema.Types.ObjectId, required: true, index: true },
  kind: { type: String, required: true },
  operationId: { type: String, required: true, unique: true },
  payload: { type: Schema.Types.Mixed, default: null },
  createdAt: { type: Date, default: Date.now },
}, { versionKey: false });
schema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 3600 });
schema.index({ userId: 1, kind: 1, createdAt: -1 });
export const CardGameLog = model<CardLog>('CardGameLog', schema);
