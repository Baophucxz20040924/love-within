import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { CardGamePlayer, type CardPlayer, type SlotPointer } from '../models/CardGamePlayer.js';
import { SlotSeed, type SlotSeedDoc } from '../models/SlotSeed.js';
import { SlotSpin, type SlotSpinDoc } from '../models/SlotSpin.js';
import { cardGameRepository } from '../repositories/cardGame.repository.js';
import { AppError, Errors } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { spin as runEngine, type SlotSpinResult } from './slot/engine.js';
import { CURRENT_MATH, describeCurrentMath, describeTable, mathTable } from './slot/math.js';
import { SLOT_ALGORITHM, commitServerSeed, newClientSeed, newServerSeed, seedStream } from './slot/rng.js';

/**
 * Ember Slot (plan/EMBER_SLOT.md §5.1). Every spin is resolved on the server from the player's committed seed pair,
 * written to Ember in one atomic update and stored with its full script so the browser only replays it.
 *
 * Money path, in order:
 *   1. the same operationId returns the stored outcome;
 *   2. the result is computed and a `pending` SlotSpin is created (unique per seed and nonce);
 *   3. one updateOne moves Ember, revision and the seed nonce together, fenced by the revision the client saw;
 *   4. the spin becomes `settled` and a CardGameLog row is written; a lost write becomes `void` after a revision
 *      bump guarantees the stale update can never land later.
 */

export interface SlotOperation { operationId: string; expectedRevision: number }

export interface SlotFairness {
  seedId: string;
  commit: string;
  clientSeed: string;
  nonce: number;
  /** Revealed only after the seed pair has been rotated. */
  serverSeed: string | null;
  algorithm: string;
  mathVersion: string;
  mathHash: string;
}

export interface SlotSpinSummary {
  id: string;
  bet: number;
  payout: number;
  maxMultiplier: number;
  freeSpins: number;
  capped: boolean;
  status: SlotSpinDoc['status'];
  createdAt: string;
  fairness: SlotFairness;
}

export interface SlotSpinView extends SlotSpinSummary { script: SlotSpinResult }

export interface SlotSeedView { id: string; commit: string; clientSeed: string; nonce: number; algorithm: string }

const disabled = () => new AppError(503, 'SLOT_DISABLED', 'Ember Slot đang tạm dừng.');
const CLIENT_SEED = /^[A-Za-z0-9_-]{1,64}$/;

/** Process-local RTP watch: a math or code bug that prints Ember shows up here long before the daily report. */
const watch = { wagered: 0, paid: 0, spins: 0, warnedAt: 0 };
const WATCH_MIN_SPINS = 2_000;
const WATCH_RTP_LIMIT = 1.5;
const WATCH_WARN_EVERY_MS = 60 * 60_000;

function assertEnabled(): void {
  if (!env.slot.enabled) throw disabled();
}

function playerState(userId: Types.ObjectId): Promise<CardPlayer | null> {
  return CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
}

function ensureOnboarded(player: CardPlayer | null): asserts player is CardPlayer {
  if (!player?.onboardedAt) throw new AppError(409, 'CARD_NOT_ONBOARDED', 'Hãy mở Ember Duel trước khi chơi Ember Slot.');
}

function seedView(seed: SlotSeedDoc, nonce: number): SlotSeedView {
  return { id: String(seed._id), commit: seed.commit, clientSeed: seed.clientSeed, nonce, algorithm: seed.algorithm };
}

function fairnessOf(spin: SlotSpinDoc, seed: Pick<SlotSeedDoc, 'commit' | 'clientSeed' | 'algorithm' | 'status' | 'serverSeed'> | undefined): SlotFairness {
  return {
    seedId: String(spin.seedId), commit: seed?.commit ?? '', clientSeed: seed?.clientSeed ?? '', nonce: spin.nonce,
    serverSeed: seed?.status === 'revealed' ? seed.serverSeed ?? null : null,
    algorithm: seed?.algorithm ?? SLOT_ALGORITHM, mathVersion: spin.mathVersion, mathHash: spin.mathHash,
  };
}

function summaryOf(spin: SlotSpinDoc, seed: SlotSeedDoc | undefined): SlotSpinSummary {
  return {
    id: String(spin._id), bet: spin.bet, payout: spin.payout, maxMultiplier: spin.maxMultiplier, freeSpins: spin.freeSpins, capped: spin.capped,
    status: spin.status, createdAt: spin.createdAt.toISOString(), fairness: fairnessOf(spin, seed),
  };
}

function viewOf(spin: SlotSpinDoc, seed: SlotSeedDoc | undefined): SlotSpinView {
  return { ...summaryOf(spin, seed), script: spin.script as SlotSpinResult };
}

/** Seeds for a set of spins, server seed included where it is already public. */
async function seedsFor(spins: SlotSpinDoc[]): Promise<Map<string, SlotSeedDoc>> {
  const ids = [...new Set(spins.map(spin => String(spin.seedId)))];
  if (!ids.length) return new Map();
  const seeds = await SlotSeed.find({ _id: { $in: ids } }).select('+serverSeed').exec();
  return new Map(seeds.map(seed => [String(seed._id), seed]));
}

async function createSeed(userId: Types.ObjectId, clientSeed: string): Promise<SlotSeedDoc> {
  const serverSeed = newServerSeed();
  const created = await SlotSeed.create({ userId, serverSeed, commit: commitServerSeed(serverSeed), clientSeed, status: 'active', algorithm: SLOT_ALGORITHM });
  // `select: false` hides the server seed on reads; the created document still carries it for this request.
  created.serverSeed = serverSeed;
  return created;
}

/**
 * The player's active seed pair, created on first use. Setting the pointer bumps `revision` so a concurrent
 * whole-document CAS in the card service fails instead of erasing it.
 */
async function ensureSeed(player: CardPlayer): Promise<{ seed: SlotSeedDoc; pointer: SlotPointer; player: CardPlayer }> {
  if (player.slot) {
    const seed = await SlotSeed.findOne({ _id: player.slot.seedId, userId: player._id }).select('+serverSeed').exec();
    if (seed && seed.status === 'active') return { seed, pointer: player.slot, player };
    logger.warn('slot seed pointer repaired', { userId: String(player._id), seedId: player.slot.seedId, found: Boolean(seed) });
  }
  const fresh = await createSeed(player._id, newClientSeed());
  const pointer: SlotPointer = { seedId: String(fresh._id), nonce: 0 };
  const filter = player.slot ? { _id: player._id, 'slot.seedId': player.slot.seedId } : { _id: player._id, slot: { $exists: false } };
  const updated = await CardGamePlayer.updateOne(filter, { $set: { slot: pointer }, $inc: { revision: 1 } }).exec();
  if (updated.modifiedCount === 1) {
    const current = await playerState(player._id);
    ensureOnboarded(current);
    return { seed: fresh, pointer, player: current };
  }
  // Another request set the pointer first: use theirs and drop the spare seed.
  await SlotSeed.deleteOne({ _id: fresh._id, status: 'active' }).exec();
  const current = await playerState(player._id);
  ensureOnboarded(current);
  if (!current.slot) throw Errors.conflict('Dữ liệu Ember Slot đang được cập nhật. Hãy tải lại.');
  const seed = await SlotSeed.findOne({ _id: current.slot.seedId, userId: player._id }).select('+serverSeed').exec();
  if (!seed) throw Errors.conflict('Dữ liệu Ember Slot đang được cập nhật. Hãy tải lại.');
  return { seed, pointer: current.slot, player: current };
}

async function settle(spin: SlotSpinDoc): Promise<SlotSpinDoc> {
  const settled = await SlotSpin.findOneAndUpdate({ _id: spin._id, status: 'pending' }, { $set: { status: 'settled', settledAt: new Date() } }, { new: true }).exec();
  if (!settled) return (await SlotSpin.findById(spin._id).exec()) ?? spin;
  await cardGameRepository.log(spin.userId, 'ember', `slot:spin:${spin.operationId}`, {
    source: 'slot', action: 'spin', spinId: String(spin._id), bet: spin.bet, payout: spin.payout, net: spin.payout - spin.bet,
    seedId: String(spin.seedId), nonce: spin.nonce, maxMultiplier: spin.maxMultiplier, freeSpins: spin.freeSpins, capped: spin.capped, mathVersion: spin.mathVersion,
  });
  watch.wagered += spin.bet; watch.paid += spin.payout; watch.spins += 1;
  if (watch.spins >= WATCH_MIN_SPINS && watch.paid > watch.wagered * WATCH_RTP_LIMIT && Date.now() - watch.warnedAt > WATCH_WARN_EVERY_MS) {
    watch.warnedAt = Date.now();
    logger.warn('slot RTP above watch limit since boot', { spins: watch.spins, wagered: watch.wagered, paid: watch.paid, rtp: Number((watch.paid / watch.wagered).toFixed(3)) });
  }
  return settled;
}

async function markVoid(spin: SlotSpinDoc): Promise<SlotSpinDoc> {
  const voided = await SlotSpin.findOneAndUpdate({ _id: spin._id, status: 'pending' }, { $set: { status: 'void', settledAt: new Date() } }, { new: true }).exec();
  return voided ?? (await SlotSpin.findById(spin._id).exec()) ?? spin;
}

/** Did the atomic write of this spin land? The nonce moved past it, on the active seed or on the seed it was rotated out of. */
async function applied(spin: SlotSpinDoc, player: CardPlayer | null): Promise<boolean> {
  const pointer = player?.slot;
  if (pointer && pointer.seedId === String(spin.seedId)) return pointer.nonce > spin.nonce;
  const seed = await SlotSeed.findById(spin.seedId).exec();
  return seed?.status === 'revealed' && seed.nonceEnd !== null && seed.nonceEnd > spin.nonce;
}

/**
 * Finish a `pending` spin after a crash, a timeout or a lost write. Fencing first: bumping the revision the write
 * was conditioned on guarantees it can no longer apply, so the second check decides for good.
 */
async function resolvePending(spin: SlotSpinDoc): Promise<SlotSpinDoc> {
  if (spin.status !== 'pending') return spin;
  let player = await playerState(spin.userId);
  if (await applied(spin, player)) return settle(spin);
  await CardGamePlayer.updateOne({ _id: spin.userId, revision: spin.expectedRevision }, { $inc: { revision: 1 } }).exec();
  player = await playerState(spin.userId);
  if (await applied(spin, player)) return settle(spin);
  return markVoid(spin);
}

async function recoverPending(userId: Types.ObjectId): Promise<void> {
  const pending = await SlotSpin.find({ userId, status: 'pending' }).sort({ createdAt: 1 }).exec();
  for (const spin of pending) await resolvePending(spin);
}

function fingerprintOf(op: SlotOperation, bet: number): string {
  return createHash('sha256').update(JSON.stringify([op.expectedRevision, bet])).digest('hex');
}

function config() {
  return { betLevels: env.slot.betLevels, maxPayout: env.slot.maxPayout, maxWinMultiplier: Math.min(env.slot.maxWinMultiplier, CURRENT_MATH.maxWinMultiplier) };
}

async function stateOf(userId: Types.ObjectId) {
  const player = await playerState(userId);
  ensureOnboarded(player);
  const ensured = await ensureSeed(player);
  await recoverPending(userId);
  const current = (await playerState(userId)) ?? ensured.player;
  ensureOnboarded(current);
  const pointer = current.slot ?? ensured.pointer;
  const last = await SlotSpin.findOne({ userId, status: 'settled' }).sort({ createdAt: -1, _id: -1 }).exec();
  const seeds = last ? await seedsFor([last]) : new Map<string, SlotSeedDoc>();
  return {
    config: config(), math: describeCurrentMath(), seed: seedView(ensured.seed, pointer.nonce),
    last: last ? viewOf(last, seeds.get(String(last.seedId))) : null, ember: current.ember, revision: current.revision,
  };
}

async function outcome(userId: Types.ObjectId, spin: SlotSpinDoc) {
  const seeds = await seedsFor([spin]);
  const player = await playerState(userId);
  ensureOnboarded(player);
  const seed = player.slot ? await SlotSeed.findById(player.slot.seedId).exec() : null;
  return {
    spin: viewOf(spin, seeds.get(String(spin.seedId))), ember: player.ember, revision: player.revision,
    seed: seed && player.slot ? seedView(seed, player.slot.nonce) : null,
  };
}

export const slotService = {
  async state(userId: Types.ObjectId) {
    assertEnabled();
    return stateOf(userId);
  },

  async spin(userId: Types.ObjectId, op: SlotOperation, bet: number) {
    assertEnabled();
    if (!Number.isSafeInteger(bet) || !env.slot.betLevels.includes(bet)) throw new AppError(422, 'SLOT_BET_INVALID', `Mức cược phải là một trong: ${env.slot.betLevels.join(', ')} Ember.`);
    const fingerprint = fingerprintOf(op, bet);

    let spin: SlotSpinDoc | null = await SlotSpin.findOne({ operationId: op.operationId }).exec();
    if (!spin) {
      const player = await playerState(userId);
      ensureOnboarded(player);
      if (!player.slot) throw Errors.conflict('Hãy tải lại Ember Slot trước khi quay.');
      await recoverPending(userId);
      const current = await playerState(userId);
      ensureOnboarded(current);
      if (current.revision !== op.expectedRevision) throw Errors.conflict('Dữ liệu Ember đã thay đổi. Hãy tải lại trước khi quay.');
      if (current.ember < bet) throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', `Cần ${bet} Ember, bạn còn ${current.ember}.`);
      const pointer = current.slot;
      if (!pointer) throw Errors.conflict('Hãy tải lại Ember Slot trước khi quay.');
      const seed = await SlotSeed.findOne({ _id: pointer.seedId, userId, status: 'active' }).select('+serverSeed').exec();
      if (!seed) throw Errors.conflict('Hãy tải lại Ember Slot trước khi quay.');

      const result = runEngine(seedStream(seed.serverSeed, seed.clientSeed, pointer.nonce), bet);
      const hardCap = Math.min(env.slot.maxPayout, bet * env.slot.maxWinMultiplier);
      const payout = Math.min(result.totalWin, hardCap);
      try {
        spin = await SlotSpin.create({
          userId, operationId: op.operationId, fingerprint, expectedRevision: op.expectedRevision, seedId: seed._id, nonce: pointer.nonce,
          bet, payout, maxMultiplier: result.maxMultiplier, freeSpins: result.freeSpinsTotal, capped: result.capped || payout < result.totalWin,
          mathVersion: result.mathVersion, mathHash: result.mathHash, script: result, status: 'pending',
        });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        spin = await SlotSpin.findOne({ operationId: op.operationId }).exec();
        if (!spin) throw Errors.conflict('Một lượt quay khác đang được xử lý. Hãy tải lại.');
      }
    }
    if (!spin) throw Errors.internal('Không thể tạo lượt quay.');
    if (String(spin.userId) !== String(userId)) throw Errors.forbidden();
    if (spin.fingerprint !== fingerprint) throw Errors.conflict('Mã thao tác đã được dùng cho nội dung khác.');

    if (spin.status === 'pending') {
      const updated = await CardGamePlayer.updateOne({
        _id: userId, onboardedAt: { $ne: null }, revision: spin.expectedRevision, ember: { $gte: spin.bet },
        'slot.seedId': String(spin.seedId), 'slot.nonce': spin.nonce,
      }, { $inc: { ember: spin.payout - spin.bet, revision: 1, 'slot.nonce': 1 } }).exec();
      if (updated.modifiedCount === 1) spin = await settle(spin);
      else spin = await resolvePending(spin);
    }
    if (spin.status === 'void') {
      const player = await playerState(userId);
      if (player && player.ember < spin.bet) throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', `Cần ${spin.bet} Ember, bạn còn ${player.ember}.`);
      throw new AppError(409, 'SLOT_SPIN_VOID', 'Lượt quay chưa được áp dụng vì dữ liệu Ember đã thay đổi. Hãy tải lại.');
    }
    return outcome(userId, spin);
  },

  async history(userId: Types.ObjectId, limit = 20) {
    assertEnabled();
    ensureOnboarded(await playerState(userId));
    const spins = await SlotSpin.find({ userId, status: 'settled' }).sort({ createdAt: -1, _id: -1 }).limit(Math.min(50, Math.max(1, limit))).select('-script').exec();
    const seeds = await seedsFor(spins);
    return { spins: spins.map(spin => summaryOf(spin, seeds.get(String(spin.seedId)))) };
  },

  async spinById(userId: Types.ObjectId, spinId: string) {
    assertEnabled();
    if (!Types.ObjectId.isValid(spinId)) throw Errors.notFound('Lượt quay không tồn tại.');
    const spin = await SlotSpin.findOne({ _id: spinId, userId, status: 'settled' }).exec();
    if (!spin) throw Errors.notFound('Lượt quay không tồn tại.');
    const seeds = await seedsFor([spin]);
    // The table the spin was made with, so the browser can recompute spins from before a math change.
    const table = mathTable(spin.mathVersion);
    return { spin: viewOf(spin, seeds.get(String(spin.seedId))), math: table ? describeTable(table) : null };
  },

  /** Reveal the current server seed and start a new pair. The old seed's spins stay verifiable through history. */
  async rotateSeed(userId: Types.ObjectId, clientSeed?: string | null) {
    assertEnabled();
    const next = clientSeed?.trim() || newClientSeed();
    if (!CLIENT_SEED.test(next)) throw Errors.unprocessable('Client seed chỉ gồm chữ, số, gạch ngang hoặc gạch dưới, tối đa 64 ký tự.');
    const player = await playerState(userId);
    ensureOnboarded(player);
    const { seed: old, pointer } = await ensureSeed(player);
    await recoverPending(userId);
    if (await SlotSpin.exists({ userId, status: 'pending' })) throw Errors.conflict('Còn lượt quay đang xử lý. Hãy thử lại sau.');
    const fresh = await createSeed(userId, next);
    const updated = await CardGamePlayer.updateOne(
      { _id: userId, 'slot.seedId': String(old._id), 'slot.nonce': pointer.nonce },
      { $set: { slot: { seedId: String(fresh._id), nonce: 0 } }, $inc: { revision: 1 } },
    ).exec();
    if (updated.modifiedCount !== 1) {
      await SlotSeed.deleteOne({ _id: fresh._id, status: 'active' }).exec();
      throw Errors.conflict('Dữ liệu Ember Slot đã thay đổi. Hãy tải lại.');
    }
    const revealed = await SlotSeed.findOneAndUpdate({ _id: old._id, status: 'active' }, { $set: { status: 'revealed', revealedAt: new Date(), nonceEnd: pointer.nonce } }, { new: true }).select('+serverSeed').exec();
    const current = await playerState(userId);
    ensureOnboarded(current);
    return {
      revealed: revealed ? { id: String(revealed._id), serverSeed: revealed.serverSeed, commit: revealed.commit, clientSeed: revealed.clientSeed, nonceEnd: revealed.nonceEnd ?? pointer.nonce, algorithm: revealed.algorithm } : null,
      seed: seedView(fresh, 0), ember: current.ember, revision: current.revision,
    };
  },

  /** Daily totals for operators: wagered, paid, realised RTP and the biggest payout. */
  async dailyStats(days = 14) {
    const since = new Date(Date.now() - Math.min(90, Math.max(1, days)) * 86_400_000);
    const rows = await SlotSpin.aggregate<{ _id: string; spins: number; wagered: number; paid: number; maxPayout: number; players: number }>([
      { $match: { status: 'settled', createdAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Ho_Chi_Minh' } }, spins: { $sum: 1 }, wagered: { $sum: '$bet' }, paid: { $sum: '$payout' }, maxPayout: { $max: '$payout' }, players: { $addToSet: '$userId' } } },
      { $project: { spins: 1, wagered: 1, paid: 1, maxPayout: 1, players: { $size: '$players' } } },
      { $sort: { _id: -1 } },
    ]).option({ maxTimeMS: 5000 }).exec();
    return {
      mathVersion: CURRENT_MATH.version, mathHash: CURRENT_MATH.hash,
      days: rows.map(row => ({ day: row._id, spins: row.spins, players: row.players, wagered: row.wagered, paid: row.paid, rtp: row.wagered ? Number((row.paid / row.wagered).toFixed(4)) : null, maxPayout: row.maxPayout })),
    };
  },
};
