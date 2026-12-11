import { Schema, model } from 'mongoose';

interface FeedCheckpoint {
  _id: string;
  windowStartedAt?: Date;
  lastAttemptAt?: Date;
  lastSuccessAt?: Date;
  expiresAt?: Date;
}

// One schedule clock for EPL and one fetch checkpoint per UTC scoreboard date, including empty dates.
const schema = new Schema<FeedCheckpoint>({
  _id: { type: String, required: true },
  windowStartedAt: Date,
  lastAttemptAt: Date,
  lastSuccessAt: Date,
  expiresAt: { type: Date, expires: 0 },
}, { versionKey: false });

export const SportsFeedCheckpoint = model<FeedCheckpoint>('SportsFeedCheckpoint', schema);
