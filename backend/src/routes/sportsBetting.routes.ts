import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireFriendsMember } from '../middleware/friendsContext.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { validate } from '../middleware/validate.js';
import { cardWriteLimiter, expensiveReadLimiter } from '../middleware/rateLimit.js';
import { ok } from '../utils/response.js';
import { sportsBettingService } from '../services/sportsBetting.service.js';

export const sportsBettingRouter = Router();
sportsBettingRouter.use(requireAuth, requireFriendsMember);

const operation = z.object({ operationId: z.uuid(), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) });
const leagueQuery = z.object({ league: z.enum(['all', 'epl', 'laliga', 'valorant']).default('all') });
const matchId = z.string().regex(/^[a-f\d]{24}$/i);
const pickKey = z.string().trim().min(1).max(64);
const me = (req: Request) => req.friendsMember!._id;

sportsBettingRouter.get('/matches', expensiveReadLimiter, validate({ query: leagueQuery }), asyncHandler(async (req, res) => ok(res, await sportsBettingService.listMatches(me(req), new Date(), req.query.league as 'all' | 'epl' | 'laliga' | 'valorant'))));
sportsBettingRouter.get('/state', expensiveReadLimiter, validate({ query: leagueQuery }), asyncHandler(async (req, res) => ok(res, await sportsBettingService.view(me(req), new Date(), req.query.league as 'all' | 'epl' | 'laliga' | 'valorant'))));
// No maximum bet: the player's balance is the only limit (the service checks it).
sportsBettingRouter.post('/bets', cardWriteLimiter, validate({ body: operation.extend({
  matchId, pickKey, amount: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), expectedMultiplier: z.number().min(1.01),
}) }), asyncHandler(async (req, res) => {
  const { matchId, pickKey, amount, expectedMultiplier } = req.body;
  ok(res, await sportsBettingService.placeBet(me(req), req.body, matchId, pickKey, amount, expectedMultiplier));
}));
