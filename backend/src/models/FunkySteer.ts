import { Schema, model, type Types } from 'mongoose';

/**
 * A player an operator steers Funky Ember away from (opsFunkySteer.service.ts; plan/cli-ember.md, mục 9): in the next
 * `rounds` rounds they bet on, the wheel avoids the spots they backed. One per player (`_id` is the user); setting it
 * again starts over.
 */
export interface FunkySteerDoc {
  _id: Types.ObjectId;
  rounds: number;
  /** Ids of the rounds done so far. A round the player did not bet on does not count. */
  played: string[];
  /** Rounds that open after this are steered. */
  createdAt: Date;
  stoppedAt: Date | null;
}

const schema = new Schema<FunkySteerDoc>({
  _id: { type: Schema.Types.ObjectId, required: true },
  rounds: { type: Number, required: true, min: 1 },
  played: { type: [String], default: [] },
  createdAt: { type: Date, required: true },
  stoppedAt: { type: Date, default: null },
}, { versionKey: false });

export const FunkySteer = model<FunkySteerDoc>('FunkySteer', schema);
