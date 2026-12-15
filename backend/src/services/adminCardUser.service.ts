import { Types } from 'mongoose';
import { CARD_BY_ID } from '../config/cardGame/cards.js';
import { RULES } from '../config/cardGame/rules.js';
import { CardGamePlayer, type CardPlayer } from '../models/CardGamePlayer.js';
import { cardGameRepository } from '../repositories/cardGame.repository.js';
import { userRepository } from '../repositories/user.repository.js';
import { Errors } from '../utils/errors.js';
import { credentialService } from './credential.service.js';
import type { AdminIdentity } from './admin.service.js';
import { collectionView, migrateCollection, normalizeEntry } from './cardGame/economy.js';
import { dayKey } from './cardGame/time.js';

const MAX_EMBER = 100_000_000;
const MAX_CARD_COPIES = 1_000_000;

async function target(email: string): Promise<{ id: Types.ObjectId; email: string; displayName: string }> {
  const user = await userRepository.findRecoveryByEmail(email);
  if (!user || user.role === 'admin') throw Errors.notFound('Không tìm thấy tài khoản người dùng.');
  return { id: user._id as Types.ObjectId, email: user.email, displayName: user.displayName };
}

function assertRevision(player: CardPlayer, expectedRevision: number): void {
  if (player.revision !== expectedRevision) throw Errors.conflict('Dữ liệu Ember Duel đã thay đổi. Hãy tải lại trước khi chỉnh sửa.');
}

function view(player: CardPlayer, user: { email: string; displayName: string }) {
  const collection = collectionView(player.collection);
  return {
    user, revision: player.revision, ember: player.ember, onboarded: Boolean(player.onboardedAt),
    collection: Object.entries(collection).map(([cardId, entry]) => ({ cardId, name: CARD_BY_ID.get(cardId)?.name ?? cardId, ...entry })),
  };
}

export const adminCardUserService = {
  async get(actor: AdminIdentity, email: string) {
    await credentialService.assertAdmin(actor.userId, actor.credentialVersion);
    const user = await target(email);
    const player = await cardGameRepository.get(user.id, dayKey());
    return view(player, { email: user.email, displayName: user.displayName });
  },

  async setEmber(actor: AdminIdentity, input: { email: string; expectedRevision: number; ember: number }) {
    await credentialService.assertAdmin(actor.userId, actor.credentialVersion);
    if (!Number.isSafeInteger(input.ember) || input.ember < 0 || input.ember > MAX_EMBER) throw Errors.badRequest('Số Ember không hợp lệ.');
    const user = await target(input.email);
    const player = await cardGameRepository.get(user.id, dayKey());
    assertRevision(player, input.expectedRevision);
    const updated = await CardGamePlayer.findOneAndUpdate(
      { _id: user.id, revision: input.expectedRevision },
      { $set: { ember: input.ember }, $inc: { revision: 1 } },
      { new: true, runValidators: true },
    ).lean<CardPlayer>().exec();
    if (!updated) throw Errors.conflict('Dữ liệu Ember Duel đã thay đổi. Hãy tải lại trước khi chỉnh sửa.');
    await cardGameRepository.log(user.id, 'ember', `admin:set-ember:${actor.userId}:${user.id}:${input.expectedRevision}`, {
      source: 'adminUser', action: 'setEmber', before: player.ember, after: input.ember, adminId: actor.userId,
    });
    return view(updated, { email: user.email, displayName: user.displayName });
  },

  async setCard(actor: AdminIdentity, input: { email: string; expectedRevision: number; cardId: string; level: number; count: number }) {
    await credentialService.assertAdmin(actor.userId, actor.credentialVersion);
    const card = CARD_BY_ID.get(input.cardId);
    if (!card || card.token) throw Errors.badRequest('Không tìm thấy lá bài sưu tập.');
    if (!Number.isInteger(input.level) || input.level < 0 || input.level > RULES.maxLevel || !Number.isInteger(input.count) || input.count < 0 || input.count > MAX_CARD_COPIES) throw Errors.badRequest('Số lượng hoặc cấp thẻ không hợp lệ.');
    const user = await target(input.email);
    const player = await cardGameRepository.get(user.id, dayKey());
    assertRevision(player, input.expectedRevision);
    const next = structuredClone(player);
    next.collection = migrateCollection(next.collection);
    const entry = normalizeEntry(next.collection[input.cardId]);
    entry.byLevel[input.level] = input.count;
    if (entry.byLevel.some(value => value > 0)) next.collection[input.cardId] = entry;
    else delete next.collection[input.cardId];
    const result = await cardGameRepository.cas(player, next);
    if (!result) throw Errors.conflict('Dữ liệu Ember Duel đã thay đổi. Hãy tải lại trước khi chỉnh sửa.');
    next.revision = player.revision + 1;
    await cardGameRepository.log(user.id, 'adminGift', `admin:set-card:${actor.userId}:${user.id}:${input.expectedRevision}:${input.cardId}:${input.level}`, {
      source: 'adminUser', action: 'setCard', cardId: input.cardId, level: input.level, before: normalizeEntry(player.collection[input.cardId]).byLevel, after: entry.byLevel, adminId: actor.userId,
    });
    return view(next, { email: user.email, displayName: user.displayName });
  },
};
