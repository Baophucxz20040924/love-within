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

  listRecent(limit = 40): Promise<EmberDuelNoticeDoc[]> {
    return EmberDuelNotice.find({}).sort({ createdAt: -1, _id: -1 }).limit(limit).lean<EmberDuelNoticeDoc[]>().exec();
  },

  get(id: string): Promise<EmberDuelNoticeDoc | null> {
    return EmberDuelNotice.findById(id).lean<EmberDuelNoticeDoc>().exec();
  },
};
