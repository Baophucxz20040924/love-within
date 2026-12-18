import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { SportsBet } from '../models/SportsBet.js';
import { SportsFeedCheckpoint } from '../models/SportsFeedCheckpoint.js';
import { SportsMatch, type EsportHoldReason, type SportsMatchDoc } from '../models/SportsMatch.js';
import { Errors } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { sportsBettingService, type ManualResult } from './sportsBetting.service.js';
import { VALORANT_CHECKPOINT_ID } from './sportsBetting/valorantSync.js';

/**
 * Operator view of the Valorant feed behind GET /api/ops/esport/feed, and the two manual decisions for a match the
 * feed cannot finish by itself (plan/FEAT_EMBER_ESPORT.md, T5). Nothing here talks to Polymarket; it reads what
 * the sync already stored.
 */

const HOUR = 3_600_000;
/** An ended match still open after this long is shown as needing a human decision. */
export const REVIEW_AFTER_MS = 48 * HOUR;
/** A match that started this long ago and never reported an end is shown as needing a look too. */
const STALE_IN_PLAY_MS = 12 * HOUR;

export interface HeldMatch {
  id: string;
  providerEventId: string;
  tournament: string;
  series: string;
  homeTeam: string;
  awayTeam: string;
  kickoff: string;
  feedState: string;
  scoreHome: number | null;
  scoreAway: number | null;
  holdReason: EsportHoldReason | 'no_result';
  /** Open tickets and the Ember staked on them; refunded or paid when the operator decides. */
  openTickets: number;
  stakedEmber: number;
  needsReview: boolean;
}

export interface EsportFeedStatus {
  enabled: boolean;
  leagues: readonly string[];
  checkpoint: { lastAttemptAt: string | null; lastSuccessAt: string | null; successAgeMs: number | null };
  upcoming: number;
  inPlay: number;
  held: HeldMatch[];
  openTickets: number;
}

async function ticketTotals(matchIds: Types.ObjectId[]): Promise<Map<string, { count: number; staked: number }>> {
  if (!matchIds.length) return new Map();
  const rows = await SportsBet.aggregate<{ _id: Types.ObjectId; count: number; staked: number }>([
    { $match: { matchId: { $in: matchIds }, status: { $in: ['open', 'pending'] } } },
    { $group: { _id: '$matchId', count: { $sum: 1 }, staked: { $sum: '$amount' } } },
  ]).exec();
  return new Map(rows.map(row => [String(row._id), { count: row.count, staked: row.staked }]));
}

function heldView(match: SportsMatchDoc, now: Date, tickets: { count: number; staked: number } | undefined): HeldMatch {
  const ended = match.feedState === 'post';
  const reason: HeldMatch['holdReason'] = ended ? (match.esport?.holdReason || 'score_incomplete') : 'no_result';
  const age = now.getTime() - match.kickoff.getTime();
  return {
    id: String(match._id), providerEventId: match.espnEventId,
    tournament: match.esport?.tournament ?? '', series: match.esport?.series ?? '',
    homeTeam: match.homeTeam, awayTeam: match.awayTeam, kickoff: match.kickoff.toISOString(), feedState: match.feedState ?? '',
    scoreHome: match.scoreHome, scoreAway: match.scoreAway, holdReason: reason,
    openTickets: tickets?.count ?? 0, stakedEmber: tickets?.staked ?? 0,
    needsReview: ended ? age >= REVIEW_AFTER_MS : age >= STALE_IN_PLAY_MS,
  };
}

export async function esportFeedStatus(now = new Date()): Promise<EsportFeedStatus> {
  const checkpoint = await SportsFeedCheckpoint.findById(VALORANT_CHECKPOINT_ID).lean().exec();
  const [upcoming, inPlay, stuck, openTickets] = await Promise.all([
    SportsMatch.countDocuments({ league: 'valorant', status: 'open', kickoff: { $gt: now } }).exec(),
    SportsMatch.countDocuments({ league: 'valorant', status: 'open', kickoff: { $lte: now }, feedState: { $ne: 'post' } }).exec(),
    // Ended but still open, plus anything that started long ago and never ended: both wait on a result.
    SportsMatch.find({ league: 'valorant', status: 'open', kickoff: { $lte: now }, $or: [
      { feedState: 'post' }, { kickoff: { $lte: new Date(now.getTime() - STALE_IN_PLAY_MS) } },
    ] }).sort({ kickoff: 1 }).limit(100).exec(),
    SportsBet.countDocuments({ status: { $in: ['open', 'pending'] }, matchId: { $in: await SportsMatch.distinct('_id', { league: 'valorant', status: 'open' }).exec() } }).exec(),
  ]);
  const tickets = await ticketTotals(stuck.map(match => match._id));
  const lastSuccessAt = checkpoint?.lastSuccessAt ?? null;
  return {
    enabled: env.sports.valorantEnabled,
    leagues: env.sports.valorantLeagues,
    checkpoint: {
      lastAttemptAt: checkpoint?.lastAttemptAt?.toISOString() ?? null,
      lastSuccessAt: lastSuccessAt?.toISOString() ?? null,
      successAgeMs: lastSuccessAt ? now.getTime() - lastSuccessAt.getTime() : null,
    },
    upcoming, inPlay,
    held: stuck.map(match => heldView(match, now, tickets.get(String(match._id)))),
    openTickets,
  };
}

export interface ManualCloseResult {
  id: string;
  homeTeam: string;
  awayTeam: string;
  voided: boolean;
  scoreHome: number | null;
  scoreAway: number | null;
  winnerKeys: string[];
  /** Tickets touched by this decision, by their final status. */
  tickets: { won: number; lost: number; cancelled: number; paidEmber: number };
}

/** Close one Valorant match by hand. `result.voided` refunds every ticket; a score pays them like a feed result. */
export async function closeEsportMatch(matchId: string, result: ManualResult, now = new Date()): Promise<ManualCloseResult> {
  if (!Types.ObjectId.isValid(matchId)) throw Errors.notFound('Trận đấu không tồn tại.');
  const id = new Types.ObjectId(matchId);
  const candidate = await SportsMatch.findById(id).select('league').lean().exec();
  if (!candidate) throw Errors.notFound('Trận đấu không tồn tại.');
  if (candidate.league !== 'valorant') throw Errors.conflict('Chỉ đóng tay được trận Valorant.');
  const match = await sportsBettingService.closeManually(id, result, now);
  const bets = await SportsBet.find({ matchId: id, settledAt: { $gte: now } }).select('status payout').lean().exec();
  const tickets = { won: 0, lost: 0, cancelled: 0, paidEmber: 0 };
  for (const bet of bets) {
    if (bet.status === 'won') tickets.won++;
    else if (bet.status === 'lost') tickets.lost++;
    else if (bet.status === 'cancelled') tickets.cancelled++;
    tickets.paidEmber += bet.payout;
  }
  logger.info('ops closed a Valorant match by hand', { match: matchId, voided: result.voided, score: result.voided ? null : `${result.scoreHome}-${result.scoreAway}`, tickets });
  return {
    id: String(match._id), homeTeam: match.homeTeam, awayTeam: match.awayTeam, voided: match.voided,
    scoreHome: match.scoreHome, scoreAway: match.scoreAway, winnerKeys: [...match.winnerKeys], tickets,
  };
}
