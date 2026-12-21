import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { CardGamePlayer, type CardPlayer, type SportsTicket } from '../models/CardGamePlayer.js';
import { SportsBet, type SportsBetDecision, type SportsBetDoc } from '../models/SportsBet.js';
import { FOOTBALL_LEAGUES, SportsMatch, type SportsEsportInfo, type SportsLeague, type SportsLeagueFilter, type SportsMatchDoc } from '../models/SportsMatch.js';
import { cardGameRepository } from '../repositories/cardGame.repository.js';
import { AppError, Errors } from '../utils/errors.js';
import { resolveMarketWinnerKeys } from './sportsBetting/espn.js';
import { listingMarketFilter, openMarketFilter, syncIfStale, syncAllLeagues } from './sportsBetting/sync.js';
import { confirmLivePrice, valorantFeedInfo, valorantLiveFilter } from './sportsBetting/valorantSync.js';

export interface SportsOperation {
  operationId: string;
  expectedRevision: number;
}

export interface SportsMatchView {
  id: string;
  espnEventId: string;
  league: SportsLeague;
  homeTeam: string;
  awayTeam: string;
  stadium: string;
  kickoff: string;
  odds: { key: string; multiplier: number }[];
  /** Valorant only: in-play prices for reference while the match runs; empty otherwise. Not bettable. */
  liveOdds: { key: string; multiplier: number }[];
  liveOddsAt: string | null;
  scoreHome: number | null;
  scoreAway: number | null;
  isLive: boolean;
  betLocked: boolean;
  status: 'open' | 'closed';
  voided: boolean;
  winnerKeys: string[];
  /** Feed state: pre, in, post (ended, result not settled yet); football also has void and postponed. */
  feedState: string;
  /** Present for Valorant matches only. */
  esport: SportsEsportInfo | null;
}

export interface SportsBetView {
  id: string;
  matchId: string;
  pickKey: string;
  amount: number;
  multiplier: number;
  /** Taken on an in-play price. */
  inPlay: boolean;
  status: SportsBetDoc['status'];
  payout: number;
  createdAt: string;
  settledAt: string | null;
  match: SportsMatchView | null;
}

function esportView(info: SportsMatchDoc['esport']): SportsEsportInfo | null {
  if (!info) return null;
  return {
    tournament: info.tournament, series: info.series, stage: info.stage, bestOf: info.bestOf,
    homeTag: info.homeTag, awayTag: info.awayTag, homeLogo: info.homeLogo, awayLogo: info.awayLogo, holdReason: info.holdReason ?? '',
    maps: (info.maps ?? []).map(map => ({ name: map.name, home: map.home, away: map.away, state: map.state })),
    mapWinners: [...(info.mapWinners ?? [])],
  };
}

function matchView(match: SportsMatchDoc | null): SportsMatchView | null {
  if (!match) return null;
  const running = match.isLive && match.status === 'open';
  return {
    id: String(match._id), espnEventId: match.espnEventId, league: match.league, homeTeam: match.homeTeam, awayTeam: match.awayTeam,
    stadium: match.stadium, kickoff: match.kickoff.toISOString(), odds: match.odds.map(odd => ({ key: odd.key, multiplier: odd.multiplier })), scoreHome: match.scoreHome, scoreAway: match.scoreAway,
    liveOdds: running ? (match.liveOdds ?? []).map(odd => ({ key: odd.key, multiplier: odd.multiplier })) : [],
    liveOddsAt: running ? match.liveOddsAt?.toISOString() ?? null : null,
    isLive: match.isLive, betLocked: match.betLocked, status: match.status, voided: match.voided, winnerKeys: [...match.winnerKeys],
    feedState: match.feedState ?? '',
    esport: esportView(match.esport),
  };
}

function betView(bet: SportsBetDoc, match: SportsMatchDoc | null): SportsBetView {
  return {
    id: String(bet._id), matchId: String(bet.matchId), pickKey: bet.pickKey, amount: bet.amount, multiplier: bet.multiplier, inPlay: bet.inPlay ?? false,
    status: bet.status, payout: bet.payout, createdAt: bet.createdAt.toISOString(), settledAt: bet.settledAt?.toISOString() ?? null, match: matchView(match),
  };
}

const locked = () => new AppError(409, 'SPORTS_BET_LOCKED', 'Trận này đã khóa cược.');
const cancelled = () => new AppError(409, 'SPORTS_BET_CANCELLED', 'Lệnh cược trước đó đã bị hủy.');
const oddsChanged = () => new AppError(409, 'SPORTS_ODDS_CHANGED', 'Hệ số đã thay đổi. Hãy chọn lại.');
const PENDING_DEBIT_TIMEOUT_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** How long a placed or settled ticket stays in the player's ticket list. */
export const TICKET_HISTORY_DAYS = 7;
/** A bound on one read; a week of single bets stays far below it. */
const TICKET_HISTORY_MAX = 500;

function playerState(userId: Types.ObjectId): Promise<CardPlayer | null> {
  return CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
}

function ensureOnboarded(player: CardPlayer | null): asserts player is CardPlayer {
  if (!player?.onboardedAt) throw new AppError(409, 'CARD_NOT_ONBOARDED', 'Hãy mở Ember Duel trước khi cược.');
}

function hasTicket(player: CardPlayer | null, bet: SportsBetDoc): boolean {
  return player?.sportsTickets?.some(ticket => ticket.betId === String(bet._id)) ?? false;
}

function openMatch(matchId: Types.ObjectId | string, now = new Date(), league?: SportsLeague) {
  const market = league ? openMarketFilter(now, league) : openMarketFilter(now);
  if (league) return SportsMatch.findOne({ _id: matchId, ...market }).exec();
  const { league: _legacyLeague, ...unscopedMarket } = market;
  return SportsMatch.findOne({ _id: matchId, ...unscopedMarket }).exec();
}

/** A running Valorant match taking in-play tickets. */
function liveMatch(matchId: Types.ObjectId | string, now = new Date()) {
  if (!env.sports.valorantLiveBetting) return Promise.resolve(null);
  return SportsMatch.findOne({ _id: matchId, ...valorantLiveFilter(now) }).exec();
}

/** Still taking this ticket: the pre-match market for a pre-match ticket, the running match for an in-play one. */
function stillBettable(bet: Pick<SportsBetDoc, 'matchId' | 'inPlay'>, league?: SportsLeague) {
  return bet.inPlay ? liveMatch(bet.matchId) : openMatch(bet.matchId, new Date(), league);
}

/** The price a ticket is checked against: in-play prices for an in-play ticket. */
const priceOf = (match: SportsMatchDoc, pickKey: string, inPlay: boolean) =>
  (inPlay ? match.liveOdds ?? [] : match.odds).find(odd => odd.key === pickKey)?.multiplier;

async function debitForBet(bet: SportsBetDoc): Promise<void> {
  const ticket: SportsTicket = {
    betId: String(bet._id), matchId: String(bet.matchId), operationId: bet.operationId, fingerprint: bet.fingerprint,
    pickKey: bet.pickKey, amount: bet.amount, multiplier: bet.multiplier, acceptedAt: new Date(),
  };
  const updated = await CardGamePlayer.updateOne({
    _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount },
    'sportsTickets.betId': { $ne: ticket.betId },
  }, {
    $inc: { ember: -bet.amount, revision: 1 },
    $push: { sportsTickets: ticket },
  }).exec();
  if (updated.modifiedCount === 1) return;

  const player = await playerState(bet.userId);
  if (hasTicket(player, bet)) return;
  ensureOnboarded(player);
  if (player.revision !== bet.expectedRevision) throw Errors.conflict('Dữ liệu Ember đã thay đổi. Hãy tải lại trước khi cược.');
  if (player.ember < bet.amount) throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', `Cần ${bet.amount} Ember, bạn còn ${player.ember}.`);
  throw Errors.conflict();
}

async function finishDecision(bet: SportsBetDoc): Promise<SportsBetDoc> {
  const decision = bet.decision;
  if (!decision || (bet.status !== 'pending' && bet.status !== 'open')) return bet;
  // The balance and ticket change in one update. A missing ticket after a retry means the debit
  // never happened or the recorded decision has already consumed it.
  await CardGamePlayer.updateOne({ _id: bet.userId, 'sportsTickets.betId': String(bet._id) }, {
    $pull: { sportsTickets: { betId: String(bet._id) } },
    $inc: { ember: decision.credit, revision: 1 },
  }).exec();
  const final = await SportsBet.findOneAndUpdate({ _id: bet._id, status: bet.status }, {
    $set: { status: decision.status, payout: decision.credit, settledAt: decision.at },
  }, { new: true }).exec();
  if (final && decision.credit > 0) {
    await cardGameRepository.log(bet.userId, 'ember', `sports:${decision.status}:${bet._id}`, {
      source: 'sportsBet', action: decision.status === 'won' ? 'payout' : 'refund', betId: String(bet._id), amount: decision.credit,
    });
  }
  return final ?? await SportsBet.findById(bet._id).orFail().exec();
}

async function recordDecision(bet: SportsBetDoc, status: SportsBetDecision['status'], credit: number): Promise<SportsBetDoc> {
  const decided = await SportsBet.findOneAndUpdate({ _id: bet._id, status: bet.status, decision: null }, {
    $set: { decision: { status, credit, at: new Date() } },
  }, { new: true }).exec();
  return finishDecision(decided ?? await SportsBet.findById(bet._id).orFail().exec());
}

async function cancelPending(bet: SportsBetDoc): Promise<SportsBetDoc> {
  // If placement has not debited yet, fence its expected revision before freezing the credit.
  // A funded ticket remains available even after unrelated card writes.
  await CardGamePlayer.updateOne({
    _id: bet.userId, onboardedAt: { $ne: null }, revision: bet.expectedRevision, ember: { $gte: bet.amount },
  }, { $inc: { revision: 1 } }).exec();
  const player = await playerState(bet.userId);
  return recordDecision(bet, 'cancelled', hasTicket(player, bet) ? bet.amount : 0);
}

async function markOpen(bet: SportsBetDoc): Promise<SportsBetDoc> {
  const opened = await SportsBet.findOneAndUpdate({ _id: bet._id, status: 'pending', decision: null }, {
    $set: { status: 'open' },
  }, { new: true }).exec();
  if (opened) {
    await cardGameRepository.log(bet.userId, 'ember', `sports:debit:${bet.operationId}`, {
      source: 'sportsBet', action: 'debit', betId: String(bet._id), matchId: String(bet.matchId), pickKey: bet.pickKey, amount: bet.amount, multiplier: bet.multiplier,
    });
    return opened;
  }
  return finishDecision(await SportsBet.findById(bet._id).orFail().exec());
}

async function settleOpen(bet: SportsBetDoc, match: SportsMatchDoc): Promise<SportsBetDoc> {
  if (match.voided) return recordDecision(bet, 'cancelled', bet.amount);
  // A non-voided match should only close once both scores are known. Keep this
  // guard for legacy or manually closed rows so settlement never treats an
  // unknown score as zero.
  if (match.scoreHome === null || match.scoreAway === null) return recordDecision(bet, 'cancelled', bet.amount);
  // "Map N winner" tickets follow the map's own result. A map that was not played, or a match closed by hand
  // without map results, refunds them.
  const roundPick = /^map(\d+)_(big|small)\(([-+]?\d+(?:\.\d+)?)\)$/.exec(bet.pickKey);
  const mapPick = /^map(\d+)_(home|away)$/.exec(bet.pickKey);
  if (roundPick) {
    // Total rounds of one map: vlr.gg's final round count settles any line; without it, only a line Polymarket
    // resolved itself. Anything else (map not played, no result) refunds.
    const total = match.esport?.mapRounds?.[Number(roundPick[1]) - 1];
    const opposite = bet.pickKey.replace(/_(big|small)\(/, (_, side: string) => `_${side === 'big' ? 'small' : 'big'}(`);
    let won: boolean | null = null;
    if (typeof total === 'number' && total >= 0) won = (roundPick[2] === 'big') === (total > Number(roundPick[3]));
    else if (match.winnerKeys.includes(bet.pickKey)) won = true;
    else if (match.winnerKeys.includes(opposite)) won = false;
    if (won === null) return recordDecision(bet, 'cancelled', bet.amount);
    if (!won) return recordDecision(bet, 'lost', 0);
  } else if (mapPick) {
    const winner = match.esport?.mapWinners?.[Number(mapPick[1]) - 1];
    if (winner !== 'home' && winner !== 'away') return recordDecision(bet, 'cancelled', bet.amount);
    if (winner !== mapPick[2]) return recordDecision(bet, 'lost', 0);
  } else {
    const winnerKeys = resolveMarketWinnerKeys(match.scoreHome, match.scoreAway, [{ key: bet.pickKey }]);
    if (!winnerKeys.includes(bet.pickKey)) return recordDecision(bet, 'lost', 0);
  }
  // ESPN decimal odds are quoted to hundredths. Round the stake return after integer multiplication.
  const oddsHundredths = Math.round(bet.multiplier * 100);
  const payout = Math.floor((bet.amount * oddsHundredths + 50) / 100);
  return recordDecision(bet, 'won', payout);
}

async function settleMatch(match: SportsMatchDoc, userId?: Types.ObjectId): Promise<void> {
  const bets = await SportsBet.find({ ...(userId ? { userId } : {}), matchId: match._id, status: { $in: ['open', 'pending'] } }).exec();
  for (const bet of bets) {
    const current = bet.decision ? await finishDecision(bet) : bet.status === 'pending' ? await cancelPending(bet) : bet;
    if (current.status === 'open') await settleOpen(current, match);
  }
}

async function recoverBets(now: Date, userId?: Types.ObjectId): Promise<void> {
  const owner = userId ? { userId } : {};
  const outstanding = await SportsBet.find({
    ...owner,
    $or: [{ status: 'pending' }, { status: 'open', decision: { $ne: null } }],
  }).exec();
  for (const bet of outstanding) {
    if (bet.decision) {
      await finishDecision(bet);
      continue;
    }
    const match = await SportsMatch.findById(bet.matchId).exec();
    // An in-play ticket is still placeable while its match runs; any other ticket only before the start.
    const runningForIt = bet.inPlay && match?.isLive && match.status === 'open';
    if (!match || match.status === 'closed' || (!runningForIt && (match.betLocked || match.isLive || match.kickoff <= now))) {
      const current = await cancelPending(bet);
      if (current.status === 'open' && match?.status === 'closed') await settleOpen(current, match);
      continue;
    }
    const player = await playerState(bet.userId);
    if (hasTicket(player, bet)) {
      if (await stillBettable(bet)) await markOpen(bet);
      else await cancelPending(bet);
    } else if (!player?.onboardedAt || player.revision !== bet.expectedRevision || player.ember < bet.amount ||
        now.getTime() - bet.createdAt.getTime() >= PENDING_DEBIT_TIMEOUT_MS) {
      await cancelPending(bet);
    }
  }
  const openMatchIds = await SportsBet.distinct('matchId', { ...owner, status: 'open' }).exec();
  if (!openMatchIds.length) return;
  const closedMatches = await SportsMatch.find({ _id: { $in: openMatchIds }, status: 'closed' }).exec();
  for (const match of closedMatches) await settleMatch(match, userId);
}

function leagueEnabled(league: SportsLeague): boolean {
  return league === 'epl' ? env.sports.eplEnabled : league === 'laliga' ? env.sports.laligaEnabled : env.sports.valorantEnabled;
}

const isFootball = (league: SportsLeague | undefined) => league !== 'valorant';

async function listMarket(now: Date, league: SportsLeagueFilter = 'all'): Promise<SportsMatchView[]> {
  // 'all' is the football room. Valorant is only returned when asked for by name.
  const candidates: SportsLeague[] = league === 'all' ? [...FOOTBALL_LEAGUES] : [league];
  const leagues = candidates.filter(leagueEnabled);
  if (!leagues.length) return [];
  const filter = leagues.length === 1
    ? listingMarketFilter(now, leagues[0])
    : { $or: leagues.map(item => listingMarketFilter(now, item)) };
  const matches = await SportsMatch.find(filter).sort({ kickoff: 1 }).limit(league === 'valorant' ? 200 : 50).exec();
  return matches.map(match => matchView(match)!);
}

async function placementView(bet: SportsBetDoc) {
  const player = await playerState(bet.userId);
  ensureOnboarded(player);
  return { bet: betView(bet, await SportsMatch.findById(bet.matchId).exec()), ember: player.ember, revision: player.revision };
}

export const sportsBettingService = {
  async listMatches(userId: Types.ObjectId, now = new Date(), league: SportsLeagueFilter = 'all'): Promise<{ matches: SportsMatchView[]; ember: number; revision: number }> {
    await syncIfStale(now, settleMatch);
    await recoverBets(now, userId);
    const player = await playerState(userId);
    ensureOnboarded(player);
    return { matches: await listMarket(now, league), ember: player.ember, revision: player.revision };
  },

  async view(userId: Types.ObjectId, now = new Date(), league: SportsLeagueFilter = 'all') {
    await syncIfStale(now, settleMatch);
    await recoverBets(now, userId);
    const player = await playerState(userId);
    ensureOnboarded(player);
    // "Phiếu của tôi": every ticket still waiting, plus the ones placed or settled within the last week, so a ticket
    // stays readable for a week after its result whatever was bet since. Tickets are never deleted; older ones only
    // leave this list.
    const since = new Date(now.getTime() - TICKET_HISTORY_DAYS * DAY_MS);
    const bets = await SportsBet.find({ userId, $or: [{ status: { $in: ['pending', 'open'] } }, { createdAt: { $gte: since } }, { settledAt: { $gte: since } }] })
      .sort({ createdAt: -1 }).limit(TICKET_HISTORY_MAX).exec();
    const matches = await SportsMatch.find({ _id: { $in: bets.map(bet => bet.matchId) } }).exec();
    const byId = new Map(matches.map(match => [String(match._id), match]));
    // A ticket whose match row was cleaned up counts as football, the only room that existed before Valorant.
    const scopedBets = league === 'all' ? bets.filter(bet => isFootball(byId.get(String(bet.matchId))?.league)) : bets.filter(bet => byId.get(String(bet.matchId))?.league === league);
    return {
      matches: await listMarket(now, league), bets: scopedBets.map(bet => betView(bet, byId.get(String(bet.matchId)) ?? null)), ember: player.ember, revision: player.revision,
      historyDays: TICKET_HISTORY_DAYS,
      // The Valorant room shows "updating" instead of "no matches" while its feed is down.
      ...(league === 'valorant' ? { feed: await valorantFeedInfo(now) } : {}),
    };
  },

  async placeBet(userId: Types.ObjectId, op: SportsOperation, matchId: string, pickKey: string, amount: number, expectedMultiplier: number) {
    if (!Types.ObjectId.isValid(matchId)) throw Errors.notFound('Trận đấu không tồn tại.');
    const hash = createHash('sha256').update(JSON.stringify([op.expectedRevision, matchId, pickKey, amount, expectedMultiplier])).digest('hex');
    let bet: SportsBetDoc | null = await SportsBet.findOne({ operationId: op.operationId }).exec();
    if (!bet) {
      ensureOnboarded(await playerState(userId));
      const candidate = await SportsMatch.findById(matchId).select('league isLive espnEventId').lean().exec();
      if (!candidate || !leagueEnabled(candidate.league as SportsLeague)) {
        throw new AppError(503, 'SPORTS_DISABLED', candidate?.league === 'valorant' ? 'Cược Valorant đang tạm dừng.' : 'Cược bóng đá đang tạm dừng.');
      }
      // A running Valorant match takes in-play tickets; everything else only before the start.
      const inPlay = candidate.league === 'valorant' && candidate.isLive === true;
      const match = inPlay ? await liveMatch(matchId) : await openMatch(matchId, new Date(), candidate.league as SportsLeague);
      if (!match) throw locked();
      let multiplier = expectedMultiplier;
      if (inPlay) {
        // In-play prices move every minute: re-read the match from Polymarket now. A shorter price must be confirmed
        // again; a longer one is given to the player.
        let current: number | null;
        try {
          current = await confirmLivePrice(match._id, match.espnEventId, pickKey, new Date());
        } catch {
          throw locked();
        }
        if (current === null) throw locked();
        if (current < expectedMultiplier) throw oddsChanged();
        multiplier = current;
      } else if (match.odds.find(odd => odd.key === pickKey)?.multiplier !== expectedMultiplier) throw oddsChanged();
      try {
        bet = await SportsBet.create({
          operationId: op.operationId, fingerprint: hash, expectedRevision: op.expectedRevision, userId, matchId: match._id,
          pickKey, amount, multiplier, inPlay, status: 'pending',
        });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        bet = await SportsBet.findOne({ operationId: op.operationId }).exec();
        if (!bet) throw error;
      }
    }
    if (String(bet.userId) !== String(userId)) throw Errors.forbidden();
    if (bet.fingerprint !== hash) throw Errors.conflict('Mã thao tác đã được dùng cho nội dung khác.');

    bet = await finishDecision(bet);
    if (bet.status === 'cancelled') throw cancelled();
    if (bet.status !== 'pending') return placementView(bet);
    const candidate = await SportsMatch.findById(bet.matchId).select('league').lean().exec();
    const match = candidate ? await stillBettable(bet, candidate.league as SportsLeague) : null;
    if (!match) {
      bet = await cancelPending(bet);
      if (bet.status !== 'cancelled') return placementView(bet);
      throw locked();
    }
    const player = await playerState(userId);
    if (!hasTicket(player, bet)) {
      const price = priceOf(match, pickKey, bet.inPlay);
      // In play the stored price was just refreshed by confirmLivePrice; it must still pay at least the ticket's price.
      if (price === undefined || (bet.inPlay ? price < bet.multiplier : price !== expectedMultiplier)) {
        bet = await cancelPending(bet);
        if (bet.status !== 'cancelled') return placementView(bet);
        throw oddsChanged();
      }
      try {
        await debitForBet(bet);
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        bet = await cancelPending(bet);
        if (bet.status !== 'cancelled') return placementView(bet);
        throw error;
      }
    }
    // The market can lock while the player update is in flight. A funded ticket still on a
    // pending row after that transition must be refunded instead of entering settlement.
    if (!await stillBettable(bet)) {
      bet = await cancelPending(bet);
      if (bet.status !== 'cancelled') return placementView(bet);
      throw locked();
    }

    bet = await markOpen(bet);
    if (bet.status === 'cancelled') throw cancelled();
    return placementView(bet);
  },

  async syncAndSettle(now = new Date()): Promise<number> {
    const synced = await syncAllLeagues(now, settleMatch);
    await recoverBets(now);
    return synced;
  },

  /**
   * Operator decision for a match the feed cannot finish on its own (see opsEsport.service.ts): refund every
   * ticket, or close it with the score the operator read elsewhere and pay tickets from that score. Only an open
   * row can be closed, and a closed result never changes again.
   */
  async closeManually(matchId: Types.ObjectId, result: ManualResult, now = new Date()): Promise<SportsMatchDoc> {
    const existing = await SportsMatch.findById(matchId).exec();
    if (!existing) throw Errors.notFound('Trận đấu không tồn tại.');
    if (existing.status === 'closed') throw Errors.conflict('Trận này đã đóng rồi.');
    const winners = result.voided ? [] : resolveMarketWinnerKeys(result.scoreHome, result.scoreAway, existing.odds);
    const match = await SportsMatch.findOneAndUpdate({ _id: existing._id, status: 'open' }, {
      $set: {
        status: 'closed', voided: result.voided, betLocked: true, isLive: false, feedState: 'post', settledAt: now,
        winnerKeys: winners, winnerKey: winners[0] ?? '',
        ...(result.voided ? {} : { scoreHome: result.scoreHome, scoreAway: result.scoreAway }),
        ...(existing.esport ? { 'esport.holdReason': '' } : {}),
      },
    }, { new: true }).exec();
    if (!match) throw Errors.conflict('Trận này đã đóng rồi.');
    await settleMatch(match);
    return match;
  },
};

export type ManualResult = { voided: true } | { voided: false; scoreHome: number; scoreAway: number };
