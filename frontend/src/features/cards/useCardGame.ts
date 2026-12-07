import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi, cardsKey, catalogKey, type Operation } from './api';
import { LEVEL_BONUS } from './presentation';
import type { CardDef, Catalog, EmberDuelInbox, PlayerView, WriteResult } from './types';

const CATALOG_STORAGE = 'lw.cards.catalog';
/** Bump when the catalog shape changes so an older cached copy is never used as placeholder. */
const CATALOG_SHAPE = 11;
function storedCatalog(): Catalog | undefined {
  try {
    const raw = localStorage.getItem(CATALOG_STORAGE);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { shape?: number; data?: Catalog };
    return parsed.shape === CATALOG_SHAPE && parsed.data && Array.isArray(parsed.data.cards) && Array.isArray(parsed.data.packs) && Number.isSafeInteger(parsed.data.randomPackPrice) && parsed.data.randomPackPrice > 0 && parsed.data.trapTriggers && parsed.data.levelBonus && parsed.data.maxRarityInDeck ? parsed.data : undefined;
  } catch { return undefined; }
}

/** A state read selects the catalog revision for this screen, including any locally cached copy. */
export function useCatalog(source: { balanceVersion: number; setVersion?: string; packVersion?: string } | undefined, keepPrevious = false) {
  const stored = useMemo(storedCatalog, []);
  const lastCatalog = useRef<Catalog>();
  const query = useQuery<Catalog>({
    queryKey: [...catalogKey, source?.setVersion, source?.packVersion, source?.balanceVersion],
    enabled: Boolean(source),
    queryFn: async ({ signal }) => {
      const data = await cardsApi.catalog(signal);
      // The client mirrors the level bonus table to draw stats offline; a mismatch means presentation.ts needs the new numbers.
      if (import.meta.env.DEV && JSON.stringify(data.levelBonus) !== JSON.stringify(LEVEL_BONUS)) console.error('Ember Duel: LEVEL_BONUS in presentation.ts differs from the server catalog', data.levelBonus);
      try { localStorage.setItem(CATALOG_STORAGE, JSON.stringify({ shape: CATALOG_SHAPE, data })); } catch { /* storage full or disabled */ }
      return data;
    },
    staleTime: Infinity,
    placeholderData: source && stored && source.balanceVersion === stored.balanceVersion &&
      (!source.setVersion || source.setVersion === stored.setVersion) &&
      (!source.packVersion || source.packVersion === stored.packVersion) ? stored : undefined,
  });
  useEffect(() => {
    if (query.data) lastCatalog.current = query.data;
  }, [query.data]);
  // The hub keeps its open pack dialog mounted while the next catalog revision loads.
  const catalog = query.data ?? (source && keepPrevious ? lastCatalog.current : undefined);
  const byId = useMemo(() => new Map<string, CardDef>((catalog?.cards ?? []).map(card => [card.id, card])), [catalog]);
  return { catalog, byId, isLoading: query.isLoading && !catalog, error: query.error, refetch: query.refetch };
}

export function useCardState() {
  const { me } = useAuth();
  const userId = me?.user.id ?? '';
  return useQuery({
    queryKey: cardsKey(userId), queryFn: ({ signal }) => cardsApi.state(signal),
    enabled: Boolean(userId), staleTime: 10_000, refetchOnWindowFocus: true, refetchInterval: 60_000,
  });
}

export const cardsInboxKey = ['friends', 'cards', 'inbox'] as const;
export function useCardInbox() {
  const { me } = useAuth();
  return useQuery<EmberDuelInbox>({
    queryKey: cardsInboxKey,
    queryFn: ({ signal }) => cardsApi.inbox(signal),
    enabled: Boolean(me?.user.id), staleTime: 10_000, refetchOnWindowFocus: true, refetchInterval: 30_000,
  });
}

export interface RunOptions { matchId?: string; /** Keep the hook from toasting; the caller shows the error itself. */ quiet?: boolean }
/**
 * Every write gets a fresh operationId and the revision the UI last saw. A 409 means another tab/device moved first:
 * we refetch and let the caller decide. Other API errors are toasted unless `quiet`.
 */
export function useCardOps() {
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useAuth();
  const key = cardsKey(me?.user.id ?? '');
  const run = useCallback(async <T,>(send: (op: Operation) => Promise<WriteResult<T>>, options: RunOptions = {}): Promise<WriteResult<T> | null> => {
    const current = qc.getQueryData<PlayerView>(key);
    const op: Operation = { operationId: crypto.randomUUID(), expectedRevision: current?.revision ?? 0, ...(options.matchId ? { matchId: options.matchId } : {}) };
    try {
      const result = await send(op);
      qc.setQueryData<PlayerView>(key, previous => (previous && previous.revision > result.player.revision ? previous : result.player));
      return result;
    } catch (error) {
      if (error instanceof ApiRequestError && (error.code === 'CARD_STATE_CHANGED' || error.code === 'CARD_MATCH_OVER' || error.code === 'CARD_MATCH_ACTIVE')) {
        await qc.invalidateQueries({ queryKey: key });
        if (!options.quiet) toast.info(error.code === 'CARD_STATE_CHANGED' ? 'Dữ liệu vừa thay đổi, đã đồng bộ lại.' : error.message);
        throw error;
      }
      if (!options.quiet) toast.error(error instanceof ApiRequestError ? error.message : 'Không gửi được. Kiểm tra mạng rồi thử lại.');
      throw error;
    }
  }, [qc, key, toast]);
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: key }), [qc, key]);
  return { run, refresh };
}
