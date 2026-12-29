import { randomInt, randomUUID } from 'node:crypto';
import type { Types } from 'mongoose';
import { CardGameLog } from '../models/CardGameLog.js';
import { FunkyBet } from '../models/FunkyBet.js';
import { FunkySteer, type FunkySteerDoc } from '../models/FunkySteer.js';
import { User } from '../models/User.js';
import { Errors } from '../utils/errors.js';
import { isAppAccount } from './credential.service.js';

/**
 * Operator side of the Funky Ember steer (the admin page and commands/funky-steer.ts): who the wheel avoids, for how
 * many of their rounds, and what they staked and got back meanwhile. The game applies it in funky.service.ts (`steerRound`).
 */
export const STEER_ROUNDS = { min: 10, max: 15 } as const;

export interface SteerPlayer { id: Types.ObjectId; email: string; displayName: string }
export interface SteerRow {
  player: SteerPlayer | null;
  status: 'running' | 'done' | 'stopped';
  rounds: number;
  played: number;
  staked: number;
  paid: number;
  createdAt: Date;
}

const flat = (text: string) => text.normalize('NFC').toLowerCase().replace(/\s+/g, '');

/** A player's account by its email, or by a name (or the part of the email before "@") that only one account has. */
async function findPlayer(text: string): Promise<SteerPlayer> {
  const wanted = flat(text);
  const users = await User.find().select('email displayName friendsSearchName role')
    .lean<{ _id: Types.ObjectId; email: string; displayName: string; friendsSearchName?: string | null; role?: string }[]>().exec();
  const found = users.filter(user => isAppAccount(user)
    && (wanted.includes('@') ? [user.email] : [user.email.split('@')[0]!, user.displayName, user.friendsSearchName ?? user.displayName]).some(name => flat(name) === wanted));
  if (!found.length) throw Errors.notFound(`Không có tài khoản nào có email hoặc tên là "${text}".`);
  if (found.length > 1) throw Errors.badRequest(`Có ${found.length} tài khoản khớp "${text}": ${found.map(user => user.email).join(', ')}. Hãy dùng email.`);
  return { id: found[0]!._id, email: found[0]!.email, displayName: found[0]!.displayName };
}

/** `adminId`: the admin who did it on the admin page, null from the command. */
const audit = (userId: Types.ObjectId, adminId: string | null, payload: Record<string, unknown>) =>
  CardGameLog.create({ userId, kind: 'ember', operationId: `ops:${randomUUID()}`, payload: { source: 'opsFunkySteer', adminId, ...payload } });

/** Starts over for a player who already has a steer. Without a count it is drawn between 10 and 15. */
export async function setFunkySteer(who: string, count?: number, adminId: string | null = null): Promise<{ player: SteerPlayer; rounds: number }> {
  const rounds = count ?? randomInt(STEER_ROUNDS.min, STEER_ROUNDS.max + 1);
  if (!Number.isInteger(rounds) || rounds < STEER_ROUNDS.min || rounds > STEER_ROUNDS.max) throw Errors.badRequest(`Số vòng phải từ ${STEER_ROUNDS.min} đến ${STEER_ROUNDS.max}.`);
  const player = await findPlayer(who);
  await FunkySteer.replaceOne({ _id: player.id }, { rounds, played: [], createdAt: new Date(), stoppedAt: null }, { upsert: true }).exec();
  await audit(player.id, adminId, { action: 'set', rounds });
  return { player, rounds };
}

export async function stopFunkySteer(who: string, adminId: string | null = null): Promise<{ player: SteerPlayer; stopped: boolean }> {
  const player = await findPlayer(who);
  const running = { _id: player.id, stoppedAt: null, $expr: { $lt: [{ $size: '$played' }, '$rounds'] } };
  const steer = await FunkySteer.findOneAndUpdate(running, { $set: { stoppedAt: new Date() } }).lean<FunkySteerDoc>().exec();
  if (steer) await audit(player.id, adminId, { action: 'stop', rounds: steer.rounds, played: steer.played.length });
  return { player, stopped: Boolean(steer) };
}

export async function listFunkySteers(): Promise<SteerRow[]> {
  const steers = await FunkySteer.find().sort({ createdAt: -1 }).lean<FunkySteerDoc[]>().exec();
  return Promise.all(steers.map(async steer => {
    const [user, [sums]] = await Promise.all([
      User.findById(steer._id).select('email displayName').lean<{ email: string; displayName: string }>().exec(),
      FunkyBet.aggregate<{ staked: number; paid: number }>([
        { $match: { userId: steer._id, roundId: { $in: steer.played }, status: 'settled' } },
        { $group: { _id: null, staked: { $sum: '$amount' }, paid: { $sum: '$payout' } } },
      ]).exec(),
    ]);
    return {
      player: user && { id: steer._id, email: user.email, displayName: user.displayName },
      status: steer.played.length >= steer.rounds ? 'done' as const : steer.stoppedAt ? 'stopped' as const : 'running' as const,
      rounds: steer.rounds, played: steer.played.length, staked: sums?.staked ?? 0, paid: sums?.paid ?? 0, createdAt: steer.createdAt,
    };
  }));
}
