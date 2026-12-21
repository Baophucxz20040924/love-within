import { Schema, model, type Document, type Types } from 'mongoose';

/**
 * A shared Ember Blackjack table (plan/EMBER_BLACKJACK.md §4): `BLACKJACK_TABLE_SEATS` boxes, each player up to
 * `BLACKJACK_SEATS_PER_PLAYER` of them, at one table at a time. Tables are numbered 1, 2, 3… while open (`numberKey`
 * is unique among open tables, unset when the table closes so the number can be used again). A table closes when
 * its last player leaves. Seat changes go through `revision` (CAS); `seen` (last request per player) and `misses`
 * (dealt rounds in a row without a bet) are written outside it.
 */
export interface BlackjackSeat { index: number; userId: Types.ObjectId; joinedAt: Date }

export interface BlackjackTableDoc extends Document {
  _id: Types.ObjectId;
  number: number;
  numberKey?: string;
  seats: BlackjackSeat[];
  /** userId → the player's last request at this table. */
  seen: Record<string, Date>;
  /** userId → dealt rounds in a row the player sat through without a bet. */
  misses: Record<string, number>;
  status: 'open' | 'closed';
  closedAt: Date | null;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}

const seat = new Schema<BlackjackSeat>({
  index: { type: Number, required: true, min: 0 },
  userId: { type: Schema.Types.ObjectId, required: true },
  joinedAt: { type: Date, required: true },
}, { _id: false });

const schema = new Schema<BlackjackTableDoc>({
  number: { type: Number, required: true, min: 1 },
  numberKey: { type: String },
  seats: { type: [seat], default: [] },
  seen: { type: Schema.Types.Mixed, default: {} },
  misses: { type: Schema.Types.Mixed, default: {} },
  status: { type: String, enum: ['open', 'closed'], required: true },
  closedAt: { type: Date, default: null },
  revision: { type: Number, required: true, min: 0, default: 0 },
}, { timestamps: true, versionKey: false, minimize: false });

schema.index({ numberKey: 1 }, { unique: true, partialFilterExpression: { numberKey: { $type: 'string' } } });
schema.index({ status: 1, number: 1 });
schema.index({ 'seats.userId': 1, status: 1 });

export const BlackjackTable = model<BlackjackTableDoc>('BlackjackTable', schema);
