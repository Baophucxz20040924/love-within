import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { validate } from '../middleware/validate.js';
import { apiNoStore } from '../middleware/security.js';
import { adminBalanceWriteLimiter, adminCredentialLimiter, adminLookupLimiter, loginLimiter, loginTotalLimiter } from '../middleware/rateLimit.js';
import { loginSchema } from '../controllers/auth.controller.js';
import { adminController, adminLookupSchema, adminTargetSchema, adminResetSchema, adminChangeSchema, adminGiftNoticeSchema, adminAnnouncementSchema, adminCardGiftSchema, adminPackGiftSchema, adminNoticeParams, adminNoticeQuery, adminCardUserQuery, adminSetEmberSchema, adminSetCardSchema } from '../controllers/admin.controller.js';
import { adminBalanceSchema } from '../services/emberDuelBalance.service.js';

export const adminRouter = Router();
adminRouter.use(apiNoStore);
adminRouter.post('/login', loginTotalLimiter, loginLimiter, validate({ body: loginSchema }), asyncHandler(adminController.login));
adminRouter.use(requireAdmin);
adminRouter.get('/users', adminLookupLimiter, validate({ query: adminLookupSchema }), asyncHandler(adminController.findUser));
adminRouter.post('/users/:id/reset-password', adminCredentialLimiter,
  validate({ params: adminTargetSchema, body: adminResetSchema }), asyncHandler(adminController.resetPassword));
adminRouter.post('/change-password', adminCredentialLimiter, validate({ body: adminChangeSchema }), asyncHandler(adminController.changePassword));
adminRouter.get('/cards/balance', asyncHandler(adminController.getBalance));
adminRouter.post('/cards/balance', adminBalanceWriteLimiter, validate({ body: adminBalanceSchema }), asyncHandler(adminController.updateBalance));
adminRouter.get('/cards/notices', validate({ query: adminNoticeQuery }), asyncHandler(adminController.listNotices));
adminRouter.post('/cards/notices/gift', adminBalanceWriteLimiter, validate({ body: adminGiftNoticeSchema }), asyncHandler(adminController.giftPacks));
adminRouter.post('/cards/gift', adminBalanceWriteLimiter, validate({ body: adminCardGiftSchema }), asyncHandler(adminController.giftCard));
adminRouter.post('/cards/pack-gift', adminBalanceWriteLimiter, validate({ body: adminPackGiftSchema }), asyncHandler(adminController.giftPack));
adminRouter.get('/cards/users', adminLookupLimiter, validate({ query: adminCardUserQuery }), asyncHandler(adminController.getCardUser));
adminRouter.post('/cards/users/ember', adminBalanceWriteLimiter, validate({ body: adminSetEmberSchema }), asyncHandler(adminController.setEmber));
adminRouter.post('/cards/users/card', adminBalanceWriteLimiter, validate({ body: adminSetCardSchema }), asyncHandler(adminController.setCard));
adminRouter.post('/cards/notices/announcement', adminBalanceWriteLimiter, validate({ body: adminAnnouncementSchema }), asyncHandler(adminController.announce));
adminRouter.delete('/cards/notices/:id', adminBalanceWriteLimiter, validate({ params: adminNoticeParams }), asyncHandler(adminController.deleteNotice));
