import { env } from '../../config/env.js';
import { SportsBet } from '../../models/SportsBet.js';
import { SportsFeedCheckpoint } from '../../models/SportsFeedCheckpoint.js';
import { FOOTBALL_LEAGUES, SportsMatch, type SportsLeague, type SportsLeagueFilter, type SportsMatchDoc } from '../../models/SportsMatch.js';
import { logger } from '../../utils/logger.js';
import { buildSoccerMatch, eplDateRange, fetchScoreboardEvents, resolveMarketWinnerKeys, splitDateToken, type EspnIncomingMatch } from './espn.js';
import { refreshValorant, valorantListingFilter, valorantUpcomingFilter } from './valorantSync.js';

type Settle = (match: SportsMatchDoc) => Promise<void>;
/** The two leagues that read ESPN scoreboards. Valorant has its own feed in valorantSync.ts. */
type FootballLeague = typeof FOOTBALL_LEAGUES[number];
const MINUTE = 60_000;
const SCHEDULE_INTERVAL = 12 * 60 * MINUTE;
const LIVE_INTERVAL = 5 * MINUTE;
const SCHEDULE_RETRY = 30 * MINUTE;
const ACTIVE_WINDOW = 4 * 60 * MINUTE;
let running: Promise<number> | null = null;
let runningLeague: SportsLeague | null = null;
let lastCheck = 0;

export function openMarketFilter(now: Date, league: SportsLeague | undefined = 'epl') {
  if (league === 'valorant') return valorantUpcomingFilter(now);
  return {
    ...(league ? { league } : {}), status: 'open', betLocked: false, isLive: false,
    kickoff: { $gt: now }, syncedAt: { $gte: new Date(now.getTime() - SCHEDULE_INTERVAL - LIVE_INTERVAL) }, 'odds.0': { $exists: true },
  };
}

/**
 * Fixtures shown in the market can remain visible after kickoff while ESPN is
 * still reporting them as active. Odds are deliberately not required here,
 * since live snapshots can briefly omit prices. Placement continues to use
 * openMarketFilter, which excludes these locked/live rows.
 */
export function listingMarketFilter(now: Date, league: SportsLeagueFilter = 'epl') {
  if (league === 'valorant') return valorantListingFilter(now);
  const syncedSince = new Date(now.getTime() - SCHEDULE_INTERVAL - LIVE_INTERVAL);
  const activeSince = new Date(now.getTime() - ACTIVE_WINDOW);
  return {
    ...(league === 'all' ? { league: { $in: ['epl', 'laliga'] } } : { league }), status: 'open', syncedAt: { $gte: syncedSince },
    $or: [
      // Freshly scheduled rows stay visible while the odds feed is catching up.
      { kickoff: { $gt: now }, betLocked: false, isLive: false },
      // Keep the recent kickoff window visible while the feed catches up. This
      // includes the locked/open waiting state and snapshots that have no odds.
      { kickoff: { $lte: now, $gte: activeSince }, feedState: { $ne: 'postponed' } },
      // A live fixture can remain active beyond the kickoff window while ESPN
      // continues to refresh it at the live cadence.
      { isLive: true, syncedAt: { $gte: new Date(now.getTime() - SCHEDULE_RETRY) } },
    ],
  };
}

async function refreshMatch(event: EspnIncomingMatch, now: Date, settle: Settle, league: FootballLeague): Promise<void> {
  const final = event.state === 'post' && event.scoreHome !== null && event.scoreAway !== null;
  const voided = event.state === 'void';
  const fields = {
    homeTeam: event.homeTeam, awayTeam: event.awayTeam, stadium: event.stadium, kickoff: event.kickoff,
    feedState: event.state, isLive: event.state === 'in', betLocked: event.state !== 'pre', syncedAt: now,
    ...(event.state === 'pre' || event.odds.length ? { odds: event.odds } : {}),
    scoreHome: event.scoreHome,
    scoreAway: event.scoreAway,
  };
  // Insert by the unique provider id first. The conditional update below keeps a closed result immutable.
  const existing = await SportsMatch.findOneAndUpdate({ league, espnEventId: event.espnEventId }, { $setOnInsert: { ...fields, league } }, { upsert: true, new: true }).exec();
  if (existing.status === 'closed') return;
  const closing = final || voided;
  const winners = final ? resolveMarketWinnerKeys(event.scoreHome!, event.scoreAway!, event.odds.length ? event.odds : existing.odds) : [];
  const match = await SportsMatch.findOneAndUpdate({
    _id: existing._id, status: 'open', ...(closing ? {} : { $or: [{ syncedAt: null }, { syncedAt: { $lte: now } }] }),
  }, {
    $set: { ...fields, ...(closing && { status: 'closed', voided, betLocked: true, isLive: false, winnerKeys: winners, winnerKey: winners[0] ?? '', settledAt: now }) },
  }, { new: true }).exec();
  if (match && closing) await settle(match);
}

// Anchor the discovery window in Mongo so a new worker, a page read or a UTC date rollover
// cannot restart the 12-hour sweep. Empty scoreboard dates also get a durable checkpoint.
async function scheduleWindow(now: Date, league: FootballLeague): Promise<Date> {
  const clock = await SportsFeedCheckpoint.findOneAndUpdate({ _id: league === 'epl' ? 'schedule' : `schedule:${league}` }, [
    { $set: { windowStartedAt: { $cond: [
      { $gt: [{ $ifNull: ['$windowStartedAt', new Date(0)] }, new Date(now.getTime() - SCHEDULE_INTERVAL)] },
      '$windowStartedAt', now,
    ] } } },
  ], { upsert: true, new: true }).lean().orFail().exec();
  return clock.windowStartedAt!;
}

const kickoffDay = (kickoff: Date) => kickoff.toISOString().slice(0, 10).replace(/-/g, '');
const checkpointId = (league: FootballLeague, day: string) => league === 'epl' ? day : `${league}:${day}`;

async function refreshLeague(now: Date, settle: Settle, league: FootballLeague): Promise<number> {
  const window = await scheduleWindow(now, league);
  const config = league === 'epl'
    ? { enabled: env.sports.eplEnabled, url: env.sports.espnBaseUrl, daysAhead: env.sports.syncDaysAhead, timeoutMs: env.sports.espnTimeoutMs }
    : { enabled: env.sports.laligaEnabled, url: env.sports.laligaEspnBaseUrl, daysAhead: env.sports.laligaSyncDaysAhead, timeoutMs: env.sports.laligaEspnTimeoutMs };
  if (!config.enabled) return 0;
  const scheduled = splitDateToken(eplDateRange(-1, config.daysAhead, window));
  // Start at known kickoff even when the previous snapshot still says 'pre'. Stop fast polling stale
  // fixtures after four hours, unless ESPN continues reporting that they are live.
  const active = await SportsMatch.find({ league, status: 'open', feedState: { $ne: 'postponed' }, $or: [
    { kickoff: { $lte: now, $gte: new Date(now.getTime() - 4 * 60 * MINUTE) } },
    { isLive: true, syncedAt: { $gte: new Date(now.getTime() - SCHEDULE_RETRY) } },
  ] }).select('kickoff').lean().exec();
  const liveDates = new Set(active.map(match => kickoffDay(match.kickoff)));
  const outstanding = await SportsBet.distinct('matchId', { status: { $in: ['pending', 'open'] } }).exec();
  const unresolved = await SportsMatch.find({ _id: { $in: outstanding }, league, status: 'open' }).select('kickoff').lean().exec();
  const dates = [...new Set([...liveDates, ...scheduled, ...unresolved.map(match => kickoffDay(match.kickoff))])];
  const checkpointKeys = dates.map(day => checkpointId(league, day));
  const checkpoints = await SportsFeedCheckpoint.find({ _id: { $in: checkpointKeys } }).lean().exec();
  const byDate = new Map(checkpoints.map(item => [item._id, item]));
  const seen = new Set<string>();
  let failed = 0;
  for (const day of dates) {
    const key = checkpointId(league, day);
    const checkpoint = byDate.get(key);
    const lastAttempt = checkpoint?.lastAttemptAt?.getTime() ?? 0;
    const age = now.getTime() - lastAttempt;
    if (age < LIVE_INTERVAL) continue;
    if (!liveDates.has(day)) {
      if (checkpoint?.lastSuccessAt && checkpoint.lastSuccessAt >= window) continue;
      if (lastAttempt >= window.getTime() && age < SCHEDULE_RETRY) continue;
    }
    // Compare the observed attempt timestamp before fetching. Concurrent API and scheduler processes
    // share one attempt per day even if both saw the same dates become due.
    try {
      const claim = await SportsFeedCheckpoint.updateOne({ _id: key, lastAttemptAt: checkpoint?.lastAttemptAt ?? null }, {
        $set: { lastAttemptAt: now, expiresAt: new Date(now.getTime() + 45 * 24 * 60 * MINUTE) },
      }, { upsert: !checkpoint }).exec();
      if (!claim.modifiedCount && !claim.upsertedCount) continue;
    } catch (error) {
      if ((error as { code?: number }).code === 11000) continue;
      throw error;
    }
    let events;
    try {
      events = await fetchScoreboardEvents(config.url, day, config.timeoutMs);
    } catch {
      failed++;
      continue;
    }
    for (const event of events) {
      const match = buildSoccerMatch(event);
      if (!match) continue;
      seen.add(match.espnEventId);
      await refreshMatch(match, now, settle, league);
    }
    await SportsFeedCheckpoint.updateOne({ _id: key, lastAttemptAt: now }, { $set: { lastSuccessAt: now } }).exec();
  }
  if (failed) logger.warn(`${league.toUpperCase()} scoreboard dates unavailable`, { failed });
  return seen.size;
}

export function syncLeagueMatches(league: SportsLeague, now: Date, settle: Settle): Promise<number> {
  const enabled = league === 'epl' ? env.sports.eplEnabled : league === 'laliga' ? env.sports.laligaEnabled : env.sports.valorantEnabled;
  if (!enabled) return Promise.resolve(0);
  if (running && runningLeague !== league) return running.then(() => syncLeagueMatches(league, now, settle));
  if (!running) {
    lastCheck = now.getTime();
    runningLeague = league;
    const pass = league === 'valorant' ? refreshValorant(now, settle) : refreshLeague(now, settle, league);
    running = pass.finally(() => { running = null; runningLeague = null; });
  }
  return running;
}

export function syncEplMatches(now: Date, settle: Settle): Promise<number> {
  return syncLeagueMatches('epl', now, settle);
}

export function syncLaLigaMatches(now: Date, settle: Settle): Promise<number> {
  return syncLeagueMatches('laliga', now, settle);
}

export async function syncAllLeagues(now: Date, settle: Settle): Promise<number> {
  let count = 0;
  count += await syncLeagueMatches('epl', now, settle);
  count += await syncLeagueMatches('laliga', now, settle);
  count += await syncLeagueMatches('valorant', now, settle);
  return count;
}

export async function syncIfStale(now: Date, settle: Settle): Promise<void> {
  if (running) await running;
  else if (now.getTime() - lastCheck >= MINUTE) await syncAllLeagues(now, settle);
}
