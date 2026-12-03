import { Types } from 'mongoose';
import { EmberDuelNotice, type EmberDuelNoticeDoc, type EmberDuelNoticeKind } from '../models/EmberDuelNotice.js';

export interface NewEmberDuelNotice {
  kind: EmberDuelNoticeKind;
  title: string;
  body: string;
  packId?: string | null;
  packCount?: number | null;
  banner?: boolean;
  actorId: string;
  expiresAt: Date;
}

export const emberDuelNoticeRepository = {
  create(input: NewEmberDuelNotice): Promise<EmberDuelNoticeDoc> {
    return EmberDuelNotice.create({
      ...input,
      actorId: new Types.ObjectId(input.actorId),
      packId: input.packId ?? null,
      packCount: input.packCount ?? null,
      banner: input.banner === true,
      createdAt: new Date(),
    });
  },

  listActive(limit = 50): Promise<EmberDuelNoticeDoc[]> {
    return EmberDuelNotice.find({ expiresAt: { $gt: new Date() } })
      .sort({ createdAt: -1, _id: -1 }).limit(limit).lean<EmberDuelNoticeDoc[]>().exec();
  },

  listRecent(limit: number, before?: string): Promise<EmberDuelNoticeDoc[]> {
    return EmberDuelNotice.find(before ? { _id: { $lt: before } } : {})
      .sort({ _id: -1 }).limit(limit).lean<EmberDuelNoticeDoc[]>().exec();
  },

  get(id: string): Promise<EmberDuelNoticeDoc | null> {
    return EmberDuelNotice.findById(id).lean<EmberDuelNoticeDoc>().exec();
  },

  async remove(id: string): Promise<void> {
    await EmberDuelNotice.deleteOne({ _id: id }).exec();
  },
};
