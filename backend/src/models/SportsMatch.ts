import { Schema, model, type Document, type Types } from 'mongoose';

export type SportsMatchStatus = 'open' | 'closed';
export type SportsLeague = 'epl' | 'laliga' | 'valorant';
export type SportsKind = 'football' | 'valorant';
/** The football leagues, which share one room. Valorant has its own. */
export const FOOTBALL_LEAGUES = ['epl', 'laliga'] as const satisfies readonly SportsLeague[];
export type SportsLeagueFilter = SportsLeague | 'all';

/** Extra facts for an esports match, shown by the Valorant room. */
export interface SportsEsportInfo {
  /** Competition, e.g. VCT. */
  tournament: string;
  /** Season or region, e.g. Americas Kickoff. */
  series: string;
  /** Round, e.g. Group Stage. */
  stage: string;
  bestOf: number | null;
  homeTag: string;
  awayTag: string;
  homeLogo: string;
  awayLogo: string;
  /**
   * Why an ended match is still open: the map score is not a finished series, Polymarket has not resolved the
   * winner market yet, or its resolution disagrees with the score. Empty while nothing is held.
   */
  holdReason?: EsportHoldReason;
  /** Round score of every map from vlr.gg, home/away in Polymarket's order. Empty when vlr.gg has no match for it. */
  maps?: EsportMapScore[];
  vlrMatchId?: string;
  /** vlr.gg lists the teams the other way round from Polymarket. */
  vlrSwapped?: boolean;
  /** Winner of each played map, set when the match closes from the feed; drives the "Map N winner" tickets. */
  mapWinners?: string[];
  /** Total rounds of each played map from vlr.gg at close, -1 when unknown; drives the "Map N total rounds" tickets. */
  mapRounds?: number[];
}

export interface EsportMapScore {
  name: string;
  home: number;
  away: number;
  state: 'done' | 'live' | 'upcoming';
}

export type EsportHoldReason = '' | 'score_incomplete' | 'awaiting_settlement' | 'settlement_mismatch';
export const ESPORT_HOLD_REASONS = ['', 'score_incomplete', 'awaiting_settlement', 'settlement_mismatch'] as const satisfies readonly EsportHoldReason[];

export interface SportsOdd {
  key: string;
  multiplier: number;
}

export interface SportsMatchDoc extends Document {
  _id: Types.ObjectId;
  espnEventId: string;
  sport: SportsKind;
  league: SportsLeague;
  homeTeam: string;
  awayTeam: string;
  stadium: string;
  esport?: SportsEsportInfo | null;
  kickoff: Date;
  odds: SportsOdd[];
  /** Valorant only: the latest in-play prices from Polymarket, shown for reference while the match runs. Never bet on. */
  liveOdds: SportsOdd[];
  liveOddsAt: Date | null;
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

const esportSchema = new Schema<SportsEsportInfo>({
  tournament: { type: String, default: '' },
  series: { type: String, default: '' },
  stage: { type: String, default: '' },
  bestOf: { type: Number, default: null },
  homeTag: { type: String, default: '' },
  awayTag: { type: String, default: '' },
  homeLogo: { type: String, default: '' },
  awayLogo: { type: String, default: '' },
  holdReason: { type: String, enum: ESPORT_HOLD_REASONS, default: '' },
  maps: { type: [new Schema<EsportMapScore>({
    name: { type: String, required: true },
    home: { type: Number, default: 0 },
    away: { type: Number, default: 0 },
    state: { type: String, enum: ['done', 'live', 'upcoming'], default: 'upcoming' },
  }, { _id: false })], default: [] },
  vlrMatchId: { type: String, default: '' },
  vlrSwapped: { type: Boolean, default: false },
  mapWinners: { type: [String], default: [] },
  mapRounds: { type: [Number], default: [] },
}, { _id: false });

const schema = new Schema<SportsMatchDoc>({
  espnEventId: { type: String, required: true, index: true },
  sport: { type: String, enum: ['football', 'valorant'], default: 'football', required: true },
  league: { type: String, enum: ['epl', 'laliga', 'valorant'], default: 'epl', required: true, index: true },
  homeTeam: { type: String, required: true, trim: true },
  awayTeam: { type: String, required: true, trim: true },
  stadium: { type: String, default: '' },
  esport: { type: esportSchema, default: null },
  kickoff: { type: Date, required: true, index: true },
  odds: { type: [oddSchema], default: [] },
  liveOdds: { type: [oddSchema], default: [] },
  liveOddsAt: { type: Date, default: null },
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
