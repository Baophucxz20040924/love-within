import { Schema, model, type Document, type Types } from 'mongoose';

/** A player's choice in Quầy Lửa (a glass, 0..2) or Leo Thang (a ladder, 0..2), made during the pick window. */
export interface FunkyPickDoc extends Document {
  _id: Types.ObjectId;
  roundId: string;
  userId: Types.ObjectId;
  kind: 'glass' | 'ladder';
  value: number;
  updatedAt: Date;
}

const schema = new Schema<FunkyPickDoc>({
  roundId: { type: String, required: true },
  userId: { type: Schema.Types.ObjectId, required: true },
  kind: { type: String, enum: ['glass', 'ladder'], required: true },
  value: { type: Number, required: true, min: 0 },
}, { timestamps: { createdAt: false, updatedAt: true }, versionKey: false });

schema.index({ roundId: 1, userId: 1, kind: 1 }, { unique: true });

export const FunkyPick = model<FunkyPickDoc>('FunkyPick', schema);
