import { randomUUID } from 'node:crypto';
import type { Types } from 'mongoose';
import { User } from '../models/User.js';
import { CardGamePlayer, type CardPlayer } from '../models/CardGamePlayer.js';
import { CardGameLog } from '../models/CardGameLog.js';
import { freshPlayer } from '../repositories/cardGame.repository.js';
import { cardGamePvpRepository } from '../repositories/cardGamePvp.repository.js';
import { dayKey } from './cardGame/time.js';
import { Errors } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

/**
 * Operator tools behind POST /api/ops/* (see routes/ops.routes.ts). Both write outside the revision fence on
 * purpose: bumping `revision` makes any CAS write the player already had in flight fail with 409, so their client
 * refetches instead of saving a balance or a collection that no longer exists.
 */

/** One call cannot move more Ember than this; the field is a plain number and nothing here should overflow it. */
const MAX_AMOUNT = 100_000_000;

async function findUser(email: string): Promise<Types.ObjectId> {
  const user = await User.findOne({ email }).select('_id').lean<{ _id: Types.ObjectId }>().exec();
  if (!user) throw Errors.notFound('Không tìm thấy tài khoản với email này.');
  return user._id;
}

/** Best effort audit row; the change is already applied, so a failed insert must not report the call as failed. */
async function audit(userId: Types.ObjectId, payload: Record<string, unknown>): Promise<void> {
  try { await CardGameLog.create({ userId, kind: 'ember', operationId: `ops:${randomUUID()}`, payload }); }
  catch (error) { logger.warn('ops card game audit failed', { code: (error as { code?: string | number })?.code }); }
}

/** Create the card-game row for an account that has never opened the game; it is normally created on first read. */
async function ensurePlayer(userId: Types.ObjectId): Promise<void> {
  try { await CardGamePlayer.create(freshPlayer(userId, dayKey())); }
  catch (error) { if ((error as { code?: number })?.code !== 11000) throw error; }
}

export interface AddEmberResult { userId: string; before: number; after: number; created: boolean }

/** POST /api/ops/add-ember — top up one account's Ember by `amount`. Nothing else about the account is touched. */
export async function addEmber(email: string, amount: number): Promise<AddEmberResult> {
  const userId = await findUser(email);
  const existing = await CardGamePlayer.findById(userId).select('ember').lean<{ ember: number }>().exec();
  if (!existing) await ensurePlayer(userId);
  const before = existing?.ember ?? 0;
  if (before + amount > MAX_AMOUNT) throw Errors.badRequest(`Cộng xong sẽ vượt mức tối đa ${MAX_AMOUNT.toLocaleString('vi-VN')} Ember.`);
  // $inc is atomic, so the stored total stays right even if the player is spending at the same moment.
  await CardGamePlayer.updateOne({ _id: userId }, { $inc: { ember: amount, revision: 1 } }).exec();
  const result = { userId: String(userId), before, after: before + amount, created: !existing };
  await audit(userId, { ...result, amount, source: 'opsAddEmber' });
  logger.warn('ops ember added', { targetId: result.userId, before, after: result.after });
  return result;
}

export interface ResetPlayerResult {
  userId: string;
  existed: boolean;
  duelsClosed: number;
  /** What the wipe threw away, so the call says plainly how much was lost. */
  removed: { ember: number; cards: number; packs: number; decks: number; wins: number; losses: number; onboarded: boolean };
}

const countCards = (collection: CardPlayer['collection']) =>
  Object.values(collection ?? {}).reduce((total, entry) => total + (entry?.byLevel ?? []).reduce((a, b) => a + b, 0), 0);
const countPacks = (packs: CardPlayer['packs']) => Object.values(packs ?? {}).reduce((a, b) => a + b, 0);

/**
 * POST /api/ops/reset-player — put one account back to never having played: no Ember, no cards, no packs, no decks,
 * no stats, no match. Open friend duels are closed because the deck behind them is gone. The CardGameLog audit trail
 * is deliberately kept: it is the record of what happened, including this reset.
 */
export async function resetPlayer(email: string): Promise<ResetPlayerResult> {
  const userId = await findUser(email);
  let existing = await CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
  const duelsClosed = await cardGamePvpRepository.closeAllFor(String(userId), new Date());
  if (existing) {
    for (let attempt = 0; ; attempt++) {
      if (!existing || attempt === 5) throw Errors.conflict('Dữ liệu trò chơi đã thay đổi. Hãy thử lại.');
      const reset = await CardGamePlayer.replaceOne({ _id: userId, revision: existing.revision }, {
        ...freshPlayer(userId, dayKey()), revision: existing.revision + 1, sportsTickets: existing.sportsTickets, aviatorTickets: existing.aviatorTickets, derbyTickets: existing.derbyTickets, crazyTickets: existing.crazyTickets, blackjackTickets: existing.blackjackTickets, sicboTickets: existing.sicboTickets, baccaratTickets: existing.baccaratTickets, stockTickets: existing.stockTickets, funkyTickets: existing.funkyTickets, icefishTickets: existing.icefishTickets, tycoonTickets: existing.tycoonTickets,
      }).exec();
      if (reset.modifiedCount === 1) break;
      existing = await CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
    }
  } else {
    await ensurePlayer(userId);
  }
  const removed = {
    ember: existing?.ember ?? 0,
    cards: countCards(existing?.collection ?? {}),
    packs: countPacks(existing?.packs ?? {}),
    decks: existing?.decks?.length ?? 0,
    wins: existing?.stats?.wins ?? 0,
    losses: existing?.stats?.losses ?? 0,
    onboarded: Boolean(existing?.onboardedAt),
  };
  const result = { userId: String(userId), existed: Boolean(existing), duelsClosed, removed };
  await audit(userId, { ...result, source: 'opsResetPlayer' });
  logger.warn('ops card game player reset', { targetId: result.userId, duelsClosed, ember: removed.ember, cards: removed.cards });
  return result;
}
