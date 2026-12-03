import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { ErrorState, Page, Skeleton } from '../../components/StatusViews';
import { cardsApi } from './api';
import { useCardOps, useCardState, useCatalog } from './useCardGame';
import './cards.css';

/** /friends/cards/decks: up to five decks, one of them active. */
export function DecksPage() {
  const state = useCardState();
  const { catalog, byId, isLoading, refetch } = useCatalog(state.data);
  const { run } = useCardOps();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  if (state.isLoading || (isLoading && !catalog)) return <Page title="Bộ bài" back="/friends/cards" bell={false}><Skeleton height={96} count={3} /></Page>;
  if (state.isError || !state.data || !catalog) return <Page title="Bộ bài" back="/friends/cards" bell={false}><ErrorState onRetry={() => { void state.refetch(); void refetch(); }} /></Page>;
  const p = state.data;
  async function act(id: string, fn: Parameters<typeof run>[0]) {
    setBusy(id);
    try { await run(fn); } catch { /* toasted */ } finally { setBusy(null); setConfirmDelete(null); }
  }
  const curve = (ids: string[]) => { const c = [0, 0, 0, 0, 0, 0, 0, 0]; for (const id of ids) { const d = byId.get(id); if (d) c[Math.min(7, Math.max(0, d.cost - 1))]! += 1; } return c; };
  return (
    <Page title="Bộ bài" subtitle={`${p.decks.length}/${catalog.rules.maxDecks} bộ · mỗi bộ ${catalog.rules.deckSize} lá`} back="/friends/cards" bell={false} className="cards-page"
      actions={<button type="button" className="btn btn-primary" disabled={p.decks.length >= catalog.rules.maxDecks} onClick={() => navigate(`/friends/cards/decks/${crypto.randomUUID()}`)}><Icon name="plus" size={18} /> Bộ mới</button>}>
      {p.decks.length === 0 && <p className="text-sm text-muted">Bạn chưa có bộ bài nào. Tạo một bộ 20 lá từ các lá đang sở hữu.</p>}
      <ul className="decks-list">
        {p.decks.map(deck => {
          const active = deck.id === p.activeDeckId, ok = deck.problems.length === 0, bars = curve(deck.cardIds), max = Math.max(1, ...bars);
          return (
            <li key={deck.id} className={`card decks-item${active ? ' is-active' : ''}`}>
              <div className="decks-item__head">
                <div>
                  <h2>{deck.name}</h2>
                  <p className="text-sm text-muted">{deck.cardIds.length}/{catalog.rules.deckSize} lá · {ok ? <span className="chip chip--success">Sẵn sàng</span> : <span className="chip chip--warning">{deck.problems[0]}</span>}</p>
                </div>
                {active && <span className="chip chip--brand">Bộ chính</span>}
              </div>
              <div className="decks-curve" aria-label="Phân bố mana">{bars.map((n, i) => <span key={i} title={`${i + 1}${i === 7 ? '+' : ''} mana: ${n}`}><i style={{ height: `${(n / max) * 100}%` }} /><small>{i + 1}{i === 7 ? '+' : ''}</small></span>)}</div>
              <div className="btn-row">
                <Link to={`/friends/cards/decks/${deck.id}`} className="btn btn-outline">Sửa</Link>
                {!active && <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => act(deck.id, op => cardsApi.activateDeck(op, deck.id))}>Chọn làm bộ chính</button>}
                {confirmDelete === deck.id ? (
                  <>
                    <button type="button" className="btn btn-danger" disabled={busy !== null} onClick={() => act(deck.id, op => cardsApi.deleteDeck(op, deck.id))}>Xóa thật</button>
                    <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(null)}>Thôi</button>
                  </>
                ) : <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => setConfirmDelete(deck.id)}>Xóa</button>}
              </div>
            </li>
          );
        })}
      </ul>
    </Page>
  );
}
