import { Types } from 'mongoose';
import { CARD_BY_ID } from '../config/cardGame/cards.js';
import { cardGameRepository } from '../repositories/cardGame.repository.js';
import { userRepository } from '../repositories/user.repository.js';
import { Errors } from '../utils/errors.js';
import { credentialService } from './credential.service.js';
import type { AdminIdentity } from './admin.service.js';
import { dayKey } from './cardGame/time.js';
import { normalizeEntry } from './cardGame/economy.js';

export const adminCardGiftService = {
  async gift(actor: AdminIdentity, input: { email: string; cardId: string; count: number; level: number; operationId: string }) {
    await credentialService.assertAdmin(actor.userId, actor.credentialVersion);
    const card = CARD_BY_ID.get(input.cardId);
    if (!card || card.token) throw Errors.badRequest('Không tìm thấy lá bài sưu tập.');
    const user = await userRepository.findRecoveryByEmail(input.email);
    if (!user || user.role === 'admin') throw Errors.notFound('Không tìm thấy tài khoản người dùng');
    const userId = user._id as Types.ObjectId;
    for (let attempt = 0; attempt < 5; attempt++) {
      const player = await cardGameRepository.get(userId, dayKey());
      const existing = player.receipts.find(r => r.operationId === input.operationId);
      if (existing) {
        if (existing.fingerprint !== `${input.email}:${input.cardId}:${input.count}:${input.level}`) throw Errors.conflict('Mã thao tác đã được sử dụng.');
        return existing.result;
      }
      const next = structuredClone(player);
      const entry = normalizeEntry(next.collection[input.cardId]);
      entry.byLevel[input.level] = (entry.byLevel[input.level] ?? 0) + input.count;
      next.collection[input.cardId] = entry;
      const result = { email: user.email, cardId: input.cardId, count: input.count, level: input.level };
      const fingerprint = `${input.email}:${input.cardId}:${input.count}:${input.level}`;
      next.receipts = [...next.receipts, { operationId: input.operationId, fingerprint, result }].slice(-20);
      if (await cardGameRepository.cas(player, next)) {
        await cardGameRepository.log(userId, 'adminGift', input.operationId, { cardId: input.cardId, count: input.count, level: input.level, adminId: actor.userId });
        return result;
      }
    }
    throw Errors.conflict('Dữ liệu trò chơi thay đổi, hãy thử lại.');
  },
};
