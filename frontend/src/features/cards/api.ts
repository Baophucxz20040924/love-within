import { apiRequest } from '../../lib/apiClient';
import type { Action, Board, BuyResult, Catalog, Difficulty, MatchResult, OpenResult, PlayerView, UpgradeResult, WriteResult } from './types';

const base = '/friends/cards';
export const cardsKey = (userId: string) => ['friends', 'cards', userId] as const;
export const catalogKey = ['friends', 'cards', 'catalog'] as const;
export interface Operation { operationId: string; expectedRevision: number; matchId?: string }
const post = <T>(path: string, body: unknown, timeoutMs = 20_000) => apiRequest<WriteResult<T>>(`${base}/${path}`, { method: 'POST', body, timeoutMs });
const put = <T>(path: string, body: unknown) => apiRequest<WriteResult<T>>(`${base}/${path}`, { method: 'PUT', body, timeoutMs: 20_000 });

export const cardsApi = {
  catalog: (signal?: AbortSignal) => apiRequest<Catalog>(`${base}/catalog`, { signal, timeoutMs: 20_000 }),
  state: (signal?: AbortSignal) => apiRequest<PlayerView>(`${base}/state`, { signal, timeoutMs: 15_000 }),
  board: (cursor?: string, signal?: AbortSignal) => apiRequest<Board>(`${base}/leaderboard?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { signal, timeoutMs: 15_000 }),
  onboard: (op: Operation) => post<{ ember: number; packId: string; packs: number; deckId: string }>('onboard', op),
  claimLogin: (op: Operation) => post<{ ember: number }>('daily/claim-login', op),
  claimQuest: (op: Operation, questId: string) => post<{ ember: number; questId: string }>('daily/claim-quest', { ...op, questId }),
  purchaseAndOpen: (op: Operation, packId: string, count: 1 | 10) => post<OpenResult & { emberSpent: number }>('packs/purchase-open', { ...op, packId, count }),
  buyPacks: (op: Operation, packId: string, count: 1 | 10) => post<BuyResult>('packs/buy', { ...op, packId, count }),
  openPack: (op: Operation, packId: string, count = 1) => post<OpenResult>('packs/open', { ...op, packId, count }),
  /** Merge: the copy at `level` eats one +0 copy of the same card. */
  upgrade: (op: Operation, cardId: string, level: number) => post<UpgradeResult>('cards/upgrade', { ...op, cardId, level }),
  saveDeck: (op: Operation, deckId: string, name: string, cardIds: string[], formation?: import('./types').FormationSnapshot) => put<{ deckId: string; problems: string[] }>(`decks/${deckId}`, { ...op, name, cardIds, ...(formation ? { formation } : {}) }),
  deleteDeck: (op: Operation, deckId: string) => post<{ deckId: string }>(`decks/${deckId}/delete`, op),
  activateDeck: (op: Operation, deckId: string) => post<{ deckId: string }>(`decks/${deckId}/activate`, op),
  startMatch: (op: Operation, difficulty: Difficulty, deckId?: string, formation?: import('./types').FormationSnapshot) => post<MatchResult>('match/start', { ...op, difficulty, ...(deckId ? { deckId } : {}), ...(formation ? { formation } : {}) }),
  action: (op: Operation, action: Action) => post<MatchResult>('match/action', { ...op, action }),
};
