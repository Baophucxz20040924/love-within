import { Types, type PipelineStage } from 'mongoose';
import { CardGamePlayer, type CardPlayer } from '../models/CardGamePlayer.js';
import { CardGameLog, type CardLogKind } from '../models/CardGameLog.js';
import { RULE_VERSION } from '../config/cardGame/rules.js';
import { User } from '../models/User.js';
import { Friendship } from '../models/Friendship.js';
import { logger } from '../utils/logger.js';

export function freshPlayer(userId: Types.ObjectId, dayKey: string): CardPlayer {
  return {
    _id: userId, revision: 0, ruleVersion: RULE_VERSION, onboardedAt: null, ember: 0, collection: {}, packs: {}, claimedNoticeIds: [], seenNoticeIds: [], decks: [], activeDeckId: null, packsSinceLegendary: 0,
    stats: { wins: 0, losses: 0, draws: 0, conceded: 0, packsOpened: 0, packsBought: 0, upgradesOk: 0, upgradesFail: 0, firstWin: { easy: false, normal: false, hard: false } },
    daily: { dayKey, loginClaimed: false, freeSpinUsed: false, quests: [] },
    match: null, receipts: [],
  };
}

/** Same eligibility as the Scam board: accepted friends who joined the space, minus blocks, plus the viewer. */
function boardEligibility(viewer: Types.ObjectId, blocked: string[]): PipelineStage[] {
  const viewerId = String(viewer);
  return [
    { $match: { ruleVersion: RULE_VERSION, onboardedAt: { $ne: null }, _id: { $nin: blocked.map(id => new Types.ObjectId(id)) } } },
    { $project: { _id: 1, wins: '$stats.wins', packs: '$stats.packsOpened', burned: { $ifNull: ['$shrine.burned', 0] }, title: { $ifNull: ['$shrine.title', null] } } },
    { $addFields: { pairKey: { $cond: [
      { $lt: [{ $toString: '$_id' }, viewerId] },
      { $concat: [{ $toString: '$_id' }, ':', viewerId] },
      { $concat: [viewerId, ':', { $toString: '$_id' }] },
    ] } } },
    { $lookup: { from: Friendship.collection.name, localField: 'pairKey', foreignField: 'pairKey', as: 'friendship' } },
    { $match: { $or: [{ _id: viewer }, { friendship: { $elemMatch: { status: 'accepted' } } }] } },
    { $lookup: { from: User.collection.name, localField: '_id', foreignField: '_id', as: 'member' } },
    { $match: { member: { $elemMatch: { friendsJoinedAt: { $exists: true, $ne: null } } } } },
    { $project: { _id: 1, wins: 1, packs: 1, burned: 1, title: 1 } },
  ];
}
export interface BoardRow { _id: Types.ObjectId; wins: number; packs: number; title: string | null; rank: number }
export interface ShrineRow { _id: Types.ObjectId; burned: number; title: string | null }

export const cardGameRepository = {
  async get(userId: Types.ObjectId, dayKey: string): Promise<CardPlayer> {
    let row = await CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
    if (row) return row;
    try { await CardGamePlayer.create(freshPlayer(userId, dayKey)); }
    catch (error) { if ((error as { code?: number })?.code !== 11000) throw error; }
    row = await CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
    if (!row) throw new Error('Card game state unavailable');
    return row;
  },
  async cas(previous: CardPlayer, next: CardPlayer): Promise<boolean> {
    const result = await CardGamePlayer.replaceOne({ _id: previous._id, revision: previous.revision }, { ...next, revision: previous.revision + 1 }).exec();
    return result.modifiedCount === 1;
  },
  async markNoticesSeen(userId: Types.ObjectId, ids: string[]): Promise<void> {
    if (!ids.length) return;
    await CardGamePlayer.updateOne({ _id: userId }, { $addToSet: { seenNoticeIds: { $each: ids.slice(0, 100) } } }).exec();
  },
  /** Best effort audit row; never fails the game action. */
  async log(userId: Types.ObjectId, kind: CardLogKind, operationId: string, payload: unknown): Promise<void> {
    try { await CardGameLog.create({ userId, kind, operationId: `${kind}:${operationId}`, payload }); }
    catch (error) { if ((error as { code?: number })?.code !== 11000) logger.warn('card game log failed', { kind, code: (error as { code?: string | number })?.code }); }
  },
  /** Who burned most at Lò Thiêng, among the same people as the leaderboard. */
  async shrineBoard(viewer: Types.ObjectId, blocked: string[], limit: number): Promise<ShrineRow[]> {
    return CardGamePlayer.aggregate<ShrineRow>([
      { $match: { 'shrine.burned': { $gt: 0 } } },
      ...boardEligibility(viewer, blocked),
      { $sort: { burned: -1, _id: 1 } }, { $limit: limit }, { $project: { _id: 1, burned: 1, title: 1 } },
    ]).option({ maxTimeMS: 3000 }).exec();
  },
  async leaderboard(viewer: Types.ObjectId, blocked: string[], limit: number, after?: { wins: number; id: string }): Promise<BoardRow[]> {
    const eligible = boardEligibility(viewer, blocked);
    const rows = await CardGamePlayer.aggregate<{ _id: Types.ObjectId; wins: number; packs: number; title: string | null }>([
      ...eligible,
      ...(after ? [{ $match: { $or: [{ wins: { $lt: after.wins } }, { wins: after.wins, _id: { $gt: new Types.ObjectId(after.id) } }] } }] : []),
      { $sort: { wins: -1, _id: 1 } }, { $limit: limit + 1 },
    ]).option({ maxTimeMS: 3000 }).exec();
    if (!rows.length) return [];
    const distinct = [...new Set(rows.slice(0, limit).map(row => row.wins))];
    const counters = Object.fromEntries(distinct.map((wins, index) => [`r${index}`, { $sum: { $cond: [{ $gt: ['$wins', wins] }, 1, 0] } }]));
    const [counts] = await CardGamePlayer.aggregate<Record<string, number>>([...eligible, { $group: { _id: null, ...counters } }]).option({ maxTimeMS: 3000 }).exec();
    const ranks = new Map(distinct.map((wins, index) => [wins, 1 + (counts?.[`r${index}`] ?? 0)]));
    return rows.map(row => ({ ...row, rank: ranks.get(row.wins) ?? 0 }));
  },
};
