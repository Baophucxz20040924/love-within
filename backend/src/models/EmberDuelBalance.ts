import { Schema, model, type Types } from 'mongoose';
import type { CardBalanceOverride } from '../config/cardGame/cards.js';

export interface EmberDuelCardOverride extends CardBalanceOverride {
  cardId: string;
}

export interface EmberDuelBalanceDocument {
  _id: string;
  set: string;
  version: number;
  overrides: EmberDuelCardOverride[];
  actorId: Types.ObjectId;
  cardId: string;
  action: 'save' | 'reset';
  createdAt: Date;
}

const overrideSchema = new Schema<EmberDuelCardOverride>({
  cardId: { type: String, required: true },
  cost: { type: Number, min: 1 },
  attack: { type: Number, min: 0 },
  health: { type: Number, min: 1 },
}, { _id: false });

// Every published revision also records its author and operation in the same insert.
const schema = new Schema<EmberDuelBalanceDocument>({
  _id: { type: String, required: true },
  set: { type: String, required: true },
  version: { type: Number, required: true, min: 1 },
  overrides: { type: [overrideSchema], default: [] },
  actorId: { type: Schema.Types.ObjectId, required: true },
  cardId: { type: String, required: true },
  action: { type: String, enum: ['save', 'reset'], required: true },
  createdAt: { type: Date, default: Date.now },
}, { versionKey: false, minimize: false, writeConcern: { w: 1, j: true } });
schema.index({ set: 1, version: -1 });
// Used when a new card-set version has not published its first balance revision yet.
schema.index({ createdAt: -1, version: -1 });

export const EmberDuelBalance = model<EmberDuelBalanceDocument>('EmberDuelBalance', schema);
