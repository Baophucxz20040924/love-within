import { RANDOM_ONLY_PACK_BY_ID, PACK_BY_ID } from '../config/cardGame/packs.js';
import { cardGameRepository } from '../repositories/cardGame.repository.js';
import { userRepository } from '../repositories/user.repository.js';
import { Errors } from '../utils/errors.js';
import { credentialService, isAppAccount, normalizeEmail } from './credential.service.js';
import type { AdminIdentity } from './admin.service.js';
import { dayKey } from './cardGame/time.js';

/**
 * Grants unopened packs directly to one account. This deliberately uses the
 * card player's CAS and receipts, just like the admin card grant, so retries
 * cannot duplicate a grant after a slow request or a lost response.
 */
export const adminPackGiftService = {
  async gift(actor: AdminIdentity, input: { email: string; packId: string; count: number; operationId: string }) {
    await credentialService.assertAdmin(actor.userId, actor.credentialVersion);
    const email = normalizeEmail(input.email);
    const pack = PACK_BY_ID.get(input.packId) ?? RANDOM_ONLY_PACK_BY_ID.get(input.packId);
    if (!pack) throw Errors.badRequest('Không tìm thấy loại pack.');
    const user = await userRepository.findRecoveryByEmail(email);
    if (!user || !isAppAccount(user)) throw Errors.notFound('Không tìm thấy tài khoản người dùng');
    const userId = user._id;
    const fingerprint = `${email}:${pack.id}:${input.count}`;
    for (let attempt = 0; attempt < 5; attempt++) {
      const player = await cardGameRepository.get(userId, dayKey());
      const existing = player.receipts.find(receipt => receipt.operationId === input.operationId);
      if (existing) {
        if (existing.fingerprint !== fingerprint) throw Errors.conflict('Mã thao tác đã được sử dụng.');
        return existing.result;
      }
      const next = structuredClone(player);
      next.packs[pack.id] = (next.packs[pack.id] ?? 0) + input.count;
      const result = { email: user.email, packId: pack.id, count: input.count, owned: next.packs[pack.id] };
      next.receipts = [...next.receipts, { operationId: input.operationId, fingerprint, result }].slice(-20);
      if (await cardGameRepository.cas(player, next)) {
        await cardGameRepository.log(userId, 'adminGift', input.operationId, {
          packId: pack.id, count: input.count, adminId: actor.userId,
        });
        return result;
      }
    }
    throw Errors.conflict('Dữ liệu trò chơi thay đổi, hãy thử lại.');
  },
};
