import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { CardGamePlayer, type CardPlayer, type DerbyTicket } from '../models/CardGamePlayer.js';
import { BaccaratBet, type BaccaratBetDoc } from '../models/BaccaratBet.js';
import { BaccaratRound, BACCARAT_SECRET_FIELDS, type BaccaratRoundDoc } from '../models/BaccaratRound.js';
import { AppError, Errors } from '../utils/errors.js';
import { commitServerSeed, newServerSeed } from './aviator/logic.js';
import { BACCARAT_ALGORITHM, buildScript, handTotal, payoutFor, stakeTotal, timeline, type BaccaratSide, type BaccaratStakes } from './baccarat.logic.js';
const disabled=()=>new AppError(503,'BACCARAT_DISABLED','Baccarat Ember dang t?m d?ng.');
const iso=(d:Date)=>d.toISOString();
function ensure(p:CardPlayer|null):asserts p is CardPlayer { if(!p?.onboardedAt) throw new AppError(409,'CARD_NOT_ONBOARDED','H�y m? Ember Duel tru?c khi choi Baccarat Ember.'); }
async function ensureRound(now=new Date()) {
 let current = await BaccaratRound.findOne({ activeKey: 'active' }).select(BACCARAT_SECRET_FIELDS).exec();
 if (current && now < current.endsAt) return current;
 if (current) await settle(current);
 const recent = await BaccaratRound.findOne({ phase: 'settled', endsAt: { $gt: now } }).sort({ endsAt: -1 }).select(BACCARAT_SECRET_FIELDS).exec();
 if (recent) return recent;
 const seed = newServerSeed();
 const id = new Types.ObjectId();
 const lock = now.getTime() + env.baccarat.bettingMs;
 const marks = timeline(lock);
 try {
  return await BaccaratRound.create({ _id: id, phase: 'betting', activeKey: 'active', openAt: now, lockAt: new Date(lock), revealAt: new Date(marks.revealAt), resultAt: new Date(marks.resultAt), endsAt: new Date(marks.endsAt), settledAt: null, seedCommit: commitServerSeed(seed), serverSeed: seed, algorithm: BACCARAT_ALGORITHM, script: buildScript(seed, String(id)) }) as unknown as BaccaratRoundDoc;
 } catch (error) {
  if ((error as { code?: number }).code !== 11000) throw error;
  return (await BaccaratRound.findOne({ activeKey: 'active' }).select(BACCARAT_SECRET_FIELDS).exec())!;
 }
}
function phase(r:BaccaratRoundDoc,n:number){if(n<r.lockAt.getTime())return 'betting';if(n<r.revealAt.getTime())return 'locked';if(n<r.resultAt.getTime())return 'dealing';return 'result';}
function view(r: BaccaratRoundDoc, n = Date.now()) {
 const revealed = n >= r.resultAt.getTime();
 const playerTotal = revealed ? handTotal(r.script.player) : null;
 const bankerTotal = revealed ? handTotal(r.script.banker) : null;
 return { id: String(r._id), phase: phase(r, n), serverNow: new Date(n).toISOString(), openAt: iso(r.openAt), lockAt: iso(r.lockAt), revealAt: iso(r.revealAt), resultAt: iso(r.resultAt), endsAt: iso(r.endsAt), player: revealed ? r.script.player : null, banker: revealed ? r.script.banker : null, playerTotal, bankerTotal, lightning: n >= r.revealAt.getTime() ? r.script.lightning : null, winner: revealed ? r.script.winner : null, result: revealed ? { playerTotal, bankerTotal, winner: r.script.winner } : null, fairness: { algorithm: r.algorithm, seedCommit: r.seedCommit, serverSeed: revealed ? r.serverSeed : null } };
}
function clean(raw: unknown): BaccaratStakes {
 const input = raw as Record<string, unknown> | null;
 const out: BaccaratStakes = {};
 for (const side of ['player', 'banker', 'tie', 'playerPair', 'bankerPair'] as BaccaratSide[]) {
  const value = Number(input?.[side] ?? 0);
  if (Number.isSafeInteger(value) && value > 0) out[side] = value;
 }
 return out;
}
function betView(b:BaccaratBetDoc){return {id:String(b._id),roundId:b.roundId,stakes:b.stakes,amount:b.amount,status:b.status,payout:b.payout,createdAt:iso(b.createdAt),settledAt:b.settledAt?iso(b.settledAt):null};}
async function settle(r:BaccaratRoundDoc){ if(r.phase==='settled')return; const bets=await BaccaratBet.find({roundId:String(r._id),status:'open'}).exec(); for(const b of bets){const payout=payoutFor(b.stakes,r.script); const claimed=await BaccaratBet.updateOne({_id:b._id,status:'open'},{$set:{status:'settled',payout,settledAt:new Date()}}).exec(); if(claimed.modifiedCount===1) await CardGamePlayer.updateOne({_id:b.userId,'baccaratTickets.betId':String(b._id)},{$pull:{baccaratTickets:{betId:String(b._id)}},$inc:{ember:payout,revision:1}}).exec();} await BaccaratRound.updateOne({_id:r._id},{$set:{phase:'settled',activeKey:null,settledAt:new Date()}}).exec(); }
export const baccaratService={
 async state(userId:Types.ObjectId){if(!env.baccarat.enabled)throw disabled();const now=new Date();const r=await ensureRound(now);if(now>=r.resultAt&&r.phase!=='settled')await settle(r);const player=await CardGamePlayer.findById(userId).lean<CardPlayer>().exec();const bets=await BaccaratBet.find({userId,roundId:String(r._id)}).sort({createdAt:1}).lean().exec();return {round:view(r,Date.now()),balance:player?.ember??0,revision:player?.revision??0,bets:bets.map(b => betView(b as unknown as BaccaratBetDoc)),config:{minBet:env.baccarat.minBet,bettingMs:env.baccarat.bettingMs,chips:env.baccarat.chips}};},
 async history(userId:Types.ObjectId){const rows=await BaccaratRound.find({phase:'settled'}).sort({resultAt:-1}).limit(30).select(BACCARAT_SECRET_FIELDS).exec(); const bets=await BaccaratBet.find({userId}).sort({createdAt:-1}).limit(30).lean().exec(); return {rounds:rows.map(r=>({id:String(r._id),player:r.script.player,banker:r.script.banker,winner:r.script.winner,resultAt:iso(r.resultAt)})),mine:bets.map(b=>({roundId:b.roundId,stakes:b.stakes,amount:b.amount,payout:b.payout,status:b.status,at:iso(b.createdAt)}))};},
 async round(id:string){const r=await BaccaratRound.findById(id).select(BACCARAT_SECRET_FIELDS).exec();if(!r)throw Errors.notFound('V�ng Baccarat Ember kh�ng t?n t?i.');return {round:view(r)};},
 async watch(_u:Types.ObjectId,id:string,signal:AbortSignal){const r=await BaccaratRound.findById(id).select(BACCARAT_SECRET_FIELDS).exec();if(!r)throw Errors.notFound('V�ng Baccarat Ember kh�ng t?n t?i.');const wait=Math.max(0,Math.min(25000,r.resultAt.getTime()-Date.now()));if(wait&&!signal.aborted)await new Promise<void>(resolve=>{const t=setTimeout(resolve,wait);signal.addEventListener('abort',()=>{clearTimeout(t);resolve();},{once:true});});return {round:view(r)};},
 async placeBet(userId: Types.ObjectId, op: { operationId: string; expectedRevision: number }, roundId: string, input: unknown) {
  if (!env.baccarat.enabled) throw disabled();
  const stakes = clean(input);
  const amount = stakeTotal(stakes);
  if (amount < env.baccarat.minBet || Object.values(stakes).some(value => (value ?? 0) < env.baccarat.minBet)) {
   throw new AppError(422, 'BACCARAT_MIN_BET', `Cược tối thiểu ${env.baccarat.minBet} Ember.`);
  }
  const fingerprint = createHash('sha256').update(JSON.stringify([roundId, stakes, op.expectedRevision])).digest('hex');
  let bet = await BaccaratBet.findOne({ operationId: op.operationId }).exec();
  if (bet) {
   if (String(bet.userId) !== String(userId)) throw Errors.forbidden();
   if (bet.fingerprint !== fingerprint) throw Errors.conflict('Mã thao tác đã được dùng cho nội dung khác.');
   if (bet.status === 'open' || bet.status === 'settled' || bet.status === 'cancelled') return { bet: betView(bet), ...(await this.state(userId)) };
  }
  const round = await ensureRound();
  if (String(round._id) !== roundId || Date.now() >= round.lockAt.getTime()) throw new AppError(409, 'BACCARAT_BET_LOCKED', 'Vòng này đã khóa cược.');
  if (!bet) {
   const player = await CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
   ensure(player);
   bet = await BaccaratBet.create({ operationId: op.operationId, fingerprint, expectedRevision: op.expectedRevision, userId, roundId, stakes, amount, status: 'pending', payout: 0 });
  }
  const ticket: DerbyTicket = { betId: String(bet._id), operationId: op.operationId, fingerprint, roundId, amount, acceptedAt: new Date() };
  const updated = await CardGamePlayer.updateOne({ _id: userId, revision: op.expectedRevision, ember: { $gte: amount }, 'baccaratTickets.betId': { $ne: ticket.betId } }, { $inc: { ember: -amount, revision: 1 }, $push: { baccaratTickets: ticket } }).exec();
  if (!updated.modifiedCount) {
   const player = await CardGamePlayer.findById(userId).lean<CardPlayer>().exec();
   if (!player?.baccaratTickets?.some(item => item.betId === ticket.betId)) {
    await BaccaratBet.updateOne({ _id: bet._id, status: 'pending' }, { $set: { status: 'cancelled' } }).exec();
    throw new AppError(422, 'CARD_INSUFFICIENT_EMBER', 'Không đủ Ember hoặc số dư đã thay đổi.');
   }
  }
  await BaccaratBet.updateOne({ _id: bet._id, status: 'pending' }, { $set: { status: 'open' } }).exec();
  bet = await BaccaratBet.findById(bet._id).orFail().exec();
  return { bet: betView(bet), ...(await this.state(userId)) };
 }, async tick(now=new Date()){if(!env.baccarat.enabled)return 0;const r=await ensureRound(now);if(now>=r.resultAt)await settle(r);return 1;},
 async dailyStats(days = 14) {
  const since = new Date(Date.now() - Math.min(90, Math.max(1, days)) * 86_400_000);
  const day = (field: string) => ({ $dateToString: { format: '%Y-%m-%d', date: field, timezone: 'Asia/Ho_Chi_Minh' } });
  const [bets, rounds] = await Promise.all([
   BaccaratBet.aggregate<{ _id: string; slips: number; staked: number; paid: number; maxPaid: number; players: Types.ObjectId[] }>([
    { $match: { status: 'settled', createdAt: { $gte: since } } },
    { $group: { _id: day('$createdAt'), slips: { $sum: 1 }, staked: { $sum: '$amount' }, paid: { $sum: '$payout' }, maxPaid: { $max: '$payout' }, players: { $addToSet: '$userId' } } },
   ]).option({ maxTimeMS: 5000 }).exec(),
   BaccaratRound.aggregate<{ _id: string; rounds: number; ties: number }>([
    { $match: { phase: 'settled', resultAt: { $gte: since } } },
    { $group: { _id: day('$resultAt'), rounds: { $sum: 1 }, ties: { $sum: { $cond: [{ $eq: ['$script.winner', 'tie'] }, 1, 0] } } } },
   ]).option({ maxTimeMS: 5000 }).exec(),
  ]);
  const dates = [...new Set([...bets.map(row => row._id), ...rounds.map(row => row._id)])].sort().reverse();
  return {
   enabled: env.baccarat.enabled,
   rows: dates.map(dayKey => {
    const bet = bets.find(row => row._id === dayKey);
    const round = rounds.find(row => row._id === dayKey);
    return { day: dayKey, rounds: round?.rounds ?? 0, ties: round?.ties ?? 0, slips: bet?.slips ?? 0, players: bet?.players.length ?? 0, staked: bet?.staked ?? 0, paid: bet?.paid ?? 0, maxPaid: bet?.maxPaid ?? 0 };
   }),
  };
 },
};
