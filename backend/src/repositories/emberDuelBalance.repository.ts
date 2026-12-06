import { SET_VERSION, type CardBalanceOverride, type CardBalanceSnapshot } from '../config/cardGame/cards.js';
import { EmberDuelBalance, type EmberDuelCardOverride } from '../models/EmberDuelBalance.js';

export interface RecordedBalanceSnapshot extends CardBalanceSnapshot {
  lastChange: { actorId: string; cardId: string; action: 'save' | 'reset'; at: string } | null;
}

const BALANCE_SET_PATTERN = /^core-v\d+$/;

function recorded(revision: {
  version: number;
  overrides?: EmberDuelCardOverride[];
  actorId: { toString(): string };
  cardId: string;
  action: 'save' | 'reset';
  createdAt: Date;
} | null): RecordedBalanceSnapshot {
  return {
    version: revision?.version ?? 0,
    overrides: Object.fromEntries((revision?.overrides ?? []).map(({ cardId, ...override }) => [cardId, override])),
    lastChange: revision ? { actorId: revision.actorId.toString(), cardId: revision.cardId, action: revision.action, at: revision.createdAt.toISOString() } : null,
  };
}

export const emberDuelBalanceRepository = {
  async getSnapshot(): Promise<RecordedBalanceSnapshot> {
    // Balance revisions live in Mongo and must survive a static card-set bump. If the new set has no
    // revision yet, carry forward the newest previous core set so the first edit in the new deploy
    // publishes a complete snapshot under the new set.
    const current = await EmberDuelBalance.findOne({ set: SET_VERSION }).read('primary').sort({ version: -1 }).lean().exec();
    if (current) return recorded(current);
    const previous = await EmberDuelBalance.findOne({ set: { $ne: SET_VERSION, $regex: BALANCE_SET_PATTERN } }).read('primary').sort({ createdAt: -1, version: -1 }).lean().exec();
    return recorded(previous);
  },

  async publish(
    current: CardBalanceSnapshot,
    actorId: string,
    cardId: string,
    override: CardBalanceOverride | null,
  ): Promise<RecordedBalanceSnapshot | null> {
    const version = current.version + 1;
    const overrides = { ...current.overrides };
    if (override) overrides[cardId] = override;
    else delete overrides[cardId];
    const entries = Object.entries(overrides).flatMap<EmberDuelCardOverride>(([id, value]) => value ? [{ cardId: id, ...value }] : []);
    const action = override ? 'save' : 'reset';
    const createdAt = new Date();

    try {
      // Competing edits based on the same version can only insert this same unique _id.
      await EmberDuelBalance.create({ _id: `${SET_VERSION}:${version}`, set: SET_VERSION, version, overrides: entries, actorId, cardId, action, createdAt });
    } catch (error) {
      if ((error as { code?: number })?.code === 11000) return null;
      throw error;
    }
    return { version, overrides, lastChange: { actorId, cardId, action, at: createdAt.toISOString() } };
  },
};
