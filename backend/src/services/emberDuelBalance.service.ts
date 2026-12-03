import { z } from 'zod';
import { CARD_BY_ID, CARDS, SET_VERSION, effectiveCardDef, type CardBalanceOverride, type CardBalanceSnapshot, type CardDef } from '../config/cardGame/cards.js';
import { emberDuelBalanceRepository, type RecordedBalanceSnapshot } from '../repositories/emberDuelBalance.repository.js';
import { Errors } from '../utils/errors.js';
import type { AdminIdentity } from './admin.service.js';
import { credentialService } from './credential.service.js';

const BALANCE_LIMITS = {
  cost: { min: 1, max: 10 },
  attack: { min: 0, max: 1000 },
  health: { min: 1, max: 1000 },
} as const;

function integerIn({ min, max }: { min: number; max: number }) {
  return z.number().int().min(min).max(max);
}

export const adminBalanceSchema = z.strictObject({
  cardId: z.string().trim().min(1).max(64),
  expectedSet: z.string().min(1).max(64).optional(),
  expectedVersion: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1),
  override: z.strictObject({
    cost: integerIn(BALANCE_LIMITS.cost).optional(),
    attack: integerIn(BALANCE_LIMITS.attack).optional(),
    health: integerIn(BALANCE_LIMITS.health).optional(),
  }).refine(({ cost, attack, health }) => cost !== undefined || attack !== undefined || health !== undefined,
    'Hãy nhập ít nhất một chỉ số hoặc khôi phục mặc định.').nullable(),
});

function stats({ cost, attack, health }: CardDef) {
  return { cost, attack, health };
}

function catalog(snapshot: RecordedBalanceSnapshot) {
  return {
    set: SET_VERSION,
    version: snapshot.version,
    limits: BALANCE_LIMITS,
    lastChange: snapshot.lastChange,
    cards: CARDS.map((card) => ({
      id: card.id, name: card.name, theme: card.theme, type: card.type, rarity: card.rarity,
      art: card.art, text: card.text, token: card.token === true,
      base: stats(card), override: snapshot.overrides[card.id] ?? null, effective: stats(effectiveCardDef(card.id, snapshot)),
    })),
  };
}

function conflict(currentVersion: number) {
  return Errors.conflict('Cân bằng đã thay đổi. Hãy tải lại trước khi lưu.', { currentSet: SET_VERSION, currentVersion });
}

function normalizeOverride(card: CardDef, override: CardBalanceOverride | null): CardBalanceOverride | null {
  if (!override) return null;
  const values: CardBalanceOverride = {};
  for (const field of ['cost', 'attack', 'health'] as const) {
    const value = override[field];
    if (value !== undefined && value !== card[field]) values[field] = value;
  }
  return Object.keys(values).length ? values : null;
}

export async function getBalanceSnapshot(): Promise<CardBalanceSnapshot> {
  const { version, overrides } = await emberDuelBalanceRepository.getSnapshot();
  return { version, overrides };
}

export const emberDuelBalanceService = {
  async get(actor: AdminIdentity) {
    await credentialService.assertAdmin(actor.userId, actor.credentialVersion);
    return catalog(await emberDuelBalanceRepository.getSnapshot());
  },

  async update(actor: AdminIdentity, { cardId, expectedSet, expectedVersion, override }: z.infer<typeof adminBalanceSchema>) {
    await credentialService.assertAdmin(actor.userId, actor.credentialVersion);
    const card = CARD_BY_ID.get(cardId);
    if (!card) throw Errors.badRequest('Không tìm thấy lá bài.');
    if (card.type !== 'minion' && override && (override.attack !== undefined || override.health !== undefined)) {
      throw Errors.badRequest('Chỉ sinh vật có chỉ số tấn công và máu.');
    }
    const current = await emberDuelBalanceRepository.getSnapshot();
    if ((expectedSet !== undefined && expectedSet !== SET_VERSION) || current.version !== expectedVersion) throw conflict(current.version);
    const previous = current.overrides[card.id];
    const next = normalizeOverride(card, override);
    if (previous?.cost === next?.cost && previous?.attack === next?.attack && previous?.health === next?.health) return catalog(current);
    const updated = await emberDuelBalanceRepository.publish(current, actor.userId, card.id, next);
    if (!updated) throw conflict((await emberDuelBalanceRepository.getSnapshot()).version);
    return catalog(updated);
  },
};
