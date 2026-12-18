import type { Types } from 'mongoose';
import { env } from '../../config/env.js';
import { SportsFeedCheckpoint } from '../../models/SportsFeedCheckpoint.js';
import { SportsMatch, type EsportHoldReason, type EsportMapScore, type SportsMatchDoc, type SportsOdd } from '../../models/SportsMatch.js';
import { logger } from '../../utils/logger.js';
import {
  DEFAULT_QUALITY, buildEsportMatch, fetchGammaEvent, fetchGammaEvents, isAllowedLeague,
  type EsportIncomingMatch, type GammaConfig, type MarketQualityOptions,
} from '../esport/polymarket.js';
import { fetchVlrDetails, fetchVlrLive, findVlrMatch, type VlrConfig, type VlrLiveMatch } from '../esport/vlr.js';
import { resolveMarketWinnerKeys } from './espn.js';

type Settle = (match: SportsMatchDoc) => Promise<void>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/**
 * How old a stored price may be and still be listed or accepted. Near the start (inside NEAR_WINDOW) the feed is read
 * every five minutes and prices move, so 15 minutes; further out it is read every `idleMinutes` and prices barely
 * move, so the idle interval plus a grace period.
 */
export const VALORANT_ODDS_TTL = 15 * MINUTE;
export const valorantFarOddsTtl = () => env.sports.valorantIdleMinutes * MINUTE + 10 * MINUTE;
/** Betting stops this long before the start; Polymarket clears its books around the start. */
export const VALORANT_LOCK_LEAD = 5 * MINUTE;
/** A match starting within this window moves the feed to the five-minute cadence. */
export const NEAR_WINDOW = 2 * HOUR;
const NEAR_INTERVAL = 5 * MINUTE;
/** While a match is in play: live score and in-play prices once a minute. */
const ACTIVE_INTERVAL = MINUTE;
/** Polymarket settles a match that is not played within two weeks at the last fair price; tickets are refunded then. */
const ABANDON_AFTER = 14 * 24 * 60 * MINUTE;
const FOLLOW_UP_LIMIT = 20;
/** Id of the SportsFeedCheckpoint row that paces the Polymarket requests. */
export const VALORANT_CHECKPOINT_ID = 'valorant:feed';
const CHECKPOINT = VALORANT_CHECKPOINT_ID;

/** Rows whose stored price is still fresh for how far away they are: a near match needs a recent read, a far one does not. */
function freshUpcoming(now: Date) {
  const near = new Date(now.getTime() + NEAR_WINDOW);
  return [
    { kickoff: { $gt: new Date(now.getTime() + VALORANT_LOCK_LEAD), $lte: near }, syncedAt: { $gte: new Date(now.getTime() - VALORANT_ODDS_TTL) } },
    { kickoff: { $gt: near }, syncedAt: { $gte: new Date(now.getTime() - valorantFarOddsTtl()) } },
  ];
}

export function valorantUpcomingFilter(now: Date) {
  return {
    league: 'valorant' as const, status: 'open', betLocked: false, isLive: false, 'odds.0': { $exists: true },
    $or: freshUpcoming(now),
  };
}

/** Upcoming priced matches plus the ones in progress, so a player can see a series that has started. */
export function valorantListingFilter(now: Date) {
  return {
    league: 'valorant' as const, status: 'open',
    $or: [
      ...freshUpcoming(now).map(rule => ({ ...rule, betLocked: false, isLive: false, 'odds.0': { $exists: true } })),
      // In play or just finished: refreshed every minute, so a stale row here means the feed is down.
      { kickoff: { $lte: now, $gte: new Date(now.getTime() - 24 * HOUR) }, syncedAt: { $gte: new Date(now.getTime() - VALORANT_ODDS_TTL) } },
    ],
  };
}

function gammaConfig(): GammaConfig {
  return { baseUrl: env.sports.valorantGammaUrl, seriesId: env.sports.valorantSeriesId, timeoutMs: env.sports.valorantTimeoutMs };
}

function quality(): MarketQualityOptions {
  return {
    ...DEFAULT_QUALITY,
    wideSpread: env.sports.valorantWideSpread,
    price: { ...DEFAULT_QUALITY.price, margin: env.sports.valorantMargin },
    model: { ...DEFAULT_QUALITY.price, margin: env.sports.valorantModelMargin },
  };
}

/** In-play prices count as current for this long; the feed refreshes them once a minute. */
export const VALORANT_LIVE_TTL = 3 * MINUTE;

/** A running match that takes in-play tickets: its in-play prices are recent. */
export function valorantLiveFilter(now: Date) {
  return {
    league: 'valorant' as const, status: 'open', isLive: true, feedState: 'in',
    liveOddsAt: { $gte: new Date(now.getTime() - VALORANT_LIVE_TTL) }, 'liveOdds.0': { $exists: true },
  };
}

/** A best-of-N series is finished once a team has the majority of maps. Anything else needs a human look. */
export function seriesComplete(match: Pick<EsportIncomingMatch, 'bestOf' | 'mapScoreHome' | 'mapScoreAway'>): boolean {
  if (match.mapScoreHome === null || match.mapScoreAway === null) return false;
  const best = Math.max(match.mapScoreHome, match.mapScoreAway);
  if (match.mapScoreHome === match.mapScoreAway) return false;
  return match.bestOf === null ? best > 0 : best >= Math.ceil(match.bestOf / 2);
}

/** Winner of each played map as Polymarket resolved its "Map N Winner" market: index 0 is map 1. */
export function mapWinnersOf(match: Pick<EsportIncomingMatch, 'settled' | 'mapScoreHome' | 'mapScoreAway'>): Map<number, 'home' | 'away'> {
  const played = (match.mapScoreHome ?? 0) + (match.mapScoreAway ?? 0);
  const winners = new Map<number, 'home' | 'away'>();
  for (const market of match.settled) {
    if (market.type !== 'map_winner' || market.map === null || market.map > played) continue;
    const side = /_(home|away)$/.exec(market.winnerKey)?.[1] as 'home' | 'away' | undefined;
    if (side) winners.set(market.map, side);
  }
  return winners;
}

type SettlementInput = Pick<EsportIncomingMatch, 'bestOf' | 'mapScoreHome' | 'mapScoreAway' | 'settled' | 'mapMarkets' | 'roundMarkets'>;

const ROUND_KEY = /^map(\d+)_(big|small)\(([-+]?\d+(?:\.\d+)?)\)$/;

/** Round-total results Polymarket resolved for the played maps: "map2_big(21.5)". */
export function roundResultsOf(match: Pick<EsportIncomingMatch, 'settled' | 'mapScoreHome' | 'mapScoreAway'>): string[] {
  const played = (match.mapScoreHome ?? 0) + (match.mapScoreAway ?? 0);
  return match.settled.filter(market => market.type === 'map_rounds' && market.map !== null && market.map <= played).map(market => market.winnerKey);
}

/**
 * Why an ended match may not be settled yet. Tickets are paid from the map score, but only once Polymarket has
 * resolved the winner market and every market it resolved agrees with that score. Every played map that has a
 * "Map N Winner" or "Map N Total Rounds" market must be resolved too, the map winners must add up to the score, and
 * where vlr.gg has the map's final round score it must name the same winner and fall on the same side of each line.
 */
export function settlementHold(match: SettlementInput, vlrMaps: readonly EsportMapScore[] = []): EsportHoldReason {
  if (!seriesComplete(match)) return 'score_incomplete';
  if (!match.settled.some(market => market.type === 'winner')) return 'awaiting_settlement';
  const seriesMarkets = match.settled.filter(market => market.type !== 'map_winner' && market.type !== 'map_rounds');
  const agrees = seriesMarkets.every(market => resolveMarketWinnerKeys(match.mapScoreHome!, match.mapScoreAway!, [{ key: market.winnerKey }]).includes(market.winnerKey));
  if (!agrees) return 'settlement_mismatch';

  const played = match.mapScoreHome! + match.mapScoreAway!;
  const winners = mapWinnersOf(match);
  const homeMaps = [...winners.values()].filter(side => side === 'home').length;
  const awayMaps = winners.size - homeMaps;
  if (homeMaps > match.mapScoreHome! || awayMaps > match.mapScoreAway!) return 'settlement_mismatch';
  const rounds = roundResultsOf(match);
  for (const [index, map] of vlrMaps.entries()) {
    if (map.state !== 'done') continue;
    const polymarket = winners.get(index + 1);
    if (polymarket && (map.home > map.away ? 'home' : 'away') !== polymarket) return 'settlement_mismatch';
    const total = map.home + map.away;
    for (const key of rounds) {
      const round = ROUND_KEY.exec(key);
      if (!round || Number(round[1]) !== index + 1) continue;
      if ((round[2] === 'big') !== (total > Number(round[3]))) return 'settlement_mismatch';
    }
  }
  if (match.mapMarkets.some(map => map <= played && !winners.has(map))) return 'awaiting_settlement';
  const resolvedRoundMaps = new Set(rounds.map(key => Number(ROUND_KEY.exec(key)?.[1])));
  if (match.roundMarkets.some(map => map <= played && !resolvedRoundMaps.has(map))) return 'awaiting_settlement';
  return '';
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
  // The slowest healthy cadence is the idle one, so only a gap beyond its TTL means the feed is down.
  return { updatedAt: last?.toISOString() ?? null, stale: !last || now.getTime() - last.getTime() > valorantFarOddsTtl() };
}

/** Store one parsed match. A confirmed final score closes it and settles tickets; a closed result never changes again. */
export async function refreshEsportMatch(match: EsportIncomingMatch, now: Date, settle: Settle): Promise<void> {
  const state = match.state === 'pre' ? 'pre' : match.state === 'ended' ? 'post' : 'in';
  const odds = flattenOdds(match);
  const identity = { league: 'valorant' as const, espnEventId: match.providerEventId };
  // Only matches players can bet on are worth a row. Anything else is stored once it already exists.
  if (!await SportsMatch.exists(identity).exec() && (state !== 'pre' || !odds.length)) return;

  const info = {
    tournament: match.league, series: match.series, stage: match.stage, bestOf: match.bestOf,
    homeTag: match.homeTag, awayTag: match.awayTag, homeLogo: match.homeLogo, awayLogo: match.awayLogo,
  };
  const fields = {
    homeTeam: match.homeTeam, awayTeam: match.awayTeam, stadium: '', kickoff: match.kickoff,
    feedState: state, isLive: state === 'in', betLocked: state !== 'pre', syncedAt: now,
    scoreHome: match.mapScoreHome, scoreAway: match.mapScoreAway,
    // The pre-match prices stay on `odds` once the match starts: the tickets taken before the start keep their
    // reference. In-play prices replace `liveOdds` on every read; an empty in-play book keeps the last read, which
    // then ages out of VALORANT_LIVE_TTL and stops taking tickets.
    ...(state === 'pre' ? { odds } : {}),
    ...(state === 'in' && odds.length ? { liveOdds: odds, liveOddsAt: now } : {}),
  };
  const existing = await SportsMatch.findOneAndUpdate(identity, { $setOnInsert: { ...fields, esport: { ...info, holdReason: '' }, sport: 'valorant' } }, { upsert: true, new: true }).exec();
  if (existing.status === 'closed') return;

  const hold: EsportHoldReason = match.state === 'ended' ? settlementHold(match, existing.esport?.maps ?? []) : '';
  if (hold === 'settlement_mismatch' && existing.esport?.holdReason !== hold) {
    logger.warn('Polymarket Valorant result disagrees with the map score; tickets held', {
      event: match.providerEventId, teams: `${match.homeTeam} vs ${match.awayTeam}`, score: `${match.mapScoreHome}-${match.mapScoreAway}`,
      settled: match.settled.map(market => `${market.type}:${market.winnerKey}`),
      vlr: (existing.esport?.maps ?? []).map(map => `${map.name} ${map.home}-${map.away} ${map.state}`),
    });
  }

  const closing = match.state === 'ended' && hold === '';
  // Winning keys of the series markets from the stored pre-match odds (the feed's open markets shrink as Polymarket
  // resolves them), plus the map winners. Each ticket is settled by its own key, so in-play lines are covered too.
  const seriesWinners = closing ? resolveMarketWinnerKeys(match.mapScoreHome!, match.mapScoreAway!, existing.odds.length ? existing.odds : odds) : [];
  const mapWinners = closing ? mapWinnersOf(match) : new Map<number, 'home' | 'away'>();
  const mapList = Array.from({ length: (match.mapScoreHome ?? 0) + (match.mapScoreAway ?? 0) }, (_, i) => mapWinners.get(i + 1) ?? '');
  // Total rounds of each played map from vlr.gg's final score (-1 when vlr.gg has none): settles any line of the
  // round-total tickets. Without it a ticket settles only on a line Polymarket resolved itself.
  const vlrMaps = existing.esport?.maps ?? [];
  const roundTotals = mapList.map((_, i) => (vlrMaps[i]?.state === 'done' ? vlrMaps[i]!.home + vlrMaps[i]!.away : -1));
  const winners = [...seriesWinners, ...[...mapWinners].map(([map, side]) => `map${map}_${side}`), ...(closing ? roundResultsOf(match) : [])];
  // Sub-fields of `esport` one by one, so the vlr.gg map scores stored beside them survive.
  const esportSet = Object.fromEntries(Object.entries({ ...info, holdReason: hold }).map(([key, value]) => [`esport.${key}`, value]));
  const updated = await SportsMatch.findOneAndUpdate({
    _id: existing._id, status: 'open', ...(closing ? {} : { $or: [{ syncedAt: null }, { syncedAt: { $lte: now } }] }),
  }, {
    $set: {
      ...fields, ...esportSet,
      ...(closing && { status: 'closed', voided: false, betLocked: true, isLive: false, winnerKeys: winners, winnerKey: winners[0] ?? '', settledAt: now, 'esport.mapWinners': mapList, 'esport.mapRounds': roundTotals }),
    },
  }, { new: true }).exec();
  if (updated && closing) await settle(updated);
}

/**
 * Re-read one running match from Polymarket right before an in-play ticket is taken, and store the fresh prices.
 * Returns the pick's current multiplier, or null when the match is no longer running or the pick has no price.
 */
export async function confirmLivePrice(matchId: Types.ObjectId, providerEventId: string, pickKey: string, now: Date): Promise<number | null> {
  const event = await fetchGammaEvent(gammaConfig(), providerEventId);
  const match = event && buildEsportMatch(event, now, quality());
  if (!match || (match.state !== 'live' && match.state !== 'started')) return null;
  const odds = flattenOdds(match);
  if (odds.length) {
    await SportsMatch.updateOne({ _id: matchId, status: 'open', isLive: true }, {
      $set: { liveOdds: odds, liveOddsAt: now, scoreHome: match.mapScoreHome, scoreAway: match.mapScoreAway },
    }).exec();
  }
  return odds.find(odd => odd.key === pickKey)?.multiplier ?? null;
}

function vlrConfig(): VlrConfig | null {
  const baseUrl = env.sports.valorantVlrUrl.trim().replace(/\/+$/, '');
  return baseUrl ? { baseUrl, timeoutMs: env.sports.valorantTimeoutMs } : null;
}

/**
 * Round scores from vlr.gg for the matches in play and those that just ended: one request finds the vlr match of a
 * new pair, then one per match reads its maps. Failures only leave the previous scores in place.
 */
async function refreshVlrMaps(now: Date, onlyNew = false): Promise<void> {
  const config = vlrConfig();
  if (!config) return;
  const rows = await SportsMatch.find({
    league: 'valorant', feedState: { $in: ['in', 'post'] }, kickoff: { $gte: new Date(now.getTime() - 24 * HOUR), $lte: now },
    $or: [{ status: 'open' }, { settledAt: { $gte: new Date(now.getTime() - 30 * MINUTE) } }],
    ...(onlyNew ? { 'esport.vlrMatchId': { $in: ['', null] } } : {}),
  }).select('homeTeam awayTeam esport').limit(10).exec();
  let live: VlrLiveMatch[] | null = null;
  for (const row of rows) {
    try {
      let id = row.esport?.vlrMatchId ?? '';
      let swapped = row.esport?.vlrSwapped ?? false;
      if (!id) {
        live ??= await fetchVlrLive(config);
        const found = findVlrMatch(row.homeTeam, row.awayTeam, live);
        if (!found) continue;
        ({ id, swapped } = found);
      }
      const details = await fetchVlrDetails(config, id);
      if (!details) continue;
      const maps: EsportMapScore[] = details.maps.map(map => ({
        name: map.name, home: swapped ? map.team2 : map.team1, away: swapped ? map.team1 : map.team2, state: map.state,
      }));
      await SportsMatch.updateOne({ _id: row._id }, { $set: { 'esport.vlrMatchId': id, 'esport.vlrSwapped': swapped, 'esport.maps': maps } }).exec();
    } catch (error) {
      logger.warn('vlr.gg map scores unavailable', { match: String(row._id), error: error instanceof Error ? error.message : String(error) });
    }
  }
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
 * Cadence: once a minute while a match is in play, every five minutes when one starts within two hours,
 * otherwise every `SPORTS_VALORANT_IDLE_MINUTES`.
 */
export async function refreshValorant(now: Date, settle: Settle): Promise<number> {
  if (!env.sports.valorantEnabled) return 0;
  const inPlay = await SportsMatch.exists({ league: 'valorant', status: 'open', kickoff: { $lte: now } }).exec();
  const near = inPlay ? null : await SportsMatch.exists({ league: 'valorant', status: 'open', kickoff: { $gt: now, $lte: new Date(now.getTime() + NEAR_WINDOW) } }).exec();
  const interval = inPlay ? ACTIVE_INTERVAL : near ? NEAR_INTERVAL : env.sports.valorantIdleMinutes * MINUTE;
  if (!await claimRun(now, interval)) return 0;

  const config = gammaConfig();
  const rules = quality();
  let events: any[];
  try {
    events = await fetchGammaEvents(config);
  } catch (error) {
    logger.warn('Polymarket Valorant events unavailable', { error: error instanceof Error ? error.message : String(error) });
    return 0;
  }
  // Round scores first, so a match ending in this pass is cross-checked against the latest map results.
  if (inPlay) await refreshVlrMaps(now);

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
  // A match that went live in this pass gets its vlr.gg match and first round scores right away.
  await refreshVlrMaps(now, true);
  await SportsFeedCheckpoint.updateOne({ _id: CHECKPOINT, lastAttemptAt: now }, { $set: { lastSuccessAt: now } }).exec();
  return seen.size;
}
