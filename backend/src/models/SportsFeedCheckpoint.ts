import { Schema, model } from 'mongoose';

interface FeedCheckpoint {
  _id: string;
  windowStartedAt?: Date;
  lastAttemptAt?: Date;
  lastSuccessAt?: Date;
  expiresAt?: Date;
}

// Each league has one schedule clock and one fetch checkpoint per UTC scoreboard date, including empty dates.
// EPL keeps its historical unprefixed checkpoint ids for compatibility. New leagues use `<league>:<date>`.
const schema = new Schema<FeedCheckpoint>({
  _id: { type: String, required: true },
  windowStartedAt: Date,
  lastAttemptAt: Date,
  lastSuccessAt: Date,
  expiresAt: { type: Date, expires: 0 },
}, { versionKey: false });

export const SportsFeedCheckpoint = model<FeedCheckpoint>('SportsFeedCheckpoint', schema);
