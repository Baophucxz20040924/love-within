import type { CardDef, Rarity, Theme } from '../cards/types';

export const ADMIN_EMAIL = 'admin@phucxz.com';

export interface AdminSession { adminToken: string; expiresAt: string }
export interface AdminUser {
  id: string;
  displayName: string;
  email: string;
  credentialVersion: number;
  mustChangePassword: boolean;
  temporaryPasswordExpiresAt: string | null;
}
export interface PasswordResetResult { temporaryPassword: string; expiresAt: string; credentialVersion: number }
export interface AdminUserListItem { id: string; displayName: string; email: string }
export interface AdminUserList { users: AdminUserListItem[]; truncated: boolean }
/** Must match ADMIN_MAX_EMBER in backend/src/services/adminCardUser.service.ts. */
export const ADMIN_MAX_EMBER = 1_000_000_000_000;

export type BalanceCardType = CardDef['type'];
export interface CardBalanceValues {
  cost: number;
  attack?: number;
  health?: number;
}
export interface CardBalanceRow {
  id: string;
  name: string;
  type: BalanceCardType;
  rarity: Rarity;
  theme: Theme;
  text: string;
  token: boolean;
  base: CardBalanceValues;
  override: Partial<CardBalanceValues> | null;
  effective: CardBalanceValues;
}
export interface CardBalanceLimits {
  cost: { min: number; max: number };
  attack: { min: number; max: number };
  health: { min: number; max: number };
}
export interface CardBalanceResult {
  set: string;
  version: number;
  cards: CardBalanceRow[];
  limits: CardBalanceLimits;
}
export interface AdminNotice {
  id: string;
  kind: 'gift' | 'announcement';
  title: string;
  body: string;
  packId: string | null;
  packCount: number | null;
  banner: boolean;
  createdAt: string;
  expiresAt: string;
}
export interface AdminNoticeList { packs: { id: string; name: string }[]; notices: AdminNotice[]; nextCursor: string | null }
export interface AdminCardUserCollectionRow { cardId: string; name: string; copies: number; byLevel: number[] }
export interface AdminCardUserPackRow { packId: string; name: string; count: number }
export interface AdminCardUserResult {
  user: { email: string; displayName: string };
  revision: number;
  ember: number;
  onboarded: boolean;
  collection: AdminCardUserCollectionRow[];
  packs: AdminCardUserPackRow[];
}
export interface AdminFunkySteerRow {
  player: { id: string; email: string; displayName: string } | null;
  status: 'running' | 'done' | 'stopped';
  rounds: number;
  played: number;
  staked: number;
  paid: number;
  createdAt: string;
}
export interface AdminFunkySteerList { limits: { min: number; max: number }; steers: AdminFunkySteerRow[] }

export class AdminApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

export type AdminMethod = 'GET' | 'POST' | 'DELETE';

/** Separate transport: no tokenStore, refresh, React Query, logging, persistence or automatic retry. */
export async function adminRequest<T>(path: string, token: string | null, body?: unknown, signal?: AbortSignal, method: AdminMethod = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`/api/admin${path}`, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store', credentials: 'omit', signal,
  });
  if (!response.ok) {
    let payload: { error?: { code?: string; message?: string } } | null = null;
    try { payload = await response.json(); } catch { /* Proxy response may not be JSON. */ }
    throw new AdminApiError(response.status, payload?.error?.code ?? 'ERROR', payload?.error?.message ?? 'Không thể hoàn tất yêu cầu.');
  }
  return ((await response.json()) as { data: T }).data;
}

export function adminErrorMessage(error: unknown): string {
  return error instanceof AdminApiError ? error.message : 'Không nhận được phản hồi từ máy chủ. Vui lòng kiểm tra kết nối.';
}
