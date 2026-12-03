import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ErrorState, Page, Skeleton } from '../../components/StatusViews';
import { cardsApi } from './api';
import { DuelArena, inHistory, type DuelOpponent } from './DuelArena';
import { DIFFICULTY_ICON, EMBER } from './presentation';
import type { Action, CardDef, Catalog, LogEvent, MatchReward, MatchView } from './types';
import { useCardOps, useCardState, useCatalog } from './useCardGame';
import './cards.css';
import './formation.css';

const AI_OPPONENT: DuelOpponent = { title: 'Tướng AI', heroRef: 'tướng AI', portrait: '🤖', acting: 'AI đang đi…', waiting: 'Lượt của AI', waitingButton: 'AI đang đi…' };

/** /friends/cards/battle: the board vs the AI. Server-authoritative; this screen only renders views and narrates the AI's turn. */
export function BattlePage() {
  const state = useCardState();
  const { catalog, byId, isLoading, refetch } = useCatalog(state.data);
  const location = useLocation();
  const initialEvents = (location.state as { events?: LogEvent[] } | null)?.events ?? null;
  const match = state.data?.match ?? null;
  const incoming = useMemo(() => (match ? { view: match } : null), [match]);
  const balanceChanged = !!catalog && match?.status === 'active' &&
    (catalog.balanceVersion !== match.balanceVersion || catalog.setVersion !== match.setVersion);
  const refreshState = state.refetch;
  useEffect(() => { if (balanceChanged) void refreshState(); }, [balanceChanged, refreshState]);
  if (state.isLoading || (isLoading && !catalog) || (balanceChanged && !state.isError)) return <Page title="Trận đấu" back="/friends/cards" bell={false} className="cards-page cards-page--battle"><Skeleton height={200} count={2} /></Page>;
  if (state.isError || !state.data || !catalog) return <Page title="Trận đấu" back="/friends/cards" bell={false} className="cards-page cards-page--battle"><ErrorState onRetry={() => { void state.refetch(); void refetch(); }} /></Page>;
  if (!match || !incoming) return <Navigate to="/friends/cards" replace />;
  return <AiBattle key={match.id} initial={match} incoming={incoming} catalog={catalog} byId={byId} initialEvents={initialEvents} />;
}

function AiBattle({ initial, incoming, catalog, byId, initialEvents }: { initial: MatchView; incoming: { view: MatchView }; catalog: Catalog; byId: Map<string, CardDef>; initialEvents: LogEvent[] | null }) {
  const navigate = useNavigate();
  const { run, refresh } = useCardOps();
  const [busy, setBusy] = useState(false);
  const submit = useCallback(async (action: Action) => {
    const r = await run(op => cardsApi.action(op, action), { matchId: initial.id, quiet: true });
    if (!r || !r.player.match) return null;
    return { final: r.player.match, events: r.result.events, reward: r.result.reward };
  }, [run, initial.id]);
  async function playAgain(view: MatchView) {
    setBusy(true);
    try { const r = await run(op => cardsApi.startMatch(op, view.difficulty)); if (r) navigate('/friends/cards/battle', { replace: true, state: { events: r.result.events } }); }
    catch { /* toasted */ } finally { setBusy(false); }
  }
  return <DuelArena initial={initial} incoming={incoming} catalog={catalog} byId={byId} initialHistory={(initialEvents ?? []).filter(inHistory)}
    opponent={AI_OPPONENT} opponentLevel={catalog.difficulties[initial.difficulty].aiLevel} leaveLabel="Rời trận, có thể quay lại trong 30 phút"
    meta={view => <>Lượt {view.player.turns}/{view.turnsPerSide} · {DIFFICULTY_ICON[view.difficulty]} {catalog.difficulties[view.difficulty].label}</>}
    submit={submit} onStale={refresh}
    renderEnd={({ view, reward }) => <EndOverlay result={reward ?? { ember: 0, firstWinBonus: 0, outcome: view.status }} view={view} catalog={catalog} busy={busy} onAgain={() => void playAgain(view)} onHome={() => navigate('/friends/cards')} />} />;
}

function EndOverlay({ result, view, catalog, busy, onAgain, onHome }: { result: MatchReward; view: MatchView; catalog: Catalog; busy: boolean; onAgain: () => void; onHome: () => void }) {
  const title = { won: 'Bạn thắng!', lost: 'Bạn thua', draw: 'Hòa', conceded: 'Đã bỏ cuộc', expired: 'Trận hết hạn', active: '' }[result.outcome];
  const art = { won: '🏆', lost: '💤', draw: '🤝', conceded: '🏳️', expired: '⏳', active: '' }[result.outcome];
  const total = result.ember + result.firstWinBonus;
  return (
    <div className="cards-overlay" role="dialog" aria-modal="true" aria-labelledby="battle-end-title">
      <div className="cards-overlay__panel battle-end">
        <span className="battle-end__art" aria-hidden="true">{art}</span>
        <h2 id="battle-end-title">{view.endReason === 'balanceChanged' ? 'Đã cập nhật chỉ số lá bài' : title}</h2>
        <p className="text-sm text-muted">vs {view.ai.deckName} · {catalog.difficulties[view.difficulty].label} · {view.player.turns} lượt</p>
        {total > 0 ? (
          <div className="battle-end__reward">
            <strong>+{total} {EMBER}</strong>
            <span>{result.ember} {EMBER} {result.outcome === 'won' ? 'tiền thắng' : 'tiền an ủi'}{result.firstWinBonus ? ` + ${result.firstWinBonus} ${EMBER} lần đầu thắng độ này` : ''}</span>
          </div>
        ) : (
          <p className="text-sm text-muted">{view.endReason === 'balanceChanged' ? 'Trận đã đóng khi cập nhật chỉ số. Trận này không tính thắng thua hoặc thưởng Ember.' : result.outcome === 'conceded' || result.outcome === 'expired' ? 'Bỏ cuộc hoặc để trận hết hạn không nhận Ember.' : ''}</p>
        )}
        {(result.outcome === 'won' || result.outcome === 'lost' || result.outcome === 'draw') && <p className="text-sm text-muted">Tiến độ nhiệm vụ ngày đã được cộng.</p>}
        <div className="btn-row cards-overlay__actions">
          <button type="button" className="btn btn-primary btn-lg" disabled={busy} onClick={onAgain}>{busy && <span className="spinner" aria-hidden="true" />}Chơi lại</button>
          <button type="button" className="btn btn-outline btn-lg" onClick={onHome}>Về trang game</button>
        </div>
      </div>
    </div>
  );
}
