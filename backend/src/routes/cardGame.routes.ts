import { Router, type Request } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { requireFriendsMember } from '../middleware/friendsContext.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { validate } from '../middleware/validate.js';
import { aviatorLandingLimiter, blackjackPlayLimiter, blackjackTableLimiter, blackjackWatchLimiter, cardActionLimiter, cardWriteLimiter, crazyBetLimiter, crazyWatchLimiter, derbyBetLimiter, derbyRevealLimiter, expensiveReadLimiter, sicboBetLimiter, sicboWatchLimiter, slotSpinLimiter, stockBetLimiter, stockWatchLimiter, funkyBetLimiter, funkyWatchLimiter } from '../middleware/rateLimit.js';
import { cardGameService } from '../services/cardGame.service.js';
import { cardGamePvpService } from '../services/cardGamePvp.service.js';
import { aviatorService } from '../services/aviator.service.js';
import { derbyService } from '../services/derby.service.js';
import { crazyService } from '../services/crazy.service.js';
import { blackjackService } from '../services/blackjack.service.js';
import { sicboService } from '../services/sicbo.service.js';
import { baccaratService } from '../services/baccarat.service.js';
import { baccaratBetLimiter, baccaratWatchLimiter } from '../middleware/rateLimit.js';
import { SICBO_SPOTS } from '../services/sicbo/logic.js';
import { stockService } from '../services/stock.service.js';
import { funkyService } from '../services/funky.service.js';
import { FUNKY_SPOTS } from '../services/funky/logic.js';
import { icefishService } from '../services/icefish.service.js';
import { ICEFISH_SPOTS } from '../services/icefish/logic.js';
import { icefishBetLimiter, icefishWatchLimiter } from '../middleware/rateLimit.js';
import { tycoonService } from '../services/tycoon.service.js';
import { TYCOON_SPOTS } from '../services/tycoon/logic.js';
import { tycoonBetLimiter, tycoonWatchLimiter } from '../middleware/rateLimit.js';
import { ACTION_TYPES } from '../services/blackjack/logic.js';
import { slotService } from '../services/slot.service.js';
import { RULES } from '../config/cardGame/rules.js';
import { SHRINE_MIN_BURN } from '../config/cardGame/shrine.js';
import { ok } from '../utils/response.js';
import { abortOnClose } from '../utils/heldRequests.js';

/**
 * Ember Duel (/api/friends/cards). Friends-space members only. Every write carries an operationId and the
 * revision the client last saw; replays return the original result and stale revisions get 409.
 */
export const cardGameRouter = Router();
cardGameRouter.use(requireAuth, requireFriendsMember);

const base = z.object({ operationId: z.uuid(), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) });
const cardId = z.string().regex(/^[ct]\d{3}$/);
/** Query strings arrive as text: coerce, then bound. */
const level = z.coerce.number().int().min(0).max(RULES.maxLevel);
const deckId = z.uuid();
const targetId = z.string().regex(/^(h:(player|ai)|m:\d{1,9})$/);
const slotId = z.string().regex(/^[a-z][a-z0-9-]{1,20}$/);
const formation = z.object({ presetName: z.string().trim().min(1).max(24), slots: z.array(z.object({ id: slotId, lane: z.enum(['frontline', 'backline']), row: z.number().int().min(0).max(1), column: z.number().int().min(0).max(4) })).length(5) });
const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('play'), handIndex: z.number().int().min(0), targetId: targetId.optional(), position: z.enum(['attack', 'defense']).optional(), slotId: slotId.optional() }),
  z.object({ type: z.literal('sell'), iid: z.number().int().positive() }),
  z.object({ type: z.literal('attack'), attackerIid: z.number().int().min(1).max(1_000_000), targetId }),
  z.object({ type: z.literal('position'), iid: z.number().int().min(1).max(1_000_000) }),
  z.object({ type: z.literal('endTurn') }),
  z.object({ type: z.literal('concede') }),
]);
const mongoId = z.string().regex(/^[a-f\d]{24}$/i);
const me = (req: Request) => req.friendsMember!._id;
const aviatorRoundId = z.string().regex(/^[a-f\d]{24}$/i);
const aviatorBetId = z.string().regex(/^[a-f\d]{24}$/i);
const aviatorMultiplier = z.number().refine(Number.isFinite, 'Hệ số không hợp lệ.').min(1.01).max(env.aviator.maxMultiplierCents / 100);

cardGameRouter.get('/catalog', asyncHandler(async (_req, res) => {
  res.setHeader('Cache-Control', 'private, no-cache');
  ok(res, await cardGameService.catalog());
}));
cardGameRouter.get('/state', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await cardGameService.state(me(req)))));
cardGameRouter.get('/aviator/state', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await aviatorService.state(me(req)))));
cardGameRouter.get('/aviator/history', expensiveReadLimiter, validate({ query: z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) }) }),
  asyncHandler(async (req, res) => ok(res, await aviatorService.history(me(req), Number(req.query.limit)))));
// Held open until the round crashes (at most 25 s), so the crash reaches the screen when it happens.
cardGameRouter.get('/aviator/rounds/:roundId/landing', aviatorLandingLimiter, validate({ params: z.object({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await aviatorService.landing(me(req), req.params.roundId as string, abortOnClose(res));
    if (!res.destroyed && !res.writableEnded) ok(res, result);
  }));
cardGameRouter.get('/inbox', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await cardGameService.inbox(me(req)))));
cardGameRouter.post('/inbox/seen', cardWriteLimiter, validate({ body: z.object({ ids: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(100) }) }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.markInboxSeen(me(req), req.body.ids))));
cardGameRouter.post('/inbox/:noticeId/claim', cardWriteLimiter, validate({ params: z.object({ noticeId: mongoId }), body: base }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.claimGift(me(req), req.body, req.params.noticeId as string))));
cardGameRouter.get('/leaderboard', expensiveReadLimiter, validate({ query: z.object({ limit: z.coerce.number().int().min(1).max(50).default(20), cursor: z.string().min(1).max(1024).optional() }) }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.leaderboard(me(req), Number(req.query.limit), req.query.cursor as string | undefined))));
// Lò Thiêng: burn Ember for good, wear the titles it earns.
cardGameRouter.get('/shrine', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await cardGameService.shrine(me(req)))));
cardGameRouter.post('/shrine/burn', cardWriteLimiter, validate({ body: base.extend({ amount: z.number().int().min(SHRINE_MIN_BURN).max(Number.MAX_SAFE_INTEGER) }) }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.burnEmber(me(req), req.body, req.body.amount))));
cardGameRouter.post('/shrine/title', cardWriteLimiter, validate({ body: base.extend({ titleId: z.string().regex(/^[a-z]{1,20}$/).nullable() }) }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.wearTitle(me(req), req.body, req.body.titleId))));
cardGameRouter.get('/cards/:cardId/upgrade-quote', expensiveReadLimiter, validate({ params: z.object({ cardId }), query: z.object({ level: level.optional() }) }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.upgradeQuote(me(req), req.params.cardId as string, (req.query as { level?: number }).level))));

cardGameRouter.post('/onboard', cardWriteLimiter, validate({ body: base }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.onboard(me(req), req.body))));
// No game has a maximum bet: the player's balance is the only limit. This one is where whole numbers stop being exact.
const stake = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
// Derby Lửa (plan/EMBER_DERBY.md): shared one-card rounds.
cardGameRouter.get('/derby/state', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await derbyService.state(me(req)))));
cardGameRouter.get('/derby/history', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await derbyService.history(me(req)))));
// Held open until the round's cards are revealed (at most 25 s), so the reveal reaches every screen when it happens.
cardGameRouter.get('/derby/rounds/:roundId/reveal', derbyRevealLimiter, validate({ params: z.object({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await derbyService.reveal(me(req), req.params.roundId as string, abortOnClose(res));
    if (!res.destroyed && !res.writableEnded) ok(res, result);
  }));
// Taking a slip back and moving Ember between spots while betting is open (Derby Lửa, Crazy Ember, Sicbo Ember).
const withdrawParams = { params: z.object({ betId: mongoId }), body: z.object({}).strict() };
const moveBody = <T extends z.ZodTypeAny>(spot: T) => z.union([
  z.object({ operationId: z.uuid(), roundId: aviatorRoundId, from: spot, to: spot, amount: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) }).strict(),
  z.object({ operationId: z.uuid(), roundId: aviatorRoundId, revert: z.uuid() }).strict(),
]);
const moveChange = (body: { from?: string; to?: string; amount?: number; revert?: string }) =>
  (body.revert ? { revert: body.revert } : { from: body.from!, to: body.to!, amount: body.amount! });
cardGameRouter.post('/derby/bets/:betId/withdraw', derbyBetLimiter, validate(withdrawParams),
  asyncHandler(async (req, res) => ok(res, await derbyService.withdraw(me(req), req.params.betId as string))));
cardGameRouter.post('/derby/moves', derbyBetLimiter, validate({ body: moveBody(z.enum(['home', 'draw', 'away'])) }),
  asyncHandler(async (req, res) => ok(res, await derbyService.move(me(req), req.body, req.body.roundId, moveChange(req.body)))));
cardGameRouter.post('/derby/bets', derbyBetLimiter, validate({ body: base.extend({ roundId: aviatorRoundId, stakes: z.object({ home: stake, draw: stake, away: stake }).partial() }) }),
  asyncHandler(async (req, res) => ok(res, await derbyService.placeBet(me(req), req.body, req.body.roundId, req.body.stakes))));
// Crazy Ember (plan/EMBER_WHEEL.md): the wheel with four bonus games.
const crazyStakes = z.object({ 1: stake, 2: stake, 5: stake, 10: stake, coin: stake, chests: stake, pachinko: stake, crazy: stake }).partial();
cardGameRouter.get('/crazy/state', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await crazyService.state(me(req)))));
cardGameRouter.get('/crazy/history', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await crazyService.history(me(req)))));
cardGameRouter.get('/crazy/rounds/:roundId', expensiveReadLimiter, validate({ params: z.object({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => ok(res, await crazyService.round(req.params.roundId as string))));
// Held open until the round's next mark (at most 25 s), so the spin, the picks closing and the result reach every screen on time.
cardGameRouter.get('/crazy/rounds/:roundId/watch', crazyWatchLimiter, validate({ params: z.object({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await crazyService.watch(me(req), req.params.roundId as string, abortOnClose(res));
    if (!res.destroyed && !res.writableEnded) ok(res, result);
  }));
cardGameRouter.post('/crazy/rounds/:roundId/pick', crazyBetLimiter, validate({ params: z.object({ roundId: aviatorRoundId }), body: z.object({ kind: z.enum(['chest', 'flap']), value: z.number().int().min(0).max(200) }) }),
  asyncHandler(async (req, res) => ok(res, await crazyService.pick(me(req), req.params.roundId as string, req.body.kind, req.body.value))));
cardGameRouter.post('/crazy/bets/:betId/withdraw', crazyBetLimiter, validate(withdrawParams),
  asyncHandler(async (req, res) => ok(res, await crazyService.withdraw(me(req), req.params.betId as string))));
cardGameRouter.post('/crazy/moves', crazyBetLimiter, validate({ body: moveBody(z.enum(['1', '2', '5', '10', 'coin', 'chests', 'pachinko', 'crazy'])) }),
  asyncHandler(async (req, res) => ok(res, await crazyService.move(me(req), req.body, req.body.roundId, moveChange(req.body)))));
cardGameRouter.post('/crazy/bets', crazyBetLimiter, validate({ body: base.extend({ roundId: aviatorRoundId, stakes: crazyStakes }) }),
  asyncHandler(async (req, res) => ok(res, await crazyService.placeBet(me(req), req.body, req.body.roundId, req.body.stakes))));
// Sicbo Ember (plan/EMBER_SICBO.md): three dice, 52 spots, lightning.
const sicboStakes = z.object(Object.fromEntries(SICBO_SPOTS.map(spot => [spot, stake]))).partial().strict();
cardGameRouter.get('/sicbo/state', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await sicboService.state(me(req)))));
cardGameRouter.get('/sicbo/history', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await sicboService.history(me(req)))));
cardGameRouter.get('/sicbo/rounds/:roundId', expensiveReadLimiter, validate({ params: z.object({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => ok(res, await sicboService.round(req.params.roundId as string))));
// Held open until the round's next mark (at most 25 s), so the lightning, the dice and the result reach every screen on time.
cardGameRouter.get('/sicbo/rounds/:roundId/watch', sicboWatchLimiter, validate({ params: z.object({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await sicboService.watch(me(req), req.params.roundId as string, abortOnClose(res));
    if (!res.destroyed && !res.writableEnded) ok(res, result);
  }));
cardGameRouter.post('/sicbo/bets/:betId/withdraw', sicboBetLimiter, validate(withdrawParams),
  asyncHandler(async (req, res) => ok(res, await sicboService.withdraw(me(req), req.params.betId as string))));
cardGameRouter.post('/sicbo/moves', sicboBetLimiter, validate({ body: moveBody(z.enum(SICBO_SPOTS as [string, ...string[]])) }),
  asyncHandler(async (req, res) => ok(res, await sicboService.move(me(req), req.body, req.body.roundId, moveChange(req.body)))));
cardGameRouter.post('/sicbo/bets', sicboBetLimiter, validate({ body: base.extend({ roundId: aviatorRoundId, stakes: sicboStakes }) }),
  asyncHandler(async (req, res) => ok(res, await sicboService.placeBet(me(req), req.body, req.body.roundId, req.body.stakes))));
const baccaratStakes = z.object({ player: stake, banker: stake, tie: stake, playerPair: stake, bankerPair: stake }).partial().strict();
cardGameRouter.post('/baccarat/moves', baccaratBetLimiter, validate({ body: moveBody(z.enum(baccaratStakes.keyof().options)) }),
  asyncHandler(async (req, res) => ok(res, await baccaratService.move(me(req), req.body, req.body.roundId, moveChange(req.body)))));
cardGameRouter.post('/baccarat/bets/:betId/withdraw', baccaratBetLimiter, validate(withdrawParams),
  asyncHandler(async (req, res) => ok(res, await baccaratService.withdraw(me(req), req.params.betId as string))));
cardGameRouter.get('/baccarat/state', expensiveReadLimiter, asyncHandler(async (req,res)=>ok(res,await baccaratService.state(me(req)))));
cardGameRouter.get('/baccarat/history', expensiveReadLimiter, asyncHandler(async (req,res)=>ok(res,await baccaratService.history(me(req)))));
cardGameRouter.get('/baccarat/rounds/:roundId', expensiveReadLimiter, validate({params:z.object({roundId:aviatorRoundId})}), asyncHandler(async(req,res)=>ok(res,await baccaratService.round(req.params.roundId as string))));
cardGameRouter.get('/baccarat/rounds/:roundId/watch', baccaratWatchLimiter, validate({params:z.object({roundId:aviatorRoundId})}), asyncHandler(async(req,res)=>{res.setHeader('Cache-Control','no-store'); const result=await baccaratService.watch(me(req),req.params.roundId as string,abortOnClose(res)); if(!res.destroyed&&!res.writableEnded)ok(res,result);}));
cardGameRouter.post('/baccarat/bets', baccaratBetLimiter, validate({body:base.extend({roundId:aviatorRoundId,stakes:baccaratStakes})}), asyncHandler(async(req,res)=>ok(res,await baccaratService.placeBet(me(req),req.body,req.body.roundId,req.body.stakes))));
// Sàn Ember (plan/EMBER_STOCK.md): Lên or Xuống on a pretend stock.
cardGameRouter.get('/stock/state', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await stockService.state(me(req)))));
cardGameRouter.get('/stock/history', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await stockService.history(me(req)))));
cardGameRouter.get('/stock/rounds/:roundId', expensiveReadLimiter, validate({ params: z.object({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => ok(res, await stockService.round(req.params.roundId as string))));
// Held open until there is more of the session to show: its opening, then about twice a second the points so far.
cardGameRouter.get('/stock/rounds/:roundId/watch', stockWatchLimiter, validate({ params: z.object({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await stockService.watch(me(req), req.params.roundId as string, abortOnClose(res));
    if (!res.destroyed && !res.writableEnded) ok(res, result);
  }));
cardGameRouter.post('/stock/bets/:betId/withdraw', stockBetLimiter, validate(withdrawParams),
  asyncHandler(async (req, res) => ok(res, await stockService.withdraw(me(req), req.params.betId as string))));
cardGameRouter.post('/stock/moves', stockBetLimiter, validate({ body: moveBody(z.enum(['up', 'down'])) }),
  asyncHandler(async (req, res) => ok(res, await stockService.move(me(req), req.body, req.body.roundId, moveChange(req.body)))));
cardGameRouter.post('/stock/bets', stockBetLimiter, validate({ body: base.extend({ roundId: aviatorRoundId, stakes: z.object({ up: stake, down: stake }).partial().strict() }) }),
  asyncHandler(async (req, res) => ok(res, await stockService.placeBet(me(req), req.body, req.body.roundId, req.body.stakes))));
// Funky Ember (plan/EMBER_FUNKY.md): the disco wheel with letters, stage lights and four bonus games.
const funkyStakes = z.object(Object.fromEntries(FUNKY_SPOTS.map(spot => [spot, stake]))).partial().strict();
cardGameRouter.get('/funky/state', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await funkyService.state(me(req)))));
cardGameRouter.get('/funky/history', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await funkyService.history(me(req)))));
cardGameRouter.get('/funky/rounds/:roundId', expensiveReadLimiter, validate({ params: z.object({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => ok(res, await funkyService.round(req.params.roundId as string))));
// Held open until the round's next mark (at most 25 s), so the lights, the spin, the dance and the result reach every screen on time.
cardGameRouter.get('/funky/rounds/:roundId/watch', funkyWatchLimiter, validate({ params: z.object({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await funkyService.watch(me(req), req.params.roundId as string, abortOnClose(res));
    if (!res.destroyed && !res.writableEnded) ok(res, result);
  }));
cardGameRouter.post('/funky/rounds/:roundId/pick', funkyBetLimiter, validate({ params: z.object({ roundId: aviatorRoundId }), body: z.object({ kind: z.enum(['glass', 'ladder']), value: z.number().int().min(0).max(2) }).strict() }),
  asyncHandler(async (req, res) => ok(res, await funkyService.pick(me(req), req.params.roundId as string, req.body.kind, req.body.value))));
cardGameRouter.post('/funky/bets/:betId/withdraw', funkyBetLimiter, validate(withdrawParams),
  asyncHandler(async (req, res) => ok(res, await funkyService.withdraw(me(req), req.params.betId as string))));
cardGameRouter.post('/funky/moves', funkyBetLimiter, validate({ body: moveBody(z.enum(FUNKY_SPOTS as [string, ...string[]])) }),
  asyncHandler(async (req, res) => ok(res, await funkyService.move(me(req), req.body, req.body.roundId, moveChange(req.body)))));
cardGameRouter.post('/funky/bets', funkyBetLimiter, validate({ body: base.extend({ roundId: aviatorRoundId, stakes: funkyStakes }) }),
  asyncHandler(async (req, res) => ok(res, await funkyService.placeBet(me(req), req.body, req.body.roundId, req.body.stakes))));
// Câu Cá Băng (plan/EMBER_ICEFISH.md): the speed wheel of leaves and fish, boosts and the fishing game.
const icefishStakes = z.object(Object.fromEntries(ICEFISH_SPOTS.map(spot => [spot, stake]))).partial().strict();
cardGameRouter.get('/icefish/state', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await icefishService.state(me(req)))));
cardGameRouter.get('/icefish/history', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await icefishService.history(me(req)))));
cardGameRouter.get('/icefish/rounds/:roundId', expensiveReadLimiter, validate({ params: z.object({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => ok(res, await icefishService.round(req.params.roundId as string))));
// Held open until the round's next mark (at most 25 s), so the boosts, the spin, the fishing and the result reach every screen on time.
cardGameRouter.get('/icefish/rounds/:roundId/watch', icefishWatchLimiter, validate({ params: z.object({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await icefishService.watch(me(req), req.params.roundId as string, abortOnClose(res));
    if (!res.destroyed && !res.writableEnded) ok(res, result);
  }));
cardGameRouter.post('/icefish/bets/:betId/withdraw', icefishBetLimiter, validate(withdrawParams),
  asyncHandler(async (req, res) => ok(res, await icefishService.withdraw(me(req), req.params.betId as string))));
cardGameRouter.post('/icefish/moves', icefishBetLimiter, validate({ body: moveBody(z.enum(ICEFISH_SPOTS as [string, ...string[]])) }),
  asyncHandler(async (req, res) => ok(res, await icefishService.move(me(req), req.body, req.body.roundId, moveChange(req.body)))));
cardGameRouter.post('/icefish/bets', icefishBetLimiter, validate({ body: base.extend({ roundId: aviatorRoundId, stakes: icefishStakes }) }),
  asyncHandler(async (req, res) => ok(res, await icefishService.placeBet(me(req), req.body, req.body.roundId, req.body.stakes))));
// Tỷ Phú Ember (plan/EMBER_TYCOON.md): the wheel of numbers, Cơ Hội and the board games.
const tycoonStakes = z.object(Object.fromEntries(TYCOON_SPOTS.map(spot => [spot, stake]))).partial().strict();
cardGameRouter.get('/tycoon/state', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await tycoonService.state(me(req)))));
cardGameRouter.get('/tycoon/history', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await tycoonService.history(me(req)))));
cardGameRouter.get('/tycoon/rounds/:roundId', expensiveReadLimiter, validate({ params: z.object({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => ok(res, await tycoonService.round(req.params.roundId as string))));
// Held open until the round's next mark (at most 25 s), so the spins, the cards, the board game and the result reach every screen on time.
cardGameRouter.get('/tycoon/rounds/:roundId/watch', tycoonWatchLimiter, validate({ params: z.object({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await tycoonService.watch(me(req), req.params.roundId as string, abortOnClose(res));
    if (!res.destroyed && !res.writableEnded) ok(res, result);
  }));
cardGameRouter.post('/tycoon/bets/:betId/withdraw', tycoonBetLimiter, validate(withdrawParams),
  asyncHandler(async (req, res) => ok(res, await tycoonService.withdraw(me(req), req.params.betId as string))));
cardGameRouter.post('/tycoon/moves', tycoonBetLimiter, validate({ body: moveBody(z.enum(TYCOON_SPOTS as [string, ...string[]])) }),
  asyncHandler(async (req, res) => ok(res, await tycoonService.move(me(req), req.body, req.body.roundId, moveChange(req.body)))));
cardGameRouter.post('/tycoon/bets', tycoonBetLimiter, validate({ body: base.extend({ roundId: aviatorRoundId, stakes: tycoonStakes }) }),
  asyncHandler(async (req, res) => ok(res, await tycoonService.placeBet(me(req), req.body, req.body.roundId, req.body.stakes))));
// Ember Blackjack (plan/EMBER_BLACKJACK.md): shared tables of 6 boxes; joining sits the player at the first table with room.
const tableParams = z.object({ tableId: mongoId });
const tableId = (req: Request) => req.params.tableId as string;
const seatIndex = z.number().int().min(0).max(6);
const empty = z.object({}).strict();
cardGameRouter.post('/blackjack/join', blackjackTableLimiter, validate({ body: empty }), asyncHandler(async (req, res) => ok(res, await blackjackService.join(me(req)))));
cardGameRouter.get('/blackjack/history', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await blackjackService.history(me(req)))));
cardGameRouter.get('/blackjack/rounds/:roundId', expensiveReadLimiter, validate({ params: z.object({ roundId: mongoId }) }),
  asyncHandler(async (req, res) => ok(res, await blackjackService.round(me(req), req.params.roundId as string))));
cardGameRouter.get('/blackjack/tables/:tableId', expensiveReadLimiter, validate({ params: tableParams }),
  asyncHandler(async (req, res) => ok(res, await blackjackService.table(me(req), tableId(req)))));
// Held open until the table's next mark or its next change (at most 20 s), so every box sees each move at once.
cardGameRouter.get('/blackjack/tables/:tableId/watch', blackjackWatchLimiter, validate({ params: tableParams, query: z.object({ version: z.string().regex(/^\d{1,12}\.[a-f\d]{24}\.\d{1,12}$/i).optional() }) }),
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await blackjackService.watch(me(req), tableId(req), req.query.version as string | undefined, abortOnClose(res));
    if (!res.destroyed && !res.writableEnded) ok(res, result);
  }));
cardGameRouter.post('/blackjack/tables/:tableId/seats', blackjackTableLimiter, validate({ params: tableParams, body: z.object({ index: seatIndex }) }),
  asyncHandler(async (req, res) => ok(res, await blackjackService.takeSeat(me(req), tableId(req), req.body.index))));
cardGameRouter.post('/blackjack/tables/:tableId/seats/release', blackjackTableLimiter, validate({ params: tableParams, body: z.object({ index: seatIndex }) }),
  asyncHandler(async (req, res) => ok(res, await blackjackService.releaseSeat(me(req), tableId(req), req.body.index))));
cardGameRouter.post('/blackjack/tables/:tableId/leave', blackjackTableLimiter, validate({ params: tableParams, body: empty }),
  asyncHandler(async (req, res) => ok(res, await blackjackService.leave(me(req), tableId(req)))));
// No maximum bet: the balance is the only limit (the service checks the minimum).
cardGameRouter.post('/blackjack/tables/:tableId/bets', blackjackPlayLimiter, validate({ params: tableParams, body: base.extend({
  roundId: mongoId, seat: seatIndex, kind: z.enum(['main', 'pairs', 'plus3']), amount: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
}) }), asyncHandler(async (req, res) => ok(res, await blackjackService.placeBet(me(req), req.body, tableId(req), req.body))));
cardGameRouter.post('/blackjack/tables/:tableId/ready', blackjackPlayLimiter, validate({ params: tableParams, body: z.object({ roundId: mongoId }) }),
  asyncHandler(async (req, res) => ok(res, await blackjackService.ready(me(req), tableId(req), req.body.roundId))));
cardGameRouter.post('/blackjack/tables/:tableId/actions', blackjackPlayLimiter, validate({ params: tableParams, body: base.extend({
  roundId: mongoId, roundRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), hand: z.number().int().min(0).max(30), action: z.enum(ACTION_TYPES as [string, ...string[]]),
}) }), asyncHandler(async (req, res) => ok(res, await blackjackService.move(me(req), req.body, tableId(req), req.body))));
cardGameRouter.post('/aviator/bets', cardWriteLimiter, validate({ body: base.extend({ roundId: aviatorRoundId, amount: z.number().int().min(env.aviator.minBet).max(Number.MAX_SAFE_INTEGER), autoCashoutMultiplier: aviatorMultiplier.nullable().optional() }) }),
  asyncHandler(async (req, res) => ok(res, await aviatorService.placeBet(me(req), req.body, req.body.roundId, req.body.amount, req.body.autoCashoutMultiplier))));
cardGameRouter.post('/aviator/bets/:betId/cashout', cardActionLimiter, validate({ params: z.object({ betId: aviatorBetId }), body: base.extend({ roundId: aviatorRoundId }) }),
  asyncHandler(async (req, res) => ok(res, await aviatorService.cashout(me(req), req.body, req.params.betId as string, req.body.roundId))));

/**
 * Ember Slot (plan/EMBER_SLOT.md §5.1, plan/EMBER_GATES.md §6.1). Bet levels come from env, so the body only checks
 * shape; the service checks the level, the game and the mode. `game` defaults to Lò Rèn and `mode` to a plain spin,
 * so clients from before the lobby keep working.
 */
const slotGame = z.enum(['forge', 'mist', 'avia']).optional();
cardGameRouter.get('/slot/lobby', expensiveReadLimiter, asyncHandler(async (req, res) => ok(res, await slotService.lobby(me(req)))));
cardGameRouter.get('/slot/state', expensiveReadLimiter, validate({ query: z.object({ game: slotGame }) }),
  asyncHandler(async (req, res) => ok(res, await slotService.state(me(req), req.query.game as string | undefined))));
cardGameRouter.get('/slot/history', expensiveReadLimiter, validate({ query: z.object({ limit: z.coerce.number().int().min(1).max(50).default(20), game: slotGame }) }),
  asyncHandler(async (req, res) => ok(res, await slotService.history(me(req), Number(req.query.limit), req.query.game as string | undefined))));
cardGameRouter.get('/slot/spins/:spinId', expensiveReadLimiter, validate({ params: z.object({ spinId: mongoId }) }),
  asyncHandler(async (req, res) => ok(res, await slotService.spinById(me(req), req.params.spinId as string))));
cardGameRouter.post('/slot/spins', slotSpinLimiter, validate({ body: base.extend({ bet: z.number().int().min(10).max(Number.MAX_SAFE_INTEGER), game: slotGame, mode: z.enum(['base', 'ante', 'buy']).optional() }) }),
  asyncHandler(async (req, res) => ok(res, await slotService.spin(me(req), req.body, req.body.bet, req.body.game, req.body.mode))));
cardGameRouter.post('/slot/seed/rotate', cardWriteLimiter, validate({ body: z.object({ clientSeed: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/).nullable().optional() }) }),
  asyncHandler(async (req, res) => ok(res, await slotService.rotateSeed(me(req), req.body.clientSeed))));
cardGameRouter.post('/daily/claim-login', cardWriteLimiter, validate({ body: base }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.claimLogin(me(req), req.body))));
cardGameRouter.post('/daily/claim-quest', cardWriteLimiter, validate({ body: base.extend({ questId: z.string().regex(/^q-[a-z0-9-]{1,30}$/) }) }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.claimQuest(me(req), req.body, req.body.questId))));
const packId = z.string().regex(/^[a-z][a-z0-9-]{1,30}$/);
cardGameRouter.post('/packs/purchase-open', cardWriteLimiter, validate({ body: base.extend({ packId, count: z.union([z.literal(1), z.literal(10)]) }) }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.purchaseAndOpen(me(req), req.body, req.body.packId, req.body.count))));
cardGameRouter.post('/packs/buy', cardWriteLimiter, validate({ body: base.extend({ packId, count: z.union([z.literal(1), z.literal(10)]) }) }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.buyPacks(me(req), req.body, req.body.packId, req.body.count))));
cardGameRouter.post('/packs/spin-random', cardWriteLimiter, validate({ body: base }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.spinRandomPack(me(req), req.body))));
cardGameRouter.post('/packs/open', cardWriteLimiter, validate({ body: base.extend({ packId, count: z.number().int().min(1).max(10).default(1) }) }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.openPack(me(req), req.body, req.body.packId, req.body.count))));
/** Merge: level is the main copy (default: the best copy that can merge). The material is always a +0 copy. */
cardGameRouter.post('/cards/upgrade', cardWriteLimiter, validate({ body: base.extend({ cardId, level: z.number().int().min(0).max(RULES.maxLevel).optional() }) }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.upgrade(me(req), req.body, req.body.cardId, req.body.level))));

cardGameRouter.put('/decks/:deckId', cardWriteLimiter, validate({ params: z.object({ deckId }), body: base.extend({ name: z.string().trim().min(1).max(RULES.deckNameMax), cardIds: z.array(cardId).max(RULES.deckSize), formation: formation.optional() }) }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.saveDeck(me(req), req.body, req.params.deckId as string, req.body.name, req.body.cardIds, req.body.formation))));
cardGameRouter.post('/decks/:deckId/delete', cardWriteLimiter, validate({ params: z.object({ deckId }), body: base }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.deleteDeck(me(req), req.body, req.params.deckId as string))));
cardGameRouter.post('/decks/:deckId/activate', cardWriteLimiter, validate({ params: z.object({ deckId }), body: base }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.activateDeck(me(req), req.body, req.params.deckId as string))));

cardGameRouter.post('/match/start', cardWriteLimiter, validate({ body: base.extend({ difficulty: z.enum(['easy', 'normal', 'hard']), deckId: deckId.optional(), formation: formation.optional() }) }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.startMatch(me(req), req.body, req.body.difficulty, req.body.deckId, req.body.formation))));
cardGameRouter.post('/match/action', cardActionLimiter, validate({ body: base.extend({ matchId: z.uuid(), action }) }),
  asyncHandler(async (req, res) => ok(res, await cardGameService.action(me(req), req.body, req.body.action))));

const pvpChallengeBody = base.extend({ targetUserId: mongoId, deckId: deckId.optional(), formation: formation.optional() });
const pvpAcceptBody = base.extend({ deckId: deckId.optional(), formation: formation.optional() });
const challengeParams = z.object({ id: z.uuid() });
const pvpMatchParams = z.object({ matchId: z.uuid() });

cardGameRouter.get('/pvp/challenges', expensiveReadLimiter,
  asyncHandler(async (req, res) => ok(res, await cardGamePvpService.listChallenges(me(req)))));
cardGameRouter.post('/pvp/challenges', cardWriteLimiter, validate({ body: pvpChallengeBody }),
  asyncHandler(async (req, res) => ok(res, await cardGamePvpService.createChallenge(me(req), req.body.targetUserId, req.body, req.body.deckId, req.body.formation), 201)));
cardGameRouter.post('/pvp/challenges/:id/accept', cardWriteLimiter, validate({ params: challengeParams, body: pvpAcceptBody }),
  asyncHandler(async (req, res) => ok(res, await cardGamePvpService.respond(me(req), req.params.id as string, req.body, true, req.body.deckId, req.body.formation))));
cardGameRouter.post('/pvp/challenges/:id/decline', cardWriteLimiter, validate({ params: challengeParams, body: base }),
  asyncHandler(async (req, res) => ok(res, await cardGamePvpService.respond(me(req), req.params.id as string, req.body, false))));
/** `since`: the revision the client already shows; the response then carries only the events of later revisions. */
cardGameRouter.get('/pvp/:matchId', expensiveReadLimiter, validate({ params: pvpMatchParams, query: z.object({ since: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional() }) }),
  asyncHandler(async (req, res) => ok(res, await cardGamePvpService.getMatch(me(req), req.params.matchId as string, (req.query as { since?: number }).since))));
cardGameRouter.post('/pvp/:matchId/action', cardActionLimiter, validate({ params: pvpMatchParams, body: base.extend({ action }) }),
  asyncHandler(async (req, res) => ok(res, await cardGamePvpService.action(me(req), { ...req.body, matchId: req.params.matchId }, req.body.action))));
