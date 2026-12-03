import { Schema, model } from 'mongoose';
import type { LogEvent, MatchState } from '../services/cardGame/engine/types.js';
import type { DeckInput } from '../services/cardGame/engine/engine.js';

/** Engine events of one revision, stored raw (absolute sides, side tokens in text) and rendered per viewer on read. */
export interface DuelLogEntry { revision: number; list: LogEvent[] }

export interface Duel {
  _id: string;
  ruleVersion: number;
  setVersion?: string;
  balanceVersion?: number;
  participants: string[]; // sender first, recipient second
  pair: string;
  status: 'pending' | 'active' | 'closed';
  offeredDeck: DeckInput | null;
  state: MatchState | null;
  revision: number;
  createdAt: Date;
  expiresAt: Date;
  creationKey: string;
  receipts: { actor: string; id: string; hash: string }[];
  /** Recent revisions only: lets the waiting player replay the opponent's turn. */
  events?: DuelLogEntry[];
}

// Accept promotes the invitation in place. The multikey index reserves both seats in that same write.
const schema = new Schema<Duel>({
  _id: String, participants: { type: [String], required: true }, pair: { type: String, required: true },
  ruleVersion: Number, setVersion: String, balanceVersion: Number, status: { type: String, enum: ['pending', 'active', 'closed'], required: true },
  offeredDeck: Schema.Types.Mixed, state: Schema.Types.Mixed, revision: Number,
  createdAt: Date, expiresAt: Date, creationKey: { type: String, unique: true }, receipts: { type: Schema.Types.Mixed, default: [] },
  events: { type: Schema.Types.Mixed, default: [] },
}, { versionKey: false, minimize: false });
schema.index({ participants: 1 }, { unique: true, partialFilterExpression: { status: 'active' } });
schema.index({ pair: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });
schema.index({ participants: 1, status: 1, expiresAt: 1 });
export const CardGameMatch = model<Duel>('CardGameMatch', schema);
