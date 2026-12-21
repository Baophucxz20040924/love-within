import { Schema, model, type Document, type Types } from 'mongoose';
import type { Hand, LogEntry, Phase, Turn } from '../services/blackjack/logic.js';

/**
 * One round at an Ember Blackjack table (plan/EMBER_BLACKJACK.md §5.2). The shoe is not stored: it is rebuilt from
 * `serverSeed` (and `forced`, in test runs). The dealer's cards (the hole card among them), the seed and the shoe
 * position stay unselected; the service shows the hole card from `dealerAt` and the seed once the round is settled.
 *
 * Every change goes through `revision` (CAS). Bets join the round in the same write that counts them: `accepted`
 * lists every bet the round counts and `pot` sums them per seat; a bet missing from `accepted` is refunded.
 */
export interface SeatPot { main: number; pairs: number; plus3: number }

export interface BlackjackRoundDoc extends Document {
  _id: Types.ObjectId;
  tableId: string;
  /** The table's id while this is its current round (unique), unset once the next round opens. */
  activeKey?: string;
  phase: Phase;
  openAt: Date;
  /** The end of the betting window: set when the round opens, started over while nobody has bet. */
  bettingEndsAt: Date | null;
  dealtAt: Date | null;
  decideAt: Date | null;
  insuranceEndsAt: Date | null;
  turn: (Omit<Turn, 'endsAt'> & { endsAt: Date }) | null;
  dealerAt: Date | null;
  resultAt: Date | null;
  /** The next round may open from here (the result shows BLACKJACK_SHOW_MS). */
  endsAt: Date | null;
  settledAt: Date | null;
  peeked: boolean;
  seedCommit: string;
  serverSeed: string;
  algorithm: string;
  /** Test runs only: the ranks that lead the shoe. */
  forced: number[] | null;
  cursor: number;
  dealer: number[];
  hands: Hand[];
  /** Per seat (as a string key). */
  pot: Record<string, SeatPot>;
  /** Who holds each seat's bets this round (as a string key). */
  owners: Record<string, string>;
  accepted: string[];
  /** Players who pressed "Chia luôn": once everyone seated has bet and pressed it, the cards go out. */
  ready: string[];
  log: LogEntry[];
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}

/** Fields hidden from plain reads; load them with `.select(BLACKJACK_SECRET_FIELDS)`. */
export const BLACKJACK_SECRET_FIELDS = '+serverSeed +forced +cursor +dealer';

const schema = new Schema<BlackjackRoundDoc>({
  tableId: { type: String, required: true },
  activeKey: { type: String },
  phase: { type: String, enum: ['betting', 'insurance', 'playing', 'dealer', 'settled'], required: true },
  openAt: { type: Date, required: true },
  bettingEndsAt: { type: Date, default: null },
  dealtAt: { type: Date, default: null },
  decideAt: { type: Date, default: null },
  insuranceEndsAt: { type: Date, default: null },
  turn: { type: new Schema({ hand: { type: Number, required: true }, endsAt: { type: Date, required: true } }, { _id: false }), default: null },
  dealerAt: { type: Date, default: null },
  resultAt: { type: Date, default: null },
  endsAt: { type: Date, default: null },
  settledAt: { type: Date, default: null },
  peeked: { type: Boolean, default: false },
  seedCommit: { type: String, required: true },
  serverSeed: { type: String, required: true, select: false },
  algorithm: { type: String, required: true },
  forced: { type: [Number], default: null, select: false },
  cursor: { type: Number, default: 0, select: false },
  dealer: { type: [Number], default: [], select: false },
  hands: { type: Schema.Types.Mixed, default: [] },
  pot: { type: Schema.Types.Mixed, default: {} },
  owners: { type: Schema.Types.Mixed, default: {} },
  accepted: { type: [String], default: [] },
  ready: { type: [String], default: [] },
  log: { type: Schema.Types.Mixed, default: [] },
  revision: { type: Number, required: true, min: 0, default: 0 },
}, { timestamps: true, versionKey: false, minimize: false });

schema.index({ activeKey: 1 }, { unique: true, partialFilterExpression: { activeKey: { $type: 'string' } } });
schema.index({ tableId: 1, createdAt: -1 });
schema.index({ phase: 1, settledAt: -1 });

export const BlackjackRound = model<BlackjackRoundDoc>('BlackjackRound', schema);
