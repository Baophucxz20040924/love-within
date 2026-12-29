import { z } from 'zod';
import type { Request, Response } from 'express';
import { adminService } from '../services/admin.service.js';
import { newPasswordSchema } from './auth.controller.js';
import { ok } from '../utils/response.js';
import { emberDuelBalanceService } from '../services/emberDuelBalance.service.js';
import { emberDuelNoticeService } from '../services/emberDuelNotice.service.js';
import { adminCardGiftService } from '../services/adminCardGift.service.js';
import { adminPackGiftService } from '../services/adminPackGift.service.js';
import { ADMIN_MAX_EMBER, adminCardUserService } from '../services/adminCardUser.service.js';
import { adminFunkySteerService } from '../services/adminFunkySteer.service.js';
import { STEER_ROUNDS } from '../services/opsFunkySteer.service.js';

export const adminLookupSchema = z.object({ email: z.string().trim().email('Email không hợp lệ').max(254) });
export const adminTargetSchema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, 'Tài khoản không hợp lệ') });
export const adminResetSchema = z.object({
  expectedCredentialVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1),
  currentAdminPassword: z.string().min(1).max(1024),
});
export const adminChangeSchema = z.object({
  currentPassword: z.string().min(1).max(1024), newPassword: newPasswordSchema, confirmPassword: z.string().max(72),
}).refine((value) => value.newPassword === value.confirmPassword, { message: 'Mật khẩu xác nhận không khớp', path: ['confirmPassword'] });
const noticeTitle = z.string().trim().min(1).max(120);
const noticeBody = z.string().trim().min(1).max(500);
const noticeExpiry = z.string().datetime({ offset: true }).optional();
export const adminGiftNoticeSchema = z.object({
  packId: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
  packCount: z.number().int().min(1).max(100),
  title: z.string().trim().max(120).optional(),
  body: z.string().trim().max(500).optional(),
  expiresAt: noticeExpiry,
});
export const adminAnnouncementSchema = z.object({
  title: noticeTitle, body: noticeBody, banner: z.boolean().default(true), expiresAt: noticeExpiry,
});
export const adminCardGiftSchema = z.strictObject({
  email: z.string().trim().email().max(254),
  cardId: z.string().trim().min(1).max(64),
  count: z.number().int().min(1).max(100).default(1),
  level: z.number().int().min(0).max(10).default(0),
  operationId: z.string().trim().min(8).max(100),
});
export const adminPackGiftSchema = z.strictObject({
  email: z.string().trim().email().max(254),
  packId: z.string().trim().regex(/^[a-z][a-z0-9-]{1,40}$/),
  count: z.number().int().min(1).max(100).default(1),
  operationId: z.string().trim().min(8).max(100),
});
export const adminCardUserQuery = z.object({ email: z.string().trim().email('Email không hợp lệ').max(254) });
export const adminSetEmberSchema = z.strictObject({ email: z.string().trim().email().max(254), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1), ember: z.number().int().min(0).max(ADMIN_MAX_EMBER) });
export const adminSetCardSchema = z.strictObject({ email: z.string().trim().email().max(254), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1), cardId: z.string().trim().min(1).max(64), level: z.number().int().min(0).max(10), count: z.number().int().min(0).max(1_000_000) });
export const adminSetPackSchema = z.strictObject({ email: z.string().trim().email().max(254), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1), packId: z.string().trim().regex(/^[a-z][a-z0-9-]{1,40}$/), count: z.number().int().min(0).max(1_000_000) });
export const adminFunkySteerSchema = z.strictObject({ email: z.string().trim().email().max(254), rounds: z.number().int().min(STEER_ROUNDS.min).max(STEER_ROUNDS.max).optional() });
export const adminFunkySteerStopSchema = z.strictObject({ email: z.string().trim().email().max(254) });
const noticeId = z.string().regex(/^[a-f\d]{24}$/i, 'Mã thông báo không hợp lệ.');
export const adminNoticeParams = z.object({ id: noticeId });
export const adminNoticeQuery = z.object({ before: noticeId.optional() });
const actor = (req: Request) => ({ userId: req.userId!, credentialVersion: req.credentialVersion! });

export const adminController = {
  async login(req: Request, res: Response): Promise<void> { ok(res, await adminService.login(req.body)); },
  async findUser(req: Request, res: Response): Promise<void> { ok(res, await adminService.findUser(actor(req), req.query.email as string)); },
  async listUsers(req: Request, res: Response): Promise<void> { ok(res, await adminService.listUsers(actor(req))); },
  async resetPassword(req: Request, res: Response): Promise<void> { ok(res, await adminService.resetPassword(actor(req), req.params.id, req.body)); },
  async changePassword(req: Request, res: Response): Promise<void> { ok(res, await adminService.changePassword(actor(req), req.body)); },
  async getBalance(req: Request, res: Response): Promise<void> { ok(res, await emberDuelBalanceService.get(actor(req))); },
  async updateBalance(req: Request, res: Response): Promise<void> { ok(res, await emberDuelBalanceService.update(actor(req), req.body)); },
  async listNotices(req: Request, res: Response): Promise<void> { ok(res, await emberDuelNoticeService.list(actor(req), req.query.before as string | undefined)); },
  async giftPacks(req: Request, res: Response): Promise<void> { ok(res, await emberDuelNoticeService.createGift(actor(req), req.body), 201); },
  async giftCard(req: Request, res: Response): Promise<void> { ok(res, await adminCardGiftService.gift(actor(req), req.body), 201); },
  async giftPack(req: Request, res: Response): Promise<void> { ok(res, await adminPackGiftService.gift(actor(req), req.body), 201); },
  async getCardUser(req: Request, res: Response): Promise<void> { ok(res, await adminCardUserService.get(actor(req), req.query.email as string)); },
  async setEmber(req: Request, res: Response): Promise<void> { ok(res, await adminCardUserService.setEmber(actor(req), req.body)); },
  async setCard(req: Request, res: Response): Promise<void> { ok(res, await adminCardUserService.setCard(actor(req), req.body)); },
  async setPack(req: Request, res: Response): Promise<void> { ok(res, await adminCardUserService.setPack(actor(req), req.body)); },
  async listFunkySteers(req: Request, res: Response): Promise<void> { ok(res, await adminFunkySteerService.list(actor(req))); },
  async setFunkySteer(req: Request, res: Response): Promise<void> { ok(res, await adminFunkySteerService.set(actor(req), req.body)); },
  async stopFunkySteer(req: Request, res: Response): Promise<void> { ok(res, await adminFunkySteerService.stop(actor(req), req.body)); },
  async announce(req: Request, res: Response): Promise<void> { ok(res, await emberDuelNoticeService.createAnnouncement(actor(req), req.body), 201); },
  async deleteNotice(req: Request, res: Response): Promise<void> { ok(res, await emberDuelNoticeService.remove(actor(req), req.params.id)); },
};
