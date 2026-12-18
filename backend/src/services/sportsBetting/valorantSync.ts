import { env } from '../../config/env.js';
import { SportsFeedCheckpoint } from '../../models/SportsFeedCheckpoint.js';
import { SportsMatch, type EsportHoldReason, type SportsMatchDoc, type SportsOdd } from '../../models/SportsMatch.js';
import { logger } from '../../utils/logger.js';
import {
  DEFAULT_QUALITY, buildEsportMatch, fetchGammaEvent, fetchGammaEvents, isAllowedLeague,
  type EsportIncomingMatch, type GammaConfig, type MarketQualityOptions,
} from '../esport/polymarket.js';
import { resolveMarketWinnerKeys } from './espn.js';

type Settle = (match: SportsMatchDoc) => Promise<void>;

const MINUTE = 60_000;
/** Polymarket prices move all day, so a price older than this is neither listed nor accepted. */
export const VALORANT_ODDS_TTL = 15 * MINUTE;
/** Betting stops this long before the start; Polymarket clears its books around the start. */
export const VALORANT_LOCK_LEAD = 5 * MINUTE;
const IDLE_INTERVAL = 5 * MINUTE;
const ACTIVE_INTERVAL = MINUTE;
/** Polymarket settles a match that is not played within two weeks at the last fair price; tickets are refunded then. */
const ABANDON_AFTER = 14 * 24 * 60 * MINUTE;
const FOLLOW_UP_LIMIT = 20;
/** Id of the SportsFeedCheckpoint row that paces the Polymarket requests. */
export const VALORANT_CHECKPOINT_ID = 'valorant:feed';
const CHECKPOINT = VALORANT_CHECKPOINT_ID;

export function valorantUpcomingFilter(now: Date) {
  return {
    league: 'valorant' as const, status: 'open', betLocked: false, isLive: false,
    kickoff: { $gt: new Date(now.getTime() + VALORANT_LOCK_LEAD) },
    syncedAt: { $gte: new Date(now.getTime() - VALORANT_ODDS_TTL) }, 'odds.0': { $exists: true },
  };
}

/** Upcoming priced matches plus the ones in progress, so a player can see a series that has started. */
export function valorantListingFilter(now: Date) {
  const syncedAt = { $gte: new Date(now.getTime() - VALORANT_ODDS_TTL) };
  return {
    league: 'valorant' as const, status: 'open', syncedAt,
    $or: [
      { kickoff: { $gt: now }, betLocked: false, isLive: false, 'odds.0': { $exists: true } },
      { kickoff: { $lte: now, $gte: new Date(now.getTime() - 24 * 60 * MINUTE) } },
    ],
  };
}

function gammaConfig(): GammaConfig {
  return { baseUrl: env.sports.valorantGammaUrl, seriesId: env.sports.valorantSeriesId, timeoutMs: env.sports.valorantTimeoutMs };
}

function quality(): MarketQualityOptions {
  return { ...DEFAULT_QUALITY, price: { ...DEFAULT_QUALITY.price, margin: env.sports.valorantMargin } };
}

/** A best-of-N series is finished once a team has the majority of maps. Anything else needs a human look. */
export function seriesComplete(match: Pick<EsportIncomingMatch, 'bestOf' | 'mapScoreHome' | 'mapScoreAway'>): boolean {
  if (match.mapScoreHome === null || match.mapScoreAway === null) return false;
  const best = Math.max(match.mapScoreHome, match.mapScoreAway);
  if (match.mapScoreHome === match.mapScoreAway) return false;
  return match.bestOf === null ? best > 0 : best >= Math.ceil(match.bestOf / 2);
}

/**
 * Why an ended match may not be settled yet. Tickets are paid from the map score, but only once Polymarket has
 * resolved the winner market and every market it resolved agrees with that score. Two sources, one result.
 */
export function settlementHold(match: Pick<EsportIncomingMatch, 'bestOf' | 'mapScoreHome' | 'mapScoreAway' | 'settled'>): EsportHoldReason {
  if (!seriesComplete(match)) return 'score_incomplete';
  if (!match.settled.some(market => market.type === 'winner')) return 'awaiting_settlement';
  const agrees = match.settled.every(market => resolveMarketWinnerKeys(match.mapScoreHome!, match.mapScoreAway!, [{ key: market.winnerKey }]).includes(market.winnerKey));
  return agrees ? '' : 'settlement_mismatch';
}

export function flattenOdds(match: EsportIncomingMatch): SportsOdd[] {
  const byKey = new Map<string, SportsOdd>();
  for (const market of match.markets) for (const odd of market.odds) byKey.set(odd.key, { key: odd.key, multiplier: odd.multiplier });
  return [...byKey.values()];
}

export interface ValorantFeedInfo {
  /** Last time the Polymarket listing was read successfully, or null if never. */
  updatedAt: string | null;
  /** True when no read succeeded within the odds TTL: stored prices are too old to list, so the room looks empty. */
  stale: boolean;
}

/** Feed heartbeat for the room, so the client can tell "nothing scheduled" from "the feed is down". */
export async function valorantFeedInfo(now: Date): Promise<ValorantFeedInfo> {
  const checkpoint = await SportsFeedCheckpoint.findById(CHECKPOINT).select('lastSuccessAt').lean().exec();
  const last = checkpoint?.lastSuccessAt ?? null;
  return { updatedAt: last?.toISOString() ?? null, stale: !last || now.getTime() - last.getTime() > VALORANT_ODDS_TTL };
}

/** Store one parsed match. A confirmed final score closes it and settles tickets; a closed result never changes again. */
export async function refreshEsportMatch(match: EsportIncomingMatch, now: Date, settle: Settle): Promise<void> {
  const state = match.state === 'pre' ? 'pre' : match.state === 'ended' ? 'post' : 'in';
  const odds = flattenOdds(match);
  const identity = { league: 'valorant' as const, espnEventId: match.providerEventId };
  // Only matches players can bet on are worth a row. Anything else is stored once it already exists.
  if (!await SportsMatch.exists(identity).exec() && (state !== 'pre' || !odds.length)) return;

  const hold: EsportHoldReason = match.state === 'ended' ? settlementHold(match) : '';
  const fields = {
    homeTeam: match.homeTeam, awayTeam: match.awayTeam, stadium: '', kickoff: match.kickoff,
    feedState: state, isLive: state === 'in', betLocked: state !== 'pre', syncedAt: now,
    scoreHome: match.mapScoreHome, scoreAway: match.mapScoreAway,
    esport: {
      tournament: match.league, series: match.series, stage: match.stage, bestOf: match.bestOf,
      homeTag: match.homeTag, awayTag: match.awayTag, homeLogo: match.homeLogo, awayLogo: match.awayLogo,
      holdReason: hold,
    },
    // Live prices are never stored: betting is closed once the match starts, and the pre-match
    // prices stay on the row so the winning keys can still be worked out.
    ...(state === 'pre' ? { odds } : {}),
  };
  const existing = await SportsMatch.findOneAndUpdate(identity, { $setOnInsert: { ...fields, sport: 'valorant' } }, { upsert: true, new: true }).exec();
  if (existing.status === 'closed') return;
  if (hold === 'settlement_mismatch' && existing.esport?.holdReason !== hold) {
    logger.warn('Polymarket Valorant result disagrees with the map score; tickets held', {
      event: match.providerEventId, teams: `${match.homeTeam} vs ${match.awayTeam}`, score: `${match.mapScoreHome}-${match.mapScoreAway}`,
      settled: match.settled.map(market => `${market.type}:${market.winnerKey}`),
    });
  }

  const closing = match.state === 'ended' && hold === '';
  const winners = closing ? resolveMarketWinnerKeys(match.mapScoreHome!, match.mapScoreAway!, odds.length ? odds : existing.odds) : [];
  const updated = await SportsMatch.findOneAndUpdate({
    _id: existing._id, status: 'open', ...(closing ? {} : { $or: [{ syncedAt: null }, { syncedAt: { $lte: now } }] }),
  }, {
    $set: { ...fields, ...(closing && { status: 'closed', voided: false, betLocked: true, isLive: false, winnerKeys: winners, winnerKey: winners[0] ?? '', settledAt: now }) },
  }, { new: true }).exec();
  if (updated && closing) await settle(updated);
}

/** Atomically claim the right to call Polymarket, so two processes share one request per interval. */
async function claimRun(now: Date, interval: number): Promise<boolean> {
  const checkpoint = await SportsFeedCheckpoint.findById(CHECKPOINT).lean().exec();
  if (now.getTime() - (checkpoint?.lastAttemptAt?.getTime() ?? 0) < interval) return false;
  try {
    const claim = await SportsFeedCheckpoint.updateOne({ _id: CHECKPOINT, lastAttemptAt: checkpoint?.lastAttemptAt ?? null }, {
      $set: { lastAttemptAt: now, expiresAt: new Date(now.getTime() + 45 * 24 * 60 * MINUTE) },
    }, { upsert: !checkpoint }).exec();
    return claim.modifiedCount > 0 || claim.upsertedCount > 0;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return false;
    throw error;
  }
}

/** Refund tickets on a match that never produced a result within Polymarket's two-week window. */
async function voidAbandoned(now: Date, settle: Settle): Promise<void> {
  const stale = await SportsMatch.find({ league: 'valorant', status: 'open', kickoff: { $lt: new Date(now.getTime() - ABANDON_AFTER) } }).limit(50).exec();
  for (const match of stale) {
    const closed = await SportsMatch.findOneAndUpdate({ _id: match._id, status: 'open' }, {
      $set: { status: 'closed', voided: true, betLocked: true, isLive: false, winnerKeys: [], winnerKey: '', settledAt: now },
    }, { new: true }).exec();
    if (closed) await settle(closed);
  }
}

/**
 * One pass over the Polymarket Valorant feed: a single request lists every open match, then matches that
 * have started but dropped out of that list (Polymarket removes a match once it settles) are read one by one.
 */
export async function refreshValorant(now: Date, settle: Settle): Promise<number> {
  if (!env.sports.valorantEnabled) return 0;
  const inPlay = await SportsMatch.exists({ league: 'valorant', status: 'open', kickoff: { $lte: now } }).exec();
  if (!await claimRun(now, inPlay ? ACTIVE_INTERVAL : IDLE_INTERVAL)) return 0;

  const config = gammaConfig();
  const rules = quality();
  let events: any[];
  try {
    events = await fetchGammaEvents(config);
  } catch (error) {
    logger.warn('Polymarket Valorant events unavailable', { error: error instanceof Error ? error.message : String(error) });
    return 0;
  }

  const seen = new Set<string>();
  for (const event of events) {
    const match = buildEsportMatch(event, now, rules);
    if (!match || !isAllowedLeague(match, env.sports.valorantLeagues)) continue;
    seen.add(match.providerEventId);
    await refreshEsportMatch(match, now, settle);
  }

  const waiting = await SportsMatch.find({
    league: 'valorant', status: 'open', espnEventId: { $nin: [...seen] },
    kickoff: { $lte: now, $gte: new Date(now.getTime() - ABANDON_AFTER) },
  }).select('espnEventId').limit(FOLLOW_UP_LIMIT).lean().exec();
  for (const row of waiting) {
    try {
      const event = await fetchGammaEvent(config, row.espnEventId);
      const match = event && buildEsportMatch(event, now, rules);
      if (match) await refreshEsportMatch(match, now, settle);
    } catch (error) {
      logger.warn('Polymarket Valorant event unavailable', { event: row.espnEventId, error: error instanceof Error ? error.message : String(error) });
    }
  }

  await voidAbandoned(now, settle);
  await SportsFeedCheckpoint.updateOne({ _id: CHECKPOINT, lastAttemptAt: now }, { $set: { lastSuccessAt: now } }).exec();
  return seen.size;
}
