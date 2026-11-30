import { CardGameMatch, type Duel } from '../models/CardGameMatch.js';
import { RULE_VERSION } from '../config/cardGame/rules.js';

export const cardGamePvpRepository = {
  async expire(participants: string[], now: Date) {
    const scope = { participants: { $in: participants }, $or: [{ expiresAt: { $lte: now } }, { ruleVersion: { $ne: RULE_VERSION } }] };
    await Promise.all([
      CardGameMatch.updateMany({ ...scope, status: 'pending' }, { $set: { status: 'closed', offeredDeck: null }, $inc: { revision: 1 } }),
      CardGameMatch.updateMany({ ...scope, status: 'active' }, { $set: { status: 'closed', 'state.status': 'expired', 'state.endedAt': now.toISOString(), 'state.endReason': 'idle' }, $inc: { revision: 1 } }),
    ]);
  },
  get(id: string, actor: string) {
    return CardGameMatch.findOne({ _id: id, participants: actor, ruleVersion: RULE_VERSION }).lean<Duel>().exec();
  },
  byCreation(creationKey: string) {
    return CardGameMatch.findOne({ creationKey }).lean<Duel>().exec();
  },
  list(actor: string) {
    return CardGameMatch.find({ participants: actor, status: { $in: ['pending', 'active'] }, ruleVersion: RULE_VERSION })
      .select('-state -receipts -offeredDeck.cards').sort({ createdAt: -1 }).lean<Duel[]>().exec();
  },
  async busy(ids: string[]) {
    return CardGameMatch.distinct('participants', { participants: { $in: ids }, status: 'active', expiresAt: { $gt: new Date() }, ruleVersion: RULE_VERSION }).exec();
  },
  create(row: Duel) { return CardGameMatch.create(row); },
  async cas(row: Duel, next: Duel) {
    const saved = await CardGameMatch.replaceOne({ _id: row._id, revision: row.revision, status: row.status, expiresAt: { $gt: new Date() } }, next);
    return saved.modifiedCount === 1;
  },
};
