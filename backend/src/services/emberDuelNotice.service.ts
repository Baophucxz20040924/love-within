import { GOLDEN_PACK, PACKS, PACK_BY_ID, RANDOM_ONLY_PACK_BY_ID } from '../config/cardGame/packs.js';
import { emberDuelNoticeRepository, type NewEmberDuelNotice } from '../repositories/emberDuelNotice.repository.js';
import { Errors } from '../utils/errors.js';
import type { AdminIdentity } from './admin.service.js';
import { credentialService } from './credential.service.js';

const DEFAULT_EXPIRY_MS = 30 * 86_400_000;

export interface NoticeInput {
  title: string;
  body: string;
  banner?: boolean;
  expiresAt?: string;
}

function expiry(value?: string): Date {
  const date = value ? new Date(value) : new Date(Date.now() + DEFAULT_EXPIRY_MS);
  if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) throw Errors.badRequest('Thời hạn thông báo phải ở tương lai.');
  return date;
}

function view(doc: { _id: unknown; kind: string; title: string; body: string; packId: string | null; packCount: number | null; banner: boolean; createdAt: Date; expiresAt: Date }) {
  return {
    id: String(doc._id), kind: doc.kind, title: doc.title, body: doc.body,
    packId: doc.packId, packCount: doc.packCount, banner: doc.banner,
    createdAt: doc.createdAt.toISOString(), expiresAt: doc.expiresAt.toISOString(),
  };
}

async function assertAdmin(actor: AdminIdentity): Promise<void> {
  await credentialService.assertAdmin(actor.userId, actor.credentialVersion);
}

export const emberDuelNoticeService = {
  async list(actor: AdminIdentity, before?: string) {
    await assertAdmin(actor);
    const pageSize = 40;
    const rows = await emberDuelNoticeRepository.listRecent(pageSize + 1, before);
    const notices = rows.slice(0, pageSize).map(view);
    return { packs: [...PACKS, GOLDEN_PACK].map(pack => ({ id: pack.id, name: pack.name })), notices,
      nextCursor: rows.length > pageSize ? notices[pageSize - 1]!.id : null };
  },

  async createGift(actor: AdminIdentity, input: NoticeInput & { packId: string; packCount: number }) {
    await assertAdmin(actor);
    const pack = PACK_BY_ID.get(input.packId) ?? RANDOM_ONLY_PACK_BY_ID.get(input.packId);
    if (!pack) throw Errors.badRequest('Không tìm thấy loại pack.');
    const body = input.body || `Bạn được tặng ${input.packCount} pack ${pack.name}.`;
    const row: NewEmberDuelNotice = {
      kind: 'gift', title: input.title || 'Quà Ember Duel', body,
      packId: pack.id, packCount: input.packCount, banner: false,
      actorId: actor.userId, expiresAt: expiry(input.expiresAt),
    };
    return view(await emberDuelNoticeRepository.create(row));
  },

  async createAnnouncement(actor: AdminIdentity, input: NoticeInput) {
    await assertAdmin(actor);
    const row: NewEmberDuelNotice = {
      kind: 'announcement', title: input.title, body: input.body,
      packId: null, packCount: null, banner: input.banner === true,
      actorId: actor.userId, expiresAt: expiry(input.expiresAt),
    };
    return view(await emberDuelNoticeRepository.create(row));
  },

  async remove(actor: AdminIdentity, id: string) {
    await assertAdmin(actor);
    await emberDuelNoticeRepository.remove(id);
    return { id };
  },
};
