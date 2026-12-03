import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Avatar } from '../../components/Avatar';
import { ErrorState, Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { DuelArena, inHistory, type DuelIncoming, type DuelOpponent } from './DuelArena';
import type { Action, CardDef, Catalog, MatchView, PvpMatchView } from './types';
import { useCardState, useCatalog } from './useCardGame';
import './cards.css';
import './formation.css';

/** Realtime `friend-card-pvp` invalidates this prefix, so the opponent's moves arrive without waiting for the poll. */
const pvpMatchKey = (matchId: string) => ['friends', 'cards', 'pvp-match', matchId] as const;
const POLL_MS = 3_000;

/** /friends/cards/pvp/:matchId: the same board as the AI duel, against a friend. */
export function PvpBattlePage() {
  const { matchId = '' } = useParams();
  // The revision on screen: polls and realtime refetches only bring the events after it.
  const shown = useRef<number | undefined>(undefined);
  const query = useQuery({
    queryKey: pvpMatchKey(matchId),
    queryFn: ({ signal }) => cardsApi.pvpMatch(matchId, shown.current, signal),
    enabled: Boolean(matchId),
    staleTime: 0,
    refetchInterval: q => (q.state.data?.status === 'active' ? POLL_MS : false),
  });
  const { catalog, byId, isLoading: catalogLoading, refetch: refetchCatalog } = useCatalog(query.data);
  const balanceChanged = !!catalog && query.data?.status === 'active' &&
    (catalog.balanceVersion !== query.data.balanceVersion || catalog.setVersion !== query.data.setVersion);
  const refreshMatch = query.refetch;
  useEffect(() => { if (balanceChanged) void refreshMatch(); }, [balanceChanged, refreshMatch]);
  const first = useRef<PvpMatchView | null>(null);
  if (!first.current && query.data) { first.current = query.data; shown.current = query.data.revision; }
  const onRevision = useCallback((revision: number) => { shown.current = revision; }, []);
  const shell = (body: ReactNode) => <Page title="Đấu với bạn bè" back="/friends/cards" bell={false} className="cards-page cards-page--battle">{body}</Page>;
  if ((catalogLoading && !catalog) || (query.isLoading && !first.current) || (balanceChanged && !query.isError)) return shell(<Skeleton height={200} count={2} />);
  if (!first.current || !catalog || balanceChanged) {
    const notFound = query.error instanceof ApiRequestError && query.error.status === 404;
    return shell(notFound
      ? <ErrorState title="Không tìm thấy trận đấu" message="Trận có thể đã đóng hoặc hai bạn không còn là bạn bè." />
      : <ErrorState onRetry={() => { void query.refetch(); void refetchCatalog(); }} />);
  }
  return <PvpBattle key={matchId} initial={first.current} latest={query.data ?? first.current} catalog={catalog} byId={byId} onRevision={onRevision} resync={() => query.refetch()} />;
}

function PvpBattle({ initial, latest, catalog, byId, onRevision, resync }: { initial: PvpMatchView; latest: PvpMatchView; catalog: Catalog; byId: Map<string, CardDef>; onRevision: (revision: number) => void; resync: () => Promise<unknown> }) {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const cardState = useCardState();
  const [busy, setBusy] = useState(false);
  const name = latest.opponent.displayName;
  const minutes = Math.round(catalog.rules.idleTimeoutMs / 60_000);
  const incoming = useMemo<DuelIncoming>(() => ({ view: latest, revision: latest.revision, log: latest.log }), [latest]);
  // The turn clock runs on the server; carry its offset so a wrong device clock does not shift the countdown.
  const deadline = useMemo(() => Date.now() + latest.expiresAt - latest.serverNow, [latest]);
  const opponent = useMemo<DuelOpponent>(() => ({
    title: name, heroRef: `tướng của ${name}`, portrait: <Avatar name={name} src={latest.opponent.avatarUrl} size={32} />,
    acting: `${name} đang đi…`, waiting: `Lượt của ${name}`, waitingButton: `Đang chờ ${name}…`,
  }), [name, latest.opponent.avatarUrl]);
  const submit = useCallback(async (action: Action, revision: number) => {
    const r = await cardsApi.pvpAction(initial.id, { operationId: crypto.randomUUID(), expectedRevision: revision }, action);
    return { final: r, events: r.events ?? [], reward: null, revision: r.revision };
  }, [initial.id]);
  const onStale = useCallback(async () => { toast.info('Trận vừa thay đổi, đã đồng bộ lại.'); await resync(); }, [toast, resync]);
  async function rematch(view: MatchView) {
    setBusy(true);
    try {
      const formation = { ...view.player.formation, slots: view.player.formation.slots.filter(slot => !slot.temporary) };
      await cardsApi.pvpChallenge({ operationId: crypto.randomUUID(), expectedRevision: cardState.data?.revision ?? 0 }, latest.opponent.id, undefined, formation);
      toast.success(`Đã gửi lời thách đấu lại tới ${name}.`);
      await qc.invalidateQueries({ queryKey: ['friends', 'cards', 'pvp-challenges'] });
      navigate('/friends/cards');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Không gửi được lời thách đấu.'); }
    finally { setBusy(false); }
  }
  return <DuelArena initial={initial} initialRevision={initial.revision} incoming={incoming} catalog={catalog} byId={byId}
    initialHistory={initial.log.flatMap(entry => entry.events).filter(inHistory)} opponent={opponent} opponentLevel={0}
    leaveLabel={`Rời trận, có thể quay lại trước khi hết ${minutes} phút của lượt`} onRevision={onRevision} submit={submit} onStale={onStale}
    meta={view => <>Lượt {view.player.turns}/{view.turnsPerSide} · Đấu bạn bè{view.status === 'active' ? <> · {view.whoseTurn === 'player' ? 'bạn' : name} còn <TurnClock deadline={deadline} /></> : null}</>}
    renderEnd={({ view }) => <PvpEndOverlay view={view} name={name} minutes={minutes} busy={busy} onRematch={() => void rematch(view)} />} />;
}

/** Minutes and seconds left for the side holding the turn; running out forfeits the match. */
function TurnClock({ deadline }: { deadline: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1_000); return () => window.clearInterval(t); }, []);
  const left = Math.max(0, deadline - now);
  return <span className={left < 5 * 60_000 ? 'text-warning' : undefined}>{Math.floor(left / 60_000)}:{String(Math.floor(left / 1_000) % 60).padStart(2, '0')}</span>;
}

function endReason(view: MatchView, name: string, minutes: number): string {
  const { status, turnsPerSide } = view;
  switch (view.endReason) {
    case 'balanceChanged': return 'Trận đã đóng vì chỉ số lá bài vừa được cập nhật. Hai bên không tính thắng thua.';
    case 'concede': return status === 'won' ? `${name} đã bỏ cuộc.` : `Bạn đã bỏ cuộc, ${name} được tính thắng.`;
    case 'timeout': return status === 'won' ? `${name} không đi trong ${minutes} phút nên bị xử thua.` : `Bạn không đi trong ${minutes} phút nên bị xử thua.`;
    case 'turnLimit': return status === 'draw' ? `Hết ${turnsPerSide} lượt, hai bên bằng máu.` : status === 'won' ? `Hết ${turnsPerSide} lượt, bạn còn nhiều máu hơn.` : `Hết ${turnsPerSide} lượt, ${name} còn nhiều máu hơn.`;
    case 'hp': return status === 'draw' ? 'Hai tướng cùng gục.' : status === 'won' ? `Tướng của ${name} đã gục.` : 'Tướng của bạn đã gục.';
    default: return status === 'expired' ? 'Trận đã đóng mà không có người thắng.' : '';
  }
}

function PvpEndOverlay({ view, name, minutes, busy, onRematch }: { view: MatchView; name: string; minutes: number; busy: boolean; onRematch: () => void }) {
  const title = { won: 'Bạn thắng!', lost: 'Bạn thua', draw: 'Hòa', conceded: 'Bạn đã bỏ cuộc', expired: 'Trận đã đóng', active: '' }[view.status];
  const art = { won: '🏆', lost: '💤', draw: '🤝', conceded: '🏳️', expired: '⏳', active: '' }[view.status];
  return (
    <div className="cards-overlay" role="dialog" aria-modal="true" aria-labelledby="pvp-end-title">
      <div className="cards-overlay__panel battle-end">
        <span className="battle-end__art" aria-hidden="true">{art}</span>
        <h2 id="pvp-end-title">{title}</h2>
        <p className="battle-end__reason">{endReason(view, name, minutes)}</p>
        <p className="text-sm text-muted">vs {name} · {view.player.turns} lượt · Bạn {Math.max(0, view.player.hp)} máu, {name} {Math.max(0, view.ai.hp)} máu</p>
        <p className="text-sm text-muted">Trận giao hữu với bạn bè không cộng Ember và không tính nhiệm vụ ngày.</p>
        <div className="btn-row cards-overlay__actions">
          <button type="button" className="btn btn-primary btn-lg" disabled={busy} onClick={onRematch}>{busy && <span className="spinner" aria-hidden="true" />}Thách đấu lại</button>
          <Link to="/friends/cards" className="btn btn-outline btn-lg">Về trang game</Link>
        </div>
      </div>
    </div>
  );
}
