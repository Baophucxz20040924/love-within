import { Schema, model, type Document, type Types } from 'mongoose';

export type SportsMatchStatus = 'open' | 'closed';
export type SportsLeague = 'epl' | 'laliga';
export type SportsLeagueFilter = SportsLeague | 'all';

export interface SportsOdd {
  key: string;
  multiplier: number;
}

export interface SportsMatchDoc extends Document {
  _id: Types.ObjectId;
  espnEventId: string;
  sport: 'football';
  league: SportsLeague;
  homeTeam: string;
  awayTeam: string;
  stadium: string;
  kickoff: Date;
  odds: SportsOdd[];
  status: SportsMatchStatus;
  voided: boolean;
  scoreHome: number | null;
  scoreAway: number | null;
  winnerKey: string;
  winnerKeys: string[];
  isLive: boolean;
  betLocked: boolean;
  feedState?: string;
  syncedAt: Date | null;
  settledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const oddSchema = new Schema<SportsOdd>({
  key: { type: String, required: true },
  multiplier: { type: Number, required: true, min: 1.01 },
}, { _id: false });

const schema = new Schema<SportsMatchDoc>({
  espnEventId: { type: String, required: true, index: true },
  sport: { type: String, enum: ['football'], default: 'football', required: true },
  league: { type: String, enum: ['epl', 'laliga'], default: 'epl', required: true, index: true },
  homeTeam: { type: String, required: true, trim: true },
  awayTeam: { type: String, required: true, trim: true },
  stadium: { type: String, default: '' },
  kickoff: { type: Date, required: true, index: true },
  odds: { type: [oddSchema], default: [] },
  status: { type: String, enum: ['open', 'closed'], default: 'open', index: true },
  voided: { type: Boolean, default: false },
  scoreHome: { type: Number, default: null, min: 0 },
  scoreAway: { type: Number, default: null, min: 0 },
  winnerKey: { type: String, default: '' },
  winnerKeys: { type: [String], default: [] },
  isLive: { type: Boolean, default: false, index: true },
  betLocked: { type: Boolean, default: false, index: true },
  feedState: String,
  syncedAt: { type: Date, default: null },
  settledAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

schema.index({ league: 1, status: 1, kickoff: 1 });
schema.index({ league: 1, status: 1, betLocked: 1, isLive: 1, kickoff: 1 });
schema.index({ league: 1, espnEventId: 1 }, { unique: true });

export const SportsMatch = model<SportsMatchDoc>('SportsMatch', schema);
