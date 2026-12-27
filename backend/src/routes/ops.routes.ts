import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errorHandler.js';
import { validate } from '../middleware/validate.js';
import { apiNoStore, requireOpsKey } from '../middleware/security.js';
import { opsKeyLimiter } from '../middleware/rateLimit.js';
import { addEmber, resetPlayer } from '../services/opsCardGame.service.js';
import { closeEsportMatch, esportFeedStatus } from '../services/opsEsport.service.js';
import { slotService } from '../services/slot.service.js';
import { derbyService } from '../services/derby.service.js';
import { crazyService } from '../services/crazy.service.js';
import { blackjackService } from '../services/blackjack.service.js';
import { sicboService } from '../services/sicbo.service.js';
import { baccaratService } from '../services/baccarat.service.js';
import { stockService } from '../services/stock.service.js';
import { funkyService } from '../services/funky.service.js';
import { icefishService } from '../services/icefish.service.js';
import { tycoonService } from '../services/tycoon.service.js';
import { ok } from '../utils/response.js';

/**
 * Hidden operator tools (/api/ops). No session: the key in `X-Api-Key` is the whole authorization, so the limiter
 * runs before the check to bound guessing, and everything without the key answers 404.
 */
export const opsRouter = Router();
opsRouter.use(apiNoStore, opsKeyLimiter, requireOpsKey);

const email = z.string().trim().toLowerCase().email('Email không hợp lệ').max(254);
const addEmberSchema = z.object({ email, amount: z.number().int().min(1).max(100_000_000) });
const resetPlayerSchema = z.object({ email, confirm: z.literal('reset') });

/** POST /api/ops/add-ember — top up an account's Ember; everything else it owns is left alone. */
opsRouter.post('/add-ember', validate({ body: addEmberSchema }), asyncHandler(async (req, res) => {
  const { email: target, amount } = req.body as z.infer<typeof addEmberSchema>;
  ok(res, await addEmber(target, amount));
}));

/** POST /api/ops/reset-player — wipe an account's card-game data back to new. `confirm` guards against a typo. */
opsRouter.post('/reset-player', validate({ body: resetPlayerSchema }), asyncHandler(async (req, res) => {
  const { email: target } = req.body as z.infer<typeof resetPlayerSchema>;
  ok(res, await resetPlayer(target));
}));

/** GET /api/ops/slot/stats?days=14 — Ember Slot daily staked, paid and realised RTP per game and mode (plan/EMBER_SLOT.md §5.1, plan/EMBER_GATES.md §6.1). */
/** GET /api/ops/derby/stats?days=14 — Derby Lửa per day: rounds, which side came up, slips, players, Ember staked and paid (plan/EMBER_DERBY.md §4). */
opsRouter.get('/derby/stats', validate({ query: z.object({ days: z.coerce.number().int().min(1).max(90).default(14) }) }), asyncHandler(async (req, res) => {
  ok(res, await derbyService.dailyStats(Number(req.query.days)));
}));
/** GET /api/ops/crazy/stats?days=14 — Crazy Ember per day: rounds by segment, slips, players, Ember staked and paid, biggest payout (plan/EMBER_WHEEL.md §4). */
opsRouter.get('/crazy/stats', validate({ query: z.object({ days: z.coerce.number().int().min(1).max(90).default(14) }) }), asyncHandler(async (req, res) => {
  ok(res, await crazyService.dailyStats(Number(req.query.days)));
}));
/** GET /api/ops/blackjack/stats?days=14 — Ember Blackjack per day: rounds by table kind, hands, bets, players, Ember staked and paid by bet kind, biggest payout (plan/EMBER_BLACKJACK.md §5.5). */
opsRouter.get('/blackjack/stats', validate({ query: z.object({ days: z.coerce.number().int().min(1).max(90).default(14) }) }), asyncHandler(async (req, res) => {
  ok(res, await blackjackService.dailyStats(Number(req.query.days)));
}));
/** GET /api/ops/sicbo/stats?days=14 — Sicbo Ember per day: rounds and triples, slips, players, Ember staked and paid, biggest payout (plan/EMBER_SICBO.md §4). */
opsRouter.get('/sicbo/stats', validate({ query: z.object({ days: z.coerce.number().int().min(1).max(90).default(14) }) }), asyncHandler(async (req, res) => {
  ok(res, await sicboService.dailyStats(Number(req.query.days)));
}));
opsRouter.get('/baccarat/stats', validate({ query: z.object({ days: z.coerce.number().int().min(1).max(90).default(14) }) }), asyncHandler(async (_req,res)=>ok(res,await baccaratService.dailyStats())));
/** GET /api/ops/stock/stats?days=14 — Sàn Ember per day: sessions and how many closed up, slips, players, Ember staked and paid, biggest payout (plan/EMBER_STOCK.md §4). */
opsRouter.get('/stock/stats', validate({ query: z.object({ days: z.coerce.number().int().min(1).max(90).default(14) }) }), asyncHandler(async (req, res) => {
  ok(res, await stockService.dailyStats(Number(req.query.days)));
}));
/** GET /api/ops/funky/stats?days=14 — Funky Ember per day: rounds by kind of segment, slips, players, Ember staked and paid, biggest payout (plan/EMBER_FUNKY.md §4). */
opsRouter.get('/funky/stats', validate({ query: z.object({ days: z.coerce.number().int().min(1).max(90).default(14) }) }), asyncHandler(async (req, res) => {
  ok(res, await funkyService.dailyStats(Number(req.query.days)));
}));
/** GET /api/ops/icefish/stats?days=14: Câu Cá Băng per day: rounds by spot, fish rounds, slips, players, Ember staked and paid, biggest payout (plan/EMBER_ICEFISH.md, mục 4). */
opsRouter.get('/icefish/stats', validate({ query: z.object({ days: z.coerce.number().int().min(1).max(90).default(14) }) }), asyncHandler(async (req, res) => {
  ok(res, await icefishService.dailyStats(Number(req.query.days)));
}));
/** GET /api/ops/tycoon/stats?days=14: Tỷ Phú Ember per day: rounds by last stop, board and number rounds, slips, players, Ember staked and paid, biggest payout (plan/EMBER_TYCOON.md, mục 4). */
opsRouter.get('/tycoon/stats', validate({ query: z.object({ days: z.coerce.number().int().min(1).max(90).default(14) }) }), asyncHandler(async (req, res) => {
  ok(res, await tycoonService.dailyStats(Number(req.query.days)));
}));
opsRouter.get('/slot/stats', validate({ query: z.object({ days: z.coerce.number().int().min(1).max(90).default(14) }) }), asyncHandler(async (req, res) => {
  ok(res, await slotService.dailyStats(Number(req.query.days)));
}));

/**
 * GET /api/ops/esport/feed — is the Polymarket Valorant feed alive, how many matches are open, and which ended
 * matches are still waiting for a result the sync could not confirm (plan/FEAT_EMBER_ESPORT.md, T5).
 */
opsRouter.get('/esport/feed', asyncHandler(async (_req, res) => {
  ok(res, await esportFeedStatus());
}));

const esportMatchId = z.object({ matchId: z.string().regex(/^[a-f\d]{24}$/i) });
const voidSchema = z.object({ confirm: z.literal('void') });
const settleSchema = z.object({ scoreHome: z.number().int().min(0).max(9), scoreAway: z.number().int().min(0).max(9), confirm: z.literal('settle') })
  .refine(body => body.scoreHome !== body.scoreAway, { message: 'Tỉ số map không được hòa.' });

/** POST /api/ops/esport/matches/:matchId/void — close a stuck Valorant match and refund every ticket. */
opsRouter.post('/esport/matches/:matchId/void', validate({ params: esportMatchId, body: voidSchema }), asyncHandler(async (req, res) => {
  ok(res, await closeEsportMatch(req.params.matchId as string, { voided: true }));
}));

/** POST /api/ops/esport/matches/:matchId/settle — close a stuck Valorant match with the map score the operator verified. */
opsRouter.post('/esport/matches/:matchId/settle', validate({ params: esportMatchId, body: settleSchema }), asyncHandler(async (req, res) => {
  const { scoreHome, scoreAway } = req.body as z.infer<typeof settleSchema>;
  ok(res, await closeEsportMatch(req.params.matchId as string, { voided: false, scoreHome, scoreAway }));
}));
