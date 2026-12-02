import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errorHandler.js';
import { validate } from '../middleware/validate.js';
import { apiNoStore, requireOpsKey } from '../middleware/security.js';
import { opsKeyLimiter } from '../middleware/rateLimit.js';
import { addEmber, resetPlayer } from '../services/opsCardGame.service.js';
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
