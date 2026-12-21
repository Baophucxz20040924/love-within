import { Schema, model, type Document, type Types } from 'mongoose';

/** A player's choice in Săn Rương (a chest, 0..107) or Lò Lửa Lớn (a flapper, 0..2), made during the pick window. */
export interface CrazyPickDoc extends Document {
  _id: Types.ObjectId;
  roundId: string;
  userId: Types.ObjectId;
  kind: 'chest' | 'flap';
  value: number;
  updatedAt: Date;
}

const schema = new Schema<CrazyPickDoc>({
  roundId: { type: String, required: true },
  userId: { type: Schema.Types.ObjectId, required: true },
  kind: { type: String, enum: ['chest', 'flap'], required: true },
  value: { type: Number, required: true, min: 0 },
}, { timestamps: { createdAt: false, updatedAt: true }, versionKey: false });

schema.index({ roundId: 1, userId: 1, kind: 1 }, { unique: true });

export const CrazyPick = model<CrazyPickDoc>('CrazyPick', schema);
