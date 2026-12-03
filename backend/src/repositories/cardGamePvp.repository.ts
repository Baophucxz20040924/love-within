import { LEGACY_BALANCE_SET_VERSION, SET_VERSION } from '../config/cardGame/cards.js';
import { CardGameMatch, type Duel } from '../models/CardGameMatch.js';
import { RULES, RULE_VERSION } from '../config/cardGame/rules.js';

/** Revisions of engine events kept on a match: enough to replay a whole opponent turn. */
export const DUEL_LOG_KEEP = 30;
const minutes = Math.round(RULES.idleTimeoutMs / 60_000);
const holdsTurn = { $eq: ['$state.whoseTurn', 'player'] };
/** Running out the turn clock forfeits: whoever holds the turn loses. Text tokens are rendered per viewer by the PvP service. */
function timeout(endedAt: string) {
  const text = (side: string) => ({ $literal: `{S:${side}} không đi trong ${minutes} phút nên bị xử thua.` });
  const revision = { $add: ['$revision', 1] };
  return [{ $set: {
    status: 'closed', revision,
    'state.winner': { $cond: [holdsTurn, 'ai', 'player'] },
    'state.status': { $cond: [holdsTurn, 'lost', 'won'] },
    'state.endReason': 'timeout', 'state.endedAt': endedAt,
    events: { $slice: [{ $concatArrays: [{ $ifNull: ['$events', []] }, [{ revision, list: [{ t: 'end', text: { $cond: [holdsTurn, text('player'), text('ai')] } }] }]] }, -DUEL_LOG_KEEP] },
  } }];
}

/** A missing set or balance stamp belongs to the catalog in use before runtime edits. */
const currentSet = SET_VERSION === LEGACY_BALANCE_SET_VERSION
  ? { $or: [{ setVersion: SET_VERSION }, { setVersion: { $exists: false } }] }
  : { setVersion: SET_VERSION };

function balanceAt(balanceVersion: number) {
  return balanceVersion === 0
    ? { $or: [{ balanceVersion }, { balanceVersion: { $exists: false } }] }
    : { balanceVersion };
}

export const cardGamePvpRepository = {
  async expire(participants: string[], now: Date, balanceVersion: number) {
    const mine = { participants: { $in: participants } };
    const endedAt = now.toISOString();
    // Only a newer snapshot may expire older duels. A request racing with an edit cannot close a new duel.
    const olderBalance = [{ balanceVersion: { $lt: balanceVersion } }, { balanceVersion: { $exists: false } }];
    const staleCatalog = [{ $nor: [currentSet] }, ...(balanceVersion > 0 ? [{ $and: [currentSet, { $or: olderBalance }] }] : [])];
    const expireMatch = (endReason: string) => ({
      $set: { status: 'closed', 'state.status': 'expired', 'state.winner': null, 'state.endedAt': endedAt, 'state.endReason': endReason },
      $inc: { revision: 1 },
    });
    await Promise.all([
      CardGameMatch.updateMany(
        { ...mine, status: 'pending', $or: [{ expiresAt: { $lte: now } }, { ruleVersion: { $ne: RULE_VERSION } }, ...staleCatalog] },
        { $set: { status: 'closed', offeredDeck: null }, $inc: { revision: 1 } },
      ),
      CardGameMatch.updateMany({ ...mine, status: 'active', ruleVersion: { $ne: RULE_VERSION } }, expireMatch('idle')),
      CardGameMatch.updateMany({ ...mine, status: 'active', ruleVersion: RULE_VERSION, $and: [currentSet, balanceAt(balanceVersion)], expiresAt: { $lte: now } }, timeout(endedAt)),
      CardGameMatch.updateMany({ ...mine, status: 'active', ruleVersion: RULE_VERSION, $or: staleCatalog }, expireMatch('balanceChanged')),
    ]);
  },
  /**
   * Close every open duel one player is in, whatever its deadline: the operator reset wipes the deck and collection
   * behind them, so no duel can finish fairly. Same shape as a rule change — closed, no winner — and it frees the
   * unique active-seat index so the player can be challenged again.
   */
  async closeAllFor(actor: string, now: Date): Promise<number> {
    const endedAt = now.toISOString();
    const [pending, active] = await Promise.all([
      CardGameMatch.updateMany({ participants: actor, status: 'pending' }, { $set: { status: 'closed', offeredDeck: null }, $inc: { revision: 1 } }),
      CardGameMatch.updateMany({ participants: actor, status: 'active' },
        { $set: { status: 'closed', 'state.status': 'expired', 'state.endedAt': endedAt, 'state.endReason': 'idle' }, $inc: { revision: 1 } }),
    ]);
    return pending.modifiedCount + active.modifiedCount;
  },
  get(id: string, actor: string) {
    return CardGameMatch.findOne({ _id: id, participants: actor, ruleVersion: RULE_VERSION }).lean<Duel>().exec();
  },
  byCreation(creationKey: string) {
    return CardGameMatch.findOne({ creationKey }).lean<Duel>().exec();
  },
  list(actor: string) {
    return CardGameMatch.find({ participants: actor, status: { $in: ['pending', 'active'] }, ruleVersion: RULE_VERSION })
      .select('-state -receipts -events -offeredDeck.cards').sort({ createdAt: -1 }).lean<Duel[]>().exec();
  },
  async busy(ids: string[], balanceVersion: number) {
    return CardGameMatch.distinct('participants', { participants: { $in: ids }, status: 'active', expiresAt: { $gt: new Date() }, ruleVersion: RULE_VERSION, $and: [currentSet, balanceAt(balanceVersion)] }).exec();
  },
  create(row: Duel) { return CardGameMatch.create(row); },
  async cas(row: Duel, next: Duel) {
    const saved = await CardGameMatch.replaceOne({ _id: row._id, revision: row.revision, status: row.status, expiresAt: { $gt: new Date() } }, next);
    return saved.modifiedCount === 1;
  },
};
