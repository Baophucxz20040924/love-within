import { Schema, model, type Types } from 'mongoose';
import type { Difficulty } from '../config/cardGame/rules.js';
import type { FormationSnapshot } from '../services/cardGame/engine/formation.js';
import type { MatchState } from '../services/cardGame/engine/types.js';

/**
 * One entry per card id. Every physical copy has its own level (FIFA-Online style): `byLevel[l]` is how many copies
 * you own at +l (fixed length maxLevel + 1), so updates stay O(1) however many copies pile up. Decks always use the
 * best copies. Pre-v5 documents stored `{ copies, level, pity }` (one shared level); `normalizeEntry` in
 * services/cardGame/economy.ts reads every older shape and `settled()` rewrites it once.
 */
export interface CollectionEntry { byLevel: number[] }
export interface Deck { id: string; name: string; cardIds: string[]; updatedAt: string; formation?: FormationSnapshot }
export interface QuestState { id: string; progress: number; target: number; claimed: boolean }
/** Older boards may omit the free spin flag. Ember income has no daily counters. */
export interface Daily { dayKey: string; loginClaimed: boolean; freeSpinUsed?: boolean; quests: QuestState[] }
export interface PlayerStats {
  wins: number; losses: number; draws: number; conceded: number; packsOpened: number; packsBought: number; upgradesOk: number; upgradesFail: number;
  firstWin: Record<Difficulty, boolean>;
}
export interface CardReceipt { operationId: string; fingerprint: string; result: unknown }
export interface SportsTicket {
  betId: string;
  operationId: string;
  fingerprint: string;
  matchId: string;
  pickKey: string;
  amount: number;
  multiplier: number;
  acceptedAt: Date;
}
export interface AviatorTicket {
  betId: string;
  operationId: string;
  fingerprint: string;
  roundId: string;
  amount: number;
  autoCashoutCents: number | null;
  acceptedAt: Date;
}
export interface DerbyTicket {
  betId: string;
  operationId: string;
  fingerprint: string;
  roundId: string;
  amount: number;
  acceptedAt: Date;
}
/**
 * Ember Slot seed pointer. `nonce` moves in the same write as the Ember balance, so it is the durable proof that a
 * spin was applied. Every write to this field also bumps `revision`, which keeps the whole-document CAS of the card
 * service from overwriting it with a stale copy.
 */
export interface SlotPointer { seedId: string; nonce: number }
/** Lò Thiêng: Ember burned for good in total, how many times, and the title the player wears (a tier id, or none). */
export interface ShrineRecord { burned: number; burns: number; title: string | null }
/** One bounded document per friends member. All writes go through the revision fence (CAS). No couple wallet link. */
export interface CardPlayer {
  _id: Types.ObjectId;
  revision: number;
  ruleVersion: number;
  balanceVersion?: number;
  onboardedAt: string | null;
  ember: number;
  collection: Record<string, CollectionEntry>;
  /** Unopened packs by pack id. Cards stay inside until the player opens the pack. */
  packs: Record<string, number>;
  /** Global Ember Duel notices acknowledged by this player. Kept bounded by the service. */
  claimedNoticeIds: string[];
  seenNoticeIds: string[];
  decks: Deck[];
  activeDeckId: string | null;
  packsSinceLegendary: number;
  stats: PlayerStats;
  daily: Daily;
  match: MatchState | null;
  receipts: CardReceipt[];
  /** Funded wagers stay here until a settlement or refund consumes the ticket. */
  sportsTickets?: SportsTicket[];
  /** Funded Aviator wagers stay here until cashout, crash settlement or refund. */
  aviatorTickets?: AviatorTicket[];
  /** Funded Derby Lửa slips stay here until their round is settled or the slip refunded. */
  derbyTickets?: DerbyTicket[];
  /** Funded Crazy Ember slips, the same way (same shape as a Derby ticket). */
  crazyTickets?: DerbyTicket[];
  /** Funded Ember Blackjack bets (main, side bets, doubles, splits, insurance), the same way. */
  blackjackTickets?: DerbyTicket[];
  /** Funded Sicbo Ember slips, the same way. */
  sicboTickets?: DerbyTicket[];
  /** Funded Baccarat Ember slips. */
  baccaratTickets?: DerbyTicket[];
  /** Funded S?n Ember slips, the same way. */
  stockTickets?: DerbyTicket[];
  /** Funded Funky Ember slips, the same way. */
  funkyTickets?: DerbyTicket[];
  /** Funded Câu Cá Băng slips, the same way. */
  icefishTickets?: DerbyTicket[];
  /** Funded Tỷ Phú Ember slips, the same way. */
  tycoonTickets?: DerbyTicket[];
  /** Ember Slot: active seed and next nonce. Absent until the player opens the slot. */
  slot?: SlotPointer;
  /** Absent until the player burns Ember at Lò Thiêng. */
  shrine?: ShrineRecord;
}

const schema = new Schema<CardPlayer>({
  _id: { type: Schema.Types.ObjectId, required: true },
  revision: { type: Number, required: true },
  ruleVersion: { type: Number, required: true },
  balanceVersion: Number,
  onboardedAt: { type: String, default: null },
  ember: { type: Number, required: true, min: 0 },
  collection: { type: Schema.Types.Mixed, default: {} },
  packs: { type: Schema.Types.Mixed, default: {} },
  claimedNoticeIds: { type: [String], default: [] },
  seenNoticeIds: { type: [String], default: [] },
  decks: { type: Schema.Types.Mixed, default: [] },
  activeDeckId: { type: String, default: null },
  packsSinceLegendary: { type: Number, required: true },
  stats: { type: Schema.Types.Mixed, required: true },
  daily: { type: Schema.Types.Mixed, required: true },
  match: { type: Schema.Types.Mixed, default: null },
  receipts: { type: [new Schema<CardReceipt>({ operationId: { type: String, required: true }, fingerprint: { type: String, required: true }, result: { type: Schema.Types.Mixed, default: null } }, { _id: false })], default: [] },
  sportsTickets: { type: [new Schema<SportsTicket>({
    betId: { type: String, required: true }, operationId: { type: String, required: true }, fingerprint: { type: String, required: true },
    matchId: { type: String, required: true }, pickKey: { type: String, required: true }, amount: { type: Number, required: true },
    multiplier: { type: Number, required: true }, acceptedAt: { type: Date, required: true },
  }, { _id: false })], default: undefined },
  aviatorTickets: { type: [new Schema<AviatorTicket>({
    betId: { type: String, required: true }, operationId: { type: String, required: true }, fingerprint: { type: String, required: true },
    roundId: { type: String, required: true }, amount: { type: Number, required: true }, autoCashoutCents: { type: Number, default: null }, acceptedAt: { type: Date, required: true },
  }, { _id: false })], default: undefined },
  derbyTickets: { type: [new Schema<DerbyTicket>({
    betId: { type: String, required: true }, operationId: { type: String, required: true }, fingerprint: { type: String, required: true },
    roundId: { type: String, required: true }, amount: { type: Number, required: true }, acceptedAt: { type: Date, required: true },
  }, { _id: false })], default: undefined },
  crazyTickets: { type: [new Schema<DerbyTicket>({
    betId: { type: String, required: true }, operationId: { type: String, required: true }, fingerprint: { type: String, required: true },
    roundId: { type: String, required: true }, amount: { type: Number, required: true }, acceptedAt: { type: Date, required: true },
  }, { _id: false })], default: undefined },
  blackjackTickets: { type: [new Schema<DerbyTicket>({
    betId: { type: String, required: true }, operationId: { type: String, required: true }, fingerprint: { type: String, required: true },
    roundId: { type: String, required: true }, amount: { type: Number, required: true }, acceptedAt: { type: Date, required: true },
  }, { _id: false })], default: undefined },
  sicboTickets: { type: [new Schema<DerbyTicket>({
    betId: { type: String, required: true }, operationId: { type: String, required: true }, fingerprint: { type: String, required: true },
    roundId: { type: String, required: true }, amount: { type: Number, required: true }, acceptedAt: { type: Date, required: true },
  }, { _id: false })], default: undefined },
  baccaratTickets: { type: [new Schema<DerbyTicket>({
    betId: { type: String, required: true }, operationId: { type: String, required: true }, fingerprint: { type: String, required: true },
    roundId: { type: String, required: true }, amount: { type: Number, required: true }, acceptedAt: { type: Date, required: true },
  }, { _id: false })], default: undefined },
  stockTickets: { type: [new Schema<DerbyTicket>({
    betId: { type: String, required: true }, operationId: { type: String, required: true }, fingerprint: { type: String, required: true },
    roundId: { type: String, required: true }, amount: { type: Number, required: true }, acceptedAt: { type: Date, required: true },
  }, { _id: false })], default: undefined },
  funkyTickets: { type: [new Schema<DerbyTicket>({
    betId: { type: String, required: true }, operationId: { type: String, required: true }, fingerprint: { type: String, required: true },
    roundId: { type: String, required: true }, amount: { type: Number, required: true }, acceptedAt: { type: Date, required: true },
  }, { _id: false })], default: undefined },
  icefishTickets: { type: [new Schema<DerbyTicket>({
    betId: { type: String, required: true }, operationId: { type: String, required: true }, fingerprint: { type: String, required: true },
    roundId: { type: String, required: true }, amount: { type: Number, required: true }, acceptedAt: { type: Date, required: true },
  }, { _id: false })], default: undefined },
  tycoonTickets: { type: [new Schema<DerbyTicket>({
    betId: { type: String, required: true }, operationId: { type: String, required: true }, fingerprint: { type: String, required: true },
    roundId: { type: String, required: true }, amount: { type: Number, required: true }, acceptedAt: { type: Date, required: true },
  }, { _id: false })], default: undefined },
  slot: { type: new Schema<SlotPointer>({ seedId: { type: String, required: true }, nonce: { type: Number, required: true, min: 0 } }, { _id: false }), default: undefined },
  shrine: { type: new Schema<ShrineRecord>({ burned: { type: Number, required: true, min: 0 }, burns: { type: Number, required: true, min: 0 }, title: { type: String, default: null } }, { _id: false }), default: undefined },
}, { versionKey: false, minimize: false });
schema.index({ ruleVersion: 1, 'stats.wins': -1, _id: 1 });
export const CardGamePlayer = model<CardPlayer>('CardGamePlayer', schema);
